# electron-builder 如何發布帶作用域的 npm 套件？

保留 npm 套件名，另給安裝套件指定檔名前綴。Electron Release Kit 從應用程式目錄的 release-kit.config.json 讀取 artifacts.baseName。

當 package.json 使用 @acme/desktop 這類帶作用域（scoped）的套件名時，其中的斜線不能直接作為跨平台安裝套件檔名或 GitHub Release 附件網址。Electron Release Kit 不要求修改原有套件名，只需透過 artifacts.baseName 指定合規的檔名前綴，同時完整保留你現有的 electron-builder 設定與 afterPack 鉤子。

## 帶作用域專案與現有建置設定說明

| 設定項 / 指令             | 設定位置                             | 作用說明                                                                   |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json              | 指定 DMG、ZIP、NSIS EXE 與 AppImage 的檔名前綴（僅限字母、數字、-、\_、.） |
| publish / repository      | electron-builder 設定或 package.json | 首個 publish 目標必須與實際接收發布的公開 GitHub 儲存庫一致                |
| hooks.afterPack           | release-kit.config.json              | 直接呼叫 electron-builder 時，透過此項串接你原有的 afterPack 指令碼        |
| erk build --config <file> | CLI / 工作流程輸入                   | 支援複用自訂 electron-builder 設定檔（yml、json5、ts、toml、extends）      |

## 給帶作用域的包名指定檔名

假設包名為 @acme/desktop，將下面的 JSON 儲存到 package.json 旁邊的 release-kit.config.json。包名中的斜線不能直接用於單個檔名。

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## 帶作用域套件發布檢查清單

- 確認 artifacts.baseName 只包含字母、數字、連字號、底線或點號，不含斜線或空格。
- 如使用 .toml 格式的 electron-builder 設定，確保專案已安裝 toml 相依套件。
- 檢查 publish 設定未內嵌存取權杖，且首個 GitHub 提供方與目標公開儲存庫一致。
- 使用 erk build 時會自動串接原有 afterPack，不要在同一設定中重複註冊工具包鉤子。

## 發布儲存庫應該在哪裡設定？

檢查 electron-builder 的 publish 設定或 package.json 的 repository 欄位。應用程式內更新器必須指向接收發布產物的同一個公開儲存庫。

## 專案已有 afterPack 怎麼辦？

執行 erk build 時會自動串接原有鉤子。直接呼叫 electron-builder 時，使用工具包的鉤子，並在 hooks.afterPack 指向原指令碼。避免重複註冊同一鉤子。

## release-kit.config 支援 JS 模組嗎？

支援。工具包按順序尋找 release-kit.config.mjs、release-kit.config.cjs 與 release-kit.config.json，並複用 electron-builder 載入器支援 extends、JSON5 與 TypeScript 設定。

## 可以單獨設定 GitHub Release 頁面上的展示名稱嗎？

可以。在 release-kit.config.json 中設定 release.displayName，只調整 GitHub Release 標題與正文名稱，不影響安裝套件檔名。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
