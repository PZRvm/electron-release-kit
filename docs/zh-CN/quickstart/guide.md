# 五步发布你的 Electron 应用

准备公开的 GitHub 仓库、Node.js 20+ 和 electron-builder 26.x。将 package.json 中的版本号设为稳定版 X.Y.Z，在 repository 或打包配置的 publish 中指定 GitHub 仓库，并确认生产构建命令可用。

## 1. 安装工具包

在应用的 package.json 所在目录安装 Electron Release Kit（ERK）。如果用打包器处理主进程代码，安装为开发依赖。

```bash
npm install -D electron-release-kit
```

如果 Electron 直接运行主进程源码，改用下面的命令安装为运行时依赖，确保安装包包含 electron-release-kit/main 。

```bash
npm install electron-release-kit
```

## 2. 生成发布工作流

在仓库根目录运行命令，按提示选择语言。加上 --print 可先预览工作流，不写入文件。

```bash
npx erk init
```

打开生成的 .github/workflows/release.yml ，核对发布分支（默认 main ）和构建命令（默认 npm run build ）。以后升级工具包时，记得同步更新 uses 中的版本标签。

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

默认构建 mac-arm64 、 mac-x64 和 win-x64 。如需调整，在应用根目录的 release-kit.config.json 中设置 targets 。下面的示例只构建 x64 版 Windows 和 Linux 安装包。

```json
{ "targets": ["win-x64", "linux-x64"] }
```

## 3. 配置 Sparkle 密钥

> 如果发布目标不含 macOS，两项密钥都留空，直接进入第 4 步。

首次发布 macOS 版时，在仅自己可见的本地终端生成一对 EdDSA 密钥。后续更新始终沿用这对密钥。

```bash
npx erk keys generate --stdout
```

在 GitHub 仓库打开 Settings → Secrets and variables → Actions 。只复制终端中各标签下方的密钥值。

在 Variables 中新建 SPARKLE_PUBLIC_ED_KEY ，填入公钥。

在 Secrets 中新建 SPARKLE_PRIVATE_KEY ，填入私钥。请离线备份私钥，切勿提交到 Git。已安装的应用只信任构建时写入的公钥。

## 4. 接入应用内更新

Windows 和 Linux 继续使用 electron-updater 。macOS 需在主进程的 app.whenReady() 完成后初始化 Sparkle。若应用已有菜单，把“检查更新”菜单项加入现有模板即可。

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (!sparkle.available) return

  const updates = {
    label: '检查更新',
    click: () => sparkle.checkForUpdates()
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { label: '帮助', submenu: [updates] }])
  )
})
```

> 想用自己的更新弹窗？给 initSparkle() 传 ui: 'custom' ：Sparkle 不再弹原生窗口，下载与解压进度以事件给出，用 acceptUpdate() / cancelUpdate() 应答。详见 API 与命令行 。

用打包后的 macOS 应用测试。未打包的开发环境和其他平台上， sparkle.available 会返回 false 。在 process.platform !== 'darwin' 的 Windows 和 Linux 上，继续调用 electron-updater 的 autoUpdater.checkForUpdatesAndNotify() 。

## 5. 合并 PR 并发布

在应用的 package.json 所在目录运行发版向导。选择 patch 、 minor 、 major ，或输入更高的稳定版本号。

```bash
npx erk prepare-release
```

默认每个版本都需要对应的发布说明，例如 1.2.0 对应 changelogs/release-notes-v1.2.0.md 。向导会复用已有说明。新建时每行写一条改动，以空行结束。确认后，向导会同步更新版本号和 npm 锁文件。

把工作流、应用改动、版本文件和发布说明一起提交。从同一仓库的分支发起 PR，合并到发布分支。在 Actions 查看构建进度，发布后到 Releases 核对已校验的安装包和更新清单。

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
