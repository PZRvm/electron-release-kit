# How Electron apps find updates on three platforms

The running app needs a matching update feed and a downloadable package. Electron Release Kit generates Sparkle appcasts on macOS and electron-updater manifests on Windows and Linux.

Auto-update breaks silently when filenames, architecture tags, or update feeds disagree between platforms. Electron Release Kit standardizes every installer name and feed format per architecture, embeds the Sparkle feed URL on macOS, and cross-checks resources/app-update.yml inside packaged Windows and Linux builds before publishing.

## Update feeds and assets by platform

| Target      | Installer / Archive                 | Update Engine               | Feed / Manifest        |
| ----------- | ----------------------------------- | --------------------------- | ---------------------- |
| mac-arm64   | _-mac-arm64.dmg, _-mac-arm64.zip    | Sparkle (EdDSA)             | appcast-arm64.xml      |
| mac-x64     | _-mac-x64.dmg, _-mac-x64.zip        | Sparkle (EdDSA)             | appcast-x64.xml        |
| win-x64     | \*-win-x64-setup.exe (+.blockmap)   | electron-updater (NSIS)     | latest.yml             |
| win-arm64   | \*-win-arm64-setup.exe (+.blockmap) | electron-updater >= 6.6.4   | latest.yml (shared)    |
| linux-x64   | \*-linux-x86_64.AppImage            | electron-updater (AppImage) | latest-linux.yml       |
| linux-arm64 | \*-linux-arm64.AppImage             | electron-updater (AppImage) | latest-linux-arm64.yml |

## Inspect real update assets

List the public demo files with GitHub CLI. This example ships macOS only. Match appcast-arm64.xml to the ARM ZIP and appcast-x64.xml to the Intel ZIP. The DMG is for installation.

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## Feed and manifest troubleshooting checks

- Keep the GitHub repository public because .../releases/latest/download/<file> returns 404 on private repositories.
- Ensure the first publish provider in electron-builder (or package.json repository) matches the target GitHub repo.
- Do not bake personal access tokens or passwords into the publish configuration.
- Include SHA256SUMS.txt verification and inspect app-update.yml if Windows or Linux clients fail to discover updates.

## Which manifest belongs to my app?

Windows uses latest.yml for NSIS. Linux x64 reads latest-linux.yml and Linux arm64 reads latest-linux-arm64.yml. Check the repository in resources/app-update.yml inside the packaged Windows or Linux app.

## How do I test an upgrade?

Install the previous public build on a test machine. Trigger the update, relaunch and confirm the new version. If no update appears, compare the installed version, feed URL and architecture before rebuilding.

## How do macOS arm64 and x64 avoid downloading the wrong build?

Each macOS architecture receives its own appcast-arm64.xml and appcast-x64.xml feed and matching Info.plist SUFeedURL, while CFBundleVersion (sparkle:version) is checked monotonically per architecture.

## Can update feeds serve localized release notes?

Yes. Configuring releaseNotes.translations generates locale-specific macOS feeds (appcast-<arch>.<locale>.xml) and adds localizedReleaseNotes entries inside Windows latest.yml.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Sparkle or electron-updater for Electron?](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
