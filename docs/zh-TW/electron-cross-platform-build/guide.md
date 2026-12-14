# 按架構打包 Electron 的 macOS、Windows 和 Linux 版本

預設目標包括 macOS arm64、macOS x64 和 Windows x64。指定 targets 會替換預設清單，請列出應用程式實際支援的全部平台與架構。

## 選擇建置矩陣

新應用程式可將以下 JSON 寫入 release-kit.config.json。它選擇 Apple 晶片、兩種 Windows 架構以及 Linux x64。需要 Intel Mac 時再加入 mac-x64。

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## 為什麼 Windows ARM 需要新版更新器？

發布 win-arm64 時使用 electron-updater 6.6.4 或以上版本。較早的版本可能在 ARM 裝置上選錯 x64 安裝套件。請核對兩個安裝套件和共用的 latest.yml 條目。

## 以後能停發某個架構嗎？

工具包會比較上一公開版本，預設阻止意外停發。啟用 allowDroppedTargets 前先確認舊使用者和更新源的安排，並從最後一個支援該架構的版本測試升級。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)

## 相關指南

[electron-builder 如何發布帶作用域的 npm 套件？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-cross-platform-build/)
