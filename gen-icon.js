// Генерирует icon.png и icon.ico (градиентный квадрат с белым треугольником)
const fs = require('fs');
const zlib = require('zlib');

const N = 256, SS = 4;
const px = Buffer.alloc(N * N * 4);
const c1 = [124, 92, 255], c2 = [255, 92, 154];
const R = 58;

function inRound(x, y) {
  const m = 8, a = m, b = N - m;
  if (x < a || x > b || y < a || y > b) return false;
  const cx = Math.min(Math.max(x, a + R), b - R), cy = Math.min(Math.max(y, a + R), b - R);
  return (x - cx) ** 2 + (y - cy) ** 2 <= R * R;
}
function inTri(x, y) {
  const A = [102, 80], B = [102, 176], C = [184, 128];
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const P = [x, y];
  const d1 = s(P, A, B), d2 = s(P, B, C), d3 = s(P, C, A);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  let cov = 0, white = 0;
  for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
    const X = x + (sx + .5) / SS, Y = y + (sy + .5) / SS;
    if (inRound(X, Y)) { cov++; if (inTri(X, Y)) white++; }
  }
  const tot = SS * SS, t = (x + y) / (2 * N);
  const g = c1.map((v, i) => v + (c2[i] - v) * t);
  const w = cov ? white / cov : 0;
  const i = (y * N + x) * 4;
  px[i] = g[0] + (255 - g[0]) * w; px[i + 1] = g[1] + (255 - g[1]) * w; px[i + 2] = g[2] + (255 - g[2]) * w;
  px[i + 3] = 255 * cov / tot;
}

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) { raw[y * (N * 4 + 1)] = 0; px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
fs.writeFileSync('icon.png', png);

const head = Buffer.alloc(22);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
head[6] = 0; head[7] = 0; head[8] = 0; head[9] = 0;
head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
fs.writeFileSync('icon.ico', Buffer.concat([head, png]));
console.log('icon ok');
