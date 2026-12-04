# FAQ & Local Debugging

[简体中文](../faq.md) · [繁體中文](../zh-TW/faq.md) · [English](./faq.md)

[Back to README](../../README.en.md) · [Configuration](./configuration.md) · [API & CLI](./api.md) · [How It Works](./how-it-works.md)

## Table of Contents

- [Updates & Installation UX](#updates--installation-ux)
- [Signing & Package Naming](#signing--package-naming)
- [Networking & Version Gate](#networking--version-gate)
- [Local Update Debugging Guide](#local-update-debugging-guide)

---

## Updates & Installation UX

### 1. App refuses to quit when installing an update

- **Cause**: Calling `event.preventDefault()` unconditionally inside Electron's `before-quit` handler (common in tray apps that hide on close) blocks Sparkle from relaunching the app.
- **Fix**: Never call `preventDefault()` unconditionally in `before-quit`. To persist state before relaunch, subscribe to `sparkle.on('will-install', () => flushState())` and perform synchronous cleanup there.

> The built-in bridge is intentionally minimal and does not allow cancelling or deferring an installation once triggered. If you need custom pre-install prompts or deferral, use a [Custom Native Bridge](./configuration.md#4-using-a-custom-native-bridge).

### 2. Why does the first Sparkle-enabled version still require manual installation?

- **Cause**: Sparkle's EdDSA signature verifies the **authenticity of update archives**, which does not bypass macOS Gatekeeper checks on the **initial download of an un-notarized `.dmg`**.
- **Note**: Once a user installs the first Sparkle-enabled build manually, every subsequent update arrives seamlessly through the app's update feed.

### 3. Clicking "Check for Updates" does nothing in `electron .` dev mode

- **Cause**: In unpackaged local development mode, `.app/Contents/Resources/sparkle/bridge.node` does not exist, so `initSparkle()` degrades gracefully with `sparkle.available === false` and `sparkle.reason === 'bridge-missing'`.
- **Fix**: This is by design so local dev never crashes. To test the real Sparkle dialog and update flow, package locally following the [Local Update Debugging Guide](#local-update-debugging-guide) below.

---

## Signing & Package Naming

### 4. I have an Apple Developer certificate—how do I use it?

- **Fix**: Configure `mac.identity` in your `electron-builder` config and supply standard `electron-builder` certificate variables (`CSC_LINK`, `CSC_KEY_PASSWORD`). The kit only defaults to `mac.identity: "-"` (ad-hoc signing) when no signing credentials are present.

### 5. macOS signature verification fails in CI

- **Cause**: Usually caused by bypassing `erk build` and invoking `electron-builder` directly, or missing `CSC_FOR_PULL_REQUEST=true` on PR-triggered workflows.
- **Fix**: Ensure CI runs via `.github/workflows/release.yml` (or `npx erk build` locally), and double-check that the public key is in **Variables** (`SPARKLE_PUBLIC_ED_KEY`) and the private key is in **Secrets** (`SPARKLE_PRIVATE_KEY`).

### 6. Error: `包名 "@scope/app" 不能用于安装包文件名`

- **Cause**: Scoped npm names (`@scope/name`) contain `/` and cannot be used directly in cross-platform installer filenames or URLs.
- **Fix**: Keep your `package.json` `name` unchanged and set `artifacts.baseName` in `release-kit.config.json` (letters, digits, `-`, `_`, `.` only):

```json
{
  "artifacts": {
    "baseName": "my-app"
  }
}
```

---

## Networking & Version Gate

### 7. Customizing download mirrors (e.g. `.npmrc`)

- **Note**: Sparkle and compile-time headers are fetched from GitHub Releases and Electron's official URLs (overridable via `sparkle.headers.url`). Dependency installation and Electron binary downloads honor your project's own `.npmrc` settings—the kit never overrides mirror environment variables.

### 8. Will merging a docs-only PR trigger a duplicate release?

- **No**. If the tag for the current `package.json` version (e.g. `v1.2.0`) already exists, the version gate inspects `git diff`. If all changes fall under `**/*.md`, `docs/**`, `.github/**`, or `LICENSE` (customizable via `releaseInputs`), packaging and release are skipped automatically.

### 9. Version gate error: `package.json` and `package-lock.json` versions mismatch

- **Fix**: Avoid editing `package.json` by hand—run `npm version <new-version> --no-git-tag-version` to bump both `package.json` and `package-lock.json` together.

---

## Local Update Debugging Guide

You can test the entire update flow locally ("old build discovers update → downloads → verifies EdDSA → replaces & relaunches") using a local HTTP server:

### Step 1: Create a trial config & temporary key pair

Generate a test key pair outside your project and create `release-kit.trial.json`:

```json
{
  "artifacts": { "allowVersionOverride": true },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": { "MSBSparkleTestBuild": true }
  }
}
```

### Step 2: Build old and new versions pointing to your local feed

Set `SPARKLE_FEED_URL` (supports `<arch>`) and `ERK_KIT_CONFIG`:

```bash
export ERK_KIT_CONFIG=./release-kit.trial.json
export SPARKLE_PUBLIC_ED_KEY="<your-test-public-key>"
export SPARKLE_PRIVATE_KEY="<your-test-private-key>"
export SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml"

# Build an older version (e.g. 1.0.0) and a newer version (e.g. 1.0.1),
# run `mac-artifacts` to generate appcast-arm64.xml, and serve the newer assets on port 8787
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.0
```

If your script patches binaries and needs to re-sign archives or regenerate `appcast` files, use [`electron-release-kit/sparkle`](./api.md#low-level-helpers-for-trial-tooling-electron-release-kitsparkle).

### Step 3: Example app test switches (optional)

The bundled `examples/plain` app supports three environment flags for automated local testing:

| Variable                         | Effect                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `ERK_EXAMPLE_CHECK=1`            | Automatically calls `sparkle.checkForUpdates()` once ready                                                   |
| `ERK_EXAMPLE_QUIT_ON=downloaded` | Quits automatically upon receiving the named event (e.g. `downloaded`) to exercise install & relaunch        |
| `ERK_EXAMPLE_EVENT_LOG=<file>`   | Appends every Sparkle event synchronously to a file (stdout can be lost when Sparkle relaunches the process) |
