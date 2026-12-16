# Electron 自動更新怎樣找到正確的安裝套件？

已安裝的應用程式需要相符的更新清單和可下載的更新套件。Electron Release Kit 在 macOS 產生 Sparkle 的 appcast，在 Windows 和 Linux 產生 electron-updater 所需的清單。

當各平台的檔名、架構後綴或更新來源清單出現偏差時，應用程式內更新往往會靜默失敗。Electron Release Kit 按架構統一產物命名與清單格式，在 macOS 自動寫入對應架構的 Sparkle 訂閱網址，並在發布前驗證 Windows 與 Linux 成品套件內的 resources/app-update.yml 是否指向同一公開儲存庫。

## 各平台更新引擎與清單對照表

| 目標        | 安裝套件 / 更新套件                    | 更新引擎                    | 更新清單檔案              |
| ----------- | -------------------------------------- | --------------------------- | ------------------------- |
| mac-arm64   | _-mac-arm64.dmg, _-mac-arm64.zip       | Sparkle (EdDSA)             | appcast-arm64.xml         |
| mac-x64     | _-mac-x64.dmg, _-mac-x64.zip           | Sparkle (EdDSA)             | appcast-x64.xml           |
| win-x64     | \*-win-x64-setup.exe（含 .blockmap）   | electron-updater (NSIS)     | latest.yml                |
| win-arm64   | \*-win-arm64-setup.exe（含 .blockmap） | electron-updater >= 6.6.4   | latest.yml（與 x64 共用） |
| linux-x64   | \*-linux-x86_64.AppImage               | electron-updater (AppImage) | latest-linux.yml          |
| linux-arm64 | \*-linux-arm64.AppImage                | electron-updater (AppImage) | latest-linux-arm64.yml    |

## 檢查真實更新附件

用 GitHub CLI 列出範例專案的公開附件。這個範例只發 macOS。將 appcast-arm64.xml 對應到 ARM 更新 ZIP，將 appcast-x64.xml 對應到 Intel 更新 ZIP。DMG 用於安裝。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 更新來源排查清單

- 保持 GitHub 儲存庫為公開狀態，因為私人儲存庫的 .../releases/latest/download/<file> 連結會回傳 404。
- 確認 electron-builder 的首個 publish 設定或 package.json 的 repository 與實際發布儲存庫完全一致。
- 切勿在 publish 設定中寫入 token 或 password，避免憑證被打包進用戶端。
- 結合 SHA256SUMS.txt 核對附件完整性，並在排查 Windows/Linux 找不到更新時檢查成品中的 app-update.yml。

## 其他平台讀取哪一份清單？

Windows 的 NSIS 安裝套件使用 latest.yml。Linux x64 讀取 latest-linux.yml，Linux arm64 讀取 latest-linux-arm64.yml。在 Windows 或 Linux 成品中檢查 resources/app-update.yml 指向的儲存庫。

## 怎樣確認升級成功？

在測試機安裝上一個公開版本，觸發更新，重新啟動後核對應用程式版本。若沒有發現更新，先比對已安裝版本、更新來源網址和架構，再決定是否重新打包。

## Apple 晶片與 Intel Mac 如何避免下載錯更新套件？

兩個架構會各自產生獨立的 appcast-arm64.xml 與 appcast-x64.xml，並寫入對應的 Info.plist SUFeedURL；彙總階段還會按架構單獨驗證 CFBundleVersion（sparkle:version）單調遞增。

## 更新來源支援多語言發布說明嗎？

支援。在設定中啟用 releaseNotes.translations 後，macOS 會產生 appcast-<arch>.<locale>.xml，Windows 的 latest.yml 也會包含按語言索引的 localizedReleaseNotes 欄位。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[Electron 自動更新選 Sparkle 還是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
