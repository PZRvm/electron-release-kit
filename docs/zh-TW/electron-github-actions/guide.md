# 用 GitHub Actions 自動發布 Electron 應用程式

在應用程式儲存庫中保留一份簡短的入口工作流程。符合條件的 PR 合併後，它呼叫 Electron Release Kit 的可重複使用工作流程，完成打包與發布。

手寫多平台 GitHub Actions YAML 往往導致各系統重複腳本、簽章機密暴露給建置腳本，或在單個執行器失敗時發布殘缺產物。使用 erk init 產生簡短入口工作流程後，所有打包都在唯讀任務中平行執行，只有最後的隔離發布任務才持有 contents: write 權限。

## 核心工作流程輸入、機密與版本引用

| 設定項                  | 設定位置         | 用途與預設值                                                                         |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------ |
| build-command           | with:            | 必填，打包前執行的正式建置指令（如 npm run build）                                   |
| sparkle-public-ed-key   | GitHub Variables | 寫入 Info.plist 的 EdDSA 公鑰；當 targets 不包含 macOS 時可留空                      |
| SPARKLE_PRIVATE_KEY     | GitHub Secrets   | 僅注入 macOS 收尾階段用於簽章 appcast 的私鑰，其他任務不可見                         |
| working-directory       | with:            | Monorepo 中應用程式所在目錄（預設 .），也是讀取 release-kit.config.json 的目錄       |
| head-branch             | with:            | 可選的來源分支過濾，只發布從指定分支（如 dev）合併的 PR                              |
| dry-run                 | with:            | 設為 true 時完整執行打包、簽章和驗證，但不打 tag 也不建立 Release（預設 false）      |
| uses: ...@v1.7.1 與 @v1 | 呼叫任務         | erk init 預設固定與相依套件一致的版本標籤；加 --workflow-ref v1 可跟隨小版本自動前移 |

## 預覽多專案儲存庫的工作流程

先安裝工具包。範例指定應用程式目錄 apps/desktop，只接受從 dev 合併到 main 的 PR。應用程式在根目錄時省略 --working-directory。去掉 --print 可產生 .github/workflows/release.yml。

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## GitHub Actions 設定核對清單

- 確認 SPARKLE_PUBLIC_ED_KEY 放在儲存庫 Variables（而非 Secrets），SPARKLE_PRIVATE_KEY 放在 Secrets。
- 在呼叫工作流程中保留 contents: write 權限，確保最終發布階段可建立標籤和 Release。
- 保持 uses: 引用的標籤與 package.json 中安裝的 electron-release-kit 版本一致。
- 首次接入 Monorepo 或調整參數時，可先用 dry-run: true 演練整條流水線。

## 可以只演練不發布嗎？

在呼叫任務的 with 中設定 dry-run 為 true。它會建置並驗證附件，不建立標籤或 GitHub Release。保留檢查 PR 已合併、來源儲存庫相同的條件。

## 更新 npm 套件後要改哪裡？

用 npm ls electron-release-kit 查看安裝版本，與 uses 中的標籤比對。產生的工作流程預設固定版本，升級相依套件時同步調整標籤，若失敗則檢查記錄中的能力不相符提示。

## 只發布 Windows 或 Linux 時還需要 Sparkle 金鑰嗎？

不需要。自 1.4.0 起，只要 targets 中不含 macOS 目標，sparkle-public-ed-key 和 SPARKLE_PRIVATE_KEY 都可以留空。

## 已有 Apple 或 Windows 簽章憑證怎麼傳入？

將 Base64 編碼的憑證和密碼存入儲存庫 Secrets，並在呼叫工作流程時透過 macos-certificate / macos-certificate-password 或 windows-certificate / windows-certificate-password 傳入。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)

## 相關指南

[如何把 Electron 安裝套件發布到 GitHub Release](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)
