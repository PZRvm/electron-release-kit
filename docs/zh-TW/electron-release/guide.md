# Electron 打包發布：如何將應用程式上傳到 GitHub Releases？

用 electron-builder 打包 Electron 應用程式，透過 GitHub Actions 將 macOS、Windows 與 Linux 的安裝檔、自動更新清單與版本說明一起發布到 GitHub Releases。

首次發布時，在公開 GitHub 儲存庫的應用程式目錄安裝 electron-release-kit（ERK），在儲存庫根目錄執行 npx erk init。選好發布平台，包含 macOS 時設定 Sparkle 金鑰。準備應用程式版本號與版本說明，再將同一儲存庫的 PR 合併至發布分支。ERK 先將檔案上傳到草稿，逐一驗證後再公開。

## 用 GitHub CLI 檢查一次實際發布

範例應用程式 v1.0.1 只發布了 macOS 版。arm64 和 x64 各有一個首次安裝用的 DMG、一個更新用的 ZIP 和一份 Sparkle 更新清單，另有共用的版本說明與 SHA256SUMS.txt。執行這個唯讀指令，應看到 tag 為 v1.0.1、draft 為 false、files 為 8。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo \
  --json tagName,isDraft,assets \
  --jq '{tag: .tagName, draft: .isDraft, files: (.assets | length)}'
```

## 五階段發布流水線

| 階段              | 核心指令          | 驗證與防護重點                                                                     |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------- |
| 1. 版本門禁       | erk version       | 在 npm ci 之前僅用 Node 內建模組執行，核對版本號、鎖定檔、發布說明與純文件跳過規則 |
| 2. 多目標平行打包 | erk build         | 按 targets 平行建置，自動設定 CSC_FOR_PULL_REQUEST=true 並保持儲存庫原始換行符號   |
| 3. macOS 收尾驗證 | erk mac-artifacts | 驗證程式碼簽章和 DMG，測試原生橋載入，使用 EdDSA 簽署更新 ZIP                      |
| 4. 跨平台彙總驗證 | erk collect       | 核對 appcast 中的 ZIP 簽章、latest\*.yml 中的檔案摘要與版本說明，合併 Windows 清單 |
| 5. 原子公開發布   | erk publish       | 上傳全部產物與 SHA256SUMS.txt 到草稿 Release，遠端核對大小與 SHA-256 後公開        |

## 先預覽版本變更

在應用程式目錄執行下面的指令，選擇高於目前版本的穩定版本號。確認預覽後，去掉 --print 再執行一次，儲存版本號、鎖定檔和發布說明，並在發版 PR 中審核這些改動。

```bash
npx erk prepare-release --print
```

## 發布前自檢清單

- 確認 package.json 為穩定的 X.Y.Z 版本，且透過 npm version 或 erk prepare-release 與鎖定檔保持一致。
- 確認 electron-builder 的首個 publish 設定或 package.json 的 repository 指向公開的 GitHub 儲存庫。
- 提交符合 changelogs/\*\*/release-notes-v<version>.md 規則的發布說明（或在設定中將 releaseNotes.strict 設為 false）。
- 保留 .github/workflows/release.yml 中檢查 PR 已合併且來自同一儲存庫的安全條件。

## 合併後怎麼驗收？

對照 package.json 核對標籤，按目標架構檢查安裝套件和更新源。下載 SHA256SUMS.txt 和相應檔案，逐項核對摘要。只看到 Windows 安裝套件還不夠，已安裝的用戶端還需要 latest.yml。

## 為什麼工作流程跳過了發布？

先檢查 PR 是否已合併、來源分支是否符合設定、版本檢查是否通過。標籤已有公開版本時可能跳過。先查看草稿和記錄，再決定是否需要改版本。

## 上傳到一半 CI 失敗會覆蓋線上版本嗎？

已公開的版本不會被覆寫。重試時，ERK 保留草稿中驗證一致的附件，補傳缺少或不符的檔案，刪除發布計畫以外的附件。重試前請檢查草稿中是否有手動上傳的檔案。

## 僅修改文件的 PR 合併後會觸發重新打包嗎？

依預設 releaseInputs 規則，如果該標籤已有公開版本，且打包所需的檔案沒有變更，工作流程會略過打包。只有標籤或草稿時，仍可能從標籤對應的提交重新建置並補發。

## Electron Release Kit 發布的是 Electron 本身嗎？

ERK 發布你自己的應用程式。例如應用程式的版本是 1.0.1，執行環境可以是 Electron 45。package.json 的 version 決定發布標籤 v1.0.1，專案安裝的 Electron 相依套件決定打包使用的執行環境版本。

- [專案文件](https://pzrvm.github.io/electron-release-kit/zh-TW/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [如何設定 electron-builder 打包並發布到 GitHub？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
- [按架構打包 Electron 的 macOS、Windows 和 Linux 版本](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-cross-platform-build/)
- [如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)
