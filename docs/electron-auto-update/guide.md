# How Electron apps find updates on three platforms

The running app needs a matching update feed and a downloadable package. Electron Release Kit generates Sparkle appcasts on macOS and electron-updater manifests on Windows and Linux.

## Inspect real update assets

List the public demo files with GitHub CLI. This example ships macOS only. Match appcast-arm64.xml to the ARM ZIP and appcast-x64.xml to the Intel ZIP. The DMG is for installation.

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## Which manifest belongs to my app?

Windows uses latest.yml for NSIS. Linux x64 reads latest-linux.yml and Linux arm64 reads latest-linux-arm64.yml. Check the repository in resources/app-update.yml inside the packaged Windows or Linux app.

## How do I test an upgrade?

Install the previous public build on a test machine. Trigger the update, relaunch and confirm the new version. If no update appears, compare the installed version, feed URL and architecture before rebuilding.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Sparkle or electron-updater for Electron?](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
