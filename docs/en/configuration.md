# Configuration Guide

[简体中文](../configuration.md) · [繁體中文](../zh-TW/configuration.md) · [English](./configuration.md)

[Back to README](../../README.md) · [API & CLI](./api.md) · [How It Works](./how-it-works.md) · [FAQ](./faq.md)

**Zero-config by default**: In most projects you don't need a config file at all—standard defaults work out of the box.  
When you want to customize behavior, place a config file in your **app root directory** (the directory pointed to by workflow input `working-directory`). Files are resolved in this order:

1. `release-kit.config.mjs`
2. `release-kit.config.cjs`
3. `release-kit.config.json`

For local trial builds or dry-runs, you can also point `ERK_KIT_CONFIG` to an alternate config file (overriding the automatic lookup above); the matching workflow input is `kit-config`.

The same goes for the electron-builder config this guide refers to (`electron-builder.yml`, the `build` field of `package.json`, and so on): a config given to `erk build --config <file>` can be reused by the later `erk mac-artifacts` / `erk artifact-list` calls through the same `--config` argument or the `ERK_BUILDER_CONFIG` environment variable. Without it, electron-builder's own lookup order applies (the `build` field of `package.json` first, then files such as `electron-builder.yml`).

**Concurrent builds in the same checkout (requires 1.4.0 or later)**: `erk build --build-id <id>` puts this build's artifacts into an exclusive subdirectory of the output directory (e.g. `dist/build-1/`), so two builds running in parallel (e.g. one for macOS, one for Windows) do not overwrite each other; the follow-up `erk mac-artifacts` / `erk artifact-list` use the same `--build-id` to find that build's artifacts. The id may contain letters, digits, `-`, `_`, `.` (starting with a letter or digit, up to 64 characters); it must not be a Windows reserved device name (con, prn, aux, nul, com1–9, lpt1–9) and must not end with a period. Without `--build-id` the behavior is exactly as before. On a case-insensitive file system, build IDs that differ only by case resolve to the same directory.

**Supported config formats (requires 1.4.0 or later)**: the kit reuses electron-builder's own config loader from your project, so `extends` inheritance, JSON5, TOML, TypeScript configs, and factory functions all work, and the effective config the kit reads is identical to what packaging actually uses. Two caveats: `.toml` needs the `toml` package, which electron-builder 26.x does not bundle (install it in your project); when the merged config contains function values (e.g. hook functions in a JS parent config via `extends`) and the config file is not a JS module, the kit's generated release config cannot preserve them and fails with an explicit error—write hooks as module path strings instead. When electron-builder is not installed in the project (e.g. before `npm install`), the kit falls back to its built-in loader: only yml/yaml/json/js/cjs/mjs, with explicit errors on `extends` and the newer formats.

## Table of Contents

- [Full Configuration Schema](#full-configuration-schema)
- [Dependency Support Matrix](#dependency-support-matrix)
- [Field Reference](#field-reference)
- [Common Configuration Recipes](#common-configuration-recipes)
- [Workflow Inputs & Secrets](#workflow-inputs--secrets)

---

## Full Configuration Schema

Every field is optional and falls back to the defaults below. Unknown keys or mismatched types throw immediately so typos are never silently ignored:

```jsonc
{
  "targets": ["mac-arm64", "mac-x64", "win-x64"],
  "releaseNotes": {
    "file": "changelogs/**/release-notes-v<version>.md",
    "strict": true,
    "maxLength": 12000,
    "translations": []
  },
  "releaseInputs": {
    "paths": [],
    "ignore": ["**/*.md", "docs/**", ".github/**", "LICENSE"]
  },
  "hooks": {
    "afterPack": ""
  },
  "artifacts": {
    "baseName": "",
    "allowVersionOverride": false
  },
  "release": {
    "displayName": "",
    "bodyFooter": "",
    "allowDroppedTargets": false,
    "allowRaisedMinimumSystemVersion": false
  },
  "sparkle": {
    "bridge": "",
    "deploymentTarget": "13.0",
    "patchExecutableUUID": true,
    "localizedDisplayNames": {},
    "infoPlist": {},
    "headers": "kit",
    "loadSmoke": "warn",
    "allowInsecureFeed": false,
    "signedFeed": false
  },
  "sparkleOnly": false
}
```

---

## Dependency Support Matrix

At the start of `erk build` the kit checks the major versions of your dependencies and prints a reminder (never a failure) when they fall outside the verified range.

| Dependency                     | Supported range                     | Verified versions                                         | Notes                                                                                                     |
| ------------------------------ | ----------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Node.js (build machine)        | ≥ 20                                | 22 (CI), 26                                               | The version gate and similar commands use only Node built-ins, so they run before `npm ci`                |
| electron-builder               | 26.x                                | 26.18.0                                                   | Other majors may format packaging config or update manifests differently than the kit expects             |
| Electron                       | 33 – 45                             | 33, 45 (native bridge load smoke); 45.3.0 (full pipeline) | The bridge is compiled against pinned headers, decoupled from the Electron version                        |
| electron-updater (in your app) | ≥ 6.6.4 when publishing `win-arm64` | 6.6.4                                                     | Older versions install the x64 package on ARM devices; `erk build --win --arm64` fails with a clear error |
| Sparkle                        | 2.10.1 (pinned)                     | 2.10.1                                                    | Version and SHA-256 are recorded in `sdk/sparkle.json`                                                    |

## Field Reference

### `targets` · Release Targets

| Field     | Default                               | Description                                                                                                                                                                                                                                                                           |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `targets` | `["mac-arm64", "mac-x64", "win-x64"]` | Targets to build for this release; pick any of the six, in any order. You can ship macOS only, Windows only, or a single architecture — the only rule is that the list must not be empty. Windows arm64 and Linux are not built by default — list them here (see Recipes 6, 7, and 8) |

### `releaseNotes` · Release Notes

| Field       | Default                                     | Description                                                                                                                       |
| ----------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `file`      | `changelogs/**/release-notes-v<version>.md` | Path template for changelog files; must contain the `<version>` placeholder                                                       |
| `strict`    | `true`                                      | When `true`, missing notes fail fast at the version gate; when `false`, falls back to a default note linking to the Releases page |
| `maxLength` | `12000`                                     | Maximum allowed length of release notes (positive integer)                                                                        |

Use `npx erk prepare-release` to reuse or generate notes under the same path template. To make handwritten notes optional, set `releaseNotes.strict` to `false` in the app's configuration and skip the notes when prompted.

#### Localized release notes

Write the default file in English. GitHub shows a row of language links above the default notes in configuration order, with an English footer. Each link opens the translation as Markdown at the release tag. Use the native language name as the label. Commit all translations before running collect. Missing or modified translations block collection. Set release.bodyFooter to customize the footer. `release.displayName` overrides the product name only in the GitHub title and body. Omit `releaseNotes.translations` to keep single-language behavior.

Use unique locale codes and non-overlapping templates. prepare-release generates only the default file. Supply translations separately. Each language must match one file per version and meet the length limit. This requires strict mode and is incompatible with sparkle.signedFeed because collect has no signing key. Keep existing signing requirements in place.

collect preserves the default feeds and notes and adds assets such as release-notes-v1.2.3.zh-CN.md and appcast-arm64.zh-CN.xml. Windows latest.yml includes localizedReleaseNotes keyed by locale. Clients must select the translation or architecture-specific feed and fall back to the default when unavailable.

```json
{
  "releaseNotes": {
    "file": "changelogs/*/release-notes-v<version>.md",
    "translations": [
      {
        "locale": "zh-CN",
        "label": "简体中文",
        "file": "changelogs/*/zh-CN/release-notes-v<version>.md"
      },
      {
        "locale": "zh-TW",
        "label": "繁體中文",
        "file": "changelogs/*/zh-TW/release-notes-v<version>.md"
      }
    ]
  },
  "release": { "displayName": "Demo App" }
}
```

### `releaseInputs` · Version Bump Input Scope

| Field    | Default                                           | Description                                                                                                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `paths`  | `[]`                                              | Allowlist of packaging input paths, relative to the repository root; empty means every repository file except `ignore`. Change detection covers the whole repository (in a monorepo, a changed shared package or root lockfile must trigger a release too); list an app's own inputs here to scope detection to that app |
| `ignore` | `["**/*.md", "docs/**", ".github/**", "LICENSE"]` | If the version tag already exists and only these paths changed, the change is treated as docs-only and the build & release are skipped                                                                                                                                                                                   |

### `artifacts` · Naming & Version Overrides

| Field                  | Default | Description                                                                                                                                    |
| ---------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseName`             | `""`    | Filename prefix for installers (letters, digits, `-`, `_`, `.` only). Required when `package.json` `name` uses `@scope/` or special characters |
| `allowVersionOverride` | `false` | Allows packaged app version to differ from `package.json` (e.g. via `extraMetadata.version`); **for local trial builds only**                  |

### `hooks` & `release`

| Field                                     | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hooks.afterPack`                         | `""`    | Chains your own `afterPack` hook only when invoking `electron-builder` directly; `erk build` chains it automatically. When an original electron-builder hook is configured as well, this one runs first                                                                                                                                                                                                                                                                                                                                        |
| `release.bodyFooter`                      | `""`    | Custom GitHub Release body footer; supports `<version>`, `<commit>`, and `<repository>` placeholders                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `release.allowDroppedTargets`             | `false` | Confirm dropping an architecture. Targets published in the previous release but missing from this one are rejected; when allowed, the kit carries the previous release's update source (macOS appcast and update ZIP) or installer and manifest entry (Windows / Linux) into this release after verifying digests, so old clients keep reading their own update source instead of getting 404s; every later release keeps carrying them, so leave this switch on                                                                               |
| `release.allowRaisedMinimumSystemVersion` | `false` | Confirm raising the minimum macOS version. Rejected when higher than the previous release; when allowed, the kit carries every item of the previous appcast into the new one, so clients on old systems are offered the newest item they can install (Sparkle picks the highest compatible one) instead of an update they cannot install; raising it again in a later release works the same way. Cannot be combined with `sparkle.signedFeed` (inserting the item would require re-signing the feed, and the collect step has no private key) |

### `sparkle` · macOS Sparkle & Native Bridge

| Field                   | Default  | Description                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bridge`                | `""`     | Path to a custom Objective-C bridge source file (`.m`, relative to the app dir); empty uses the kit's minimal bridge                                                                                                                                                                                                                                |
| `deploymentTarget`      | `"13.0"` | Minimum macOS version (e.g. `13.0`). The effective value is the highest of three — the minimum system version the app itself declares (set by Electron), this setting, and the kit's floor (13.0) — and that one value goes into the clang flags, `Info.plist`, and the appcast                                                                     |
| `patchExecutableUUID`   | `true`   | Derives a deterministic `LC_UUID` from `appId`, so ad-hoc signed updates keep permissions like macOS Local Network across version upgrades                                                                                                                                                                                                          |
| `localizedDisplayNames` | `{}`     | Writes localized app names into `*.lproj/InfoPlist.strings`, e.g. `{ "en": "Example App", "zh_CN": "示例应用" }`                                                                                                                                                                                                                                    |
| `infoPlist`             | `{}`     | Adds or overrides `Info.plist` keys (string/boolean/number); `SUPublicEDKey`, `SUFeedURL`, and `LSMinimumSystemVersion` are reserved; `SURequireSignedFeed` is managed by `signedFeed` and cannot be set manually; with `signedFeed` on, `SUVerifyUpdateBeforeExtraction` cannot be `false` either                                                  |
| `headers`               | `"kit"`  | Electron headers strategy for compiling the native bridge; see [Electron Headers Strategy](./how-it-works.md#electron-headers-strategy)                                                                                                                                                                                                             |
| `loadSmoke`             | `"warn"` | Post-pack bridge load test on the built `.app`: `warn` \| `required` \| `off`                                                                                                                                                                                                                                                                       |
| `allowInsecureFeed`     | `false`  | Allows non-HTTPS `SPARKLE_FEED_URL` (e.g. `http://127.0.0.1`) at build time; only for [Local Update Debugging](./faq.md#local-update-debugging-guide)                                                                                                                                                                                               |
| `signedFeed`            | `false`  | Have the kit sign the appcast and release notes and write `SURequireSignedFeed` together with `SUVerifyUpdateBeforeExtraction` into the app (Sparkle requires the pair; without the latter the updater fails to start), so tampered feeds are rejected. Off by default; the macOS finish step needs the Sparkle private key (`SPARKLE_PRIVATE_KEY`) |

### `sparkleOnly` · Sparkle Only

| Field         | Default | Description                                                                                                                                                                                                                                                                                                        |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sparkleOnly` | `false` | Turn it on when the project already has its own release pipeline and update server. The kit then does exactly one thing: embed Sparkle into the macOS app in afterPack. It does nothing on other platforms and writes neither release notes nor a build manifest. See recipe 11 under Common Configuration Recipes |

---

## Common Configuration Recipes

### 1. Scoped npm Package Names (e.g. `@acme/desktop`)

Scoped package names cannot be used directly in installer filenames. Set `artifacts.baseName`:

```json
{
  "artifacts": {
    "baseName": "acme-desktop"
  }
}
```

### 2. Monorepo Projects

Place `release-kit.config.json` inside your app subdirectory (e.g. `apps/desktop/release-kit.config.json`) and pass `working-directory` in `.github/workflows/release.yml`:

```yaml
with:
  working-directory: 'apps/desktop'
  build-command: 'npm run build'
  sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
```

### 3. Chaining an Existing `afterPack` Hook with Direct `electron-builder`

Prefer `npx erk build` locally—it automatically chains your existing `afterPack` hook.  
If you must invoke `electron-builder` directly:

1. Set `afterPack: electron-release-kit/after-pack` in your `electron-builder` config
2. Point `hooks.afterPack` in `release-kit.config.json` to your own hook:

```json
{
  "hooks": {
    "afterPack": "./scripts/my-after-pack.cjs"
  }
}
```

The kit executes your hook first, then embeds `Sparkle.framework` and writes the build manifest.

### 4. Using a Custom Native Bridge

The built-in bridge has three UI tiers, selected with `initSparkle({ ui })`: `'standard'` (the default) uses Sparkle's official `SPUStandardUserDriver` window; `'custom'` (since 1.9.0) opens no native window at all and lets the app draw its own update UI — the “update found” and “ready to install” prompts wait for the app to call `acceptUpdate()` / `cancelUpdate()`, and download / extraction progress arrives as events; `'none'` is headless, for scripted rehearsals. **To approve, cancel, or postpone an install in your own UI, `ui: 'custom'` is enough** — no custom bridge needed; see the [API reference](./api.md#sparkleoptions).

Only reach for a custom `SPUUserDriver` when you need deeper native customization (an interaction neither the standard window nor the events can express). Implement it and point `sparkle.bridge` to your `.m` file (relative to the app directory):

```json
{
  "sparkle": {
    "bridge": "./native/custom-sparkle-bridge.m"
  }
}
```

The kit still downloads and verifies the Sparkle SDK & headers, compiles and links `Cocoa` + `Sparkle`, embeds `Sparkle.framework`, updates `Info.plist`, and signs the bundle. The compiled binary is placed at `Contents/Resources/sparkle/bridge.node`, and post-pack smoke testing only checks that Electron can load it, with no restriction on exported symbols.

### 5. Local Trial Builds (Testing Upgrade from Old to New)

When you need temporary old and new installers that point at a local HTTP update server, create a separate config file such as `release-kit.trial.json` (do not commit it to the production release config):

```json
{
  "artifacts": {
    "allowVersionOverride": true
  },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": {
      "MSBSparkleTestBuild": true
    }
  }
}
```

Point `ERK_KIT_CONFIG` to it during packaging. `SPARKLE_FEED_URL` changes the feed the app reads; `SPARKLE_DOWNLOAD_URL` also points the asset URLs inside the appcast (update archive and release notes) at the local server — changing only the former means the app fetches the appcast locally and then downloads from GitHub a version that does not exist:

```bash
ERK_KIT_CONFIG=./release-kit.trial.json \
SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml" \
SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787" \
npx erk build --mac --arm64
```

When `allowVersionOverride` is enabled, manifests, appcasts, and release notes use the version the app actually writes (e.g. via `extraMetadata.version`).

### 6. No Intel Mac Support: Ship Apple Silicon and Windows Only

Without `mac-x64`, the workflow never starts an Intel build job, and `collect` / `publish` validate only the declared targets. A build for an undeclared target found in the artifacts directory fails the run instead of being published silently.

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

### 7. Add Windows arm64 and Linux

List the targets to build in `targets` (the following targets require 1.3.0 or later). With `release.allowDroppedTargets` enabled, the release can carry forward update assets from the previous release for a dropped target:

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

- **Linux ships AppImage only**: it is the format `electron-updater` can auto-update on Linux and the one that works across distributions. Other Linux targets in your `electron-builder` config are ignored, with a warning when a Linux target is built; builds that only target macOS or Windows do not warn about them.
- **Update manifests**: both Windows installers share one `latest.yml` (x64 listed first), and `electron-updater` picks the entry for the device architecture. Your app needs `electron-updater` 6.6.4 or later: older versions install the x64 package on ARM devices, so `erk build --win --arm64` fails with a clear error. Each Linux architecture has its own manifest (`latest-linux.yml`, `latest-linux-arm64.yml`).
- **Prefer the static runtime for Linux**: add `toolsets: { appimage: "1.0.3" }` to your `electron-builder` config. The resulting AppImage does not depend on FUSE2 and starts directly on Ubuntu 24.04+, Fedora, and Arch.
- **Auto-update**: both Windows and Linux rely on `electron-updater` inside your app; the kit only produces the installers and manifests, and `initSparkle()` keeps reporting unavailable on these platforms.
- **Runners**: the three new targets default to the GitHub-hosted `windows-11-arm`, `ubuntu-24.04`, and `ubuntu-24.04-arm` runners — free for public repositories and billed at the matching rates for private ones.

### 8. Windows Only, or macOS Only

`targets` does not require macOS or Windows to be present — a single platform is enough (requires 1.4.0 or later). A Windows-only release has no macOS target, so the workflow needs no Sparkle keys at all: leave `sparkle-public-ed-key` and `SPARKLE_PRIVATE_KEY` empty. If a macOS target is declared without the keys, the version gate fails immediately, before any macOS runner is used.

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

- **Release notes stay a release asset**: the afterPack hook writes them into every platform's output directory, so they do not depend on the macOS finalization step; their content must be word-for-word identical across platforms.
- **Without macOS**: the Release has no `.dmg`, `.zip`, or `appcast-*.xml`, and `initSparkle()` keeps reporting unavailable on Windows / Linux.
- **Check before dropping an architecture**: users who installed an older build for that architecture will no longer receive updates.

### 9. Update sources and private repositories

The kit verifies "the update source baked into the app = where this release actually publishes" in two ways:

- **Built-artifact check (requires 1.4.0 or later)**: every Windows / Linux build job reads `resources/app-update.yml` from `win-unpacked` / `linux-unpacked` in `erk artifact-list` (electron-builder writes the first `publish` provider there, and the app will look for updates there) and compares it with the release plan. A mismatch or a missing file fails the build instead of passing silently.
- **Private repositories are rejected explicitly (requires 1.4.0 or later)**: `erk collect` queries the repository's visibility (read access only). A private repository cannot serve auto-updates: the update sources of Sparkle and electron-updater are public download URLs (`…/releases/latest/download/<file>`) that return 404 on private repositories, so installed clients would never receive an update; baking an access token into the update source would ship it inside every installer. Dry runs are rejected the same way.

### 10. Build numbers for macOS packages

To decide whether an update is available, Sparkle compares the app's `CFBundleVersion` (the appcast's `sparkle:version`); what users see is the release version (`sparkle:shortVersionString`). Without a build number both are the `package.json` version (e.g. `1.2.3`), nothing needs configuring, and the kit behaves exactly as before. To give every build a distinct `CFBundleVersion` (e.g. aligned with your CI's counter), use electron-builder's own options (requires 1.4.0 or later):

```yaml
# electron-builder.yml
buildNumber: '7' # CFBundleVersion becomes "<version>.<buildNumber>": 1.2.3.7
# Or choose the whole value yourself; it is written to CFBundleVersion verbatim:
# buildVersion: "20261207"
# mac:
#   bundleVersion: "20261207" # macOS only; takes precedence over the two above
```

- **Sources and precedence match electron-builder**: `mac.bundleVersion` → `buildVersion` → `buildNumber` (from the config, or the first non-empty one among the build machine's `BUILD_NUMBER`, `TRAVIS_BUILD_NUMBER`, `APPVEYOR_BUILD_NUMBER`, `CIRCLE_BUILD_NUM`, `BUILD_BUILDNUMBER`, `CI_PIPELINE_IID`). GitHub Actions sets none of them; to use the run number, put `echo "BUILD_NUMBER=$GITHUB_RUN_NUMBER" >> "$GITHUB_ENV"` in `build-command` so the packaging step can read it. For several macOS architectures, prefer a value from the config or shared by the whole run so the architectures agree.
- **The format is constrained**: a build version consists of period-separated non-negative integers only — no leading zeros in a component and no component above `9223372036854775807` (Sparkle compares component by component as 64-bit integers). Examples: `7`, `1.2.3.7`, `20261207`. Values such as `1.2.3-rc.7` or `01` are rejected before `erk build` starts packaging; values passed on the command line (e.g. `-c.buildNumber=…`) are rejected in the afterPack hook, before the native bridge is compiled. Apple's convention for `CFBundleVersion` is one to three period-separated integers; the `buildNumber` form has four components (electron-builder's default, and the form the kit's real upgrade test covers) — use `buildVersion` or `mac.bundleVersion` if you need to follow the convention strictly.
- **How the kit uses it**: the build manifest records the release version (`version`) and the app's actual `CFBundleVersion` (`buildVersion`) separately. The appcast's `sparkle:version` uses the latter, its `sparkle:shortVersionString` and title the former; archive validation checks that the app inside the update ZIP really carries the recorded build version; the release plan (`erk collect --plan`) records it per architecture in `buildVersions`, and publishing checks it against the shipped appcast once more.
- **No regressions**: `erk collect` compares this release's build version with the previous public release's `sparkle:version`, architecture by architecture, and rejects anything not strictly greater. **There is no override**: Sparkle only offers an update when the value is greater, so a regressed build version would never reach users on the previous release. Common causes: a bare-counter `buildVersion` that is lower than or equal to the previous one (e.g. a value written once and forgotten), a reset counter on the build machine, or dropping the build number after a release that had one. The version-suffix form (`buildNumber`) cannot run into this.

### 11. Existing Release Pipeline and Update Server: Borrow Sparkle Only

Some projects keep their own release pipeline: their CI builds and publishes, and the update packages live on their own server (object storage, a CDN or a self-hosted site). They only want the kit's Sparkle integration so that macOS apps can update in place without an Apple Developer ID. In that case `publish` stays as it is and no release notes file is needed:

1. Set `afterPack: electron-release-kit/after-pack` in the `electron-builder` config (same as recipe 3).
2. Turn on `sparkleOnly` in `release-kit.config.json`; a hook you were chaining still goes in `hooks.afterPack`:

   ```json
   {
     "sparkleOnly": true,
     "hooks": { "afterPack": "./scripts/my-after-pack.cjs" }
   }
   ```

3. Provide the public key and two addresses at build time: `SPARKLE_PUBLIC_ED_KEY`, `SPARKLE_FEED_URL` (the update manifest the app reads; `<arch>` is allowed) and `SPARKLE_DOWNLOAD_URL` (the root address of the directory that holds the update packages).

With it on:

- **Other platforms do nothing**: the Windows and Linux output directories get no kit files; only the hook you chained runs.
- **macOS embeds Sparkle only**: no release notes and no build manifest, so the output directory holds nothing but electron-builder's own files.
- **GitHub is not required**: as long as both the feed and the download base are given, `publish` may be any provider and no repository address is needed; when `GITHUB_REPOSITORY` or `package.json` yields one, it is still picked up. If either address is missing, the kit keeps its original GitHub rule.
- **The package name no longer has to work as a file name**: scoped names such as `@scope/desktop` need no `artifacts.baseName`.
- **Finish the pipeline with `erk appcast`**: no need to write your own script against the low-level functions to sign and render the appcast — one command runs "verify the update archive and the release notes → sign → generate the appcast → self-validate":

  ```bash
  SPARKLE_PRIVATE_KEY="$SPARKLE_PRIVATE_KEY" \
  npx erk appcast dist/MyApp-1.2.3-mac-arm64.zip \
    --notes changelogs/release-notes-1.2.3.md \
    --base "$SPARKLE_DOWNLOAD_URL" \
    --releases "https://example.com/releases" # optional: the "full release notes" link
  ```

  The archive URLs in the appcast use the real file names of the update package and the release notes (`<base>/v<version>/<file name>`): whatever your artifacts are called works, and no renamed copy has to be served separately; `--notes` must point at a Markdown file for this version. The command ends by listing the upload order: upload the update package and the release notes to `<base>/v<version>/` first, then replace the old file in the feed root with the new `appcast-<arch>.xml` — when to go live is still your pipeline's call. `erk appcast` does not require `sparkleOnly`; the validation checklist is in [API & CLI](./api.md#erk-appcast).

- **`erk build` and the release commands are unavailable**: `erk build`, `erk mac-artifacts`, `erk artifact-list`, `erk collect`, `erk checksums` and `erk publish` all assume the attachments go to GitHub and say so in this mode; `erk keys generate` and `erk appcast` work as usual.

---

## Workflow Inputs & Secrets

The reusable workflow `PZRvm/electron-release-kit/.github/workflows/release.yml@<ref>` supports the following inputs. The ref may be the moving `v<major>` tag (e.g. `@v1`) or the immutable version tag created at release time (e.g. `@v1.7.0`). `erk init` defaults to the latter (falling back to `@v<major>` with a notice when the kit version is not a stable release); pass `--workflow-ref` to choose explicitly. The moving tag follows the latest minor on each release; the immutable tag must be updated manually after upgrading the kit (migration notes in the README, step 2). Both ref forms are supported. Before packaging, `workflow-check` confirms that the installed kit shares the workflow’s major version and supports the CLI capabilities the workflow declares.

### Required Inputs & Secrets

| Name            | Type  | Default      | Description                                    |
| --------------- | ----- | ------------ | ---------------------------------------------- |
| `build-command` | Input | **required** | Production build command, e.g. `npm run build` |

### Required When a macOS Target Is Declared

| Name                    | Type       | Default | Description                                                                                        |
| ----------------------- | ---------- | ------- | -------------------------------------------------------------------------------------------------- |
| `sparkle-public-ed-key` | Input      | empty   | Sparkle EdDSA public key (32-byte Base64); not a secret — store it in repository **Variables**     |
| `SPARKLE_PRIVATE_KEY`   | **Secret** | empty   | Sparkle EdDSA private key (32-byte seed Base64); store in repository **Secrets** (macOS jobs only) |

Leave both empty when `targets` has no macOS target. If a macOS target is declared and either one is missing, the version gate fails and names the missing one.

### Optional Code-Signing Certificates (Secrets)

| Name                           | Platform | Description                                                                                       |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------- |
| `macos-certificate`            | macOS    | Base64 of the p12 certificate, injected as `CSC_LINK` into the macOS packaging step               |
| `macos-certificate-password`   | macOS    | Certificate password (`CSC_KEY_PASSWORD`)                                                         |
| `windows-certificate`          | Windows  | Base64 of the p12 certificate, injected as `WIN_CSC_LINK` into the Windows / Linux packaging step |
| `windows-certificate-password` | Windows  | Certificate password (`WIN_CSC_KEY_PASSWORD`)                                                     |

Leave them empty for ad-hoc signing on macOS and no signing on Windows. Each certificate is only injected into its own platform's packaging step and is invisible to the others.

Windows update verification also depends on the publisher: put the certificate's publisher into `publish.publisherName` (an array) so it lands in `app-update.yml` and electron-updater verifies the installer's Authenticode signature on update; without it that step is skipped. For what a self-signed certificate can and cannot do (it fails Gatekeeper / SmartScreen) and where `win.signtoolOptions.publisherName` belongs, see the [FAQ](./faq.md#can-a-self-signed-certificate-verify-the-signing-pipeline).

### Optional Inputs

| Input                  | Default              | Description                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lint-command`         | `""`                 | Check command run before building (e.g. `npm run lint`); skipped if empty                                                                                                                                                                                                                                                                                                                                          |
| `install-command`      | `"npm ci"`           | Dependency install command (can be replaced with `pnpm install --frozen-lockfile`, etc.)                                                                                                                                                                                                                                                                                                                           |
| `node-version`         | `"22"`               | Node.js version passed to `actions/setup-node`                                                                                                                                                                                                                                                                                                                                                                     |
| `node-cache`           | `"npm"`              | Dependency cache mode for `actions/setup-node`. Searches from the app directory up to the repository root. An empty mode or missing lockfile skips dependency caching                                                                                                                                                                                                                                              |
| `working-directory`    | `"."`                | Directory of the Electron app (for monorepos)                                                                                                                                                                                                                                                                                                                                                                      |
| `output-directory`     | `"dist"`             | Output directory of `electron-builder`                                                                                                                                                                                                                                                                                                                                                                             |
| `artifact-name-prefix` | `""`                 | Prefix for workflow artifacts. Give each call a distinct prefix, such as `win-only-`, when calling the workflow multiple times in one run. An empty prefix keeps the default artifact names                                                                                                                                                                                                                        |
| `head-branch`          | `""`                 | Only publish PRs merged from this source branch; empty allows any branch                                                                                                                                                                                                                                                                                                                                           |
| `kit-config`           | `""`                 | Path to an alternate release-kit config file (relative to `working-directory`), passed as `ERK_KIT_CONFIG`; empty uses the project's own config                                                                                                                                                                                                                                                                    |
| `smoke-command`        | `""`                 | Optional smoke command for installers: the workflow downloads each Windows / Linux installer onto a machine of the matching architecture and runs the command with `ERK_INSTALLER_PATH` (installer path) and `ERK_EXPECT_ARCH` (expected process architecture) set, e.g. `node scripts/smoke.mjs`. Empty skips it; when set, a production release waits for the smoke tests to pass before the Release goes public |
| `macos-arm64-runner`   | `"macos-15"`         | Runner for macOS arm64 builds                                                                                                                                                                                                                                                                                                                                                                                      |
| `macos-x64-runner`     | `"macos-15-intel"`   | Runner for macOS x64 builds; skipped when `targets` omits `mac-x64`; left empty while declared, the version gate fails                                                                                                                                                                                                                                                                                             |
| `windows-runner`       | `"windows-2025"`     | Runner for Windows x64 builds                                                                                                                                                                                                                                                                                                                                                                                      |
| `windows-arm64-runner` | `"windows-11-arm"`   | Runner for Windows arm64 builds; skipped when `targets` omits `win-arm64`; left empty while declared, the version gate fails                                                                                                                                                                                                                                                                                       |
| `linux-x64-runner`     | `"ubuntu-24.04"`     | Runner for Linux x64 builds; skipped when `targets` omits `linux-x64`; left empty while declared, the version gate fails                                                                                                                                                                                                                                                                                           |
| `linux-arm64-runner`   | `"ubuntu-24.04-arm"` | Runner for Linux arm64 builds; skipped when `targets` omits `linux-arm64`; left empty while declared, the version gate fails                                                                                                                                                                                                                                                                                       |
| `dry-run`              | `false`              | Run the version gate, the per-target builds, and artifact validation only; create no git tag or GitHub Release                                                                                                                                                                                                                                                                                                     |

> **Shell**: `install-command`, `lint-command`, and `build-command` all run in `bash` (Git Bash on Windows runners), so one syntax works on every platform and `VAR=value command` passes environment variables to a single command.

> **Trigger guard**: Production releases only run on **merged PRs from the same repository** (fork PRs are blocked); leaving `head-branch` empty allows PRs from any branch in the repo.
