# 用 GitHub Actions 自動發布 Electron 應用程式

在應用程式儲存庫中保留一份簡短的入口工作流程。符合條件的 PR 合併後，它呼叫 Electron Release Kit 的可重複使用工作流程，完成打包與發布。

## 預覽多專案儲存庫的工作流程

先安裝工具包。範例指定應用程式目錄 apps/desktop，只接受從 dev 合併到 main 的 PR。應用程式在根目錄時省略 --working-directory。去掉 --print 可產生 .github/workflows/release.yml。

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## 可以只演練不發布嗎？

在呼叫任務的 with 中設定 dry-run 為 true。它會建置並驗證附件，不建立標籤或 GitHub Release。保留檢查 PR 已合併、來源儲存庫相同的條件。

## 更新 npm 套件後要改哪裡？

用 npm ls electron-release-kit 查看安裝版本，與 uses 中的標籤比對。產生的工作流程預設固定版本，升級相依套件時同步調整標籤，若失敗則檢查記錄中的能力不相符提示。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)

## 相關指南

[如何把 Electron 安裝套件發布到 GitHub Release](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)
