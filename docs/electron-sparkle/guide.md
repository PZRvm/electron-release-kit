# Connect Sparkle to the Electron main process

Electron Release Kit embeds the native Sparkle bridge while packaging a macOS app. Initialize it in the main process after Electron is ready.

Integrating Sparkle directly into Electron usually means maintaining native Objective-C bindings, Xcode build tooling, and Electron header versions on your own. Electron Release Kit (ERK) compiles a Node-API (N-API v8) bridge against pinned Electron headers, embeds official Sparkle.framework during afterPack, and exposes a zero-dependency JavaScript wrapper that supports both ESM and CommonJS. The update UI defaults to Sparkle’s official window, or the app can draw it entirely itself with live download and extraction progress.

## Handle will-install for macOS tray or background apps

Apps that intercept before-quit to stay in the menu bar will block Sparkle from replacing the bundle unless they allow the exit when will-install fires. Run only fast synchronous cleanup inside will-install.

```js
let isUpdating = false
sparkle.on('will-install', () => {
  isUpdating = true
  flushDatabaseSync()
})
app.on('before-quit', (event) => {
  if (!isUpdating) event.preventDefault() // keep tray app alive on normal close
})
```

## Draw your own update dialog with a progress bar

Pass ui: 'custom' and Sparkle opens no window: the found and ready-to-install prompts wait until you call acceptUpdate() or cancelUpdate(), and download / extraction progress arrives as events (since 1.9.0).

```js
import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

// No native update window at all: your app draws its own dialog.
app.whenReady().then(() => {
  const sparkle = initSparkle({ ui: 'custom' })

  sparkle.on('found', ({ version, stage }) => {
    // What accepting does depends on stage: 'not-downloaded' starts the download,
    // 'downloaded' only extracts, 'installing' resumes an interrupted install and quits right away.
    showUpdateDialog(version, stage, {
      onAccept: () => sparkle.acceptUpdate(),
      onCancel: () => sparkle.cancelUpdate()
    })
  })

  sparkle.on('download-progress', ({ percent, receivedBytes, expectedBytes }) => {
    setProgress(percent, receivedBytes, expectedBytes) // your progress bar
  })
  sparkle.on('extraction-progress', ({ percent }) => setProgress(percent))

  sparkle.on('ready-to-install', () => {
    showReadyDialog({
      onAccept: () => sparkle.acceptUpdate(), // install and relaunch
      onCancel: () => sparkle.cancelUpdate() // postpone
    })
  })
})
// showUpdateDialog, setProgress and showReadyDialog are your own UI.
```

## Main-process API and event lifecycle

| API / Event                             | Type             | Behavior & Purpose                                                                                                                                                                         |
| --------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| initSparkle(options?)                   | Function         | Creates and initializes the Sparkle bridge after app.whenReady(); never throws in dev mode or on Windows/Linux                                                                             |
| sparkle.available / reason              | Boolean / String | Returns true when loaded; otherwise sets reason (unsupported-platform, bridge-missing, bridge-invalid, init-failed)                                                                        |
| sparkle.checkForUpdates()               | Method           | Starts an update check: in standard mode Sparkle opens its native macOS window, in custom mode only events reach the main process; safely returns false when unavailable or already active |
| found / not-found                       | Events           | Signals whether a newer version exists in appcast; not-found transitions to cycle-finished                                                                                                 |
| ui: 'standard' \| 'custom' \| 'none'    | Option           | The update UI for initSparkle: standard opens the official native window (default); custom opens no native window and the app draws its own UI; none is headless, for scripted rehearsals  |
| acceptUpdate() / cancelUpdate()         | Method           | custom mode only: answer the stashed found / ready-to-install prompt with “install” or “dismiss”; cancelUpdate() also aborts an in-flight download                                         |
| download-progress / extraction-progress | Events           | custom mode only: download progress (receivedBytes, expectedBytes, percent) and extraction progress (percent, 0–100)                                                                       |
| ready-to-install                        | Event            | custom mode only: verification and extraction finished; waits for acceptUpdate() to install or cancelUpdate() to postpone                                                                  |
| downloaded                              | Event            | Download completed; EdDSA signature is NOT verified until will-install fires                                                                                                               |
| will-install                            | Event            | EdDSA signature succeeded and Sparkle is relaunching; run synchronous cleanup only                                                                                                         |

## Check once at startup

This small example triggers a manual check on startup. For a menu command, keep the returned object and call checkForUpdates from the click handler. An unbundled main process needs the kit in production dependencies.

```js
import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
})
```

## Main-process integration checklist

- If your main process is not bundled (Webpack, Vite, or esbuild), install electron-release-kit in dependencies rather than devDependencies.
- Call initSparkle() only on the main thread after app.whenReady() resolves.
- Keep will-install handlers strictly synchronous and avoid unconditional preventDefault() inside before-quit.
- Use sparkle.available to enable or disable the Check for Updates menu item cleanly across platforms.
- With ui: 'custom', answer every found and ready-to-install event with acceptUpdate() or cancelUpdate(); otherwise the update flow keeps waiting.

## Why is available false?

In development with electron . or on a different OS, the bridge is unavailable by design. Test the installed macOS build and confirm that the packaging hook ran.

## Why does the app stay open during installation?

Inspect before-quit handlers that cancel every exit. Allow the installer to quit the app and keep cleanup synchronous when the bridge emits will-install.

## Do I need to recompile the native bridge on every Electron upgrade?

Usually no. The native bridge uses stable C-layer Node-API (N-API v8) and defaults to sparkle.headers: 'kit', verified in CI across Electron 33 and Electron 45.

## Does electron-release-kit/main add runtime dependencies to my app?

No. The main-process wrapper has zero runtime dependencies and degrades gracefully on Windows, Linux, and unpackaged local builds.

## Can I use my own update dialog and progress bar?

Yes. Pass ui: 'custom' to initSparkle and Sparkle shows no native window: after the found and ready-to-install events the flow waits for acceptUpdate() or cancelUpdate(), while download-progress and extraction-progress deliver bytes and percentages for your progress bar. Sparkle still handles the download, EdDSA verification, and the relaunch.

- [API & CLI](https://pzrvm.github.io/electron-release-kit/api/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
- [Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Can Electron update on macOS without an Apple Developer certificate?](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)
