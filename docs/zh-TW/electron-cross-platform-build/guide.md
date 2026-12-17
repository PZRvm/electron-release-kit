# 按架構打包 Electron 的 macOS、Windows 和 Linux 版本

預設目標包括 macOS arm64、macOS x64 和 Windows x64。指定 targets 會替換預設清單，請列出應用程式實際支援的全部平台與架構。

桌面端專案往往不需要一刀切地全平台發布：有的團隊只發 Apple 晶片 Mac 和 Windows x64，有的需要補充 Windows arm64 或 Linux AppImage。Electron Release Kit（ERK）允許在 release-kit.config.json 中自由組合 6 個目標中的任意非空子集，並在發布前攔截未宣告產物或意外停發的架構。

## 在 electron-builder.yml 中規避 Ubuntu 24.04 AppImage FUSE2 報錯

Ubuntu 24.04 預設不再預裝 libfuse2。在 electron-builder 26 中設定 toolsets.appimage: "1.0.3" 可切換至靜態連結的 AppImage 執行環境，避免啟動時報錯缺少 libfuse.so.2。

```yaml
# electron-builder.yml (optional AppImage runtime for Ubuntu 24.04 without libfuse2)
appImage:
  # or in release-kit: toolsets.appimage: "1.0.3" inside electron-builder config
  artifactName: '${productName}-${version}-linux-${arch}.${ext}'
toolsets:
  appimage: '1.0.3'
```

## 全部 6 個建置目標與相依要求

| 目標識別    | 預設狀態 | 產物與更新清單                                  | 特殊要求                                      |
| ----------- | -------- | ----------------------------------------------- | --------------------------------------------- |
| mac-arm64   | 預設啟用 | \*-mac-arm64.dmg, \*.zip, appcast-arm64.xml     | 需設定 Sparkle EdDSA 公私鑰                   |
| mac-x64     | 預設啟用 | \*-mac-x64.dmg, \*.zip, appcast-x64.xml         | 產生獨立的 Intel Mac 更新來源                 |
| win-x64     | 預設啟用 | \*-win-x64-setup.exe, latest.yml                | 使用 NSIS 與 electron-updater，可選配簽章憑證 |
| win-arm64   | 按需啟用 | \*-win-arm64-setup.exe, 共用 latest.yml         | 要求應用程式安裝 electron-updater >= 6.6.4    |
| linux-x64   | 按需啟用 | \*-linux-x86_64.AppImage, latest-linux.yml      | 透過 electron-updater 更新，附帶 SHA-256 驗證 |
| linux-arm64 | 按需啟用 | \*-linux-arm64.AppImage, latest-linux-arm64.yml | 在 Linux ARM64 獨立打包並產生對應清單         |

## 選擇建置矩陣

新應用程式可將以下 JSON 寫入 release-kit.config.json。它選擇 Apple 晶片、兩種 Windows 架構以及 Linux x64。需要 Intel Mac 時再加入 mac-x64。

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## 多架構建置核對清單

- targets 陣列必須至少保留一個目標，空陣列會在驗證階段直接失敗。
- 若 targets 中不包含任何 macOS 目標，可將 Sparkle 公私鑰留空。
- 啟用 win-arm64 前先確認應用程式相依套件中的 electron-updater >= 6.6.4。
- 僅在確認舊架構使用者遷移方案後，才開啟 release.allowDroppedTargets。

## 為什麼 Windows ARM 需要新版更新器？

發布 win-arm64 時使用 electron-updater 6.6.4 或以上版本。較早的版本可能在 ARM 裝置上選錯 x64 安裝套件。請核對兩個安裝套件和共用的 latest.yml 條目。

## 以後能停發某個架構嗎？

工具包會比較上一公開版本，預設阻止意外停發。啟用 allowDroppedTargets 前先確認舊使用者和更新源的安排，並從最後一個支援該架構的版本測試升級。

## 支援只發 macOS 或只發 Windows 嗎？

支援。自 1.4.0 起支援任意單平台或單架構組合，例如只發 ["mac-arm64"] 或 ["win-x64", "win-arm64"]。

## 推送到 CI 前如何在本地單獨打包某個目標？

在應用程式目錄執行 npx erk build --mac --arm64、npx erk build --win --x64 或 npx erk build --linux --x64，即可複用同一套發布設定與鉤子。

- [設定指南](https://pzrvm.github.io/electron-release-kit/zh-TW/configuration/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [如何設定 electron-builder 打包並發布到 GitHub？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
- [如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)

## 相關指南

[Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-cross-platform-build/)
