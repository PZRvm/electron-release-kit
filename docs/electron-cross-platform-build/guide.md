# Build Electron for macOS, Windows and Linux by architecture

The default targets are macOS arm64, macOS x64 and Windows x64. A targets array replaces those defaults. Select exactly the installer combinations your app supports.

Desktop teams rarely want an all-or-nothing build matrix: some apps ship only macOS Apple Silicon and Windows x64, while others add Windows arm64 or Linux AppImage builds. Electron Release Kit (ERK) lets you declare any non-empty subset of six platform-architecture targets in release-kit.config.json and rejects unrequested outputs or accidental target drops before publication.

## Avoid Ubuntu 24.04 AppImage FUSE2 errors in electron-builder.yml

Ubuntu 24.04 drops libfuse2 by default. Setting toolsets.appimage to 1.0.3 in electron-builder 26 uses the static-linked runtime so Linux AppImage builds launch cleanly on modern distributions.

```yaml
# electron-builder.yml (optional AppImage runtime for Ubuntu 24.04 without libfuse2)
appImage:
  # or in release-kit: toolsets.appimage: "1.0.3" inside electron-builder config
  artifactName: '${productName}-${version}-linux-${arch}.${ext}'
toolsets:
  appimage: '1.0.3'
```

## Supported build targets and requirements

| Target ID   | Default  | Artifacts & Update Feed                         | Special Requirements                                       |
| ----------- | -------- | ----------------------------------------------- | ---------------------------------------------------------- |
| mac-arm64   | Included | \*-mac-arm64.dmg, \*.zip, appcast-arm64.xml     | Requires Sparkle EdDSA keys unless macOS is omitted        |
| mac-x64     | Included | \*-mac-x64.dmg, \*.zip, appcast-x64.xml         | Runs on Intel/macOS runner; separate appcast from arm64    |
| win-x64     | Included | \*-win-x64-setup.exe, latest.yml                | Uses NSIS + electron-updater; optional Windows certificate |
| win-arm64   | Opt-in   | \*-win-arm64-setup.exe, shared latest.yml       | Requires electron-updater >= 6.6.4 in app dependencies     |
| linux-x64   | Opt-in   | \*-linux-x86_64.AppImage, latest-linux.yml      | Requires electron-updater; checksum-verified release asset |
| linux-arm64 | Opt-in   | \*-linux-arm64.AppImage, latest-linux-arm64.yml | Runs natively on Linux ARM64; independent update feed      |

## Choose a build matrix

For a new app, place this JSON in release-kit.config.json. It selects Apple silicon, two Windows architectures and Linux x64. Add mac-x64 if you also ship an Intel Mac build.

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## Multi-target matrix checklist

- Keep at least one target in the targets array; an empty array fails validation.
- Leave sparkle-public-ed-key and SPARKLE_PRIVATE_KEY empty when targets excludes mac-arm64 and mac-x64.
- Ensure electron-updater >= 6.6.4 is installed before adding win-arm64.
- Check release.allowDroppedTargets only after confirming migration for users on a retired architecture.

## Why does Windows ARM need a newer updater?

Use electron-updater 6.6.4 or later with win-arm64. Older versions can select the x64 installer on ARM devices. Verify both installers and their entries in the shared latest.yml.

## Can I drop an architecture later?

The kit checks the previous public version and blocks an accidental removal. Review existing users and the update feed before enabling allowDroppedTargets. Test an upgrade from the last supported version.

## Can I ship macOS only or Windows only?

Yes. Any single-platform or single-architecture subset (such as ["mac-arm64"] or ["win-x64", "win-arm64"]) is supported since 1.4.0.

## How do I test one target locally before pushing?

Run npx erk build --mac --arm64, npx erk build --win --x64, or npx erk build --linux --x64 from your app directory to reuse the same release config and afterPack hook.

- [Configuration](https://pzrvm.github.io/electron-release-kit/configuration/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Configure electron-builder for GitHub Releases](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
- [How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)

## Related guide

[Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-cross-platform-build/)
