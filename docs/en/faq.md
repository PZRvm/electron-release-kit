# FAQ & Local Debugging

[简体中文](../faq.md) · [繁體中文](../zh-TW/faq.md) · [English](./faq.md)

[Back to README](../../README.md) · [Configuration](./configuration.md) · [API & CLI](./api.md) · [How It Works](./how-it-works.md)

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

> Want the user to confirm, cancel, or postpone before installation? Since 1.9.0, pass `ui: 'custom'` to `initSparkle`: no native window is shown, the “update found” and “ready to install” prompts wait for `acceptUpdate()` / `cancelUpdate()`, and download / extraction progress arrives as events (see the [API reference](./api.md#sparkleoptions)). If the app delays quitting, the install simply waits for it. Only deeper native customization needs a [Custom Native Bridge](./configuration.md#4-using-a-custom-native-bridge).

### 2. Why does the first Sparkle-enabled version still require manual installation?

- **Cause**: Sparkle's EdDSA signature verifies the **authenticity of update archives**, which does not bypass macOS Gatekeeper checks on the **initial download of an un-notarized `.dmg`**.
- **Note**: Once a user installs the first Sparkle-enabled build manually, every subsequent update arrives seamlessly through the app's update feed.

### 3. Clicking "Check for Updates" does nothing in `electron .` dev mode

- **Cause**: In unpackaged local development mode, `.app/Contents/Resources/sparkle/bridge.node` does not exist, so `initSparkle()` degrades gracefully with `sparkle.available === false` and `sparkle.reason === 'bridge-missing'`.
- **Fix**: This is by design so local dev never crashes. To test the real Sparkle dialog and update flow, package locally following the [Local Update Debugging Guide](#local-update-debugging-guide) below.

---

## Signing & Package Naming

### 4. I have an Apple Developer certificate—how do I use it?

- **Fix**: Configure `mac.identity` in your `electron-builder` config. For local builds, set the standard `electron-builder` certificate variables (`CSC_LINK`, `CSC_KEY_PASSWORD`). In GitHub Actions, repository Secrets do **not** become environment variables automatically: store the certificate (Base64 of the p12) and its password as repository Secrets and pass them when calling the reusable workflow via `secrets.macos-certificate` / `secrets.macos-certificate-password`; they are injected only into the macOS packaging step. Windows works the same way (`windows-certificate` / `windows-certificate-password`). The kit only defaults to `mac.identity: "-"` (ad-hoc signing) when **no macOS signing credentials** are present; a Windows-only certificate does not affect macOS.

### 5. macOS signature verification fails in CI

- **Cause**: Usually caused by bypassing `erk build` and invoking `electron-builder` directly, or missing `CSC_FOR_PULL_REQUEST=true` on PR-triggered workflows.
- **Fix**: Ensure CI runs via `.github/workflows/release.yml` (or `npx erk build` locally), and double-check that the public key is in **Variables** (`SPARKLE_PUBLIC_ED_KEY`) and the private key is in **Secrets** (`SPARKLE_PRIVATE_KEY`).

### 6. Error: Scoped package name `"@scope/app"` cannot be used in installer filenames

- **Cause**: Scoped npm names (`@scope/name`) contain `/` and cannot be used directly in cross-platform installer filenames or URLs (when running with a Chinese locale, the CLI reports `包名 "@scope/app" 不能用于安装包文件名`).
- **Fix**: Keep your `package.json` `name` unchanged and set `artifacts.baseName` in `release-kit.config.json` (letters, digits, `-`, `_`, `.` only):

```json
{
  "artifacts": {
    "baseName": "my-app"
  }
}
```

### 7. Can a self-signed certificate verify the signing pipeline?

- **It exercises the code path; it cannot be shipped.** A self-signed certificate runs the "certificate configured" path end to end: `CSC_LINK` imported into a keychain, `codesign` signing with that identity, `Get-AuthenticodeSignature` and electron-updater reading the publisher back. But it fails Gatekeeper ("cannot verify the developer") and SmartScreen ("unknown publisher"), so it is for self-tests and CI only.
- **macOS: trust the certificate first.** electron-builder only accepts "valid" identities (`security find-identity -v`). An untrusted self-signed certificate is filtered out and packaging **skips signing instead of failing** — the log says `skipped macOS application code signing … 0 valid identities found`. Run `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain cert.pem` before building in CI.
- **Windows: the publisher goes in two places.** `win.signtoolOptions.publisherName` (the valid location in electron-builder 26; top-level `win.publisherName` fails schema validation) and `publish.publisherName` (**an array**). The latter decides whether `app-update.yml` carries a `publisherName`: app-builder-lib only writes the certificate's publisher automatically when `win.forceCodeSigning` is on, so set it explicitly. Without it electron-updater's `verifySignature()` returns `null` and **the publisher is not verified at update time at all**.

```yaml
win:
  signtoolOptions:
    publisherName: 'My Company Ltd'
publish:
  publisherName:
    - 'My Company Ltd'
```

- **Reference implementation**: `.github/workflows/selftest-signing.yml` with `examples/plain/signing-builder.yml` (certificates generated on the fly, no private key in the repo). Note that electron-builder 26 always passes `--timestamp` when signing on macOS (`@electron/osx-sign` behaviour; `mac.timestamp` cannot turn it off), so every nested binary asks Apple's timestamp server once — that step can dominate a self-test run.

---

## Networking & Version Gate

### 8. Customizing download mirrors (e.g. `.npmrc`)

- **Note**: Sparkle and compile-time headers are fetched from GitHub Releases and Electron's official URLs (overridable via `sparkle.headers.url`). Dependency installation and Electron binary downloads honor your project's own `.npmrc` settings—the kit never overrides mirror environment variables.

### 9. Will merging a docs-only PR trigger a duplicate release?

- **No**, provided that version has already been published. If the tag for the current `package.json` version (e.g. `v1.2.0`) already exists, the version gate inspects `git diff`; if all changes fall under `**/*.md`, `docs/**`, `.github/**`, or `LICENSE` (customizable via `releaseInputs`), the gate then reads the state of that tag's Release on GitHub:
  - **Published**: packaging and release are skipped and the workflow goes green.
  - **Tag only, or the Release is still a draft**: the previous release was interrupted after the tag was created. The gate does not skip: the following jobs check out the tagged commit, rebuild, and resume the release. An existing draft only gets its missing assets uploaded before it is published.
- Reading the Release state requires read access to GitHub: the workflow hands a read-only token to the version gate step only. Running `erk version` by hand needs `GH_TOKEN` or a logged-in `gh`; to check the version number only, use `erk version --dry-run`. If the state cannot be read, the gate fails instead of treating it as "skip".
- The same applies when you call `erk version` in your own workflow: give that step a read-only `GH_TOKEN` (`${{ github.token }}` in GitHub Actions). When a docs-only PR is merged after the version has shipped, the gate needs it to read the Release state and skip. A dry run (`--dry-run`) never reaches this step, so the gap is easy to miss.
- If the tagged commit is not in the current branch's history, or its version number does not match the tag, the gate refuses to resume and asks you to delete the tag and run again.

### 10. Version gate error: `package.json` and `package-lock.json` versions mismatch

- **Fix**: Avoid editing `package.json` by hand—run `npm version <new-version> --no-git-tag-version` to bump both `package.json` and `package-lock.json` together.

### 11. Release rejected: the repository is private (or the update source in the built app differs from the plan)

- **Private repository**: auto-update requires a public repository. The update sources of Sparkle and electron-updater are public download URLs (`…/releases/latest/download/<file>`) that return 404 on private repositories, so installed clients would never receive an update; baking an access token into the update source would ship it inside every installer. `erk collect` queries the repository's visibility during collection (read access only) and fails on private repositories. **Fix**: publish to a public repository.
- **Update source mismatch (Windows / Linux)**: `erk artifact-list` reads `resources/app-update.yml` from `win-unpacked` / `linux-unpacked` and compares it with the release plan; a mismatch or a missing file (electron-builder resolved no GitHub update source) fails the build job. **Fix**: check the electron-builder `publish` config (github must be the first entry with owner/repo), or point package.json's `repository` at GitHub, then rebuild.

### 12. Release rejected: the macOS build version (`CFBundleVersion`) is not higher than the previous release

This release's `CFBundleVersion` is not greater than the previous public release's. Sparkle only offers an update when the appcast's `sparkle:version` is greater than the installed app's, so this release would never reach users on the previous one — the kit therefore rejects it outright, with no override. **Fix**: raise the build number above the previous release (see [recipe 10 of the configuration guide](./configuration.md#10-build-numbers-for-macos-packages)). Common causes: a bare-counter `buildVersion` that is lower than or equal to the previous one (e.g. a value written once and forgotten), a reset counter on the build machine, or dropping the build number after a release that had one. The version-suffix form (`buildNumber`, e.g. `1.2.3.7`) cannot run into this.

### 13. How do I upgrade electron-release-kit? Why does the build job stop and say the installed kit is not paired with this workflow?

- **The dependency and the workflow ref are two separate things; change both**: the reusable workflow runs at the version named in `uses:`, while `erk build` and the other commands use the copy installed in the project. After upgrading the dependency (e.g. `npm install -D electron-release-kit@^1.9.1`), change `uses:` in `.github/workflows/release.yml` to the same version's tag (`npm ls electron-release-kit` shows the installed version).
- **The build job stops before packaging because the workflow is newer than the installed CLI**: this bites projects that reference `@v<major>`. The tag moves with every kit release, so the workflow is already on the new version while the dependency is still on the old one. The stop is deliberate — the kit will not keep packaging with an old CLI. **Fix**: upgrade the kit in the project's dependencies, or change `uses:` back to the tag matching the installed version. Projects that reference an immutable version tag (e.g. `@v1.9.1`) upgrade the workflow and the dependency together and do not run into this.
- **An upgrade needs a new release**: upgrading the dependency changes `package.json` and the lockfile, which are packaging inputs. With the version unchanged, the version gate refuses and asks you to bump the version first. Prepare the new version and its release notes with `npx erk prepare-release`, then release as usual.

### 14. Squirrel.Mac `Could not get code signature for running application` & macOS `"is damaged"` Gatekeeper prompt

- **Squirrel.Mac error (`Could not get code signature for running application` / `Code signature at URL ... did not pass validation`)**: `electron-updater` uses Squirrel.Mac on macOS, which refuses to install updates on ad-hoc signed or unsigned apps without a paid Apple Developer ID certificate. **Fix**: switch macOS updates to `electron-release-kit` (ERK), which embeds Sparkle and verifies update archives with an EdDSA (Ed25519) keypair so ad-hoc signed (`identity: "-"`) apps update natively without an Apple Developer certificate.
- **First-launch Gatekeeper prompt (`"App" is damaged and can't be opened` / `cannot verify developer`)**: Without Apple notarization, macOS quarantines the **first** manually downloaded `.dmg` or `.app`. Tell users to **Right-click → Open** (or **System Settings → Privacy & Security → Open Anyway**, or run `xattr -cr /Applications/YourApp.app`) once on first launch; subsequent updates delivered through Sparkle + EdDSA do not re-trigger Gatekeeper.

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

`SPARKLE_FEED_URL` (supports `<arch>`) makes the app read the feed from your local server, `SPARKLE_DOWNLOAD_URL` points the asset URLs inside the appcast (update archive and release notes) at the same server, and `ERK_KIT_CONFIG` selects the trial config:

```bash
export ERK_KIT_CONFIG=./release-kit.trial.json
export SPARKLE_PUBLIC_ED_KEY="<your-test-public-key>"
export SPARKLE_PRIVATE_KEY="<your-test-private-key>"
export SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml"
export SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787"
feed=$(mktemp -d)   # local server root; asset URLs in the appcast are <SPARKLE_DOWNLOAD_URL>/v<version>/…

# Older version (e.g. 1.0.0): install it to rehearse "update found → download → verify → replace & relaunch"
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.0
npx erk mac-artifacts arm64

# Newer version (e.g. 1.0.1): package, sign the appcast, then put its artifacts under the server root
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.1
npx erk mac-artifacts arm64
mkdir -p "$feed/v1.0.1"
cp dist/appcast-arm64.xml "$feed/"
cp dist/<package-name>-1.0.1-mac-arm64.zip dist/release-notes-v1.0.1.md "$feed/v1.0.1/"

# Serve the directory on port 8787: its root is the base URL of every asset in the appcast
python3 -m http.server 8787 --directory "$feed"
```

`SPARKLE_DOWNLOAD_URL` is not optional: with only `SPARKLE_FEED_URL` changed, the app fetches the appcast locally but then tries to download a version that does not exist from GitHub.

If your script patches binaries and needs to re-sign archives or regenerate `appcast` files, use [`electron-release-kit/sparkle`](./api.md#low-level-helpers-for-trial-tooling-electron-release-kitsparkle).

### Step 3: Example app test switches (optional)

The bundled `examples/plain` app supports six environment flags for automated local testing:

| Variable                        | Effect                                                                                                                                                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERK_EXAMPLE_CHECK=1`           | Automatically calls `sparkle.checkForUpdates()` once ready                                                                                                                                                                                                              |
| `ERK_EXAMPLE_HEADLESS=1`        | Headless mode: every Sparkle prompt is answered with “Install” automatically and no dialog is shown; for scripted upgrade rehearsals (same path locally and in CI)                                                                                                      |
| `ERK_EXAMPLE_CUSTOM_UI=1\|auto` | Custom update UI (`ui: 'custom'`): no native window at all; the example draws its own update window with a download progress bar and answers with `acceptUpdate()` / `cancelUpdate()`. `1` waits for the user; `auto` answers “Install” for upgrade rehearsals          |
| `ERK_EXAMPLE_EU_FEED=<url>`     | Windows / Linux only: points the app's electron-updater at this update server, checks, downloads, then silently installs and relaunches. When unset, electron-updater is never loaded                                                                                   |
| `ERK_EXAMPLE_QUIT_ON=<event>`   | Quits automatically upon receiving the named event (e.g. `downloaded`). Note: quitting discards the unconfirmed update and does not trigger installation — install via the standard dialog's “Install” button, the headless mode above, or the custom UI in `auto` mode |
| `ERK_EXAMPLE_EVENT_LOG=<file>`  | Appends every Sparkle event synchronously to a file (stdout can be lost when Sparkle relaunches the process)                                                                                                                                                            |
