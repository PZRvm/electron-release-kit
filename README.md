# electron-release-kit

[English](./README.md) | [简体中文](./README.zh-CN.md)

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

Run `npm install -D electron-release-kit`. If your main process is not bundled, put it in `dependencies` instead.

### 2. Add the release workflow

Run `npx electron-release-kit init`. It writes `.github/workflows/release.yml`, a short file that calls the reusable workflow from this repository. Nothing else needs to be copied.

Optional flags: `--branch` for the release branch, `--head-branch` to publish only pull requests merged from that branch, `--working-directory` for monorepos and `--build-command`.

### 3. Create the update keys

Run `npx electron-release-kit keys generate --stdout`, or use `--out` to write the private key to a file outside the project.

In your repository, under Settings → Secrets and variables → Actions, put the public key in the **Variable** `SPARKLE_PUBLIC_ED_KEY` and the private key in the **Secret** `SPARKLE_PRIVATE_KEY`.

Keep a backup of the private key. Installed versions only trust the public key they were built with, so the same key pair must be used for the whole life of the app.

### 4. Add "Check for Updates" to the app

In the main process, import `initSparkle` from `electron-release-kit/main`, call it once after the app is ready, and call its `checkForUpdates()` from a menu item. Sparkle draws the standard update window and handles the download, the verification and the relaunch. A ready-to-use example is in [Main-process API](docs/api.md).

### 5. Write release notes and merge

Add `changelogs/release-notes-v<version>.md` for the version in `package.json`, then merge a pull request. The workflow checks the version before installing dependencies, builds the three targets, validates every artifact and publishes the GitHub Release.

Users check for updates from the app menu. The first Sparkle-enabled version still has to be installed by hand; every later version arrives through the update feed.

## Documentation

- [Configuration](docs/configuration.md): `release-kit.config.json` and workflow inputs
- [Main-process API and command line](docs/api.md)
- [How it works](docs/how-it-works.md): what each stage guards against, and the Electron headers strategy
- [FAQ](docs/faq.md)
- [Developing the kit](docs/development.md)

The detailed guides are written in Chinese.

## License

MIT
