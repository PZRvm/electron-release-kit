# 如何設定 electron-builder 打包並發布到 GitHub？

用 Electron Release Kit 發布應用程式時，如何設定 electron-builder 的 publish、為帶作用域的 npm 套件指定安裝檔名稱，並保留既有的 afterPack 掛鉤？

將 publish 的第一個 provider 指向接收版本的公開 GitHub 儲存庫。erk build 預設會將 --publish never 傳給 electron-builder。打包階段產生安裝檔並寫入更新來源網址，等各平台產物都通過驗證，ERK 再統一上傳。

## 在 electron-builder.yml 中設定 GitHub 發布儲存庫

將 acme 和 desktop 換成儲存庫擁有者與儲存庫名稱。請勿在檔案中填入權杖。Windows 與 Linux 打包後，可查看成品中的 resources/app-update.yml，確認更新來源指向正確的儲存庫。

```yaml
publish:
  provider: github
  owner: acme
  repo: desktop
```

## 帶作用域專案與現有建置設定說明

| 設定項 / 指令             | 設定位置                             | 作用說明                                                                   |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json              | 指定 DMG、ZIP、NSIS EXE 與 AppImage 的檔名前綴（僅限字母、數字、-、\_、.） |
| publish / repository      | electron-builder 設定或 package.json | 首個 publish 目標必須與實際接收發布的公開 GitHub 儲存庫一致                |
| hooks.afterPack           | release-kit.config.json              | 直接呼叫 electron-builder 時，透過此項串接你原有的 afterPack 指令碼        |
| erk build --config <file> | CLI                                  | 支援複用自訂 electron-builder 設定檔（yml、json5、ts、toml、extends）      |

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

ERK 依序尋找 release-kit.config.mjs、release-kit.config.cjs 與 release-kit.config.json。TypeScript 支援適用於獨立的 electron-builder 設定，ERK 透過專案安裝的 electron-builder 載入它。

## 可以單獨設定 GitHub Release 頁面上的展示名稱嗎？

可以。在 release-kit.config.json 中設定 release.displayName，只調整 GitHub Release 標題與正文名稱，不影響安裝套件檔名。

- [設定指南](https://pzrvm.github.io/electron-release-kit/zh-TW/configuration/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [Electron 打包發布：如何將應用程式上傳到 GitHub Releases？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/)
- [按架構打包 Electron 的 macOS、Windows 和 Linux 版本](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-cross-platform-build/)

## 相關指南

[用 GitHub Actions 自動發布 Electron 應用程式](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
