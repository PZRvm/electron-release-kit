# electron-release-kit

[English](https://github.com/PZRvm/electron-release-kit/blob/main/README.md) · [简体中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-CN.md) · [繁體中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-TW.md) | **[View on npm](https://www.npmjs.com/package/electron-release-kit)** · **[Project site](https://pzrvm.github.io/electron-release-kit/)** · [中文文档（Electron 自动更新与打包发布）](https://pzrvm.github.io/electron-release-kit/zh-CN/)

[![npm version](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

**`electron-release-kit` (Electron Release Kit / ERK) is an installable npm package providing the `erk` CLI, the zero-dependency `electron-release-kit/main` Sparkle wrapper, and a reusable GitHub Actions workflow (`release.yml`) for existing `electron-builder` apps — not a starter or template repository.**

Choose one or more platforms (`macOS`, `Windows`, `Linux`). A single reusable workflow builds and verifies every package before publishing them together in one GitHub Release, replacing Squirrel.Mac on macOS so ad-hoc signed apps do not hit `Could not get code signature for running application`.

- **macOS** — Sparkle verifies updates with EdDSA, even **without an Apple Developer certificate**.
- **Windows** — Ship NSIS installers with automatic updates via `electron-updater`.
- **Linux** — Publish AppImage packages and update metadata.

[5-step quickstart](#5-step-quickstart) · [Try a macOS update](#live-demo) · [Electron release guide](https://pzrvm.github.io/electron-release-kit/electron-release/) · [Electron in-app updates](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)

![electron-release-kit architecture overview](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/en/architecture-overview.png)

## Live demo

[electron-release-kit-demo](https://github.com/PZRvm/electron-release-kit-demo) is a **separate example repository** that installs `electron-release-kit` and calls its reusable `release.yml` workflow to publish a minimal Electron app. The app uses ad-hoc signing on macOS without an Apple Developer certificate, and Sparkle verifies each update with EdDSA.

- **Try it in 30 seconds**: download the v1.0.0 DMG ([Apple silicon](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-arm64.dmg) / [Intel](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-x64.dmg)) → allow it past Gatekeeper on first launch (Right-click → Open, or System Settings → Privacy & Security → Open Anyway) → click "Check for Updates" → Sparkle's native update window → automatic restart and upgrade to `v1.0.1`.
- **Real release record**: inspect the [GitHub Actions run](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485) that published `v1.0.0` and the corresponding [v1.0.0 Release](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0).
- **Optional sample starter**: that separate demo repository is marked as a GitHub Template if you want to explore a working sample via **Use this template**; for existing apps, install `electron-release-kit` directly via npm.

## Why electron-release-kit?

| Pain point                                                   | How `electron-release-kit` solves it                                                                                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No Apple Developer certificate for macOS auto-updates**    | Embeds the official Sparkle framework and verifies updates with an **EdDSA (Ed25519) signature**, so the app itself only needs ad-hoc signing (`identity: "-"`)                   |
| **Three targets built separately with mismatched manifests** | One workflow builds `macOS arm64`, `macOS x64`, and `Windows x64` in parallel (plus optional Windows arm64 and Linux), then cross-checks `appcast-*.xml` and `latest*.yml`        |
| **Partial uploads or overwritten releases on CI failure**    | **Atomic publishing**: uploads everything to a draft Release first, verifies remote file sizes and SHA-256 digests, and only then publishes; never overwrites an existing release |
| **Framework or bundler lock-in**                             | Zero runtime dependencies in the main-process wrapper; works with ESM or CommonJS, React, Vue, Svelte, or plain HTML without touching your `electron-builder` config              |
| **Doc-only PRs triggering redundant builds**                 | Runs a zero-dependency **version gate** before `npm ci` and skips packaging automatically when the tag already exists, that version is published, and only docs changed           |

### Quick comparison & scope

| Tool                                    | macOS auto-update without Apple Developer cert  | Windows / Linux updates              | Atomic GitHub Release verification        |
| --------------------------------------- | ----------------------------------------------- | ------------------------------------ | ----------------------------------------- |
| **`electron-release-kit` (ERK)**        | Yes — Sparkle + EdDSA (ad-hoc `identity: "-"`)  | NSIS + AppImage (`electron-updater`) | Yes — draft upload + size & SHA-256 check |
| `electron-updater` alone (Squirrel.Mac) | No — Squirrel.Mac requires Apple code signature | NSIS / AppImage / deb                | No — per-job upload                       |
| `update-electron-app`                   | No — requires Apple signing & notarization      | Squirrel.Windows / Linux deb/rpm     | No — `update.electronjs.org` service      |
| Electron Forge                          | No — Squirrel.Mac requires Apple signing        | Squirrel.Windows / Linux             | No — `@electron-forge/publisher-github`   |

> **Scope & trade-offs**: Requires a **public** GitHub repository and `electron-builder` 26.x (`Node.js >= 20`); Windows uses NSIS and Linux uses AppImage. Un-notarized first-time `.dmg` installs still trigger macOS Gatekeeper once, and your EdDSA key pair must be preserved for the lifetime of the app.

## Prerequisites

- Your app is packaged with `electron-builder` 26.x and has a production build command (such as `npm run build`). See the [Dependency Support Matrix](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md#dependency-support-matrix) in the configuration guide for the full set of supported versions.
- `package.json` has a stable `version` (`X.Y.Z`).
- Your GitHub repository is declared in the `publish` section of your `electron-builder` config or in `package.json`'s `repository` field.
- CI runs on Node.js 20 or later.

---

## 5-Step Quickstart

The animation below shows steps 1–3 in the terminal (both `npx erk` and `npx electron-release-kit` work identically):

![CLI quickstart demo](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/en/quickstart-cli.gif)

### Step 1: Install

```bash
npm install -D electron-release-kit
```

> **Note**: If your main process is **not** processed by a bundler, run `npm install electron-release-kit` to add it to `dependencies` so `electron-release-kit/main` is included in the packaged app.

### Step 2: Generate the release workflow

```bash
npx erk init
```

> Running `npx erk init` in an interactive terminal prompts you to choose **English / 简体中文 / 繁體中文**. You can also pass `--lang zh-CN|zh-TW|en` or set `ERK_LANG` to skip the prompt (or let it auto-detect your system locale in CI/scripts).

This creates `.github/workflows/release.yml`, which calls the reusable workflow hosted in this repository (or copy it manually):

<!-- prettier-ignore -->
```yaml
name: Release

on:
  pull_request:
    branches: ["main"]
    types: [closed]

jobs:
  release:
    if: >-
      github.event.pull_request.merged == true &&
      github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.9.1
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

> **Workflow ref**: `erk init` pins the ref to the **immutable version tag** matching your installed kit (e.g. `@v1.9.1`): after upgrading the kit, manually update the `uses:` line to the new version tag (`npm ls electron-release-kit` shows the installed version). To keep the previous behavior (auto-follow the moving `v<major>` tag), pass `--workflow-ref v1`. When the kit version is not a stable release (e.g. `1.4.0-beta.2`) there is no matching release tag, so `init` falls back to `@v<major>` and prints a notice. An existing `@v1` in your workflow can stay as-is: the `v<major>` tag still moves with each release — and the workflow then picks up each new kit version on its own, so upgrade the kit in your project's dependencies along with it, or the build job stops before packaging (see item 13 of the [FAQ](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/faq.md)).

Useful options (add `--print` to preview without writing a file):

```bash
# Monorepo example: target apps/desktop and only publish PRs merged from dev into main
npx erk init --lang en --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### Step 3: Generate & configure Sparkle EdDSA keys

```bash
npx erk keys generate --stdout
```

In your GitHub repository under **Settings → Secrets and variables → Actions**:

- **Variables** tab → create `SPARKLE_PUBLIC_ED_KEY` with the **public key** (line 1, not a secret)
- **Secrets** tab → create `SPARKLE_PRIVATE_KEY` with the **private key** (line 2, keep confidential)

![GitHub Repository Variables and Secrets setup](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/en/github-secrets-setup.png)

> **Important**:
>
> 1. Do **not** put `SPARKLE_PUBLIC_ED_KEY` under Secrets—the workflow reads `${{ vars.SPARKLE_PUBLIC_ED_KEY }}` from **Variables**.
> 2. **Back up `SPARKLE_PRIVATE_KEY` offline.** Installed versions only trust the public key baked into `Info.plist` at build time, so you must keep the same key pair for the lifetime of the app.

> **Apps that ship only Windows / Linux can skip this step**: when `targets` has no macOS target, no Sparkle key is needed — leave both values empty (requires 1.4.0 or later).

### Step 4: Wire "Check for Updates" in the main process

Initialize Sparkle after `app.whenReady()` and connect a menu item (Windows and Linux continue to use `electron-updater` as before):

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle is about to install and relaunch: perform synchronous cleanup only;
  // do not unconditionally call preventDefault() in before-quit.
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

CommonJS is also supported: `const { initSparkle } = require('electron-release-kit/main')`.  
Sparkle handles the update UI, download, EdDSA verification, and relaunch automatically. On non-macOS platforms or in unpackaged local dev mode, `initSparkle()` safely returns `available: false` without throwing.

**Custom in-app update UI** (no native windows): pass `ui: 'custom'` to render your own update dialog while Sparkle keeps handling download, EdDSA verification and relaunch. The stashed found / ready-to-install prompts wait for `acceptUpdate()` / `cancelUpdate()`, and download & extraction progress arrive as events:

```js
const sparkle = initSparkle({ ui: 'custom' })

sparkle.on('found', (e) => {
  // 'installing' = an earlier install never finished: accepting would install and quit right away,
  // so treat it like 'ready-to-install' and wait for the user.
  if (e.stage === 'installing') return showInstallButton()
  sparkle.acceptUpdate() // start the download
})
sparkle.on('download-progress', (e) => setProgressBar(e.percent))
sparkle.on('extraction-progress', (e) => setExtractingLabel(e.percent))
sparkle.on('ready-to-install', () => showInstallButton()) // -> acceptUpdate() to install & relaunch
sparkle.on('cycle-finished', () => resetUi())
```

In `custom` mode the host decides when to check: Sparkle's "check for updates automatically?" prompt is answered with "no", so nothing downloads in the background (opt in with `SUEnableAutomaticChecks` in `Info.plist`), and if the app cancels or delays quitting, the install simply waits until the app quits.

See [`docs/api.md`](docs/api.md) for the full event table and the `standard` / `custom` / `none` mode comparison.

To handle all three platforms from a single function, route `darwin` to Sparkle and `win32` / `linux` to `electron-updater`:

```js
if (process.platform === 'darwin') {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
} else {
  const { autoUpdater } = await import('electron-updater')
  autoUpdater.checkForUpdatesAndNotify()
}
```

### Step 5: Add release notes and merge a PR

Run the release wizard from the directory containing the app's `package.json`. Choose `patch`, `minor`, `major`, or a specific version, then decide whether to generate a Markdown file for the release. Confirm to update the version and npm lockfiles. Use `--print` to preview.

```bash
npx erk prepare-release
```

The wizard reuses existing notes for the target version. With `releaseNotes.strict: false`, you can skip writing notes and use the default text. [Release wizard](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/api.md#prepare-release)

For [localized release notes](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md#localized-release-notes), write the default notes in English and commit a separate Markdown file for each translation. GitHub shows language links above the English text.

1. If you write the notes by hand, name the file to match `package.json` (for example, `changelogs/release-notes-v1.2.0.md`):

   ```markdown
   ### What's New

   - Added automatic macOS background updates via Sparkle

   ### Bug Fixes

   - Fixed initial window positioning on startup
   ```

2. Commit and merge a pull request into your release branch (`main` by default). The workflow automatically runs **Version Gate → Three-Target Parallel Build → Validation & Signing → Atomic Release**:

![GitHub Actions three-target build and release pipeline](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/en/github-actions-pipeline.png)

> **First-time install note**: Users still need to install the **first Sparkle-enabled `.dmg` by hand** (EdDSA verifies updates, while Gatekeeper still applies on first launch for un-notarized apps). Every later release updates seamlessly through the feed.

---

## What gets published in each Release?

Every successful run publishes **10 required assets** with the default three targets (plus an optional Windows `.blockmap`) to a single GitHub Release — 7 of them without the Intel Mac build, and only the matching files when fewer targets are declared:

- **macOS first install**: `*-mac-arm64.dmg`, `*-mac-x64.dmg` (verified with `hdiutil verify`)
- **macOS auto-update**: `*-mac-arm64.zip`, `*-mac-x64.zip`, `appcast-arm64.xml`, `appcast-x64.xml` (EdDSA signed)
- **Windows install & update**: `*-win-x64-setup.exe`, `latest.yml` (SHA-512 verified), `*.blockmap` (optional)
- **Notes & checksums**: `release-notes-v<version>.md`, `SHA256SUMS.txt`

See [Release Assets](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md#release-assets) for details on every file.

Declare the optional targets to publish more. `win-arm64` adds `*-win-arm64-setup.exe` and its `.blockmap`; both Windows installers share one `latest.yml` (x64 listed first), and `electron-updater` picks the entry for the device architecture. `linux-x64` / `linux-arm64` add `*-linux-x86_64.AppImage` / `*-linux-arm64.AppImage` plus `latest-linux.yml` / `latest-linux-arm64.yml`; auto-update on Linux uses `electron-updater` with AppImage, the same as on Windows. Windows arm64 requires `electron-updater` 6.6.4 or later in your app.

## Choose which platforms to release

Each app decides this in its own `release-kit.config.json` (app root); nothing changes in this repository. Without a `targets` key, the original three targets are built and published. Pick any of the six targets — listing just a few is fine. For example, an app that does not support Intel Macs yet ships only macOS Apple Silicon and Windows x64:

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

The workflow then starts only the listed targets, and `collect` / `publish` validate only those. A build for an unlisted target fails the run instead of being published silently.

A single platform works too. When `targets` has no macOS target, no Sparkle key is needed (`sparkle-public-ed-key` and `SPARKLE_PRIVATE_KEY` can both be left empty) — for example, a Windows-only app:

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

Windows arm64 and Linux are opt-in: list them to build and publish them.

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

| What you want to publish                                          | Supported                      |
| ----------------------------------------------------------------- | ------------------------------ |
| The three default targets (macOS arm64, macOS x64, Windows x64)   | ✅                             |
| macOS Apple Silicon + Windows x64                                 | ✅                             |
| macOS only (Apple Silicon and/or Intel)                           | ✅                             |
| Windows only (x64 and/or arm64)                                   | ✅                             |
| Windows arm64 (optional)                                          | ✅                             |
| Linux AppImage for x64 / arm64 (optional; Linux only is fine too) | ✅                             |
| Empty `targets`                                                   | ❌ declare at least one target |

**Trust model for updates**: macOS update archives are verified by Sparkle via EdDSA (the app inside is additionally ad-hoc or developer signed); Windows and Linux installers have **no** independent origin verification — `electron-updater` in the app only checks the SHA-512 and filename from the update manifest. The update origin for those two platforms is the GitHub Release itself: anyone who can rewrite the repository's Releases can swap the installers. For a stronger guarantee, configure a Windows code-signing certificate (see the optional Secrets in the configuration guide); on Linux a checksum is currently the only layer.

`targets` requires electron-release-kit 1.2.0 or later; a single-platform release (or any `targets` list without macOS) requires 1.4.0 or later; `win-arm64` and the Linux targets require 1.3.0 or later. Older versions reject unknown keys. See [Configuration](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md#full-configuration-schema) for the full reference.

## Common workflow inputs

| Input                   | Default            | Description                                                                                                            |
| ----------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `build-command`         | **required**       | Command that produces the production build (e.g. `npm run build`)                                                      |
| `sparkle-public-ed-key` | required for macOS | Sparkle EdDSA public key (stored in repository Variable, not a secret); leave empty when `targets` has no macOS target |
| `working-directory`     | `.`                | Directory of the app; use for monorepos                                                                                |
| `head-branch`           | empty              | Publish only pull requests merged from this branch (empty allows any)                                                  |
| `output-directory`      | `dist`             | Output directory of `electron-builder`                                                                                 |
| `lint-command`          | empty              | Optional check command run before building                                                                             |
| `dry-run`               | `false`            | Build, sign, and validate only; create no git tag or Release                                                           |

See [Configuration](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md#workflow-inputs--secrets) for the full input list and `release-kit.config.json`.

---

## Documentation

| Guide                                                                 | Site                                                                         | Source                                                                                       |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Quickstart & 5-step setup                                             | [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)       | [Docs overview](https://pzrvm.github.io/electron-release-kit/docs/)                          |
| Configuration (`release-kit.config.json`, monorepos, workflow inputs) | [Configuration](https://pzrvm.github.io/electron-release-kit/configuration/) | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md) |
| Main-process API & `erk` CLI (`sparkle`, `prepare-release`)           | [API & CLI](https://pzrvm.github.io/electron-release-kit/api/)               | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/api.md)           |
| How It Works (5-stage pipeline, security boundaries, headers)         | [How it works](https://pzrvm.github.io/electron-release-kit/how-it-works/)   | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)  |
| FAQ & Local Debugging (signing, quit behavior, local feed test)       | [FAQ & Debugging](https://pzrvm.github.io/electron-release-kit/faq/)         | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/faq.md)           |
| Development & Publishing (CI self-tests, npm Trusted Publisher)       | —                                                                            | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/development.md)   |

### Topic Guides

- [Electron Release on GitHub](https://pzrvm.github.io/electron-release-kit/electron-release/) · [GitHub Actions CI/CD](https://pzrvm.github.io/electron-release-kit/electron-github-actions/) · [`electron-builder` Publish Config](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
- [Electron In-App Updates](https://pzrvm.github.io/electron-release-kit/electron-auto-update/) · [Sparkle Main-Process Guide](https://pzrvm.github.io/electron-release-kit/electron-sparkle/) · [macOS Updates Without Apple Cert](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)
- [Auto-Update Troubleshooting](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/) · [Sparkle vs `electron-updater` vs Forge](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/) · [Cross-Platform Multi-Arch Builds](https://pzrvm.github.io/electron-release-kit/electron-cross-platform-build/)
- Machine-readable docs index: [`llms.txt`](https://pzrvm.github.io/electron-release-kit/llms.txt) · [`llms-full.txt`](https://pzrvm.github.io/electron-release-kit/llms-full.txt)

## License

[MIT](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
