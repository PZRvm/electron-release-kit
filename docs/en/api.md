# Main-Process API & CLI Reference

[简体中文](../api.md) · [繁體中文](../zh-TW/api.md) · [English](./api.md)

[Back to README](../../README.md) · [Configuration](./configuration.md) · [How It Works](./how-it-works.md) · [FAQ](./faq.md)

## Table of Contents

- [Main-Process Integration (electron-release-kit/main)](#main-process-integration-electron-release-kitmain)
- [Sparkle Event Lifecycle](#sparkle-event-lifecycle)
- [API Reference](#api-reference)
- [erk CLI Reference](#erk-cli-reference)
- [Low-Level Helpers for Trial Tooling (electron-release-kit/sparkle)](#low-level-helpers-for-trial-tooling-electron-release-kitsparkle)

---

## Main-Process Integration (`electron-release-kit/main`)

The main-process wrapper has **zero runtime dependencies** and works with both ESM and CommonJS. Windows continues to use your existing `electron-updater` logic.

> **Where to install**: If your main process is **not** bundled (Webpack / Vite / esbuild), install `electron-release-kit` in `dependencies`; if your main process is bundled, `devDependencies` is sufficient.

### ESM Example

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle is about to replace the app and relaunch: perform synchronous cleanup only
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Help',
        submenu: [
          {
            label: 'Check for Updates',
            enabled: sparkle.available,
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
})
```

### CommonJS Example

```js
const { app, Menu } = require('electron')
const { initSparkle } = require('electron-release-kit/main')
```

### Graceful Degradation

Initialization failures **never throw uncaught exceptions**: on non-macOS platforms, in unpackaged local dev mode, or if the native bridge fails to load, the app launches normally with `sparkle.available === false` and logs the reason (`sparkle.reason`).

---

## Sparkle Event Lifecycle

![Sparkle Main-Process Event Lifecycle](../assets/en/sparkle-event-lifecycle.png)

| Event                 | Payload                                                                                                      | Timing & Notes                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `found`               | `{ type: 'found', version: string, date: number, stage?: 'not-downloaded' \| 'downloaded' \| 'installing' }` | A new version is available. `standard` mode shows Sparkle's prompt; in `custom` mode the host draws its own UI. `stage` is provided in `custom` mode only; see the `ui` option |
| `not-found`           | `{ type: 'not-found' }`                                                                                      | Already on the latest version; transitions to `cycle-finished`                                                                                                                 |
| `download-progress`   | `{ type: 'download-progress', receivedBytes: number, expectedBytes: number, percent: number }`               | **`custom` mode only**: download progress in bytes and percent; `expectedBytes` of `0` means the total size is unknown                                                         |
| `extraction-progress` | `{ type: 'extraction-progress', percent: number }`                                                           | **`custom` mode only**: extraction progress (0-100)                                                                                                                            |
| `downloaded`          | `{ type: 'downloaded', version: string }`                                                                    | Download finished. **⚠️ Not verified yet**—signature failures transition to `cycle-finished` and never emit `will-install`                                                     |
| `ready-to-install`    | `{ type: 'ready-to-install', version: string }`                                                              | **`custom` mode only**: verification and extraction finished; call `acceptUpdate()` to install or `cancelUpdate()` to postpone                                                 |
| `will-install`        | `{ type: 'will-install', version: string }`                                                                  | EdDSA verification succeeded and Sparkle is about to relaunch. Run **synchronous** cleanup here (e.g. flushing state)                                                          |
| `cycle-finished`      | `{ type: 'cycle-finished', message?: string, signature?: boolean }`                                          | Update session ended; `signature: true` indicates EdDSA verification failed                                                                                                    |

With `ui: 'custom'` the host draws its own update UI, so the flow gains two prompts that wait for the host and two progress events:

![Sparkle event lifecycle with a custom update UI (ui: 'custom')](../assets/en/sparkle-custom-ui-lifecycle.png)

---

## API Reference

Full TypeScript declarations live in [`src/main/index.d.ts`](../../src/main/index.d.ts).

### Entry Functions

| Function                  | Description                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `initSparkle(options?)`   | Creates and immediately initializes a `Sparkle` instance. Must be called on the main thread after `app.whenReady()` |
| `createSparkle(options?)` | Creates a `Sparkle` instance without initializing; call `sparkle.init(onEvent?)` when ready                         |

### `SparkleOptions`

- `onEvent?: (event: SparkleEvent) => void` — Listener invoked for every update event (you can also subscribe later via `sparkle.on()`). An exception thrown by a listener is logged (`console.error`, with stack); the remaining listeners still run.
- `ui?: 'standard' | 'custom' | 'none'` — Update UI driver (default `'standard'`).
  - `'standard'`: Sparkle's native update dialogs (the previous `interactive: true` behavior).
  - `'custom'`: **no native windows at all**; the host app draws its entire update UI. The update-found and ready-to-install prompts are no longer auto-answered. They are stashed and announced to JavaScript as `found` (with an extra `stage` field) / `ready-to-install`, and Sparkle waits for the host to call `acceptUpdate()` (install) or `cancelUpdate()` (postpone / cancel the download). Download and extraction progress arrive as `download-progress` / `extraction-progress` events (bytes and percent). The bridge must support the command surface: an old bridge (1.8.x) is rejected with `bridge-invalid`.
    - `stage` on `found` decides what `acceptUpdate()` does: `'not-downloaded'` starts the download; `'downloaded'` means the update was already downloaded and only needs extracting; `'installing'` means an earlier install did not finish before the app quit, so answering "install" **resumes installation and quits right away** — treat it like "ready" and wait for the user.
    - The host decides when to check (via `checkForUpdates()`): Sparkle's "check for updates automatically?" permission prompt is answered with "no", so nothing is downloaded silently in the background. Apps that do want automatic checks set `SUEnableAutomaticChecks` in `Info.plist`.
    - If the app cancels or delays quitting, the install simply waits until the app quits on its own; when to quit again is up to the host.
    - Like the headless mode, it cannot answer OS authorization dialogs.
  - `'none'`: headless, auto-answers every prompt with "Install" (the previous `interactive: false` behavior, kept for compatibility); intended for CI upgrade tests and scripted rehearsals.
  - `none`: when the app delays termination the driver retries the quit request immediately, and an app that keeps blocking termination stalls the flow — upgrade rehearsals require apps that do not block quitting.
  - `ui` only takes effect on the first initialization; when multiple instances share the updater, the first instance wins.
- `interactive?: boolean` — **Deprecated** legacy option: `false` is equivalent to `ui: 'none'`, anything else to `ui: 'standard'`. It is ignored when `ui` is given.
- `bridgePath?: () => string` — Override path to `bridge.node` (defaults to `process.resourcesPath/sparkle/bridge.node`).
- `load?: (bridgePath: string) => unknown` / `platform?: string` — Primarily for test injection.

### `Sparkle` Instance

| Member                         | Type / Return | Description                                                                                                                                                                                                                                     |
| ------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparkle.available`            | `boolean`     | `true` when the native bridge is ready                                                                                                                                                                                                          |
| `sparkle.reason`               | `string`      | Reason when unavailable: `unsupported-platform` (non-macOS), `bridge-missing` (unpackaged dev mode), `bridge-invalid` (incomplete exports), or `init-failed` (load/start failure); an empty string while available                              |
| `sparkle.init(onEvent?)`       | `boolean`     | Initializes Sparkle manually; subsequent calls are no-ops                                                                                                                                                                                       |
| `sparkle.checkForUpdates()`    | `boolean`     | Opens the standard Sparkle update UI. Ignored (returns `false`) if unavailable or an update cycle is already active                                                                                                                             |
| `sparkle.canCheckForUpdates()` | `boolean`     | Returns `true` when Sparkle is ready to start a new check (useful for polling or disabling menu items)                                                                                                                                          |
| `sparkle.acceptUpdate()`       | `boolean`     | **`custom` mode only**: answers the stashed found / ready-to-install prompt with "Install". Returns `false` (no throw) when nothing is pending                                                                                                  |
| `sparkle.cancelUpdate()`       | `boolean`     | **`custom` mode only**: answers the stashed prompt with "Dismiss", or cancels an in-flight download. Returns `false` (no throw) when nothing is pending                                                                                         |
| `sparkle.on(type, listener)`   | `() => void`  | Subscribes to a specific event type and returns an unsubscribe function. An exception thrown by one listener is logged (`console.error`, with stack); the remaining listeners still run, and the update flow and other instances are unaffected |
| `sparkle.dispose()`            | `void`        | Stops this instance from receiving events: after disposal neither `on` subscriptions nor `onEvent` fire; the already-started updater and other instances are unaffected. Calling it again has no effect                                         |

> The native bridge only exports `init`, `checkForUpdates`, `canCheckForUpdates`, `acceptUpdate`, and `cancelUpdate`, plus the read-only `buildInfo` string; UI, download, EdDSA verification, and app replacement are all handled by official `Sparkle.framework`.

---

## `erk` CLI Reference

Installing the package exposes two identical CLI commands: `npx erk <command>` and `npx electron-release-kit <command>`.

**Trilingual CLI (`zh-CN` / `zh-TW` / `en`)**: Running `npx erk init` in an interactive terminal prompts you to pick `1) English`, `2) 简体中文`, or `3) 繁體中文`. In non-interactive mode (or to skip the prompt), `init`, `prepare-release`, `keys generate`, `keys check`, and help output accept `--lang <zh-CN|zh-TW|en>` or the `ERK_LANG` environment variable; otherwise they fall back to `LC_ALL` / `LC_MESSAGES` / `LANG` (defaulting to `zh-CN`).

### Everyday Commands

| Command                     | Description                                                                                                                                                                     | Example                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `init [options]`            | Writes `.github/workflows/release.yml`; pass `--print` to preview without writing                                                                                               | `npx erk init --lang en --branch main --head-branch dev` |
| `prepare-release [--print]` | Prepare the app version and release notes interactively                                                                                                                         | `npx erk prepare-release`                                |
| `keys generate`             | Generates a Sparkle EdDSA key pair (`--stdout` prints both, `--out <path>` writes private key outside project; refuses to overwrite an existing file unless `--force` is given) | `npx erk keys generate --stdout --lang en`               |
| `keys check`                | Verifies that `SPARKLE_PUBLIC_ED_KEY` and `SPARKLE_PRIVATE_KEY` are valid and match                                                                                             | `npx erk keys check --lang en`                           |
| `build [args]`              | Invokes `electron-builder` with the generated release config, forwarding all flags                                                                                              | `npx erk build --mac --arm64`                            |
| `headers <version>`         | Downloads Electron headers and prints SHA-256 for `sparkle.headers.sha256`                                                                                                      | `npx erk headers 33.4.11`                                |

Options for `init`: `--branch` (default `main`), `--head-branch` (restrict source PR branch), `--working-directory` (default `.`), `--build-command` (default `npm run build`), `--workflow-ref` (workflow ref; defaults to the immutable `v<full kit version>` tag, falling back to `v<major>` with a notice when the kit version is not a stable release), `--lang <zh-CN|zh-TW|en>`, `--print`.

#### `prepare-release`

Run `npx erk prepare-release` from the directory containing the app's `package.json`. Choose `patch`, `minor`, `major`, or enter a stable version. The wizard previews the version and files, then invokes npm to update `package.json` and existing npm lockfiles after confirmation.

The wizard validates and reuses existing Markdown for the selected version. To generate notes, enter one change per line and end with a blank line. The path follows `releaseNotes.file`. The suggested directory for a wildcard is `YYYY-MM`. With `releaseNotes.strict: false`, you can skip writing notes and use the default text.

With [`releaseNotes.translations`](./configuration.md#localized-release-notes), the wizard only generates the default file. If that file already exists, the wizard also validates every configured translation before reusing it. Commit the version files, default notes and translations together.

Use `--print` to go through the prompts and preview the result. After writing the files, review `git diff` and `git status`, run `npx erk version --dry-run`, and follow your repository's release PR workflow. CI creates the tag and Release after the PR merges.

### Workflow-Internal & Self-Test Commands

These commands are invoked inside the reusable GitHub Actions workflow and CI self-tests; you normally do not need to run them by hand. The exception is `erk appcast`: it is run by hand in self-hosted projects that do not publish through GitHub:

| Command                                                                                                              | Purpose                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version [--dry-run]`                                                                                                | Version gate run before `npm ci` (Node built-ins only); outputs `version` and `publish`, plus `ref` (the commit to build) when resuming an interrupted release. Tag checks use local tags; CI checks out with `fetch-depth: 0`                                                                                                                                                                             |
| `workflow-check`                                                                                                     | Verifies the installed `electron-release-kit` matches the calling workflow: same major, and it recognizes every CLI capability the workflow declares (`ERK_WORKFLOW_REQUIRES`, e.g. `release-plan@1.4.0`); when it recognizes them all it prints the confirmation line `erk-workflow-capabilities: ok`, which the workflow requires (CLIs older than 1.4.0 do not know this convention and never print it) |
| `mac-artifacts <arm64\|x64> [--config <file>]`                                                                       | macOS finalization: cross-check the app inside the update ZIP and the DMG, `codesign` verify, bridge load smoke, `appcast-*.xml` generation, `hdiutil verify`. The private key is used only here and handed to `sign_update` via stdin — never passed to any child process                                                                                                                                 |
| `appcast <update.zip> --notes <release-notes.md> [--base <download-base>] [--releases <releases-url>] [--out <dir>]` | Self-hosted publishing: verify the update archive and release notes, then sign the archive and generate `appcast-<arch>.xml`. Needs no GitHub and no build manifest; see below for the validation checklist and upload order                                                                                                                                                                               |
| `artifact-list <mac\|win\|linux> <arch> [--config <file>]`                                                           | Lists build artifacts to upload for the target                                                                                                                                                                                                                                                                                                                                                             |
| `collect <artifacts-dir> <output-dir> [--plan <file>]`                                                               | Collects and cross-validates every declared target build, then compares against the previous public release (dropping an architecture or raising the minimum macOS version is rejected); `--plan` also writes a release plan                                                                                                                                                                               |
| `checksums <assets-dir> [artifacts-dir] [--plan <file>]`                                                             | Writes `SHA256SUMS.txt`. With an existing `--plan`, verifies the assets and release body against the plan. Providing the build artifacts directory also checks update manifests and release compatibility                                                                                                                                                                                                  |
| `publish <assets-dir> [artifacts-dir] [--plan <file>]`                                                               | Atomically publishes the GitHub Release. With `--plan` it trusts only the release plan and the verified assets and needs none of the project's config or dependencies; without `--plan`, the artifacts directory is required when macOS targets are declared (the appcast must be checked)                                                                                                                 |
| `native-smoke --arch <arch> --electron <path> [--bridge <file>]`                                                     | Compiles the native bridge and load-smokes it in the specified Electron binary                                                                                                                                                                                                                                                                                                                             |

#### `erk appcast`

For self-hosted projects: after electron-builder (wired to the kit's afterPack hook) has produced the update archive, one command runs "verify the archive and the release notes → sign → generate the appcast → self-validate". It depends on neither GitHub nor an ERK build manifest: every piece of identity information is read from the update archive itself. The private key is taken from `SPARKLE_PRIVATE_KEY` and handed to official `sign_update` via stdin, never given to any child process; `--base` defaults to the `SPARKLE_DOWNLOAD_URL` environment variable and errors out when neither is set (non-HTTPS addresses require `sparkle.allowInsecureFeed: true` in `release-kit.config.json`).

**Update archive validation** (any failure means no signing and no output files):

1. The archive is a valid ZIP;
2. After extraction there is exactly one top-level `.app`;
3. `Info.plist`: `CFBundleIdentifier` and `CFBundleName` non-empty; `CFBundleShortVersionString` a stable version (X.Y.Z); `CFBundleVersion` a supported build version; `LSMinimumSystemVersion` non-empty;
4. It is an app the kit's afterPack hook embedded Sparkle into: a valid `SUPublicEDKey`, an http(s) `SUFeedURL`, and both `Sparkle.framework` and `bridge.node` present;
5. The main binary's architecture is arm64 or x64;
6. `codesign --verify --deep --strict` passes — a broken signature means the app would not launch after install, so it is rejected here.

**Release notes validation**: the file exists; after stripping the BOM and front matter the body is non-empty and within `releaseNotes.maxLength` (default 12000); the version appears in the file name or in the first heading of the body, so notes from the wrong version are rejected.

**Key checks**: the private key must pair with the `SUPublicEDKey` embedded in the archive (so the app accepts the update); when `SPARKLE_PUBLIC_ED_KEY` is set in the environment it must match the embedded key. `sparkle.signedFeed` is explicitly reported as not supported yet.

**Generation and self-validation**: the enclosure URL is `<base>/v<version>/<archive file name>` and the release notes URL is `<base>/v<version>/<notes file name>` — real file names, no kit naming convention required; `--releases` becomes the "full release notes" link, and the element is omitted when it is not given. `appcast-<arch>.xml` is written only after it passes self-validation (with the public key embedded in the archive), next to the archive or in the `--out` directory.

**Upload order**: the command ends by listing three files. Upload the archive and the release notes to `<base>/v<version>/` first, then replace the old file in the feed root with the new `appcast-<arch>.xml` (the feed is the address `SPARKLE_FEED_URL` points to; the command reminds you when it is unset).

> `publish` and the previous-release comparison in `collect` go through the `gh` CLI. When gh's release subcommands locate a release by tag, they query published releases (REST) first, then look up drafts by pending tag via GraphQL — this lookup is only reliable since gh v2.21.0 (2022-12); older versions have a known issue where a draft cannot be found by tag (cli/cli#6198). The environment that runs publishing should have gh v2.21.0 or newer.

---

## Low-Level Helpers for Trial Tooling (`electron-release-kit/sparkle`)

For local upgrade testing scripts (re-signing patched builds, rendering local `appcast` files, and validating archives), import the ESM helpers below (**not needed for production CI releases**):

```js
import {
  prepareSparkleSdk,
  signArchive,
  renderAppcast,
  releaseUrls,
  validateArchive,
  validateAppcast
} from 'electron-release-kit/sparkle'
```

| Export                                           | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepareSparkleSdk({ projectDir, log? })`        | Downloads and verifies the pinned Sparkle SDK from `sdk/sparkle.json`, returning its extracted directory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `signArchive(file, sdkRoot, { privateKey }?)`    | Signs an update ZIP with official `sign_update`. The private key comes from the argument or `SPARKLE_PRIVATE_KEY` and is passed via stdin only; it is absent from the child process's environment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `renderAppcast(input)`                           | Renders the single-version `appcast` XML expected by the kit. When `buildVersion` is given it becomes `sparkle:version` (the app's actual `CFBundleVersion`, which Sparkle compares) and `version` is used for `sparkle:shortVersionString` and the title; without it the two are the same. With `notesSignature`/`notesLength` the release-notes signature and size go into `sparkle:releaseNotesLink` attributes; with `feedSignature` a Sparkle signature block is appended at the end of the file (`sparkle.signedFeed`)                                                                                                                                                                            |
| `releaseUrls(repository)`                        | Returns GitHub Release `feed(arch)`, `download(version)`, and `releases` URLs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `validateArchive(file, expected)`                | Validates `Info.plist` and main binary architecture inside an update ZIP (types must match too); also compares `CFBundleIdentifier` when the target provides `appId`, and `CFBundleVersion` when it provides `buildVersion` (otherwise it must equal `version`)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `validateAppcast(directory, expected, options?)` | Byte-for-byte compares `appcast` XML and verifies archive size & EdDSA signature; signatures must be canonical Base64 — only the top 2 bits of the character before `==` participate in decoding, so alternative encodings within the same group decode identically but are never written by the kit (always rejected). `expected.date` (the build manifest's `builtAt`) must match exactly when provided, and so must `sparkle:version` when `expected.buildVersion` is given; when `expected.sparkle.signedFeed` is true, a Sparkle signature block at the end of the file is also required and the feed's own EdDSA signature is verified with the public key (the release notes must be signed too) |

This subpath is ESM-only. Full type declarations are in [`src/sparkle/index.d.ts`](../../src/sparkle/index.d.ts).
