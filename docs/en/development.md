# Development & Publishing

[简体中文](../development.md) · [繁體中文](../zh-TW/development.md) · [English](./development.md)

[Back to README](../../README.md) · [Configuration](./configuration.md) · [API & CLI](./api.md) · [How It Works](./how-it-works.md)

## Table of Contents

- [Repository Structure](#repository-structure)
- [Local Development & Checks](#local-development--checks)
- [CI Self-Test Suite](#ci-self-test-suite)
- [Publishing a New Release (Maintainers)](#publishing-a-new-release-maintainers)
- [Example App](#example-app)

---

## Repository Structure

```text
electron-release-kit/
├── cli.mjs                  # erk / electron-release-kit CLI entrypoint
├── sdk/sparkle.json         # Pinned Sparkle SDK & default Electron headers versions and SHA-256s
├── native/sparkle/bridge.m  # macOS Objective-C native bridge source (Node-API v8)
├── src/
│   ├── main/                # Zero-dependency electron-release-kit/main wrapper & TypeScript types
│   ├── sparkle/             # electron-release-kit/sparkle signing/validation helpers & types
│   ├── hooks/               # electron-builder afterPack hook entrypoint
│   └── lib/                 # Version gate, builder config, appcast, atomic publish, i18n, etc.
├── examples/plain/          # Bundler-free minimal Electron app (also used for CI dry-run tests)
├── test/                    # Node built-in test runner unit & regression tests
└── .github/workflows/       # release.yml (reusable workflow), selftest.yml, selftest-single-platform.yml, publish-npm.yml
```

---

## Local Development & Checks

Requires Node.js >= 20 and uses Node's built-in test runner:

| Command                  | Description                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`               | Runs all unit tests (macOS finalization tests using real `codesign` / `plutil` / `sign_update` run on macOS and skip elsewhere) |
| `npm run format`         | Formats all files with Prettier                                                                                                 |
| `npm run format:check`   | Verifies formatting matches `.prettierrc`                                                                                       |
| `npm run lint:workflows` | Runs `actionlint` on `.github/workflows/*.yml`                                                                                  |

---

## CI Self-Test Suite

[Kit self-test](../../.github/workflows/selftest.yml) runs automatically on every push to `main` and every pull request without requiring pre-configured secrets:

![Kit self-test CI pipeline](../assets/en/github-actions-pipeline.png)

1. **Unit tests & static checks**: Runs `npm test`, `npm run format:check`, and `actionlint`.
2. **4-matrix native bridge smoke tests**: Compiles both the built-in bridge and `test/fixtures/custom-bridge.m` using the pinned headers in `sdk/sparkle.json`, then load-tests them in **Electron 33 and Electron 45 (macOS arm64 + x64)**.
3. **Ephemeral keys + end-to-end `dry-run` release**: Generates throwaway Sparkle EdDSA keys on the fly and runs `release.yml` end-to-end against `examples/plain` with all six targets declared (without creating tags or GitHub Releases).
4. **Installer launch smoke**: Downloads the Windows (x64 / arm64) and Linux AppImage (x64 / arm64) installers from the rehearsal onto runners of the matching architecture, installs them silently or launches them directly, and expects the app to exit cleanly on its own via `ERK_EXAMPLE_QUIT_AFTER_MS` — a stand-in for physical test machines.

In addition, [Single-platform self-test](../../.github/workflows/selftest-single-platform.yml) runs a separate **Windows-only release drill** on the same triggers: it declares just the two Windows targets via `examples/plain/release-kit.win-only.json` and provides no Sparkle keys at all, exercising the version gate, both Windows builds, and the collection step. It is a separate run because artifact names must be unique within one run.

---

## Publishing a New Release (Maintainers)

### 1. Standard Release Flow

1. Bump the version and lockfile, then merge a PR to `main`:

   ```bash
   npm version <version> --no-git-tag-version
   ```

2. Push the matching git tag to trigger automated publishing:

   ```bash
   git tag -a v1.1.2 -m "electron-release-kit 1.1.2"
   git push origin v1.1.2
   ```

3. [Publish to npm](../../.github/workflows/publish-npm.yml) automatically:
   - Verifies the tag matches `package.json`'s `version`;
   - Runs `npm test`;
   - Publishes to npm via OIDC Trusted Publishing (skips if that version already exists; a failed registry lookup fails the run instead of being mistaken for "not published");
   - Moves the major tag (e.g. `v1`) to point to the new release commit so consumers referencing `@v1` stay up to date. This step does not depend on whether npm already has the version (so a re-run after a post-publish failure still fixes the tag), and it leaves the tag alone when it already points to a version that is not lower.

### 2. npm Trusted Publisher, 2FA & Staged Packages

> **Trusted Publishing setup**:
>
> - Automated publishing relies on npm OIDC Trusted Publishing configured under **Settings → Trusted publishing**: `PZRvm`, `electron-release-kit`, `publish-npm.yml`, with **`npm publish` enabled** (otherwise only staged publishes are allowed).
> - npm does not validate Trusted Publishing settings on save; a new configuration must complete a publish within **2 days** or it expires and must be recreated.

> **Initial publish & Staged Packages**:
>
> - The very first publish must be performed locally via `npm login` and `npm publish`.
> - npm requires 2FA on the publisher account (publishing without 2FA returns `403`).
> - If the package page only shows placeholder `0.0.0-stage` after publishing, approve it from **Staged Packages** on npmjs.com or run `npm stage approve <stage-id>`.

---

## Example App

[`examples/plain`](../../examples/plain) is a minimal bundler-free HTML Electron app demonstrating `initSparkle()` integration and serving as the build target for `selftest.yml`'s `dry-run` release pipeline.
