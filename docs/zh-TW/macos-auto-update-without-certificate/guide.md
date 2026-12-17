# Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？

使用 Sparkle 驗證更新套件時，無需 Apple 開發者憑證。已安裝的應用程式必須包含 Sparkle 並信任你的 EdDSA 公鑰。更新簽章不能代替 Apple 公證，也不會取消 Gatekeeper 檢查。

Electron 預設的 macOS 更新機制依賴 Squirrel.Mac，在未購買蘋果簽章憑證或僅做 ad-hoc 簽章時會報 Could not get code signature for running application 而更新失敗。Electron Release Kit（ERK）透過嵌入官方 Sparkle 框架並使用 EdDSA（Ed25519）簽章驗證更新套件，讓應用程式本體只需免費 ad-hoc 簽章（identity: "-"）即可完成下載、驗章與重新啟動升級；未來購買憑證後亦可無縫接入。

## 為 ad-hoc 簽章的 macOS 應用產生 EdDSA 金鑰

在本地可信終端執行一次 npx erk keys generate --stdout。未傳入 Apple 憑證機密時，ERK 會自動採用 ad-hoc 簽章（identity: "-"），並將公鑰寫入 Info.plist。

```bash
# 1. Generate an EdDSA (Ed25519) keypair once
npx erk keys generate --stdout

# 2. Store line 1 in GitHub Variable SPARKLE_PUBLIC_ED_KEY
# 3. Store line 2 in GitHub Secret SPARKLE_PRIVATE_KEY
# Without CSC_LINK, erk build uses mac.identity: "-" (ad-hoc) automatically
```

## Squirrel.Mac 與 Sparkle EdDSA 方案對比

| 對比維度                   | Squirrel.Mac (electron-updater) | Sparkle + EdDSA (electron-release-kit)                  |
| -------------------------- | ------------------------------- | ------------------------------------------------------- |
| Apple 開發者憑證（$99/年） | macOS 自動更新必需              | 非必需（預設採用 ad-hoc 簽章 identity: "-"）            |
| 更新套件安全驗證           | 依賴 Apple 程式碼簽章體系       | Sparkle 驗證 EdDSA（Ed25519）公私鑰簽章                 |
| 使用者首次下載安裝         | 需簽章與公證才無攔截提示        | 需手動安裝首個版本，並按 Gatekeeper 提示首次放行        |
| 後續版本自動更新           | 無憑證或 ad-hoc 簽章會被攔截    | 應用程式內原生視窗下載、EdDSA 驗章、自動替換並重啟      |
| 後續補齊 Apple 憑證        | 需從頭設定簽章發布流            | 直接傳入 macos-certificate 機密即可，無須改動更新程式碼 |

## 檢查簽章設定

在可信的本地 Mac 上設定好 SPARKLE_PUBLIC_ED_KEY 和 SPARKLE_PRIVATE_KEY 後，執行以下指令核對金鑰。GitHub Actions 中將公鑰存為變數、私鑰存為機密，並離線備份。

```bash
npx erk keys check
```

## EdDSA 金鑰與首次安裝核對清單

- 使用 npx erk keys generate 產生金鑰對，並將 SPARKLE_PRIVATE_KEY 離線永久備份。
- 切勿隨意更換金鑰對：已安裝的用戶端只信任打包時寫入 Info.plist 的公鑰。
- 未做 Apple 公證時，在應用程式發布說明中提醒使用者首次開啟需透過 Gatekeeper 放行（右鍵 → 打開，或系統設定 → 隱私權與安全性）。
- 如果未來購買了 Apple Developer ID 憑證，只需補充 macos-certificate 機密即可沿用同一套流程。

## 已經安裝舊版本的使用者怎麼辦？

沒有整合 Sparkle 的舊版無法自行使用此更新方式。使用者需要先手動安裝一個兼容版本。後續沿用同一對金鑰，已安裝的用戶端才能驗證更新套件。

## 怎樣驗證範例？

查看 v1.0.1 的 appcast 中的簽章和對應 ZIP。在已安裝範例 v1.0.0 的測試 Mac 上點選檢查更新，重新啟動後確認版本。首次安裝請遵守所在組織的安全要求。

## EdDSA 簽章能代替 Apple 公證嗎？

不能。EdDSA 負責向 Sparkle 證明更新 ZIP 未被竄改且來自你的私鑰；只有 Apple 開發者憑證簽章並公證，才能免除使用者首次下載 DMG 時的 Gatekeeper 提示。

## 如果更新套件被竄改了會怎樣？

Sparkle 會在安裝前拒絕該更新套件，不會觸發 will-install，而是發出帶有 signature: true 的 cycle-finished 事件。

## 首次開啟提示「已損壞，無法打開」或 Gatekeeper 攔截怎麼辦？

未公證應用程式首次透過瀏覽器下載的 DMG 會帶有隔離屬性。使用者只需在首次安裝時右鍵 → 打開（或執行一次 xattr -cr /Applications/你的應用.app）放行，之後透過 Sparkle + EdDSA 派發的應用程式內更新不會再次觸發攔截。

- [常見問題](https://pzrvm.github.io/electron-release-kit/zh-TW/faq/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)
- [Electron 自動更新選 Sparkle 還是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[在 Electron 主程序接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)
