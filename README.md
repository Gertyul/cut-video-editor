<div align="center">

<img src="icon.png" width="96" alt="Cut">

# Cut

**A simple, good-looking video editor for Windows**

**English** · [Українська](README.uk.md) · [Русский](README.ru.md)

[⬇ Download for Windows](https://github.com/Gertyul/cut-video-editor/releases/latest)

</div>

## Features

- **Open a video** from your computer or from a link — YouTube, TikTok and hundreds of other sites
- **Trim** the start and end, **cut out** parts from the middle
- **Text** on the video: fonts, colors, outline, background box
- **Images** on top of the video: your own library, add from the internet or from your PC
- **Music**: your own library, volume, fade in and fade out
- **Zoom**, speed from 0.25× to 3×, brightness, contrast, saturation
- **Autosave** — close the app, open the same video again, and all your edits are still there
- English, Українська, Русский · dark, light and purple themes
- **Updates itself** when a new version comes out

## Install

1. Download `Cut-Setup-….exe` from the [latest release](https://github.com/Gertyul/cut-video-editor/releases/latest).
2. Run it — Cut installs and appears on your desktop.

> Windows may show “Windows protected your PC” because the app has no paid code-signing certificate.
> Click **More info → Run anyway**. You only need to do this once.

Updates arrive on their own: Cut checks for them on start, downloads in the background and offers to restart.

## For developers

```powershell
npm install        # dependencies (ffmpeg and yt-dlp are downloaded automatically)
npm start          # run from source
npm run dist       # build the installer locally into the release folder
```

### Release a new version

```powershell
npm run release
```

This bumps the version (1.0.0 → 1.0.1), creates a tag and pushes it to GitHub.
GitHub Actions builds the installer and publishes the release, and every installed copy of Cut updates automatically.
For a bigger update use `npm run release:minor` (1.0.x → 1.1.0).

Built with Electron. Video processing by FFmpeg, downloads from links by yt-dlp.
