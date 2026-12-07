const { app, BrowserWindow, ipcMain, dialog, shell, protocol } = require('electron');
const { Readable } = require('stream');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');

const ffmpegPath = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
const ytdlpPath = path.join(path.dirname(require.resolve('youtube-dl-exec/package.json')), 'bin',
  process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

const PREVIEW_DIR = path.join(os.tmpdir(), 'cut-editor-previews');
const TEXT_DIR = path.join(os.tmpdir(), 'cut-editor-texts');
const MEDIA_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpg|mpeg|3gp|ts|ogv)$/i;

// на некоторых системах GPU-песочница Chromium не стартует и приложение падает — отключаем её
app.commandLine.appendSwitch('disable-gpu-sandbox');
if (process.env.CUT_SELFTEST) app.setPath('userData', path.join(process.env.CUT_SELFTEST, 'userdata'));

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { stream: true, supportFetchAPI: true, standard: true, secure: true, bypassCSP: true } }]);

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', ogv: 'video/ogg',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
};
function registerMedia() {
  // media://f/<encodeURIComponent(путь)> — отдаёт локальный файл с поддержкой Range (перемотка)
  protocol.handle('media', req => {
    const u = new URL(req.url);
    const file = decodeURIComponent(u.pathname.slice(1));
    let stat;
    try { stat = fs.statSync(file); } catch { return new Response('not found', { status: 404 }); }
    const size = stat.size;
    const type = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    if (process.env.CUT_SELFTEST) console.log('[media]', req.headers.get('range'), size, file.slice(-12));
    let start = 0, end = size - 1, status = 200;
    if (range) {
      if (range[1]) start = +range[1];
      if (range[2]) end = Math.min(+range[2], size - 1);
      if (!range[1] && range[2]) { start = Math.max(0, size - +range[2]); end = size - 1; }
      status = 206;
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end }));
    const headers = { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    return new Response(stream, { status, headers });
  });
}

// ---------- переводы для окон и ошибок ----------
const M = {
  ru: {
    musicFiles: 'Музыка', addMusic: 'Добавить музыку', notAudio: 'В этом файле нет звука',
    openVideo: 'Открыть видео', videos: 'Видео', allFiles: 'Все файлы', saveFrame: 'Сохранить кадр', saveVideo: 'Сохранить видео',
    mp4: 'MP4 видео', images: 'Картинки', addImages: 'Добавить картинки', frame: 'кадр',
    overwrite: 'Нельзя сохранить поверх исходного файла — выбери другое имя', nothingLeft: 'После вырезания ничего не осталось',
    svg: 'SVG-картинки не поддерживаются — нужна PNG, JPG, GIF или WEBP', notImage: 'Это не картинка (подходят PNG, JPG, GIF, WEBP, BMP)',
    siteError: 'Сайт ответил ошибкой {s}', tooBig: 'Картинка слишком большая',
    notImageLink: 'По ссылке не картинка. Нажми на картинку правой кнопкой → «Копировать адрес изображения»',
    dlFail: 'Не получилось скачать видео по этой ссылке', connecting: 'Подключаюсь…', mb: 'МБ', gb: 'ГБ', kb: 'КБ', of: 'из',
    size: 'Размер:', merging: 'Склеиваю видео и звук…',
  },
  en: {
    musicFiles: 'Music', addMusic: 'Add music', notAudio: 'This file has no sound',
    openVideo: 'Open video', videos: 'Videos', allFiles: 'All files', saveFrame: 'Save frame', saveVideo: 'Save video',
    mp4: 'MP4 video', images: 'Images', addImages: 'Add images', frame: 'frame',
    overwrite: 'Can’t save over the original file — choose another name', nothingLeft: 'Nothing is left after cutting',
    svg: 'SVG images aren’t supported — use PNG, JPG, GIF or WEBP', notImage: 'This isn’t an image (PNG, JPG, GIF, WEBP, BMP work)',
    siteError: 'The site returned error {s}', tooBig: 'The image is too large',
    notImageLink: 'This link isn’t an image. Right-click the image → “Copy image address”',
    dlFail: 'Couldn’t download a video from this link', connecting: 'Connecting…', mb: 'MB', gb: 'GB', kb: 'KB', of: 'of',
    size: 'Size:', merging: 'Merging video and audio…',
  },
  uk: {
    musicFiles: 'Музика', addMusic: 'Додати музику', notAudio: 'У цьому файлі немає звуку',
    openVideo: 'Відкрити відео', videos: 'Відео', allFiles: 'Усі файли', saveFrame: 'Зберегти кадр', saveVideo: 'Зберегти відео',
    mp4: 'Відео MP4', images: 'Картинки', addImages: 'Додати картинки', frame: 'кадр',
    overwrite: 'Не можна зберегти поверх вихідного файлу — вибери іншу назву', nothingLeft: 'Після вирізання нічого не залишилося',
    svg: 'SVG-картинки не підтримуються — потрібна PNG, JPG, GIF або WEBP', notImage: 'Це не картинка (підходять PNG, JPG, GIF, WEBP, BMP)',
    siteError: 'Сайт відповів помилкою {s}', tooBig: 'Картинка завелика',
    notImageLink: 'За посиланням не картинка. Натисни на картинку правою кнопкою → «Копіювати адресу зображення»',
    dlFail: 'Не вдалося завантажити відео за цим посиланням', connecting: 'Підключаюся…', mb: 'МБ', gb: 'ГБ', kb: 'КБ', of: 'з',
    size: 'Розмір:', merging: 'Склеюю відео і звук…',
  },
};
let lang = 'ru';
const tm = (k, v) => ((M[lang] || M.ru)[k] || M.ru[k] || k).replace(/\{(\w+)\}/g, (m, x) => (v && v[x] != null ? v[x] : m));

let win = null;
const procs = new Set();
let abortCtl = null;

function send(data) { if (win && !win.isDestroyed()) win.webContents.send('progress', data); }
function downloadsDir() {
  const d = path.join(app.getPath('downloads'), 'Cut');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 2; ; i++) { const q = path.join(dir, `${name} (${i})${ext}`); if (!fs.existsSync(q)) return q; }
}
function cleanName(s) { return (s || 'video').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120).trim() || 'video'; }
function lastLines(s, n = 3) { return s.trim().split(/\r?\n/).filter(Boolean).slice(-n).join('\n'); }

function killTree(p) {
  p.killedByUser = true;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], () => {});
  else p.kill('SIGKILL');
}

function track(p) { procs.add(p); p.on('close', () => procs.delete(p)); return p; }

function runFfmpeg(args, totalSec, kind) {
  return new Promise((resolve, reject) => {
    const p = track(spawn(ffmpegPath, args, { windowsHide: true }));
    let err = '';
    p.stderr.on('data', d => {
      const s = d.toString();
      err = (err + s).slice(-6000);
      const all = [...s.matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
      if (all.length && totalSec > 0) {
        const m = all[all.length - 1];
        const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
        send({ kind, p: Math.min(1, t / totalSec) });
      }
    });
    p.on('error', reject);
    p.on('close', code => {
      if (p.killedByUser) reject(new Error('CANCELED'));
      else if (code === 0) resolve();
      else reject(new Error(lastLines(err)));
    });
  });
}

function probe(file) {
  return new Promise(resolve => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true });
    let s = '';
    p.stderr.on('data', d => (s += d));
    p.on('error', () => resolve({ duration: 0, hasVideo: false, hasAudio: false }));
    p.on('close', () => {
      const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(s);
      const dm = /Stream #[^\n]*Video:[^\n]*?, (\d{2,5})x(\d{2,5})/.exec(s);
      const fm = /Stream #[^\n]*Video:[^\n]*?, ([\d.]+) fps/.exec(s) || /Stream #[^\n]*Video:[^\n]*?, ([\d.]+) tbr/.exec(s);
      let width = dm ? +dm[1] : 0, height = dm ? +dm[2] : 0;
      const rot = /rotation of (-?[\d.]+)/.exec(s);
      if (rot && Math.abs(Math.round(+rot[1])) % 180 === 90) [width, height] = [height, width];
      resolve({
        width, height, fps: fm ? +fm[1] : 0,
        duration: m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0,
        hasVideo: /Stream #[^\n]*Video:/.test(s) && !/Stream #[^\n]*Video: (mjpeg|png)[^\n]*attached pic/.test(s),
        hasAudio: /Stream #[^\n]*Audio:/.test(s),
      });
    });
  });
}

function atempoChain(r) {
  const out = [];
  while (r > 2) { out.push('atempo=2'); r /= 2; }
  while (r < 0.5) { out.push('atempo=0.5'); r /= 0.5; }
  out.push(`atempo=${r.toFixed(4)}`);
  return out;
}

function videoFilters(o) {
  const vf = [];
  const b = o.bright / 100, c = o.contrast / 100, s = o.sat / 100;
  if (b !== 1) vf.push(`colorchannelmixer=rr=${b}:gg=${b}:bb=${b}`);
  if (c !== 1 || s !== 1) vf.push(`eq=contrast=${c}:saturation=${s}`);
  return vf;
}

// ---------- скачивание ----------
async function downloadDirect(url) {
  abortCtl = new AbortController();
  const r = await fetch(url, { signal: abortCtl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } });
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  const urlPath = decodeURIComponent(new URL(r.url || url).pathname);
  const isMedia = r.ok && (ct.startsWith('video/') || ((ct.includes('octet-stream') || !ct) && MEDIA_EXT.test(urlPath)));
  if (!isMedia) { abortCtl.abort(); return null; }

  let name = path.basename(urlPath) || 'video';
  const cd = r.headers.get('content-disposition') || '';
  const cdm = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  if (cdm) name = decodeURIComponent(cdm[1]);
  name = cleanName(name);
  if (!MEDIA_EXT.test(name)) name += '.' + ((ct.split('/')[1] || 'mp4').split(';')[0].replace('quicktime', 'mov'));
  const out = uniquePath(path.join(downloadsDir(), name));

  const total = +r.headers.get('content-length') || 0;
  const ws = fs.createWriteStream(out);
  const reader = r.body.getReader();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!ws.write(value)) await new Promise(res => ws.once('drain', res));
      send({ kind: 'download', p: total ? got / total : -1, text: (got / 1048576).toFixed(1) + ' ' + tm('mb') + (total ? ' ' + tm('of') + ' ' + (total / 1048576).toFixed(1) + ' ' + tm('mb') : '') });
    }
    await new Promise(res => ws.end(res));
  } catch (e) {
    ws.destroy();
    fs.rmSync(out, { force: true });
    throw e;
  }
  return out;
}

function downloadYtdlp(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const dir = opts.dir || downloadsDir();
    const args = [
      '--no-playlist', '--newline', '--progress', '--no-simulate', '--encoding', 'utf-8', '--windows-filenames',
      '--print', 'after_move:filepath',
      '-f', opts.format || 'bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
      ...(opts.audioOnly ? [] : ['--merge-output-format', 'mp4']),
      '--ffmpeg-location', ffmpegPath,
      '--js-runtimes', `node:${process.execPath}`,
      '-o', path.join(dir, '%(title).90B [%(id)s].%(ext)s'),
      url,
    ];
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ELECTRON_RUN_AS_NODE: '1' };
    const p = track(spawn(ytdlpPath, args, { windowsHide: true, env }));
    let err = '', final = null, part = 0;
    const onData = d => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        const m = /\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+\w+))?/.exec(line);
        if (m) {
          const pr = +m[1] / 100;
          if (pr < 0.02 && part > 0.9) part = 0; // следующая дорожка (звук)
          part = pr;
          send({ kind: 'download', p: pr, text: m[2] ? tm('size') + ' ' + m[2].replace('MiB', ' ' + tm('mb')).replace('GiB', ' ' + tm('gb')).replace('KiB', ' ' + tm('kb')) : '' });
        } else if (/\[Merger\]/.test(line)) {
          send({ kind: 'download', p: -1, text: tm('merging') });
        } else if (line.trim() && !line.startsWith('[') && fs.existsSync(line.trim())) {
          final = line.trim();
        } else if (/ERROR/.test(line)) err += line + '\n';
      }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', d => { err = (err + d.toString('utf8')).slice(-4000); onData(d); });
    p.on('error', reject);
    p.on('close', code => {
      if (p.killedByUser) return reject(new Error('CANCELED'));
      if (code === 0 && final) return resolve(final);
      const e = lastLines(err, 2).replace(/^ERROR:\s*/gm, '');
      reject(new Error(e || tm('dlFail')));
    });
  });
}

// ---------- IPC ----------
function wrap(fn) {
  return async (e, ...a) => {
    try { return await fn(...a); }
    catch (err) {
      if (err && (err.message === 'CANCELED' || err.name === 'AbortError')) return { canceled: true };
      return { error: (err && err.message) || String(err) };
    }
  };
}

ipcMain.handle('open-dialog', wrap(async () => {
  const r = await dialog.showOpenDialog(win, {
    title: tm('openVideo'),
    properties: ['openFile'],
    filters: [{ name: tm('videos'), extensions: ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ts', 'ogv'] }, { name: tm('allFiles'), extensions: ['*'] }],
  });
  return r.canceled ? { canceled: true } : { path: r.filePaths[0] };
}));

ipcMain.handle('probe', wrap(probe));

ipcMain.handle('make-preview', wrap(async (file, opts = {}) => {
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  const info = await probe(file);
  const out = path.join(PREVIEW_DIR, Date.now() + '.mp4');
  const audio = opts.audio !== false;
  if (!audio && opts.copy) {
    // быстрый вариант: та же картинка без звука, без перекодирования
    try {
      await runFfmpeg(['-hide_banner', '-y', '-i', file, '-map', '0:v:0', '-an', '-c:v', 'copy', '-movflags', '+faststart', out], info.duration, 'preview');
      return { path: out };
    } catch (e) { if (e.message === 'CANCELED') throw e; }
  }
  await runFfmpeg(['-hide_banner', '-y', '-i', file, '-map', '0:v:0', ...(audio ? ['-map', '0:a:0?'] : ['-an']),
    '-vf', "scale=-2:'min(720,ih)':flags=fast_bilinear,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-g', '15',
    ...(audio ? ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '128k'] : []), '-movflags', '+faststart', out], info.duration, 'preview');
  return { path: out };
}));

ipcMain.handle('download', wrap(async url => {
  url = String(url).trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  new URL(url);
  send({ kind: 'download', p: -1, text: tm('connecting') });
  let out = null;
  try { out = await downloadDirect(url); }
  catch (e) { if (e.name === 'AbortError' && abortCtl && abortCtl.userCanceled) throw e; }
  if (!out) out = await downloadYtdlp(url);
  return { path: out };
}));

ipcMain.handle('pick-save', wrap(async (src, ext) => {
  const p = path.parse(src);
  const fromPreview = src.startsWith(PREVIEW_DIR);
  const dir = fromPreview ? app.getPath('videos') : p.dir;
  const r = await dialog.showSaveDialog(win, {
    title: ext === 'png' ? tm('saveFrame') : tm('saveVideo'),
    defaultPath: uniquePath(path.join(dir, `${p.name}_${ext === 'png' ? tm('frame') : 'cut'}.${ext}`)),
    filters: ext === 'png' ? [{ name: 'PNG', extensions: ['png'] }] : [{ name: tm('mp4'), extensions: ['mp4'] }],
  });
  return r.canceled ? { canceled: true } : { path: r.filePath };
}));

// ---------- сборка ffmpeg-команды: вырезанные участки + зум + картинки ----------
const even = v => Math.max(2, Math.round(v / 2) * 2);

function keepSegments(o) {
  let segs = [[o.start, o.end]];
  for (const c of [...(o.cuts || [])].sort((a, b) => a.a - b.a)) {
    const next = [];
    for (const [s, e] of segs) {
      if (c.b <= s || c.a >= e) { next.push([s, e]); continue; }
      if (c.a > s) next.push([s, c.a]);
      if (c.b < e) next.push([c.b, e]);
    }
    segs = next;
  }
  return segs.filter(([s, e]) => e - s > 0.04);
}

function buildJob(o, still) {
  const segs = still ? [[o.time, o.time + 0.5]] : keepSegments(o);
  if (!segs.length) throw new Error(tm('nothingLeft'));
  const inStart = segs[0][0], inEnd = segs[segs.length - 1][1], inDur = inEnd - inStart;
  const args = ['-hide_banner', '-y', '-ss', inStart.toFixed(3), '-t', inDur.toFixed(3), '-i', o.src];

  const ovs = (o.overlays || []).filter(v => v.b > inStart && v.a < inEnd && fs.existsSync(v.path));
  for (const v of ovs) {
    if (/\.gif$/i.test(v.path)) args.push('-ignore_loop', '0');
    else args.push('-loop', '1', '-framerate', '30');
    args.push('-t', (inDur + 1).toFixed(3), '-i', v.path);
  }
  const music = still ? [] : (o.music || []).filter(m => m.len > 0.05 && fs.existsSync(m.path));
  for (const m of music) args.push('-ss', Math.max(0, m.off).toFixed(3), '-t', m.len.toFixed(3), '-i', m.path);

  const W = even(o.W), H = even(o.H);
  const f = [];
  const base = [...videoFilters(o), `scale=${W}:${H}`, 'setsar=1'];
  const z = o.zoom || 1, px = o.px ?? 0.5, py = o.py ?? 0.5;
  if (z > 1.001) {
    const cw = even(W / z), ch = even(H / z);
    base.push(`crop=${cw}:${ch}:${Math.round((W - cw) * px)}:${Math.round((H - ch) * py)}`, `scale=${W}:${H}`);
  } else if (z < 0.999) {
    const sw = even(W * z), sh = even(H * z);
    base.push(`scale=${sw}:${sh}`, `pad=${W}:${H}:${Math.round((W - sw) * px)}:${Math.round((H - sh) * py)}:black`);
  }
  f.push(`[0:v]${base.join(',')}[b0]`);
  let cur = '[b0]';
  ovs.forEach((v, i) => {
    const a = Math.max(0, v.a - inStart).toFixed(3), b = (v.b - inStart).toFixed(3);
    const ow = even(W * v.w), oh = v.ar ? even(W * v.w / v.ar) : null;
    const rot = (((v.rot || 0) % 360) + 360) % 360;
    let ox = Math.round(v.x * W), oy = Math.round(v.y * H);
    if (rot > 0.01 && oh) {
      // поворот вокруг центра: рамка растёт, центр остаётся там же, где в превью
      const th = rot * Math.PI / 180;
      const bw = even(Math.abs(ow * Math.cos(th)) + Math.abs(oh * Math.sin(th)));
      const bh = even(Math.abs(ow * Math.sin(th)) + Math.abs(oh * Math.cos(th)));
      f.push(`[${i + 1}:v]scale=${ow}:${oh},format=rgba,rotate=${th.toFixed(6)}:c=none:ow=${bw}:oh=${bh}[im${i}]`);
      ox = Math.round(v.x * W + ow / 2 - bw / 2); oy = Math.round(v.y * H + oh / 2 - bh / 2);
    } else {
      f.push(`[${i + 1}:v]scale=${ow}:${oh || -2},format=rgba[im${i}]`);
    }
    f.push(`${cur}[im${i}]overlay=x=${ox}:y=${oy}:enable='between(t,${a},${b})':eof_action=pass[o${i}]`);
    cur = `[o${i}]`;
  });

  if (still) {
    f.push(`${cur}format=rgb24[vout]`);
    args.push('-filter_complex', f.join(';'), '-map', '[vout]', '-frames:v', '1', o.out);
    return { args, dur: 0 };
  }

  const hasA = o.hasAudio && o.volume > 0;
  const rel = segs.map(([s, e]) => [(s - inStart).toFixed(3), (e - inStart).toFixed(3)]);
  const n = rel.length;
  const vIn = n > 1 ? rel.map((_, i) => `[vs${i}]`) : [cur];
  // куски, где звук видео убран, — на исходном звуке, ещё до нарезки
  let aSrc = '[0:a]';
  const mutes = (o.mutes || []).filter(m => m.b > inStart && m.a < inEnd);
  if (hasA && mutes.length) {
    const en = mutes.map(m => `between(t,${Math.max(0, m.a - inStart).toFixed(3)},${(m.b - inStart).toFixed(3)})`).join('+');
    f.push(`[0:a]volume=0:enable='${en}'[am]`);
    aSrc = '[am]';
  }
  const aIn = n > 1 ? rel.map((_, i) => `[as${i}]`) : [aSrc];
  if (n > 1) {
    f.push(`${cur}split=${n}${vIn.join('')}`);
    if (hasA) f.push(`${aSrc}asplit=${n}${aIn.join('')}`);
  }
  let cat = '';
  rel.forEach(([s, e], i) => {
    f.push(`${vIn[i]}trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${i}]`);
    if (hasA) f.push(`${aIn[i]}atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${i}]`);
    cat += `[v${i}]` + (hasA ? `[a${i}]` : '');
  });
  f.push(`${cat}concat=n=${n}:v=1:a=${hasA ? 1 : 0}[vc]${hasA ? '[ac]' : ''}`);
  const outScale = o.outH && o.outH < H ? `scale=${even(W * o.outH / H)}:${even(o.outH)}:flags=lanczos,` : '';
  f.push(`[vc]${o.rate !== 1 ? `setpts=PTS/${o.rate},` : ''}${outScale}format=yuv420p[vout]`);
  const total = segs.reduce((t, [s, e]) => t + e - s, 0) / o.rate;
  const parts = [];
  if (hasA) {
    const af = [];
    if (o.rate !== 1) af.push(...atempoChain(o.rate));
    if (o.volume !== 1) af.push(`volume=${o.volume}`);
    if (music.length) af.push('aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
    f.push(`[ac]${af.length ? af.join(',') : 'anull'}[${music.length ? 'av' : 'aout'}]`);
    if (music.length) parts.push('[av]');
  }
  music.forEach((m, j) => {
    const k = 1 + ovs.length + j, fd = Math.min(1.5, m.len / 2).toFixed(2);
    const fl = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', `volume=${m.vol}`];
    if (m.fadeIn) fl.push(`afade=t=in:st=0:d=${fd}`);
    if (m.fadeOut) fl.push(`afade=t=out:st=${Math.max(0, m.len - fd).toFixed(3)}:d=${fd}`);
    const d = Math.round(m.delay * 1000);
    if (d > 0) fl.push(`adelay=${d}|${d}`);
    f.push(`[${k}:a]${fl.join(',')}[m${j}]`);
    parts.push(`[m${j}]`);
  });
  if (music.length) f.push(parts.length > 1 ? `${parts.join('')}amix=inputs=${parts.length}:duration=longest:normalize=0[aout]` : `${parts[0]}anull[aout]`);
  const haveAudio = hasA || music.length > 0;

  const hq = o.quality === 'high';
  args.push('-filter_complex', f.join(';'), '-map', '[vout]');
  if (haveAudio) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
  if (music.length) args.push('-t', total.toFixed(3));
  args.push('-c:v', 'libx264', '-preset', hq ? 'medium' : 'veryfast', '-crf', hq ? '18' : '23',
    '-movflags', '+faststart', o.out);
  return { args, dur: total };
}

ipcMain.handle('export', wrap(async o => {
  if (path.resolve(o.out).toLowerCase() === path.resolve(o.src).toLowerCase())
    throw new Error(tm('overwrite'));
  const { args, dur } = buildJob(o, false);
  try { await runFfmpeg(args, dur, 'export'); }
  catch (e) { fs.rmSync(o.out, { force: true }); throw e; }
  return { path: o.out };
}));

ipcMain.handle('snapshot', wrap(async o => {
  await runFfmpeg(buildJob(o, true).args, 0, 'snapshot');
  return { path: o.out };
}));

// ---------- библиотека картинок (хранится в профиле программы) ----------
const libDir = () => path.join(app.getPath('userData'), 'library');
const libIndex = () => path.join(libDir(), 'index.json');
function libLoad() { try { return JSON.parse(fs.readFileSync(libIndex(), 'utf8')); } catch { return []; } }
function libSave(items) { fs.mkdirSync(libDir(), { recursive: true }); fs.writeFileSync(libIndex(), JSON.stringify(items, null, 1)); }
function libView(items = libLoad()) {
  return items.filter(i => fs.existsSync(path.join(libDir(), i.file))).map(i => ({ ...i, path: path.join(libDir(), i.file) }));
}
function sniffImage(b) {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  return null;
}
function libAddBuffer(buf, name) {
  buf = Buffer.from(buf);
  const ext = sniffImage(buf);
  if (!ext) {
    if (/<svg/i.test(buf.toString('utf8', 0, 2000))) throw new Error(tm('svg'));
    throw new Error(tm('notImage'));
  }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  fs.mkdirSync(libDir(), { recursive: true });
  fs.writeFileSync(path.join(libDir(), `${id}.${ext}`), buf);
  const items = libLoad();
  items.unshift({ id, file: `${id}.${ext}`, name: cleanName(name || 'image').replace(/\.\w+$/, ''), added: Date.now() });
  libSave(items);
  return id;
}
async function fetchBuf(url) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36', Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' } });
  if (!r.ok) throw new Error(tm('siteError', { s: r.status }));
  const len = +r.headers.get('content-length') || 0;
  if (len > 40e6) throw new Error(tm('tooBig'));
  return { buf: Buffer.from(await r.arrayBuffer()), type: (r.headers.get('content-type') || '').toLowerCase(), finalUrl: r.url || url };
}
async function libAddUrl(url) {
  url = String(url).trim();
  if (/^data:image\//i.test(url)) return libAddBuffer(Buffer.from(url.split(',')[1] || '', 'base64'), 'картинка');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const u = new URL(url);
  // ссылки из Google/Яндекс картинок: настоящий адрес лежит в параметре
  const inner = u.searchParams.get('imgurl') || u.searchParams.get('img_url') || u.searchParams.get('mediaurl');
  if (inner) url = inner;
  let { buf, type, finalUrl } = await fetchBuf(url);
  if (!sniffImage(buf) && type.includes('html')) {
    const html = buf.toString('utf8');
    const m = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)(?::src)?["'][^>]*content=["']([^"']+)["']/i.exec(html)
      || /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
    if (!m) throw new Error(tm('notImageLink'));
    const img = new URL(m[1].replace(/&amp;/g, '&'), finalUrl).href;
    ({ buf } = await fetchBuf(img));
  }
  const name = decodeURIComponent(path.basename(new URL(finalUrl).pathname)) || 'image';
  return libAddBuffer(buf, name);
}

ipcMain.handle('lib-list', wrap(async () => libView()));
ipcMain.handle('lib-add-url', wrap(async url => { await libAddUrl(url); return libView(); }));
ipcMain.handle('lib-add-bytes', wrap(async (bytes, name) => { libAddBuffer(bytes, name); return libView(); }));
ipcMain.handle('lib-add-paths', wrap(async paths => {
  const errors = [];
  for (const p of paths) {
    try { libAddBuffer(fs.readFileSync(p), path.basename(p)); } catch (e) { errors.push(path.basename(p) + ': ' + e.message); }
  }
  return { items: libView(), errors };
}));
ipcMain.handle('lib-pick', wrap(async () => {
  const r = await dialog.showOpenDialog(win, {
    title: tm('addImages'), properties: ['openFile', 'multiSelections'],
    filters: [{ name: tm('images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
  });
  return r.canceled ? { canceled: true } : { paths: r.filePaths };
}));
// ---------- моя музыка (хранится в профиле программы) ----------
const musDir = () => path.join(app.getPath('userData'), 'music');
const musIndex = () => path.join(musDir(), 'index.json');
const AUDIO_OK = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;
function musView() {
  return readJSON(musIndex(), []).filter(i => fs.existsSync(path.join(musDir(), i.file))).map(i => ({ ...i, path: path.join(musDir(), i.file) }));
}
async function musAddFile(src, name) {
  const info = await probe(src);
  if (!info.hasAudio) throw new Error(tm('notAudio'));
  fs.mkdirSync(musDir(), { recursive: true });
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  let file;
  if (AUDIO_OK.test(src) && !info.hasVideo) {
    file = id + path.extname(src).toLowerCase();
    fs.copyFileSync(src, path.join(musDir(), file));
  } else {
    file = id + '.m4a';
    await runFfmpeg(['-hide_banner', '-y', '-i', src, '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k', path.join(musDir(), file)], info.duration, 'download');
  }
  const items = readJSON(musIndex(), []);
  items.unshift({ id, file, name: cleanName(name || 'music').replace(/\.\w{2,4}$/, ''), dur: info.duration, added: Date.now() });
  writeJSON(musIndex(), items);
}
ipcMain.handle('music-list', wrap(async () => musView()));
ipcMain.handle('music-pick', wrap(async () => {
  const r = await dialog.showOpenDialog(win, {
    title: tm('addMusic'), properties: ['openFile', 'multiSelections'],
    filters: [{ name: tm('musicFiles'), extensions: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac', 'wma', 'mp4', 'webm', 'mkv', 'mov'] }, { name: tm('allFiles'), extensions: ['*'] }],
  });
  return r.canceled ? { canceled: true } : { paths: r.filePaths };
}));
ipcMain.handle('music-add-paths', wrap(async paths => {
  const errors = [];
  for (const p of paths) {
    try { await musAddFile(p, path.basename(p)); }
    catch (e) { if (e.message === 'CANCELED') throw e; errors.push(path.basename(p) + ': ' + e.message); }
  }
  return { items: musView(), errors };
}));
ipcMain.handle('music-add-url', wrap(async url => {
  url = String(url).trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  new URL(url);
  const tmp = path.join(os.tmpdir(), 'cut-music-dl', Date.now().toString(36));
  fs.mkdirSync(tmp, { recursive: true });
  send({ kind: 'download', p: -1, text: tm('connecting') });
  try {
    const file = await downloadYtdlp(url, { dir: tmp, format: 'bestaudio[ext=m4a]/bestaudio/best', audioOnly: true });
    await musAddFile(file, path.basename(file).replace(/ \[[^\]]+\](?=\.\w+$)/, ''));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return musView();
}));
ipcMain.handle('music-remove', wrap(async id => {
  const items = readJSON(musIndex(), []);
  const it = items.find(i => i.id === id);
  if (it) fs.rmSync(path.join(musDir(), it.file), { force: true });
  writeJSON(musIndex(), items.filter(i => i.id !== id));
  return musView();
}));

ipcMain.handle('lib-remove', wrap(async id => {
  const items = libLoad();
  const it = items.find(i => i.id === id);
  if (it) fs.rmSync(path.join(libDir(), it.file), { force: true });
  libSave(items.filter(i => i.id !== id));
  return libView();
}));

ipcMain.handle('cancel', () => {
  if (abortCtl) { abortCtl.userCanceled = true; abortCtl.abort(); }
  for (const p of procs) killTree(p);
  return true;
});

ipcMain.handle('show-in-folder', (e, p) => { shell.showItemInFolder(p); return true; });
// ---------- проекты: правки каждого видео сохраняются сами ----------
const crypto = require('crypto');
const projDir = () => path.join(app.getPath('userData'), 'projects');
const projKey = src => crypto.createHash('sha1').update(path.resolve(src).toLowerCase()).digest('hex').slice(0, 16);
const recentFile = () => path.join(projDir(), 'recent.json');
function readJSON(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function writeJSON(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v));
  fs.renameSync(tmp, f);
}
const thumbBusy = new Set();
function projSave(st) {
  if (!st || typeof st.src !== 'string' || !fs.existsSync(st.src)) return;
  st.savedAt = Date.now();
  const key = projKey(st.src);
  writeJSON(path.join(projDir(), key + '.json'), st);
  const rec = readJSON(recentFile(), []).filter(r => r.key !== key);
  rec.unshift({ key, src: st.src, name: path.basename(st.src), savedAt: st.savedAt, dur: st.dur });
  writeJSON(recentFile(), rec.slice(0, 12));
  const thumb = path.join(projDir(), key + '.jpg');
  if (!fs.existsSync(thumb) && !thumbBusy.has(key)) {
    thumbBusy.add(key);
    const at = Math.max(0, Math.min((st.dur || 0) * 0.2, 3));
    const pr = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at.toFixed(2), '-i', st.src, '-frames:v', '1', '-vf', 'scale=240:-2', thumb], { windowsHide: true });
    pr.on('close', () => thumbBusy.delete(key));
    pr.on('error', () => thumbBusy.delete(key));
  }
}
ipcMain.handle('proj-save', wrap(async st => { projSave(st); return true; }));
ipcMain.on('proj-save-sync', (e, st) => { try { projSave(st); } catch {} e.returnValue = true; });
ipcMain.handle('proj-load', wrap(async src => {
  const st = readJSON(path.join(projDir(), projKey(src) + '.json'), null);
  if (!st) return null;
  st.overlays = (st.overlays || []).filter(o => o.kind === 'text' || (o.path && fs.existsSync(o.path)));
  st.audios = (st.audios || []).filter(m => m.path && fs.existsSync(m.path));
  return st;
}));
ipcMain.handle('proj-recent', wrap(async () => readJSON(recentFile(), [])
  .filter(r => fs.existsSync(r.src))
  .map(r => { const th = path.join(projDir(), r.key + '.jpg'); return { ...r, thumb: fs.existsSync(th) ? th : null }; })));
ipcMain.handle('proj-forget', wrap(async src => {
  const key = projKey(src);
  for (const ext of ['.json', '.jpg']) fs.rmSync(path.join(projDir(), key + ext), { force: true });
  writeJSON(recentFile(), readJSON(recentFile(), []).filter(r => r.key !== key));
  return true;
}));

// ---------- автообновление ----------
// Программа сама проверяет релизы на GitHub, тихо качает новую версию и предлагает перезапуститься.
let updateState = null;
function sendUpdate(data) {
  updateState = data;
  if (win && !win.isDestroyed()) win.webContents.send('update', data);
}
let updateReady = null;
function setupUpdates() {
  if (!app.isPackaged || process.env.CUT_SELFTEST) return;
  // журнал обновлений: %APPDATA%\Cut\logs\updater.log — пригодится, если что-то пойдёт не так
  const logFile = path.join(app.getPath('userData'), 'logs', 'updater.log');
  const write = (lvl, a) => {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) fs.rmSync(logFile);
      fs.appendFileSync(logFile, `${new Date().toISOString()} [${lvl}] ${a.map(x => (x && x.stack) || String(x)).join(' ')}\n`);
    } catch {}
  };
  autoUpdater.logger = { info: (...a) => write('info', a), warn: (...a) => write('warn', a), error: (...a) => write('error', a), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let pending = null;
  autoUpdater.on('update-available', i => { pending = i.version; sendUpdate({ state: 'downloading', version: i.version, p: 0 }); });
  autoUpdater.on('download-progress', pr => sendUpdate({ state: 'downloading', version: pending, p: (pr.percent || 0) / 100, bps: pr.bytesPerSecond || 0 }));
  autoUpdater.on('update-downloaded', i => { updateReady = i.version; sendUpdate({ state: 'ready', version: i.version }); });
  autoUpdater.on('error', e => { write('error', [e]); if (updateState && updateState.state === 'downloading') sendUpdate(null); });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 4000);
  setInterval(check, 2 * 60 * 60 * 1000);
  updateYtdlp();
}
// встроенный yt-dlp обновляется раз в сутки, иначе со временем перестаёт качать с YouTube
function updateYtdlp() {
  const stamp = path.join(app.getPath('userData'), 'ytdlp-check.json');
  const last = readJSON(stamp, { t: 0 }).t;
  if (Date.now() - last < 24 * 3600 * 1000 || !fs.existsSync(ytdlpPath)) return;
  try { writeJSON(stamp, { t: Date.now() }); } catch {}
  const pr = spawn(ytdlpPath, ['-U'], { windowsHide: true });
  pr.on('error', () => {});
}
ipcMain.handle('update-state', () => (updateReady ? { state: 'ready', version: updateReady } : updateState));
ipcMain.handle('update-install', () => { setImmediate(() => autoUpdater.quitAndInstall(false, true)); return true; });
ipcMain.handle('app-version', () => app.getVersion());

const waveCache = new Map();
ipcMain.handle('waveform', wrap(async (file, buckets = 3000) => {
  const key = file + '|' + buckets;
  if (waveCache.has(key)) return waveCache.get(key);
  const info = await probe(file);
  if (!info.hasAudio) return { peaks: [], dur: info.duration };
  const peaks = await new Promise((resolve, reject) => {
    const pr = track(spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '2000', '-f', 's16le', '-'], { windowsHide: true }));
    const chunks = []; let total = 0;
    pr.stdout.on('data', d => { chunks.push(d); total += d.length; });
    pr.on('error', reject);
    pr.on('close', () => {
      const buf = Buffer.concat(chunks, total), n = Math.floor(buf.length / 2);
      const out = new Array(buckets).fill(0), per = Math.max(1, n / buckets);
      for (let i = 0; i < n; i++) {
        const v = Math.abs(buf.readInt16LE(i * 2)), b = Math.min(buckets - 1, Math.floor(i / per));
        if (v > out[b]) out[b] = v;
      }
      resolve(out.map(v => Math.round(v / 32.768) / 1000));
    });
  });
  const r = { peaks, dur: info.duration };
  waveCache.set(key, r);
  return r;
}));

ipcMain.handle('text-save', wrap(async bytes => {
  const buf = Buffer.from(bytes);
  if (sniffImage(buf) !== 'png') throw new Error('bad text image');
  fs.mkdirSync(TEXT_DIR, { recursive: true });
  const p = path.join(TEXT_DIR, Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + '.png');
  fs.writeFileSync(p, buf);
  return { path: p };
}));
ipcMain.handle('set-lang', (e, l) => { if (M[l]) lang = l; return true; });
ipcMain.handle('set-theme', (e, bg, fg) => {
  if (!win || !/^#[0-9a-f]{3,8}$/i.test(bg) || !/^#[0-9a-f]{3,8}$/i.test(fg)) return false;
  win.setBackgroundColor(bg);
  try { win.setTitleBarOverlay({ color: bg, symbolColor: fg, height: 44 }); } catch {}
  return true;
});

// ---------- окно ----------
function argFile(argv) {
  return argv.slice(1).find(a => !a.startsWith('-') && MEDIA_EXT.test(a) && fs.existsSync(a));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0d0f13', title: 'Cut', show: false,
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#15181e', symbolColor: '#c3c7d1', height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.setMenu(null);
  // На некоторых ПК 'ready-to-show' не приходит вовсе, и окно оставалось невидимым.
  // Поэтому показываем окно по первому из событий: ready-to-show, загрузка страницы или таймер.
  let shown = false;
  const reveal = () => { if (!shown && win && !win.isDestroyed()) { shown = true; win.show(); win.focus(); } };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 120));
  setTimeout(reveal, 3000);
  win.webContents.on('did-finish-load', () => {
    const f = argFile(process.argv);
    if (f) win.webContents.send('open-path', f);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile('index.html');
  if (process.env.CUT_SELFTEST && !process.env.CUT_WINCHECK) selfTest(process.env.CUT_SELFTEST);
  if (process.env.CUT_WINCHECK) {
    const t0 = Date.now();
    win.once('ready-to-show', () => console.log('[wincheck] ready-to-show after', Date.now() - t0, 'ms'));
    win.webContents.once('did-finish-load', () => console.log('[wincheck] did-finish-load after', Date.now() - t0, 'ms'));
    win.webContents.on('render-process-gone', (e, d) => console.log('[wincheck] renderer gone', JSON.stringify(d)));
    app.on('child-process-gone', (e, d) => console.log('[wincheck] child gone', JSON.stringify(d)));
    setTimeout(() => { console.log('[wincheck] visible=' + win.isVisible(), 'bounds=' + JSON.stringify(win.getBounds())); app.quit(); }, 8000);
  }
}

// самопроверка для разработки: CUT_SELFTEST=<папка с test.mp4>
function selfTest(dir) {
  const wc = win.webContents;
  const shot = async name => fs.writeFileSync(path.join(dir, name), (await win.capturePage()).toPNG());
  const js = c => wc.executeJavaScript(c, true);
  const log = m => console.log('[selftest]', m);
  wc.on('console-message', (e, l, m) => console.log('[renderer]', m));
  wc.on('render-process-gone', (e, d) => console.log('[gone]', JSON.stringify(d)));
  wc.once('did-finish-load', async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    log('loaded'); await wait(800); await shot('01-empty.png'); log('shot1');
    wc.send('open-path', process.env.CUT_SELFTEST_FILE || path.join(dir, 'test.mp4'));
    await wait(+(process.env.CUT_SELFTEST_WAIT || 4000)); log('opened? ' + await js('S.src+" dur="+S.dur+" busy="+S.busy+" toast="+document.querySelector("#toast").textContent'));
    // 1с..9с, вырезаем 3..5с → 6с, скорость 1.5 → 4с; зум 150%; картинка с 2 по 7с
    const lib = await js(`api.libAddPaths([${JSON.stringify(path.join(__dirname, 'icon.png'))}]).then(r=>{LIB=r.items;renderLib();return r.items.length})`);
    log('lib items: ' + lib);
    await js(`S.start=1;S.end=9;S.rate=1.5;S.bright=115;syncControls();applyPreview();renderTL();
      seek(3);addCut();eraseRange();setZoom(1.5);S.px=0.3;applyZoom();
      seek(2);placeOverlay(LIB[0]);`);
    await wait(1500);
    await js(`const o=S.overlays[0];o.b=7;o.x=0.62;o.y=0.08;renderOverlays();renderTL();seek(2.5);`);
    await js(`(async()=>{document.querySelector('#txtIn').value='Привет, Cut! ✂\\nвторая строка';TXT.style='box';TXT.color='#ffd60a';TXT.font='Impact';await addText();
      const o=S.overlays[1];o.a=1;o.b=8;o.y=0.62;renderOverlays();renderTL();})()`);
    await wait(800);
    log('text ' + await js(`JSON.stringify(S.overlays[1] && {k:S.overlays[1].kind,w:S.overlays[1].w.toFixed(3),ar:S.overlays[1].ar.toFixed(2),name:S.overlays[1].name})`));
    log('state ' + await js(`JSON.stringify({cuts:S.cuts,zoom:S.zoom,ov:S.overlays.map(o=>[o.a,o.b,o.x,o.y,o.w])})`));
    // --- настоящая мышь: уголок, перетаскивание, край дорожки, Shift-выделение, Delete, Ctrl+Z ---
    const mouse = async (x0, y0, x1, y1, mods = []) => {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x0), y: Math.round(y0), modifiers: mods });
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x0), y: Math.round(y0), button: 'left', clickCount: 1, modifiers: mods });
      for (let i = 1; i <= 10; i++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x0 + (x1 - x0) * i / 10), y: Math.round(y0 + (y1 - y0) * i / 10), button: 'left', modifiers: mods }); await wait(25); }
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x1), y: Math.round(y1), button: 'left', clickCount: 1, modifiers: mods });
      await wait(250);
    };
    const key = async (k, mods = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: mods }); wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: mods }); await wait(250); };
    const ctr = sel => js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    await js(`seek(2.5);selectOverlay(S.overlays[0].id);updateOvVisibility()`); await wait(300);
    let w0 = await js('S.overlays[0].w'); let [hx, hy] = await ctr('#selbox .h.se');
    await mouse(hx, hy, hx - 90, hy - 50);
    log(`mouse resize: w ${w0.toFixed(3)} -> ${(await js('S.overlays[0].w')).toFixed(3)}`);
    let x0 = await js('S.overlays[0].x'); [hx, hy] = await ctr('#selbox');
    await mouse(hx, hy, hx - 120, hy + 40);
    log(`mouse move: x ${x0.toFixed(3)} -> ${(await js('S.overlays[0].x')).toFixed(3)}`);
    const b0 = await js('S.overlays[0].b'); [hx, hy] = await ctr('#lane .trow:first-child .le.b');
    await mouse(hx, hy, hx - 60, hy);
    log(`lane edge: b ${b0.toFixed(2)} -> ${(await js('S.overlays[0].b')).toFixed(2)}`);
    const tr = await js(`(()=>{const r=document.querySelector('#track').getBoundingClientRect();return [r.x,r.y+r.height/2,r.width]})()`);
    await mouse(tr[0] + tr[2] * 0.72, tr[1], tr[0] + tr[2] * 0.84, tr[1], ['shift']);
    log('shift-drag range: ' + await js('JSON.stringify(S.range && [S.range.a.toFixed(2),S.range.b.toFixed(2)])'));
    await shot('07-range.png');
    await key('Delete');
    log('after Delete: cuts=' + await js('S.cuts.length') + ' tlDur=' + (await js('tlDur()')).toFixed(2));
    await shot('08-erased.png');
    await key('Z', ['control']);
    log('after Ctrl+Z: cuts=' + await js('S.cuts.length') + ' tlDur=' + (await js('tlDur()')).toFixed(2));
    await js(`seek(2.5);selectOverlay(S.overlays[0].id)`); await wait(300);
    const ar0 = await js('S.overlays[0].ar'); [hx, hy] = await ctr('#selbox .h.e');
    await mouse(hx, hy, hx + 90, hy);
    log(`edge stretch image: ar ${ar0.toFixed(2)} -> ${(await js('S.overlays[0].ar')).toFixed(2)}`);
    await js(`selectOverlay(S.overlays[1].id)`); await wait(300);
    const tar0 = await js('S.overlays[1].ar'); [hx, hy] = await ctr('#selbox .h.s');
    await mouse(hx, hy, hx, hy + 45);
    log(`edge stretch text: ar ${tar0.toFixed(2)} -> ${(await js('S.overlays[1].ar')).toFixed(2)}, sty=${(await js('S.overlays[1].sty||1')).toFixed(2)}`);
    // --- поворот мышью и размер повёрнутой картинки ---
    await js(`seek(2.5);S.overlays[0].y=0.3;renderOverlays();selectOverlay(S.overlays[0].id)`); await wait(300);
    {
      const [rx, ry] = await ctr('#selbox .h.rot'), [bx, by] = await ctr('#selbox');
      await mouse(rx, ry, bx + (by - ry), by);
      log('rotate: ' + await js('S.overlays[0].rot') + '°');
      const w0 = await js('S.overlays[0].w'), [hx2, hy2] = await ctr('#selbox .h.se'), [cx2, cy2] = await ctr('#selbox');
      const anc0 = await ctr('#selbox .h.nw');
      await mouse(hx2, hy2, hx2 + (cx2 - hx2) * 0.4, hy2 + (cy2 - hy2) * 0.4);
      const anc1 = await ctr('#selbox .h.nw');
      log(`rotated resize: w ${w0.toFixed(3)} -> ${(await js('S.overlays[0].w')).toFixed(3)}, fixed corner moved ${Math.hypot(anc1[0] - anc0[0], anc1[1] - anc0[1]).toFixed(1)}px`);
    }
    // --- высота таймлайна ---
    {
      const h0 = await js(`document.querySelector('.tl').getBoundingClientRect().height`), [tx, ty] = await ctr('#tlResize');
      await mouse(tx, ty, tx, ty - 140);
      log(`timeline height: ${Math.round(h0)} -> ${Math.round(await js(`document.querySelector('.tl').getBoundingClientRect().height`))}`);
    }
    // --- звук видео: выделить кусок и убрать звук ---
    {
      log('wave peaks: ' + await js('WAVE && WAVE.peaks.length'));
      const ar = await js(`(()=>{const r=document.querySelector('#atrack').getBoundingClientRect();return [r.x,r.y+r.height/2,r.width]})()`);
      await mouse(ar[0] + ar[2] * 0.30, ar[1], ar[0] + ar[2] * 0.45, ar[1]);
      log('audio range: ' + await js('JSON.stringify(S.arange && [+S.arange.a.toFixed(2), +S.arange.b.toFixed(2)])'));
      await key('Delete');
      log('mutes after Delete: ' + await js('JSON.stringify(S.mutes.map(m=>[+m.a.toFixed(2),+m.b.toFixed(2)]))'));
      await wait(400); await shot('12-audio-track.png');
    }
    // --- во весь экран ---
    await js('toggleFullscreen()'); await wait(1500);
    log('fullscreen: ' + await js('!!document.fullscreenElement') + ' window=' + win.isFullScreen());
    await shot('11-fullscreen.png');
    await js('document.exitFullscreen()'); await wait(1200);
    log('fullscreen after exit: ' + await js('!!document.fullscreenElement'));
    // --- таймкод, зум таймлайна, скрытие дорожки, окно экспорта, подсказка ---
    log('timecode: fps=' + await js('S.fps') + ' now=' + await js(`document.querySelector('#tCur').textContent`) + ' / ' + await js(`document.querySelector('#tDur').textContent`));
    {
      const tr = await js(`(()=>{const r=document.querySelector('#track').getBoundingClientRect();return [r.x+r.width*0.4,r.y+r.height/2]})()`);
      for (let i = 0; i < 4; i++) { wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(tr[0]), y: Math.round(tr[1]), deltaX: 0, deltaY: 120, wheelTicksY: 1, canScroll: true, modifiers: ['control'] }); await wait(120); }
      await wait(500);
      log('timeline zoom: TLZ=' + (await js('TLZ')).toFixed(2) + ' scrollLeft=' + await js('Math.round(tlBody.scrollLeft)') + ' trackWidth=' + await js(`Math.round(document.querySelector('#track').getBoundingClientRect().width)`));
      await shot('13-zoomed.png');
      await js('setTLZ(1)'); await wait(400);
    }
    {
      const [gx, gy] = await ctr('#lane [data-tog]');
      await mouse(gx, gy, gx, gy);
      log('hide track: hidden=' + await js('!!S.overlays[0].hidden') + ' exportOverlays=' + await js('exportOpts("x").then(o=>o.overlays.length)'));
      await mouse(gx, gy, gx, gy);
      log('show track again: hidden=' + await js('!!S.overlays[0].hidden'));
    }
    await js(`handleUpdate({state:'downloading',version:'9.9.9',p:0.45})`); await wait(500); await shot('16-update-progress.png');
    log('update progress: ' + await js(`document.querySelector('#updInfo').textContent`));
    await js(`handleUpdate({state:'ready',version:'9.9.9'})`); await wait(300);
    log('update ready: ' + await js(`document.querySelector('#updInfo').textContent + ' btn=' + document.querySelector('#btnUpdate').classList.contains('show')`));
    await js(`document.querySelector('#updInfo').classList.remove('show','ready');document.querySelector('#btnUpdate').classList.remove('show');document.querySelector('#toast').classList.remove('show','act')`);
    await js('openExport()'); await wait(500); await shot('14-export.png');
    log('export dialog: ' + await js(`[...document.querySelectorAll('#xRes button')].map(b=>b.textContent).join(' | ')`));
    await js(`document.querySelector('#xCancel').click()`);
    {
      const [ex, ey] = await ctr('#btnExport');
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(ex), y: Math.round(ey) }); await wait(900);
      log('tooltip: ' + await js(`document.querySelector('.tip.show') ? document.querySelector('.tip').textContent : 'none'`));
      await shot('15-tooltip.png');
      wc.sendInputEvent({ type: 'mouseMove', x: 5, y: 300 }); await wait(200);
    }
    // --- музыка ---
    log('music lib: ' + await js(`api.musicAddPaths([${JSON.stringify(path.join(dir, 'music.mp3'))}]).then(r=>{MUS=r.items;renderMusic();return r.items.length+' dur='+(r.items[0]&&r.items[0].dur)+' err='+JSON.stringify(r.errors||r.error)})`));
    await js(`seek(1.5);placeMusic(MUS[0])`); await wait(400);
    log('music on video: ' + await js('JSON.stringify(S.audios.map(m=>[+m.a.toFixed(2),+m.b.toFixed(2),m.off,m.fadeOut]))'));
    const off0 = await js('S.audios[0].off'); [hx, hy] = await ctr('#lane .trow:last-child .le.a');
    await mouse(hx, hy, hx + 50, hy);
    log(`music left edge: off ${off0} -> ${(await js('S.audios[0].off')).toFixed(2)}, a=${(await js('S.audios[0].a')).toFixed(2)}`);
    await js(`switchTab('music')`); await wait(400); await shot('10-music.png'); await js(`switchTab('edit')`);
    await js(`seek(2.5);selectOverlay(S.overlays[0].id)`);
    await wait(1500); await shot('02-editor.png'); log('shot2');
    await js(`switchTab('lib')`); await wait(500); await shot('03-library.png');
    await js(`selectOverlay(S.overlays[1].id);updateOvVisibility();switchTab('text')`); await wait(600); await shot('06-text.png');
    await js(`switchTab('edit');setLang('en');applyTheme('light')`); await wait(900); await shot('04-en-light.png');
    log('en error: ' + JSON.stringify(await js(`exportOpts(S.src).then(api.exportVideo)`)));
    await js(`setLang('uk');applyTheme('purple');switchTab('lib');document.querySelector('#prefs').classList.add('show')`);
    await wait(900); await shot('05-uk-purple.png');
    await js(`document.querySelector('#prefs').classList.remove('show');switchTab('edit');setLang('ru');applyTheme('dark')`);
    const out = path.join(dir, 'out.mp4');
    const r = await js(`exportOpts(${JSON.stringify(out)}).then(api.exportVideo)`);
    const snap = await js(`exportOpts(${JSON.stringify(path.join(dir, 'snap.png'))}).then(o=>api.snapshot({...o,time:6.5}))`);
    const outM = path.join(dir, 'out-music.mp4');
    const rM = await js(`exportOpts(${JSON.stringify(outM)}).then(o=>{o.volume=0;return api.exportVideo(o)})`);
    const outMute = path.join(dir, 'out-muted.mp4');
    const rMute = await js(`exportOpts(${JSON.stringify(outMute)}).then(o=>{o.music=[];o.mutes=[{a:0,b:99}];return api.exportVideo(o)})`);
    const out480 = path.join(dir, 'out-480.mp4');
    const r480 = await js(`exportOpts(${JSON.stringify(out480)}).then(o=>{o.outH=480;return api.exportVideo(o)})`);
    const meanVol = f => new Promise(res => { const pr = spawn(ffmpegPath, ['-hide_banner', '-i', f, '-vn', '-af', 'volumedetect', '-f', 'null', '-']); let e = ''; pr.stderr.on('data', d => (e += d)); pr.on('close', () => { const m = /mean_volume: (-?[\d.]+) dB/.exec(e); res(m ? +m[1] : null); }); });
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ export: r, snap, probe: await probe(out), musicOnly: { r: rM, probe: await probe(outM), meanDb: await meanVol(outM) }, withVideoSoundDb: await meanVol(out), mutedAll: { r: rMute, meanDb: await meanVol(outMute) }, out480: { r: r480, probe: await probe(out480) } }, null, 2));
    await js('autosave(true)'); await wait(800);
    const st = 'JSON.stringify({cuts:S.cuts.length,ov:S.overlays.length,au:S.audios.length,zoom:S.zoom,start:+S.start.toFixed(2),ar:S.overlays.map(o=>+o.ar.toFixed(2))})';
    const before = await js(st);
    wc.send('open-path', process.env.CUT_SELFTEST_FILE || path.join(dir, 'test.mp4'));
    await wait(5000);
    log('restore before=' + before + ' after=' + await js(st) + ' toast=' + await js('document.querySelector("#toast").textContent'));
    await wait(1500);
    log('recent: ' + await js('api.projRecent().then(r=>r.length+" thumb="+!!(r[0]&&r[0].thumb))'));
    await js(`document.body.classList.remove('has-video');loadRecent()`); await wait(700); await shot('09-home.png');
    for (const u of (process.env.CUT_SELFTEST_IMGURLS || '').split(' ').filter(Boolean)) {
      const r2 = await js(`api.libAddUrl(${JSON.stringify(u)}).then(r=>Array.isArray(r)?'ok '+r.length:JSON.stringify(r))`);
      log('img ' + u + ' -> ' + r2);
    }
    if (process.env.CUT_SELFTEST_URL) {
      const d = await js(`api.download(${JSON.stringify(process.env.CUT_SELFTEST_URL)})`);
      fs.appendFileSync(path.join(dir, 'result.json'), '\n' + JSON.stringify({ download: d }));
    }
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    const f = argFile(argv);
    if (f) win.webContents.send('open-path', f);
  });
  // тот же идентификатор, что у ярлыков установщика: Windows связывает окно с ярлыком в «Пуске» и на панели задач
  if (process.platform === 'win32') app.setAppUserModelId('app.cut.editor');
  app.whenReady().then(() => { registerMedia(); createWindow(); setupUpdates(); });
  app.on('window-all-closed', () => {
    for (const p of procs) killTree(p);
    try { fs.rmSync(PREVIEW_DIR, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(TEXT_DIR, { recursive: true, force: true }); } catch {}
    app.quit();
  });
}
