# How It Works & Security Design

[简体中文](../how-it-works.md) · [繁體中文](../zh-TW/how-it-works.md) · [English](./how-it-works.md)

[Back to README](../../README.md) · [Configuration](./configuration.md) · [API & CLI](./api.md) · [FAQ](./faq.md)

## Table of Contents

- [End-to-End Architecture](#end-to-end-architecture)
- [5-Stage Release Pipeline](#5-stage-release-pipeline)
- [Release Assets](#release-assets)
- [Security Boundaries & Conventions](#security-boundaries--conventions)
- [Local Packaging](#local-packaging)
- [Electron Headers Strategy](#electron-headers-strategy)

---

## End-to-End Architecture

![electron-release-kit end-to-end architecture](../assets/en/architecture-overview.png)

---

## 5-Stage Release Pipeline

| Stage                                            | What it does                                                                                                                                                                            | What it prevents                                                                                                                                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Version Gate** (`erk version`)              | Runs **before** `npm ci` using Node built-in modules only                                                                                                                               | Fails fast on invalid versions, lockfile mismatches, or missing release notes without wasting runner minutes                                                                                            |
| **2. Parallel Multi-Target Build** (`erk build`) | Separate jobs for each target in `targets` (by default `macOS arm64`, `macOS x64`, and `Windows x64`; Windows arm64 and Linux AppImage are optional, and a single platform is fine too) | Sets `CSC_FOR_PULL_REQUEST=true` so `electron-builder` never skips ad-hoc signing on merged PR triggers; disables git autocrlf before checkout so packaging uses the repository's original line endings |
| **3. macOS Finalization** (`erk mac-artifacts`)  | `codesign --verify --deep --strict`, bridge load smoke, `sign_update` → `appcast`, `hdiutil verify`                                                                                     | Catches broken signatures, bridge load incompatibilities, and corrupted DMGs before upload                                                                                                              |
| **4. Cross-Target Collection** (`erk collect`)   | Validates `appcast-*.xml` signatures & sizes, `latest*.yml` SHA-512, matching release notes, no extra files; merges the per-arch Windows manifests                                      | Prevents missing architectures, mismatched keys, inconsistent notes, or stray files                                                                                                                     |
| **5. Atomic Publish** (`erk publish`)            | Creates draft Release → uploads all assets + `SHA256SUMS.txt` → verifies remote size & SHA-256 → publishes                                                                              | **Never overwrites published releases**; interrupted uploads leave only a draft (resumable via paginated tag lookup)                                                                                    |

---

## Release Assets

Every production release publishes the following standardized asset set to GitHub Releases:

![GitHub Release standard assets](../assets/en/release-assets-preview.png)

| Platform / Purpose                | Filename Pattern                                                                                                                                           | Verification                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| macOS First Install               | `<baseName>-<version>-mac-arm64.dmg`<br>`<baseName>-<version>-mac-x64.dmg`                                                                                 | `hdiutil verify` + SHA-256                                                                                       |
| macOS Auto-Update                 | `<baseName>-<version>-mac-arm64.zip`<br>`<baseName>-<version>-mac-x64.zip`<br>`appcast-arm64.xml` / `appcast-x64.xml`                                      | `Info.plist` exact match + `sign_update` EdDSA signature & reverse verify                                        |
| Windows Install & Update          | `<baseName>-<version>-win-x64-setup.exe`<br>`latest.yml`<br>`<baseName>-<version>-win-x64-setup.exe.blockmap` (optional)                                   | Version, filename, byte size, and SHA-512 verified in `latest.yml`                                               |
| Windows arm64 (optional)          | `<baseName>-<version>-win-arm64-setup.exe`<br>`<baseName>-<version>-win-arm64-setup.exe.blockmap` (optional)                                               | Shares `latest.yml` with x64; `electron-updater` picks the entry for the device architecture                     |
| Linux Install & Update (optional) | `<baseName>-<version>-linux-x86_64.AppImage`<br>`<baseName>-<version>-linux-arm64.AppImage`<br>`latest-linux.yml` (x64) / `latest-linux-arm64.yml` (arm64) | Version, filename, and SHA-512 verified; one manifest per architecture                                           |
| Notes & Checksums                 | `release-notes-v<version>.md`<br>`SHA256SUMS.txt`                                                                                                          | Written by the afterPack hook on every platform and compared byte for byte; remote asset size & SHA-256 verified |

---

## Security Boundaries & Conventions

- **Least privilege**: the version gate, builds, installer smoke tests, and collection only need read access; only the final job that creates the tag and Release holds write access, and in dry-run mode it never runs.
- **Strict private key isolation**: `SPARKLE_PRIVATE_KEY` is only passed to the macOS build and signing steps—Windows and Linux jobs and the version gate never have access to it. When calling `sign_update`, the key is passed via `stdin` only.
- **Immutable published releases**: Once a Release is published for a tag, it is never overwritten. If an upload fails mid-way, the draft Release is located via the paginated Releases list API by `tag_name` on retry.
- **Doc-only PRs skip packaging**: When the tag for `package.json`'s version already exists on an earlier commit, the gate checks `git diff`; if only `**/*.md`, `docs/**`, `.github/**`, or `LICENSE` changed (configurable via `releaseInputs`), packaging and release are skipped.
- **No blockmap for the DMG**: Sparkle reads the appcast and the kit never publishes blockmaps, so packaging skips computing the DMG blockmap (`dmg.writeUpdateInfo: false`) — about 70 seconds saved on the Intel runner. The DMG itself is unchanged.
- **Existing `afterPack` hooks preserved**: The kit's hook runs your existing `afterPack` hook first on the raw build output, then writes the release notes into the output directory and embeds Sparkle. That is why the notes exist on every platform and remain a release asset for Windows-only / Linux-only releases.
- **PowerShell-safe CLI arguments**: The workflow always passes `--config` rather than `-c.` dot-property flags (which Windows PowerShell strips).
- **Respects your `.npmrc`**: No Electron mirror environment variables are overridden.

---

## Local Packaging

No changes are needed in `electron-builder.yml`. Simply swap `electron-builder` for `erk build` while keeping all your existing flags:

```bash
npx erk build --mac --arm64
npx erk build --win --x64
npx erk build --linux --x64   # run on Linux, or on macOS / Windows through Docker
```

`erk build` automatically supplies a temporary release config with:

- The `afterPack` hook (chaining your own hook if present)
- Ad-hoc signing (`identity: "-"`) when no Apple certificate credentials are provided
- `dmg + zip` targets on macOS and standard installer filename templates

> If you still invoke `electron-builder` directly locally, set `afterPack: electron-release-kit/after-pack` in its config and put your own hook path in `release-kit.config.json` under `hooks.afterPack`.

---

## Electron Headers Strategy

The native bridge (`native/sparkle/bridge.m`) uses only C-layer **Node-API (N-API v8)** and never touches V8 or Node internals. Because Node-API ABI is stable across versions and headers are only needed at compile time, the headers version is **decoupled** from your app's Electron version.

`sparkle.headers` in `release-kit.config.json` supports three modes:

| Mode                                             | Meaning                                                                                                                   | Best for                                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `"kit"` (default)                                | Uses the headers and SHA-256 pinned in [`sdk/sparkle.json`](../../sdk/sparkle.json), independent of your Electron version | **Recommended for most apps**—upgrade Electron without updating header hashes                     |
| `{ "sha256": "<64-hex>" }`                       | Takes version automatically from `node_modules/electron`; SHA-256 is required                                             | Matching compile-time headers strictly to your installed Electron version                         |
| `{ "version": "…", "sha256": "…", "url"?: "…" }` | Explicitly pins version, SHA-256, and optional mirror URL                                                                 | Air-gapped/internal mirrors or strict version pinning (forces manual review on Electron upgrades) |

### Three Safety Nets

No mode ever downloads headers without SHA-256 verification, backed by three runtime checks:

1. **Build manifest logging**: Records and prints both the headers version and your Electron version.
2. **Post-pack load smoke**: Launches your packaged `.app` to load `bridge.node` (`sparkle.loadSmoke`, default `warn`), proving compatibility with your real Electron binary.
3. **Cross-version CI matrix**: The kit's own CI compiles with the pinned headers and runs load smoke tests on **Electron 33 and Electron 45 (arm64 + x64)** on every push.

To look up the SHA-256 for a specific Electron version's headers (cross-check against Electron's official `SHASUMS256.txt` before pinning):

```bash
npx electron-release-kit headers 33.4.11
```
