# 如何把 Electron 安裝套件發布到 GitHub Release

Electron Release Kit 把同一版本的各平台產物彙總到一個 GitHub Release 草稿中。工作流程按發布計劃核對每個遠端檔案，全部通過後再公開。

## 先預覽版本變更

在應用程式目錄執行下面的指令，選擇高於目前版本的穩定版本號。確認預覽後，去掉 --print 再執行一次，儲存版本號、鎖定檔和發布說明，並在發版 PR 中審核這些改動。

```bash
npx erk prepare-release --print
```

## 合併後怎麼驗收？

對照 package.json 核對標籤，按目標架構檢查安裝套件和更新源。下載 SHA256SUMS.txt 和相應檔案，逐項核對摘要。只看到 Windows 安裝套件還不夠，已安裝的用戶端還需要 latest.yml。

## 為什麼工作流程跳過了發布？

先檢查 PR 是否已合併、來源分支是否符合設定、版本檢查是否通過。標籤已有公開版本時可能跳過。先查看草稿和記錄，再決定是否需要改版本。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)
