# Build Electron for macOS, Windows and Linux by architecture

The default targets are macOS arm64, macOS x64 and Windows x64. A targets array replaces those defaults. Select exactly the installer combinations your app supports.

## Choose a build matrix

For a new app, place this JSON in release-kit.config.json. It selects Apple silicon, two Windows architectures and Linux x64. Add mac-x64 if you also ship an Intel Mac build.

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## Why does Windows ARM need a newer updater?

Use electron-updater 6.6.4 or later with win-arm64. Older versions can select the x64 installer on ARM devices. Verify both installers and their entries in the shared latest.yml.

## Can I drop an architecture later?

The kit checks the previous public version and blocks an accidental removal. Review existing users and the update feed before enabling allowDroppedTargets. Test an upgrade from the last supported version.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)

## Related guide

[Publish a scoped electron-builder app](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-cross-platform-build/)
