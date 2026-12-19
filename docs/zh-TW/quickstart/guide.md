# 五步發布你的 Electron 應用程式

準備公開的 GitHub 儲存庫、Node.js 20+ 和 electron-builder 26.x。將 package.json 的版本設為穩定版 X.Y.Z，在 repository 或打包設定的 publish 中指定 GitHub 儲存庫，並確認正式建置指令可用。

## 1. 安裝套件

在應用程式的 package.json 所在目錄安裝 Electron Release Kit（ERK）。若使用打包工具處理主程序程式碼，請安裝為開發相依套件。

```bash
npm install -D electron-release-kit
```

若 Electron 直接執行主程序原始碼，請改用以下指令安裝為執行階段相依套件，確保安裝包包含 electron-release-kit/main 。

```bash
npm install electron-release-kit
```

## 2. 產生發布工作流程

在儲存庫根目錄執行指令，依提示選擇語言。加上 --print 可先預覽工作流程，不寫入檔案。

```bash
npx erk init
```

開啟產生的 .github/workflows/release.yml ，確認發布分支（預設 main ）和建置指令（預設 npm run build ）符合專案設定。升級套件時，記得一併更新 uses 中的版本標籤。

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

預設建置 mac-arm64 、 mac-x64 和 win-x64 。若要調整，請在應用程式根目錄的 release-kit.config.json 中設定 targets 。以下範例只建置 x64 版 Windows 和 Linux 安裝包。

```json
{ "targets": ["win-x64", "linux-x64"] }
```

## 3. 設定 Sparkle 金鑰

> 若發布目標不含 macOS，兩項金鑰都留空，直接前往第 4 步。

首次發布 macOS 版時，請在僅自己可見的本機終端機產生一對 EdDSA 金鑰。後續更新請沿用這對金鑰。

```bash
npx erk keys generate --stdout
```

在 GitHub 儲存庫開啟 Settings → Secrets and variables → Actions 。只複製終端機中各標籤下方的金鑰值。

在 Variables 中新增 SPARKLE_PUBLIC_ED_KEY ，填入公鑰。

在 Secrets 中新增 SPARKLE_PRIVATE_KEY ，填入私鑰。請離線備份私鑰，切勿提交至 Git。已安裝的應用程式只信任建置時寫入的公鑰。

## 4. 串接應用程式更新

Windows 和 Linux 請繼續使用 electron-updater 。macOS 需在主程序的 app.whenReady() 完成後初始化 Sparkle。若應用程式已有選單，請將「檢查更新」項目加入現有範本。

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (!sparkle.available) return

  const updates = {
    label: '檢查更新',
    click: () => sparkle.checkForUpdates()
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { label: '說明', submenu: [updates] }])
  )
})
```

> 想用自己的更新彈窗？給 initSparkle() 傳 ui: 'custom' ：Sparkle 不再彈原生視窗，下載與解壓進度以事件給出，用 acceptUpdate() / cancelUpdate() 應答。詳見 API 與命令列 。

請用打包後的 macOS 應用程式測試。在未打包的開發環境和其他平台上， sparkle.available 會回傳 false 。在 process.platform !== 'darwin' 的 Windows 與 Linux 上，繼續呼叫 electron-updater 的 autoUpdater.checkForUpdatesAndNotify() 。

## 5. 合併 PR 並發布

在應用程式的 package.json 所在目錄執行發布精靈。選擇 patch 、 minor 、 major ，或輸入更高的穩定版本號。

```bash
npx erk prepare-release
```

預設每個版本都需要對應的發行說明，例如 1.2.0 對應 changelogs/release-notes-v1.2.0.md 。精靈會沿用現有說明。新增時每行寫一項變更，以空行結束。確認後，精靈會一併更新版本號和 npm 鎖定檔。

將工作流程、應用程式變更、版本檔案和發行說明一併提交。從同一儲存庫的分支發起 PR，合併至發布分支。在 Actions 查看建置進度，發布後到 Releases 核對已驗證的安裝包和更新清單。

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
