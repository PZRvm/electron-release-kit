# How to publish an Electron release on GitHub

Electron Release Kit collects the packages for a version into one draft GitHub Release. It checks each uploaded file against the release plan before making the release public.

Cross-platform Electron builds often run on separate CI runners, so a partial failure can leave a half-uploaded release or mismatched update manifests. Electron Release Kit separates read-only build jobs from a dedicated atomic publish job. The pipeline verifies every installer, update feed, and SHA-256 digest in a draft Release before publishing, and never overwrites an existing public release.

## Five-stage release pipeline

| Stage                    | Command           | What it verifies                                                                                           |
| ------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| 1. Version Gate          | erk version       | Runs before npm ci with Node built-ins; checks semver, lockfile sync, release notes, and doc-only PR skips |
| 2. Parallel Build        | erk build         | Builds each declared target in parallel with CSC_FOR_PULL_REQUEST=true and consistent line endings         |
| 3. macOS Finalization    | erk mac-artifacts | Runs strict codesign verify, native bridge load smoke, EdDSA appcast signing, and hdiutil verify           |
| 4. Collect & Cross-Check | erk collect       | Validates appcast signatures, latest\*.yml SHA-512 hashes, release notes, and merges Windows manifests     |
| 5. Atomic Publish        | erk publish       | Uploads all files + SHA256SUMS.txt to a draft Release, verifies remote size and SHA-256, then publishes    |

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

Existing public releases remain untouched. Uploaded assets stay in a draft Release on GitHub, and retrying the workflow locates that draft by tag name, uploads only missing files, verifies SHA-256 checksums, and completes publication.

## Do documentation-only PRs trigger a full build?

No, if the package.json version is already published. The version gate inspects git diff before npm ci and skips packaging automatically when only Markdown, docs/**, .github/**, or LICENSE files changed.

## Does Electron Release Kit publish Electron itself?

No. It publishes your app. For example, the v1.0.1 demo workflow shipped eight files for macOS. Each architecture has a DMG for installation, a ZIP for updates and a Sparkle appcast. The two shared files are release-notes-v1.0.1.md and SHA256SUMS.txt.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-release/)
