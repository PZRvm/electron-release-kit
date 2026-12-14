# Electron 自動更新怎樣找到正確的安裝套件？

已安裝的應用程式需要相符的更新清單和可下載的更新套件。Electron Release Kit 在 macOS 產生 Sparkle 的 appcast，在 Windows 和 Linux 產生 electron-updater 所需的清單。

## 檢查真實更新附件

用 GitHub CLI 列出範例專案的公開附件。這個範例只發 macOS。將 appcast-arm64.xml 對應到 ARM 更新 ZIP，將 appcast-x64.xml 對應到 Intel 更新 ZIP。DMG 用於安裝。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 其他平台讀取哪一份清單？

Windows 的 NSIS 安裝套件使用 latest.yml。Linux x64 讀取 latest-linux.yml，Linux arm64 讀取 latest-linux-arm64.yml。在 Windows 或 Linux 成品中檢查 resources/app-update.yml 指向的儲存庫。

## 怎樣確認升級成功？

在測試機安裝上一個公開版本，觸發更新，重新啟動後核對應用程式版本。若沒有發現更新，先比對已安裝版本、更新來源網址和架構，再決定是否重新打包。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[Electron 自動更新選 Sparkle 還是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
