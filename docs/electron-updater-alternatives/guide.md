# Sparkle or electron-updater for Electron?

Sparkle updates macOS apps; electron-updater covers Windows and Linux. Electron Release Kit (ERK) combines both and coordinates their release assets.

Choosing between Sparkle and electron-updater does not have to be an all-or-nothing tradeoff. On macOS, Squirrel.Mac inside electron-updater requires an Apple Developer certificate, whereas Sparkle supports native macOS UI and EdDSA signatures even with ad-hoc signing. Electron Release Kit (ERK) pairs Sparkle on macOS with electron-updater on Windows and Linux—and compares cleanly against update-electron-app and Electron Forge.

## ESM helper that keeps Windows and Linux on electron-updater

Electron Release Kit works in ESM as well as CommonJS. Dynamically import electron-updater only outside macOS so macOS builds never touch Squirrel.Mac.

```js
import { initSparkle } from 'electron-release-kit/main'

export async function checkAppUpdates() {
  if (process.platform === 'darwin') {
    const sparkle = initSparkle()
    return sparkle.available ? sparkle.checkForUpdates() : false
  }
  const { autoUpdater } = await import('electron-updater')
  await autoUpdater.checkForUpdatesAndNotify()
  return true
}
```

## Comparison: electron-updater, update-electron-app, Electron Forge & ERK

| Criterion                        | electron-updater only     | update-electron-app                  | Electron Forge                        | electron-release-kit (ERK)                                                     |
| -------------------------------- | ------------------------- | ------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------ |
| Supported platforms              | macOS, Windows, Linux     | macOS, Windows, Linux (deb/rpm)      | macOS, Windows, Linux                 | macOS (Sparkle) + Windows/Linux (electron-updater)                             |
| macOS updates without Apple cert | Blocked (Squirrel.Mac)    | Blocked (Apple signing required)     | Blocked (Squirrel.Mac)                | Supported via EdDSA + ad-hoc signing                                           |
| macOS update UI                  | Custom renderer UI needed | System notification / dialog         | Custom dialog                         | Native Sparkle dialog, or fully custom UI with live progress + event lifecycle |
| Cross-platform CI validation     | Separate manifests per OS | Public update.electronjs.org service | Per-maker upload via publisher-github | Single workflow validates appcast-\*.xml + latest\*.yml                        |
| Runtime dependencies             | electron-updater bundle   | update-electron-app                  | Electron Forge runtime                | Zero runtime deps in electron-release-kit/main                                 |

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

## Migration and coexistence checklist

- Keep electron-updater in dependencies for Windows and Linux while routing process.platform === 'darwin' to initSparkle().
- Plan a transition release when migrating existing macOS users from Squirrel.Mac to Sparkle because feed formats differ.
- For Windows arm64 targets, upgrade electron-updater to 6.6.4 or later so ARM devices pick the arm64 installer.
- If your app ships Windows or Linux only, omit macOS from targets and no Sparkle bridge or keys are needed.

## When should I keep electron-updater?

If your signed macOS workflow and update feed already work, staying on one API can simplify maintenance. Choose Sparkle when you need its native macOS experience and EdDSA update verification.

## Can I switch by changing the server feed?

No. A Sparkle appcast and an electron-updater manifest are different formats. Plan a transition build that delivers the new client to existing users, or document a manual installation.

## Can I use Electron Release Kit for Windows and Linux only?

Yes. Set targets in release-kit.config.json without macOS targets, and the kit skips Sparkle completely while still handling atomic Releases and latest\*.yml verification.

## How does Electron Release Kit handle single-platform vs three-platform trust?

macOS archives are verified by Sparkle via EdDSA, while Windows and Linux installers rely on SHA-512 in latest\*.yml and optional Windows code-signing certificates.

- [How It Works](https://pzrvm.github.io/electron-release-kit/how-it-works/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Can Electron update on macOS without an Apple Developer certificate?](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)
- [Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## Related guide

[How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)
