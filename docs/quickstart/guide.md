# Five steps to your first release

Use a public GitHub repository, Node.js 20+ and electron-builder 26.x. Set a stable X.Y.Z version in package.json and declare your GitHub repository in repository or the builder’s publish settings. Check that your production build command works.

## 1. Install the kit

Run one of these commands in the directory containing your app’s package.json to install Electron Release Kit (ERK). If you bundle the main process, install the kit as a development dependency.

```bash
npm install -D electron-release-kit
```

If Electron runs the main process source directly, use a runtime dependency so the packaged app includes electron-release-kit/main .

```bash
npm install electron-release-kit
```

## 2. Create the workflow

Run this command at the repository root and choose a language. Add --print to preview the workflow without writing it.

```bash
npx erk init
```

Open .github/workflows/release.yml . Check that the release branch ( main ) and build command ( npm run build ) match your project. When you upgrade the kit, update the version tag in uses too.

```yaml
name: Release
on:
  pull_request:
    branches: ['main']
    types: [closed]
jobs:
  release:
    if: github.event.pull_request.merged == true && github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.9.0
    permissions:
      contents: write
    with:
      build-command: 'npm run build'
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

The default targets are mac-arm64 , mac-x64 and win-x64 . To change them, set targets in your app’s release-kit.config.json . For example, this builds only Windows and Linux on x64.

```json
{ "targets": ["win-x64", "linux-x64"] }
```

## 3. Set up Sparkle keys

> If your targets exclude macOS, leave both keys empty and skip to step 4.

For your first macOS release, generate an EdDSA key pair in a private local terminal. Reuse the same pair for every update.

```bash
npx erk keys generate --stdout
```

In your GitHub repository, open Settings → Secrets and variables → Actions . Copy only the value under each key label.

In Variables , save the public key as SPARKLE_PUBLIC_ED_KEY .

In Secrets , save the private key as SPARKLE_PRIVATE_KEY . Back it up offline and keep it out of Git. Installed apps trust the public key embedded at build time.

## 4. Connect updates

On Windows and Linux, keep using electron-updater . On macOS, initialize Sparkle in the main process after app.whenReady() . If your app already has a menu, add the update item to its existing template.

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (!sparkle.available) return

  const updates = {
    label: 'Check for Updates',
    click: () => sparkle.checkForUpdates()
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'Help', submenu: [updates] }])
  )
})
```

> Want your own update dialog? Pass ui: 'custom' to initSparkle() : Sparkle then shows no native window, download and extraction progress arrive as events, and you answer prompts with acceptUpdate() / cancelUpdate() . See the API & CLI reference .

Test with a packaged macOS build. In local development and on other platforms, sparkle.available returns false . For Windows and Linux, keep calling autoUpdater.checkForUpdatesAndNotify() from electron-updater when process.platform !== 'darwin' .

## 5. Merge and publish

Run the release wizard beside your app’s package.json . Select patch , minor or major , or enter a higher stable version.

```bash
npx erk prepare-release
```

By default, each version needs matching release notes, such as changelogs/release-notes-v1.2.0.md for 1.2.0 . The wizard reuses existing notes or lets you enter one change per line. End with a blank line and confirm to update the version and npm lockfile.

Commit the workflow, app changes, version files and notes together. Merge a PR from a branch in the same repository into your release branch. Follow the build in Actions , then check Releases for the verified installers and update feeds.

[HTML](https://pzrvm.github.io/electron-release-kit/quickstart/)
