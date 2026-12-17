# How to publish an Electron app to GitHub Releases

Build your Electron app with electron-builder and publish installers and update feeds to GitHub Releases with one GitHub Actions workflow.

For your first Electron release, install electron-release-kit (ERK) in a public GitHub repository and run npx erk init at the repository root. Choose your targets and set up the Sparkle keys if you ship macOS builds. Prepare the app version and release notes, then merge a pull request from the same repository into your release branch. ERK checks every uploaded file in a draft before publishing.

## Inspect a real Electron release with GitHub CLI

The demo’s v1.0.1 release contains eight assets. Each Mac architecture has a DMG for installation, a ZIP for updates and a Sparkle appcast. Both share release notes and SHA256SUMS.txt. Run this read-only command to check the tag, draft status (false) and asset count (8).

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo \
  --json tagName,isDraft,assets \
  --jq '{tag: .tagName, draft: .isDraft, files: (.assets | length)}'
```

## Five-stage release pipeline

| Stage                    | Command           | What it verifies                                                                                              |
| ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| 1. Version Gate          | erk version       | Runs before npm ci with Node built-ins; checks semver, lockfile sync, release notes, and doc-only PR skips    |
| 2. Parallel Build        | erk build         | Builds each declared target in parallel with CSC_FOR_PULL_REQUEST=true and consistent line endings            |
| 3. macOS Finalization    | erk mac-artifacts | Checks code signing and the DMG, tests the native bridge and signs the update ZIP with EdDSA                  |
| 4. Collect & Cross-Check | erk collect       | Checks the ZIP signature in the appcast, latest\*.yml hashes and release notes, then merges Windows manifests |
| 5. Atomic Publish        | erk publish       | Uploads all files + SHA256SUMS.txt to a draft Release, verifies remote size and SHA-256, then publishes       |

## Preview a version change

From the app directory, preview the release wizard below. Pick a stable version above the current one. Run again without --print to save the version, lockfile and release notes. Review those changes in the release PR.

```bash
npx erk prepare-release --print
```

## Pre-release verification checklist

- Ensure package.json uses a stable X.Y.Z version and matches package-lock.json via npm version or erk prepare-release.
- Point electron-builder publish (first provider) or package.json repository to a public GitHub repository.
- Commit release notes matching changelogs/\*\*/release-notes-v<version>.md (or set releaseNotes.strict to false).
- Keep the merged-PR and same-repository guards intact in .github/workflows/release.yml.

## What should I check after the merge?

Compare the tag with package.json. Look for the installer and update feed for each selected architecture. Download SHA256SUMS.txt alongside the files and verify the downloads. A Windows installer alone does not provide the latest.yml used by existing clients.

## Why did the job skip publication?

Check the merged PR, the configured source branch and the version gate first. An already published tag can cause a skip. Inspect any existing draft and the workflow log before changing the version again.

## What happens if CI fails mid-upload?

Published releases stay intact. When ERK resumes the draft, it keeps matching files, uploads missing or mismatched files and removes assets outside the release plan. Check the draft for manual uploads before retrying.

## Do documentation-only PRs trigger a full build?

With the default releaseInputs, ERK skips rebuilding when the tag already has a public release and none of the packaging inputs changed. A tag with an unfinished draft can still trigger a recovery build.

## Does Electron Release Kit publish Electron itself?

ERK publishes your application. For example, your app can ship as v1.0.1 while using Electron 45. The app version in package.json determines the release tag. The Electron dependency determines the runtime packaged with the app.

- [Project documentation](https://pzrvm.github.io/electron-release-kit/how-it-works/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [Configure electron-builder for GitHub Releases](https://pzrvm.github.io/electron-release-kit/electron-builder-release/)
- [Build Electron for macOS, Windows and Linux by architecture](https://pzrvm.github.io/electron-release-kit/electron-cross-platform-build/)
- [How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-release/)
