# Connect Sparkle to the Electron main process

Electron Release Kit embeds the native Sparkle bridge while packaging a macOS app. Initialize it in the main process after Electron is ready.

Integrating Sparkle directly into Electron usually means maintaining native Objective-C bindings, Xcode build tooling, and Electron header versions on your own. Electron Release Kit (ERK) compiles a Node-API (N-API v8) bridge against pinned Electron headers, embeds official Sparkle.framework during afterPack, and exposes a zero-dependency JavaScript wrapper that supports both ESM and CommonJS.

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

## Main-process API and event lifecycle

| API / Event                | Type             | Behavior & Purpose                                                                                                  |
| -------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| initSparkle(options?)      | Function         | Creates and initializes the Sparkle bridge after app.whenReady(); never throws in dev mode or on Windows/Linux      |
| sparkle.available / reason | Boolean / String | Returns true when loaded; otherwise sets reason (unsupported-platform, bridge-missing, bridge-invalid, init-failed) |
| sparkle.checkForUpdates()  | Method           | Opens Sparkle's native macOS update window; safely returns false when unavailable or already active                 |
| found / not-found          | Events           | Signals whether a newer version exists in appcast; not-found transitions to cycle-finished                          |
| downloaded                 | Event            | Download completed; EdDSA signature is NOT verified until will-install fires                                        |
| will-install               | Event            | EdDSA signature succeeded and Sparkle is relaunching; run synchronous cleanup only                                  |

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

## Why is available false?

In development with electron . or on a different OS, the bridge is unavailable by design. Test the installed macOS build and confirm that the packaging hook ran.

## Why does the app stay open during installation?

Inspect before-quit handlers that cancel every exit. Allow the installer to quit the app and keep cleanup synchronous when the bridge emits will-install.

## Do I need to recompile the native bridge on every Electron upgrade?

Usually no. The native bridge uses stable C-layer Node-API (N-API v8) and defaults to sparkle.headers: 'kit', verified in CI across Electron 33 and Electron 45.

## Does electron-release-kit/main add runtime dependencies to my app?

No. The main-process wrapper has zero runtime dependencies and degrades gracefully on Windows, Linux, and unpackaged local builds.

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
