# Automate Electron releases with GitHub Actions

Set up Electron release automation with GitHub Actions. Generate a workflow with npx erk init and test packaging with dry-run before publishing to GitHub Releases.

In the generated workflow, a merged pull request from the same repository triggers the release. Give the caller job contents: write. The reusable workflow runs each platform build with read access and reserves write access for the final publish job.

## Key workflow inputs, secrets, and references

| Setting                 | Where configured | Purpose & default                                                                                     |
| ----------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
| build-command           | with:            | Required production build command run before packaging (e.g. npm run build)                           |
| sparkle-public-ed-key   | GitHub Variables | Public EdDSA key baked into Info.plist; leave empty when targets has no macOS build                   |
| SPARKLE_PRIVATE_KEY     | GitHub Secrets   | Signs the macOS update ZIP. Enable sparkle.signedFeed to also sign the appcast and release notes.     |
| working-directory       | with:            | App subdirectory in monorepos (default .); also determines where release-kit.config.json is read      |
| head-branch             | with:            | Optional source branch guard so only PRs merged from a specific branch (such as dev) release          |
| dry-run                 | with:            | Builds, signs, and validates everything without creating a git tag or GitHub Release (default false)  |
| uses: ...@v1.8.0 vs @v1 | Caller job       | erk init pins the installed immutable version tag by default; --workflow-ref v1 follows minor updates |

## Preview a monorepo workflow

Run the preview from the repository root. It targets apps/desktop and accepts merges from dev into main. For a root-level app omit --working-directory. Remove --print to create .github/workflows/release.yml.

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## GitHub Actions setup checklist

- Put SPARKLE_PUBLIC_ED_KEY in Repository Variables (not Secrets) and SPARKLE_PRIVATE_KEY in Repository Secrets.
- Keep contents: write on the caller release job so the final publish step can create the git tag and Release.
- Verify that workflow_call uses a ref matching your installed electron-release-kit version in package.json.
- Run a PR with dry-run: true first if you want to validate monorepo paths and signing keys without publishing.

## Can I test without publishing?

Set dry-run to true in the caller job’s with block. The job builds and verifies assets without creating a tag or GitHub Release. Keep the merged-PR and same-repository guards intact.

## What changes after an npm upgrade?

Compare npm ls electron-release-kit with the version in uses. The generated workflow pins a release tag. Update the reference alongside the app dependency and check the build log for a capability mismatch.

## Do I need Sparkle keys if I only ship Windows or Linux?

No. Since version 1.4.0, when targets has no macOS entry, leave both sparkle-public-ed-key and SPARKLE_PRIVATE_KEY empty.

## How do I pass an Apple or Windows code-signing certificate?

Store the Base64-encoded p12/pfx and password in GitHub Secrets and pass them to the reusable workflow via secrets.macos-certificate / macos-certificate-password or windows-certificate / windows-certificate-password.

- [Project documentation](https://pzrvm.github.io/electron-release-kit/configuration/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)

## Related guide

[How to publish an Electron app to GitHub Releases](https://pzrvm.github.io/electron-release-kit/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-github-actions/)
