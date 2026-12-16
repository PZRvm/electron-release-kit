# Publish a scoped electron-builder app

Keep the npm package name and choose a filename prefix for installers. Electron Release Kit reads artifacts.baseName from release-kit.config.json in the app directory.

When package.json uses a scoped name like @acme/desktop, the slash cannot be placed directly into cross-platform installer filenames or GitHub Release asset URLs. Instead of forcing you to rename your npm package, Electron Release Kit lets you keep your package name intact, define a filesystem-safe artifacts.baseName, and reuse your existing electron-builder config and afterPack hooks.

## Configuration options for scoped and existing builds

| Option / Command          | Where set                               | Purpose                                                                                     |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json                 | Filename prefix for DMG, ZIP, NSIS EXE, and AppImage (letters, digits, -, \_, . only)       |
| publish / repository      | electron-builder config or package.json | First publish provider must match the public GitHub repo receiving the Release              |
| hooks.afterPack           | release-kit.config.json                 | Chains your existing afterPack script when invoking electron-builder directly with kit hook |
| erk build --config <file> | CLI / workflow input                    | Forwards custom electron-builder config paths (yml, json5, ts, toml, extends) to packaging  |

## Map a scoped name to files

For a package named @acme/desktop, save the JSON below beside package.json. The slash belongs in the package name but cannot be part of a single filename.

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## Scoped package release checklist

- Ensure artifacts.baseName uses only letters, digits, hyphens, underscores, or dots without slashes.
- Verify electron-builder config files use supported loaders (install toml if your config uses TOML).
- Keep publish free of tokens and confirm the first GitHub provider points to the target public repo.
- If using erk build locally, let it chain your existing afterPack automatically without double-registering.

## Where should the publisher be configured?

Check the publish section of electron-builder or the repository field of package.json. The shipped updater must point at the same public repository that receives the release.

## What if my app already uses afterPack?

When you run erk build, it chains the original hook. For direct electron-builder calls, use the kit hook and set hooks.afterPack for your existing script. Avoid registering the same hook twice.

## Can release-kit.config use JavaScript or TypeScript?

Yes. The kit checks release-kit.config.mjs, release-kit.config.cjs, and release-kit.config.json in order, and supports electron-builder configs using extends, JSON5, TypeScript, and factory functions.

## Can I override the product name shown on GitHub Releases?

Yes. Set release.displayName in release-kit.config.json to customize the Release title and body heading without altering installer filenames.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
