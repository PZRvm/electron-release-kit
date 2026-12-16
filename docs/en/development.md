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
├── AGENTS.md                # Notes for coding agents: the long-lived docs live under docs/ and what to read first
├── docs/                    # Docs in three languages; the branch & merge workflow lives in docs/workflow/git-workflow.md
├── sdk/sparkle.json         # Pinned Sparkle SDK & default Electron headers versions and SHA-256s
├── native/sparkle/bridge.m  # macOS Objective-C native bridge source (Node-API v8)
├── src/
│   ├── main/                # Zero-dependency electron-release-kit/main wrapper & TypeScript types
│   ├── sparkle/             # electron-release-kit/sparkle signing/validation helpers & types
│   ├── hooks/               # electron-builder afterPack hook entrypoint
│   └── lib/                 # Core modules, grouped by job; see docs/architecture.md
│       ├── cli/             # CLI argument parsing, localized messages, helper commands (init, keys, headers, native-smoke)
│       ├── config/          # Loading and validating release-kit.config and the electron-builder config
│       ├── plan/            # Artifact conventions: file names, build manifest, versions
│       ├── shared/          # Kit metadata, versions, file hashing, and downloads
│       ├── macos/           # Sparkle SDK, Electron headers, native bridge, signing keys, and plist reader
│       ├── update/          # appcast, asset validation, update source, release notes
│       ├── build/           # Build stage: erk build / mac-artifacts / artifact-list, plus afterPack Sparkle embedding
│       └── release/         # Release stage: version gate, collect, atomic publish
├── examples/plain/          # Bundler-free minimal Electron app (also used for CI dry-run tests)
├── test/                    # test/suites/ Unit and regression tests grouped by module. test/bench/ holds the benchmark
└── .github/workflows/       # release.yml (reusable workflow), selftest.yml, selftest-signing.yml, selftest-paths.yml, publish-npm.yml
```

Where the code lives, how the directories may depend on each other, and which constraints must hold: [Code architecture](../architecture.md) (in Simplified Chinese).

---

## Local Development & Checks

Requires Node.js >= 20 and uses Node's built-in test runner:

| Command                  | Description                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`               | Runs all unit tests (macOS finalization tests using real `codesign` / `plutil` / `sign_update` run on macOS and skip elsewhere) |
| `npm run format`         | Formats all files with Prettier                                                                                                 |
| `npm run format:check`   | Verifies formatting matches `.prettierrc`                                                                                       |
| `npm run lint:workflows` | Runs `actionlint` on `.github/workflows/*.yml`                                                                                  |

Tests are grouped by module under `test/suites/`. For example, run `node --test test/suites/build/builder-schema.test.mjs` to check the generated build configuration on its own.

### Performance benchmark

`node test/bench/speed.mjs` times `erk` startup, each stage of collect / dry-run / publish, macOS finalization, and native bridge compilation (one warm-up per stage, then the median of several runs), so you can compare before and after a change:

```bash
node test/bench/speed.mjs            # everything
node test/bench/speed.mjs 整条 7     # only the whole-command stages whose name contains 整条, 7 runs each
```

It never contacts GitHub: it only measures local reads, validation, copies, and signing. Collect and finalization use a real build: when there is none to reuse, the script packages `examples/plain` on the spot with a throwaway key pair (about a minute; it overwrites that directory's `dist`). Numbers are only comparable on the same machine in the same cache state: record a cold cache (first run: downloads the Sparkle SDK and headers, extracts and packages again) separately from a warm cache (later runs). On systems other than macOS only the startup part runs.

`node test/bench/release-notes.mjs` times release note discovery in a large directory tree. Pass the baseline path to `src/lib/update/release-notes.mjs` to compare both versions on the same fixture.

---

## CI Self-Test Suite

[Kit self-test](../../.github/workflows/selftest.yml) draws the line at the `dev`/`main` boundary: pull requests into `dev` run only unit tests and static checks (about a minute); the full flow (packaging drills, installer smoke tests, real upgrades) runs on pushes to `main`, on pull requests targeting `main` (the `dev`→`main` release PR), and on manual dispatch, without pre-configured secrets. Changes limited to docs, the license, or Prettier configuration run only unit tests and static checks even in the full flow; [selftest-paths.yml](../../.github/workflows/selftest-paths.yml) makes that call based on the changed files. Manual runs always run the full suite.

The release workflow shows job names, step names, version checks, and the list of verified assets in English on GitHub Actions.

![Kit self-test CI pipeline](../assets/en/github-actions-pipeline.png)

1. **Unit tests & static checks**: Runs `npm test`, `npm run format:check`, and `actionlint`.
2. **Release config schema check**: Validates the config the kit generates against the electron-builder version pinned by the example app, so an unknown or misplaced key is caught here.
3. **4-matrix native bridge smoke tests**: Compiles both the built-in bridge and `test/fixtures/custom-bridge.m` using the pinned headers in `sdk/sparkle.json`, then load-tests them in **Electron 33 and Electron 45 (macOS arm64 + x64)**. The arm64 + Electron 45 leg also runs the full `npm test`, so the unit tests run once on Linux and once on macOS.
4. **Ephemeral keys + `dry-run` release drill**: Generates throwaway Sparkle EdDSA keys on the fly and runs `release.yml`'s version gate and per-target builds against `examples/plain` with all six targets declared (without creating tags or GitHub Releases). The drill only waits for the keys and runs in parallel with the items above: the Intel Mac build is the slowest, so the earlier it starts the better. The same run also exercises a Windows-only release without Sparkle keys. Each drill uses a distinct artifact name prefix.
5. **Installer launch smoke**: Once the Windows and Linux builds finish, each Windows (x64 / arm64) or Linux AppImage (x64 / arm64) installer is downloaded onto a runner of the matching architecture, installed silently or launched directly (`examples/plain/scripts/smoke.mjs`). The app checks `process.arch`, and only after its page finishes loading does it quit cleanly on its own via `ERK_EXAMPLE_QUIT_AFTER_MS` — exit code 0 means pass; a failed page load or a mismatched architecture exits non-zero.
6. **Collection**: Once every build has finished, `erk collect` merges and cross-validates the assets, compares against the previous public release (dropping an architecture or raising the minimum macOS version requires an explicit opt-in), and writes a release plan (with every asset's size and SHA-256); in dry-run mode `erk checksums` re-reads the plan and verifies the assets. It does not wait for the smoke tests, and they do not wait for it. The production release runs in its own job: it checks out only the kit, trusts only the plan and the verified assets, and never runs project code. During a dry run, `erk checksums` verifies the plan, release body, and assets using the same rules as publishing.
7. **Real upgrades**: macOS uses a signed old app and a new Sparkle update ZIP (the macOS leg follows the full-flow gate: the `dev`→`main` release PR, pushes to `main`, and manual dispatch; pull requests into `dev` skip it). Windows and Linux use native installers. Windows builds both versions for both architectures in parallel, and the two upgrade runners share the new installers. The macOS example drill and upgrade test use the archive settings in `electron-builder.ci.yml`. The tests confirm that a tampered installer is rejected and the intact one upgrades and restarts the app. Windows runners download their installers in one batch. Linux runners build the old and new AppImages in parallel.

The drills cache Electron, packaging tools, and the Sparkle SDK and Electron headers archives. The kit verifies the SDK and headers against their pinned SHA-256 even on a cache hit.

Two more workflows live in the repository:

- [Signing self-test](../../.github/workflows/selftest-signing.yml): packages with self-signed certificates generated inside the job and checks the signing identity on macOS and Windows. It runs on pushes to `main`, on pull requests targeting `main`, on a weekly schedule (Mondays 09:30 UTC+8), and on manual dispatch; pull requests into `dev` skip it. See [FAQ](./faq.md) item 7 for what a self-signed certificate can and cannot do.
- [Publish to npm](../../.github/workflows/publish-npm.yml): publishes when a version tag is pushed; see the next section.

## Publishing a New Release (Maintainers)

### 1. Standard Release Flow

1. Bump the version and lockfile, merge the PR into `dev`, then merge `dev` into `main` (see [Git workflow](../workflow/git-workflow.md), in Simplified Chinese):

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

[`examples/plain`](../../examples/plain) is a minimal bundler-free HTML Electron app demonstrating `initSparkle()` integration and serving as the build target for `selftest.yml`'s `dry-run` release pipeline. `src/ci-smoke.js` and `scripts/smoke.mjs` exist only for the CI smoke tests: the former checks the process architecture inside the app and quits automatically only after the page has loaded; the latter installs and launches the installer on the runner (on Windows it hands installation and launch to the sibling `smoke-windows.ps1`, whose `Start-Process -Wait` waits for the whole install to finish).
