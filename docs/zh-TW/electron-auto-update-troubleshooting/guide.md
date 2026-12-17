# Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml

彙整 Electron 打包與自動更新常見報錯的根因與修復方案，涵蓋 Squirrel.Mac 無憑證報錯、macOS「已損壞，無法打開」、latest.yml 404 以及 Ubuntu 24.04 AppImage 缺少 libfuse.so.2。

Electron 應用程式內更新最常遇到四類故障：Squirrel.Mac 攔截未簽章或 ad-hoc 簽章的 macOS 應用程式、未公證 DMG 首次啟動觸發 Gatekeeper 隔離提示、私有儲存庫或 publish 設定偏差導致 latest.yml 回傳 404，以及 Ubuntu 24.04 缺少 FUSE2 導致 AppImage 無法啟動。Electron Release Kit（ERK）在彙總階段自動攔截大部分清單和儲存庫錯誤，並在 macOS 用 Sparkle + EdDSA 取代 Squirrel.Mac。

## 經 erk collect 自動核驗的最小 release-kit.config.json

ERK 會在發布前自動核對 artifacts.baseName、目標產物、latest\*.yml 更新源及 appcast 簽章，防止異常更新清單流入線上。

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "linux-x64"],
  "artifacts": { "baseName": "my-electron-app" },
  "releaseNotes": { "strict": true }
}
```

## Electron 自動更新與打包常見報錯速查表

| 報錯訊息 / 異常現象                                           | 根本原因                                                                              | 標準解決方法                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Could not get code signature for running application          | electron-updater 在 macOS 使用 Squirrel.Mac，強制要求 Apple 開發者簽章                | 改用 ERK 的 Sparkle + EdDSA 方案，ad-hoc 簽章（identity: "-"）即可自動更新                |
| 「應用程式已損壞，無法打開」/ 無法驗證開發者                  | 未公證的 macOS DMG 首次從瀏覽器下載會帶有 com.apple.quarantine 隔離標記               | 首次安裝右鍵 → 打開（或執行 xattr -cr /Applications/應用.app）；後續 Sparkle 更新不再觸發 |
| Cannot find latest.yml / HttpError: 404                       | GitHub 儲存庫為私有、electron-builder 未設定 publish[0].provider: github 或上傳不完整 | 確保儲存庫公開且 publish 首項指向目標 GitHub 儲存庫，交由 ERK 原子驗證發布                |
| dlopen(): error loading libfuse.so.2（Ubuntu 24.04）          | 舊版 AppImage 執行環境依賴系統 FUSE2，Ubuntu 24.04+ 預設未預裝                        | 在 electron-builder 26 設定中設定 toolsets.appimage: "1.0.3"                              |
| skipped macOS application code signing ... 0 valid identities | 鑰匙圈憑證未設為受信任，或 PR 建置缺少 CSC_FOR_PULL_REQUEST=true                      | 透過 erk build 建置（自動注入 CSC_FOR_PULL_REQUEST=true）或在系統鑰匙圈信任憑證           |
| Sparkle 下載完更新後應用程式不結束、無法完成替換重啟          | 選單列/常駐應用在 before-quit 裡無條件呼叫了 event.preventDefault()                   | 監聽 sparkle.on('will-install', ...) 標記正在更新並放行結束                               |

## 核對金鑰、隔離屬性與線上更新清單

使用以下指令檢查 Sparkle 金鑰設定、瞭解使用者端如何放行首次未公證安裝，並核對 GitHub Release 中是否完整公開了所有清單和安裝套件。

```bash
# 1. Verify EdDSA keys & Info.plist settings
npx erk keys check

# 2. Strip quarantine once on un-notarized first-launch macOS DMG installs (user side)
xattr -cr /Applications/YourApp.app

# 3. Inspect published GitHub Release assets and update manifests
gh release view v1.0.1 --repo owner/repo --json assets --jq '.assets[].name'
```

## 自動更新故障排查清單

- 確認 GitHub 儲存庫為公開狀態，且未登入瀏覽器可直接開啟 appcast-arm64.xml 與 latest.yml。
- 檢查打包產物中的 resources/app-update.yml 以及 macOS Info.plist 內的 SUFeedURL 和 SUPublicEDKey。
- 確認 SPARKLE_PUBLIC_ED_KEY 填在 GitHub Variables（而非 Secrets），SPARKLE_PRIVATE_KEY 填在 Secrets。
- 確保每次發布的 macOS CFBundleVersion 嚴格高於上一版，否則 Sparkle 不會觸發升級。

## 為什麼 macOS 用 electron-updater 會報 Could not get code signature for running application？

electron-updater 在 macOS 底層呼叫 Squirrel.Mac，未購買付費蘋果憑證或僅做 ad-hoc 簽章時會被系統簽章驗證攔截。ERK 用 Sparkle + EdDSA 替代 Squirrel.Mac，無蘋果憑證也能穩定更新。

## 首次開啟提示「已損壞，無法打開」，後續應用程式內更新還會提示嗎？

只有首次從瀏覽器手動下載的未公證 DMG 會被加上隔離屬性；使用者按「右鍵 → 打開」或 xattr -cr 放行一次後，後續透過 Sparkle + EdDSA 下載驗章的更新會直接替換應用程式，不再觸發 Gatekeeper。

## Ubuntu 24.04 打不開 Linux AppImage 怎麼解決？

Ubuntu 24.04 預設移除了 libfuse2。在 electron-builder 26 設定中加入 toolsets: { appimage: "1.0.3" }，即可打包靜態連結的 AppImage 執行環境。

## 為什麼 Windows ARM64 裝置更新時下載了 x64 安裝套件？

Windows 雙架構共用一份 latest.yml，請將專案相依套件中的 electron-updater 升級至 6.6.4 或更新版本，才能正確匹配 win-arm64 條目。

- [常見問題](https://pzrvm.github.io/electron-release-kit/zh-TW/faq/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
- [在 Electron 主程序接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)

## 相關指南

[Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)
