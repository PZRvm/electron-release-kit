# electron-builder 如何發布帶作用域的 npm 套件？

保留 npm 套件名，另給安裝套件指定檔名前綴。Electron Release Kit 從應用程式目錄的 release-kit.config.json 讀取 artifacts.baseName。

## 給帶作用域的包名指定檔名

假設包名為 @acme/desktop，將下面的 JSON 儲存到 package.json 旁邊的 release-kit.config.json。包名中的斜線不能直接用於單個檔名。

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## 發布儲存庫應該在哪裡設定？

檢查 electron-builder 的 publish 設定或 package.json 的 repository 欄位。應用程式內更新器必須指向接收發布產物的同一個公開儲存庫。

## 專案已有 afterPack 怎麼辦？

執行 erk build 時會自動串接原有鉤子。直接呼叫 electron-builder 時，使用工具包的鉤子，並在 hooks.afterPack 指向原指令碼。避免重複註冊同一鉤子。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
