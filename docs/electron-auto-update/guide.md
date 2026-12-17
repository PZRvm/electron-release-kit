# How to add in-app updates to Electron on macOS, Windows and Linux

For Electron in-app updates, use Sparkle on macOS and electron-updater on Windows and Linux. Electron Release Kit (ERK) publishes the packages and update feeds.

Your app checks for new versions from the Electron main process. On macOS, call initSparkle() after app.whenReady(). On Windows and Linux, install electron-updater as a runtime dependency and call its autoUpdater.checkForUpdates(). ERK writes the macOS feed URL during packaging and checks the release repository in packaged Windows and Linux apps.

## Check for updates at startup in the Electron main process

Add this CommonJS snippet to your existing main process after setting up the release workflow. Test a packaged build. If you ship the main process without bundling, install electron-release-kit as a production dependency. On Windows and Linux, handle update-downloaded to tell users when they can restart.

```js
const { app } = require('electron')

app
  .whenReady()
  .then(async () => {
    if (!app.isPackaged) return
    if (process.platform === 'darwin') {
      const { initSparkle } = require('electron-release-kit/main')
      const sparkle = initSparkle()
      if (sparkle.available) sparkle.checkForUpdates()
    } else if (process.platform === 'win32' || process.platform === 'linux') {
      const { autoUpdater } = require('electron-updater')
      autoUpdater.on('error', console.error)
      await autoUpdater.checkForUpdates()
    }
  })
  .catch(console.error)
```

## Update files for a sample app called MyApp, version 1.2.3

| Target      | Installer / Archive                                  | Update Engine               | Feed / Manifest        |
| ----------- | ---------------------------------------------------- | --------------------------- | ---------------------- |
| mac-arm64   | MyApp-1.2.3-mac-arm64.dmg, MyApp-1.2.3-mac-arm64.zip | Sparkle (EdDSA)             | appcast-arm64.xml      |
| mac-x64     | MyApp-1.2.3-mac-x64.dmg, MyApp-1.2.3-mac-x64.zip     | Sparkle (EdDSA)             | appcast-x64.xml        |
| win-x64     | MyApp-1.2.3-win-x64-setup.exe                        | electron-updater (NSIS)     | latest.yml             |
| win-arm64   | MyApp-1.2.3-win-arm64-setup.exe                      | electron-updater >= 6.6.4   | latest.yml (shared)    |
| linux-x64   | MyApp-1.2.3-linux-x86_64.AppImage                    | electron-updater (AppImage) | latest-linux.yml       |
| linux-arm64 | MyApp-1.2.3-linux-arm64.AppImage                     | electron-updater (AppImage) | latest-linux-arm64.yml |

## Trace a macOS update from v1.0.0 to v1.0.1

Use GitHub CLI to list the files in the macOS demo release. For the arm64 build, open appcast-arm64.xml and follow the enclosure URL to the arm64 ZIP. The DMG is for the first installation. Repeat with appcast-x64.xml for the Intel build.

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## What to check if an installed app cannot find an update

- Confirm the new release is public. Open its update feed in a signed-out browser to check that users can download it without a token.
- Check that the first electron-builder publish provider or the repository in package.json points to the GitHub repository hosting the release.
- On macOS, check SUFeedURL in Info.plist. The appcast must match the installed architecture and offer a higher sparkle:version than the installed CFBundleVersion.
- On Windows and Linux, check the repository in resources/app-update.yml. Open the manifest for the installed architecture and verify that its download URL works.

## Does publishing a GitHub Release enable in-app updates for existing users?

Only if the installed build already checks the feed. If v1.0.0 shipped without an updater, users need to install a build with one before they can receive future updates in the app.

## How can I test an Electron auto-update?

Install the v1.0.0 demo from the DMG on a test Mac. Check for updates, accept the upgrade and confirm the version after relaunch. If v1.0.1 is still the latest compatible release, the app should report 1.0.1.

## Can Windows and Linux share latest.yml?

Windows x64 and arm64 share latest.yml for NSIS installers. Windows arm64 requires electron-updater 6.6.4 or later. Linux AppImage builds use latest-linux.yml on x64 and latest-linux-arm64.yml on arm64.

## How do users see release notes in their language?

Configure releaseNotes.translations. Your app selects the matching macOS feed, such as appcast-arm64.zh-CN.xml, or reads localizedReleaseNotes from latest.yml on Windows. Fall back to the default notes if no translation is available.

- [How It Works](https://pzrvm.github.io/electron-release-kit/how-it-works/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Connect Sparkle to the Electron main process](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)
- [Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [Main process API](https://pzrvm.github.io/electron-release-kit/api/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## Related guide

[Sparkle or electron-updater for Electron?](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
