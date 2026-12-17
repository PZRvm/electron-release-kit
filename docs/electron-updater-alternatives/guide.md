# Sparkle or electron-updater for Electron?

Sparkle is a macOS updater. electron-updater supports multiple platforms. Electron Release Kit combines Sparkle on macOS with electron-updater on Windows and Linux and coordinates their release assets.

Choosing between Sparkle and electron-updater does not have to be an all-or-nothing tradeoff. On macOS, Squirrel.Mac inside electron-updater requires an Apple Developer certificate, whereas Sparkle supports native macOS UI and EdDSA signatures even with ad-hoc signing. Electron Release Kit pairs Sparkle on macOS with electron-updater on Windows and Linux inside a single coordinated GitHub Release.

## Comparison: electron-updater vs Sparkle vs Electron Release Kit

| Criterion                        | electron-updater only     | Sparkle bridge only       | electron-release-kit                                    |
| -------------------------------- | ------------------------- | ------------------------- | ------------------------------------------------------- |
| Supported platforms              | macOS, Windows, Linux     | macOS only                | macOS (Sparkle) + Windows/Linux (electron-updater)      |
| macOS updates without Apple cert | Blocked by Squirrel.Mac   | Supported via EdDSA       | Supported out of the box via EdDSA + ad-hoc             |
| macOS update UI                  | Custom renderer UI needed | Native Sparkle dialog     | Native Sparkle dialog + event lifecycle                 |
| Cross-platform CI validation     | Separate manifests per OS | No Windows/Linux handling | Single workflow validates appcast-\*.xml + latest\*.yml |
| Runtime dependencies             | electron-updater bundle   | Varies by bridge package  | Zero runtime deps in electron-release-kit/main          |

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

- [Project documentation](https://pzrvm.github.io/electron-release-kit/how-it-works/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## Related guide

[How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)
