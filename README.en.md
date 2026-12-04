# electron-release-kit

[简体中文](./README.md) | [繁體中文](./README.zh-TW.md) | [English](./README.en.md)

[![npm](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

Reusable release infrastructure for apps built with `electron-builder`. It adds Sparkle auto-update to macOS without an Apple Developer certificate, keeps NSIS updates on Windows working through `electron-updater`, and ships one GitHub Actions workflow that packages three targets and publishes a GitHub Release atomically. It works with any framework or bundler, in TypeScript or JavaScript.

## Features

- **No Apple Developer certificate.** macOS updates are verified by the official Sparkle framework with an EdDSA signature, so the app can be ad-hoc signed.
- **Windows keeps working as before.** NSIS installers and updates continue to use `electron-updater`.
- **One workflow, three targets.** macOS arm64, macOS x64 and Windows x64 are built, validated and released together.
- **Never overwrites a release.** A version goes public only after every asset has been uploaded and verified remotely; an already published version is left untouched.
- **Framework agnostic.** The main-process wrapper has zero runtime dependencies and works with React, Vue, Svelte or plain HTML.

## Requirements

- The app is packaged with `electron-builder`.
- `package.json` has a stable `version` (`X.Y.Z`), and the GitHub repository is declared in the `publish` section of the electron-builder configuration or in `repository`.
- You have a GitHub repository and a command that produces the production build.
- CI runs on Node.js 20 or later.

## Setup

### 1. Install

```bash
npm install -D electron-release-kit
```

If your main process is not bundled, use `npm install electron-release-kit` to put it in `dependencies`.

### 2. Add the release workflow

```bash
npx electron-release-kit init
```

It writes `.github/workflows/release.yml` with the content below. The file only calls the reusable workflow from this repository, so you can also copy it by hand:

<!-- prettier-ignore -->
```yaml
name: Release

on:
  pull_request:
    branches: [main]
    types: [closed]

jobs:
  release:
    if: >-
      github.event.pull_request.merged == true &&
      github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

Optional flags: `--branch` for the release branch, `--head-branch` to publish only pull requests merged from that branch, `--working-directory` for monorepos and `--build-command`. Add `--print` to preview the file without writing it.

```bash
npx electron-release-kit init --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### 3. Create the update keys

```bash
npx electron-release-kit keys generate --stdout
```

It prints a key pair. In your repository, under Settings → Secrets and variables → Actions:

- Put the public key in the **Variable** `SPARKLE_PUBLIC_ED_KEY`
- Put the private key in the **Secret** `SPARKLE_PRIVATE_KEY`

Keep a backup of the private key. Installed versions only trust the public key they were built with, so the same key pair must be used for the whole life of the app.

### 4. Add "Check for Updates" to the app

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })
  // Sparkle is about to install the update and relaunch: finish synchronously
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Help',
        submenu: [{ label: 'Check for Updates', click: () => sparkle.checkForUpdates() }]
      }
    ])
  )
})
```

Sparkle draws the standard update window and handles the download, the verification and the relaunch.

### 5. Write release notes and merge

Add `changelogs/release-notes-v<version>.md` for the version in `package.json`, for example `changelogs/release-notes-v1.2.0.md`, then merge a pull request. The workflow checks the version before installing dependencies, builds the three targets, validates every artifact and publishes the GitHub Release.

Users check for updates from the app menu. The first Sparkle-enabled version still has to be installed by hand; every later version arrives through the update feed.

## Common workflow inputs

| Input                   | Default  | Description                                           |
| ----------------------- | -------- | ----------------------------------------------------- |
| `build-command`         | required | Command that produces the production build            |
| `sparkle-public-ed-key` | required | Sparkle public key; not a secret                      |
| `working-directory`     | `.`      | Directory of the app; use it for monorepos            |
| `head-branch`           | empty    | Publish only pull requests merged from this branch    |
| `output-directory`      | `dist`   | Output directory of electron-builder                  |
| `dry-run`               | `false`  | Build and validate only; create no tag and no Release |

See [Configuration](docs/configuration.md) for the full list (in Chinese).

## Documentation

The guides below are written in Chinese.

- [Configuration](docs/configuration.md): `release-kit.config.json` and workflow inputs
- [Main-process API and command line](docs/api.md)
- [How it works](docs/how-it-works.md): what each stage guards against, and the Electron headers strategy
- [FAQ](docs/faq.md)
- [Developing the kit](docs/development.md)

## License

MIT
