# Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？

使用 Sparkle 驗證更新套件時，無需 Apple 開發者憑證。已安裝的應用程式必須包含 Sparkle 並信任你的 EdDSA 公鑰。更新簽章不能代替 Apple 公證，也不會取消 Gatekeeper 檢查。

## 檢查簽章設定

在可信的本地 Mac 上設定好 SPARKLE_PUBLIC_ED_KEY 和 SPARKLE_PRIVATE_KEY 後，執行以下指令核對金鑰。GitHub Actions 中將公鑰存為變數、私鑰存為機密，並離線備份。

```bash
npx erk keys check
```

## 已經安裝舊版本的使用者怎麼辦？

沒有整合 Sparkle 的舊版無法自行使用此更新方式。使用者需要先手動安裝一個兼容版本。後續沿用同一對金鑰，已安裝的用戶端才能驗證更新套件。

## 怎樣驗證範例？

查看 v1.0.1 的 appcast 中的簽章和對應 ZIP。在已安裝範例 v1.0.0 的測試 Mac 上點選檢查更新，重新啟動後確認版本。首次安裝請遵守所在組織的安全要求。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/faq.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[在 Electron 主程序接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)
