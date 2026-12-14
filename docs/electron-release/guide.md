# How to publish an Electron release on GitHub

Electron Release Kit collects the packages for a version into one draft GitHub Release. It checks each uploaded file against the release plan before making the release public.

## Preview a version change

From the app directory, preview the release wizard below. Pick a stable version above the current one. Run again without --print to save the version, lockfile and release notes. Review those changes in the release PR.

```bash
npx erk prepare-release --print
```

## What should I check after the merge?

Compare the tag with package.json. Look for the installer and update feed for each selected architecture. Download SHA256SUMS.txt alongside the files and verify the downloads. A Windows installer alone does not provide the latest.yml used by existing clients.

## Why did the job skip publication?

Check the merged PR, the configured source branch and the version gate first. An already published tag can cause a skip. Inspect any existing draft and the workflow log before changing the version again.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/how-it-works.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Automate Electron releases with GitHub Actions](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-release/)
