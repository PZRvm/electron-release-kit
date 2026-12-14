# Publish a scoped electron-builder app

Keep the npm package name and choose a filename prefix for installers. Electron Release Kit reads artifacts.baseName from release-kit.config.json in the app directory.

## Map a scoped name to files

For a package named @acme/desktop, save the JSON below beside package.json. The slash belongs in the package name but cannot be part of a single filename.

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## Where should the publisher be configured?

Check the publish section of electron-builder or the repository field of package.json. The shipped updater must point at the same public repository that receives the release.

## What if my app already uses afterPack?

When you run erk build, it chains the original hook. For direct electron-builder calls, use the kit hook and set hooks.afterPack for your existing script. Avoid registering the same hook twice.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
