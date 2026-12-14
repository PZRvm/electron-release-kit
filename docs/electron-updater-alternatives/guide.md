# Sparkle or electron-updater for Electron?

Sparkle is a macOS updater. electron-updater supports multiple platforms. Electron Release Kit combines Sparkle on macOS with electron-updater on Windows and Linux and coordinates their release assets.

## Route checks by platform

Run this CommonJS example in the packaged main process after app.whenReady(), with both dependencies installed. If your existing updater already schedules checks, remove the duplicate trigger.

```js
if (process.platform === 'darwin') {
  const { initSparkle } = require('electron-release-kit/main')
  const updater = initSparkle()
  if (updater.available) updater.checkForUpdates()
} else {
  require('electron-updater').autoUpdater.checkForUpdatesAndNotify()
}
```

## When should I keep electron-updater?

If your signed macOS workflow and update feed already work, staying on one API can simplify maintenance. Choose Sparkle when you need its native macOS experience and EdDSA update verification.

## Can I switch by changing the server feed?

No. A Sparkle appcast and an electron-updater manifest are different formats. Plan a transition build that delivers the new client to existing users, or document a manual installation.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## Related guide

[How Electron apps find updates on three platforms](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)
