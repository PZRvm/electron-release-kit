# Configure electron-builder for GitHub Releases

Configure electron-builder publish for GitHub, name installers for scoped npm packages and keep your existing afterPack hook when using Electron Release Kit.

Set the first publish provider to the public GitHub repository that will host your release. By default, erk build passes --publish never to electron-builder. The build creates installers and records the update source. ERK uploads the assets together after all builds pass verification.

## Set the GitHub provider in electron-builder.yml

Replace acme and desktop with your repository owner and name. Keep tokens out of the file. On Windows and Linux, inspect resources/app-update.yml in the packaged app to confirm the destination.

```yaml
publish:
  provider: github
  owner: acme
  repo: desktop
```

## Configuration options for scoped and existing builds

| Option / Command          | Where set                               | Purpose                                                                                     |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json                 | Filename prefix for DMG, ZIP, NSIS EXE, and AppImage (letters, digits, -, \_, . only)       |
| publish / repository      | electron-builder config or package.json | First publish provider must match the public GitHub repo receiving the Release              |
| hooks.afterPack           | release-kit.config.json                 | Chains your existing afterPack script when invoking electron-builder directly with kit hook |
| erk build --config <file> | CLI                                     | Forwards custom electron-builder config paths (yml, json5, ts, toml, extends) to packaging  |

## Map a scoped name to files

For a package named @acme/desktop, save the JSON below in release-kit.config.json beside package.json. The slash belongs in the package name but cannot be part of a single filename.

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

Use release-kit.config.mjs, release-kit.config.cjs or release-kit.config.json for ERK. TypeScript support applies to the separate electron-builder configuration, which ERK loads through the installed electron-builder package.

## Can I override the product name shown on GitHub Releases?

Yes. Set release.displayName in release-kit.config.json to customize the Release title and body heading without altering installer filenames.

- [Configuration](https://pzrvm.github.io/electron-release-kit/configuration/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [How to publish an Electron app to GitHub Releases](https://pzrvm.github.io/electron-release-kit/electron-release/)
- [Build Electron for macOS, Windows and Linux by architecture](https://pzrvm.github.io/electron-release-kit/electron-cross-platform-build/)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
