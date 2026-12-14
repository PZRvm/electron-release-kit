# Connect Sparkle to the Electron main process

Electron Release Kit embeds the native Sparkle bridge while packaging a macOS app. Initialize it in the main process after Electron is ready.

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

## Why is available false?

In development with electron . or on a different OS, the bridge is unavailable by design. Test the installed macOS build and confirm that the packaging hook ran.

## Why does the app stay open during installation?

Inspect before-quit handlers that cancel every exit. Allow the installer to quit the app and keep cleanup synchronous when the bridge emits will-install.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/api.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Can Electron update on macOS without an Apple Developer certificate?](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)
