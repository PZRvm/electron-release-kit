# 如何把 Electron 安裝套件發布到 GitHub Release

Electron Release Kit 把同一版本的各平台產物彙總到一個 GitHub Release 草稿中。工作流程按發布計劃核對每個遠端檔案，全部通過後再公開。

跨平台 Electron 應用程式通常需要在不同的 CI 執行器上分別打包，一旦某個平台的中繼或上傳中斷，很容易留下殘缺版本或清單不一致的 Release。Electron Release Kit 將唯讀建置工作與具備寫入權限的發布工作隔離，先上傳到 GitHub Release 草稿並逐一核對大小與 SHA-256 摘要，全部通過後才公開發布，且絕不覆蓋已公開的舊版本。

## 五階段發布流水線

| 階段              | 核心指令          | 驗證與防護重點                                                                     |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------- |
| 1. 版本門禁       | erk version       | 在 npm ci 之前僅用 Node 內建模組執行，核對版本號、鎖定檔、發布說明與純文件跳過規則 |
| 2. 多目標平行打包 | erk build         | 按 targets 平行建置，自動設定 CSC_FOR_PULL_REQUEST=true 並保持儲存庫原始換行符號   |
| 3. macOS 收尾驗證 | erk mac-artifacts | 執行嚴格 codesign 驗證、原生橋載入冒煙、EdDSA appcast 簽章與 hdiutil verify        |
| 4. 跨平台彙總驗證 | erk collect       | 核對 appcast 簽章、latest\*.yml 的 SHA-512、發布說明完整性，並合併 Windows 清單    |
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

不會。已發布的 Release 永遠不會被覆蓋。中斷的附件會留在草稿 Release 中，重試工作流程時會自動定位該草稿並僅補傳缺失附件，驗證通過後再公開。

## 僅修改文件的 PR 合併後會觸發重新打包嗎？

當目前版本號已經發布時不會觸發。版本門禁在 npm ci 之前檢查 git diff，若僅異動 Markdown、docs/**、.github/** 或 LICENSE，會自動跳過建置並直接通過。

## Electron Release Kit 發布的是 Electron 本身嗎？

它發布的是你的應用程式。以範例應用程式 v1.0.1 為例，這次只發布 macOS 版，共有 8 個檔案。兩種架構各有一個首次安裝用的 DMG、一個更新用的 ZIP 和一個 Sparkle 更新來源，另有共用的版本說明 release-notes-v1.0.1.md 和驗證清單 SHA256SUMS.txt。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)
