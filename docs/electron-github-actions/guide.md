# Automate Electron releases with GitHub Actions

Use a small caller workflow in the app repository. It delegates builds and publication to the reusable Electron Release Kit workflow after a qualifying pull request merges.

## Preview a monorepo workflow

Install the kit first. This preview targets apps/desktop and accepts merges from dev into main. For a root-level app omit --working-directory. Remove --print to create .github/workflows/release.yml.

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## Can I test without publishing?

Set dry-run to true in the caller job’s with block. The job builds and verifies assets without creating a tag or GitHub Release. Keep the merged-PR and same-repository guards intact.

## What changes after an npm upgrade?

Compare npm ls electron-release-kit with the version in uses. The generated workflow pins a release tag. Update the reference alongside the app dependency and check the build log for a capability mismatch.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/configuration.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)

## Related guide

[How to publish an Electron release on GitHub](https://pzrvm.github.io/electron-release-kit/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)
