# 參與開發與發版維護

[简体中文](../development.md) · [繁體中文](./development.md) · [English](../en/development.md)

[返回 README](../../README.zh-TW.md) · [設定指南](./configuration.md) · [API 與命令列](./api.md) · [工作原理](./how-it-works.md)

## 目錄

- [儲存庫結構](#儲存庫結構)
- [本地開發與自測](#本地開發與自測)
- [CI 自測體系](#ci-自測體系)
- [發布新版本（維護者指南）](#發布新版本維護者指南)
- [範例應用程式](#範例應用程式)

---

## 儲存庫結構

```text
electron-release-kit/
├── cli.mjs                  # erk / electron-release-kit 命令列入口
├── AGENTS.md                # 給自動化代理的說明：長期文件都在 docs/ 下，開工前先讀哪些
├── docs/                    # 三語文件；docs/ 根目錄 = 簡中用戶文件 + 英文網站頁，docs/zh-CN/ = 簡中網站頁（scripts/site 產生）；分支與合併的工作流程在 docs/workflow/git-workflow.md
├── sdk/sparkle.json         # 釘死的 Sparkle SDK 與預設 Electron headers 版本及 SHA-256
├── native/sparkle/bridge.m  # macOS Objective-C 原生橋原始碼（Node-API v8）
├── src/
│   ├── main/                # electron-release-kit/main 主程序零相依包裝層與型別定義
│   ├── sparkle/             # electron-release-kit/sparkle 底層簽章 / 驗證介面與型別定義
│   ├── hooks/               # electron-builder afterPack 鉤子入口
│   └── lib/                 # 核心模組，按功能分目錄，詳見 docs/architecture.md
│       ├── cli/             # 命令列參數解析、多語言文案、輔助命令（init、keys、headers、native-smoke）
│       ├── config/          # release-kit.config 與 electron-builder 設定的讀取與驗證
│       ├── plan/            # 產物約定：檔名、建置清單、版本號
│       ├── shared/          # kit 資訊、版本號、檔案雜湊與下載
│       ├── macos/           # Sparkle SDK、Electron headers、原生橋、簽章金鑰與 plist 讀取
│       ├── update/          # appcast、附件驗證、更新來源、發布說明
│       ├── build/           # 打包階段：erk build / mac-artifacts / artifact-list，afterPack 嵌入 Sparkle
│       └── release/         # 發布階段：版本門禁、彙總驗證、原子發布
├── examples/plain/          # 無打包工具最小 Electron 範例（同時用於 CI 全流程演練）
├── test/                    # test/suites/ 依模組分組的單元測試與回歸測試，test/bench/ 效能基準
└── .github/workflows/       # release.yml（可複用發布流）、pages.yml、selftest.yml、selftest-signing.yml、selftest-paths.yml、publish-npm.yml
```

程式碼放在哪裡、目錄之間怎麼依賴、哪些約束不能破，見[程式碼架構](../architecture.md)（簡體中文）。

---

## 本地開發與自測

本儲存庫基於 Node.js >= 20，直接使用 Node 內建測試框架，無需額外安裝測試執行環境：

| 指令                     | 說明                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `npm test`               | 執行全部單元測試（macOS 收尾真實簽章與 `plutil` 驗證測試僅在 macOS 上執行，其餘平台自動跳過） |
| `npm run format`         | 使用 Prettier 格式化全部檔案                                                                  |
| `npm run format:check`   | 檢查程式碼與文件格式是否符合 `.prettierrc`                                                    |
| `npm run lint:workflows` | 使用 `actionlint` 靜態檢查 `.github/workflows/*.yml`                                          |
| `npm run build:site`     | 重新產生三語首頁、專題、文件、網站地圖、`404.html`、`llms.txt` 與 `llms-full.txt`             |

測試依模組放在 `test/suites/`。例如，可以用 `node --test test/suites/build/builder-schema.test.mjs` 單獨驗證產生的建置設定。

### 官網發布與搜尋收錄

GitHub Pages 目前從 `gh-pages` 分支的 `/docs` 發布，儲存庫亦提供 [Deploy docs to GitHub Pages](../../.github/workflows/pages.yml) 工作流程（在儲存庫 Settings → Pages 將來源切換為 **GitHub Actions** 後，`main` 分支的 `docs/**` 變動會自動部署，無須手動同步 `gh-pages`）。合入 `dev` 後仍需核對 Pages 部署紀錄。修改 `scripts/site/` 或官網引用的三語 Markdown 後，執行 `npm run build:site` 和 `node --test test/suites/repo/site.test.mjs`，一併提交產生的檔案。內文實質更新時，在 `scripts/site/build.mjs` 的 `contentDates` 記錄相對路徑和修改日期，首頁路徑為空字串。只重新建置時保留原日期。

1. 在 [Google Search Console](https://search.google.com/search-console/) 驗證網址前置字串 `https://pzrvm.github.io/electron-release-kit/`，可從 Google 匯入 [Bing 網站管理員工具](https://www.bing.com/webmasters/)。兩邊都要核對 [sitemap.xml](https://pzrvm.github.io/electron-release-kit/sitemap.xml) 的處理結果。爬蟲讀取主機根目錄的 `/robots.txt`，專案子目錄的檔案無法取代它。
2. 上線後只為新增或更新的頁面傳送 [IndexNow](https://www.indexnow.org/documentation) 通知。以下以三語首頁、發布指南與自動更新指南為例，依序預覽、唯讀核對、提交。後兩個指令都會檢查專案路徑下的公開金鑰和線上 HTML，任一頁與本機不符即停止。HTTP 200 表示收到通知，202 表示金鑰待驗證。
3. 分別用兩家的網址檢查工具確認檢索及索引狀態。按頁面追蹤 `electron-release-kit`、`Electron release`、`Electron 打包發布`、`Electron 自動發布`、`erk electron`、`Electron 應用程式內更新`、`Electron 自動更新` 和 `Electron in-app updates` 的曝光與點擊，並在 Bing AI Performance 查看引用。通知成功不保證收錄或排名。

```bash
npm run site:indexnow -- ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
npm run site:indexnow -- --check ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
npm run site:indexnow -- --submit ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
```

### 效能基準

`node test/bench/speed.mjs` 給 `erk` 的啟動、彙總 / 演練 / 發布的各個階段、macOS 收尾與原生橋編譯計時（每個階段先預熱一次，再重複若干次取中位數），用來在改動前後對比：

```bash
node test/bench/speed.mjs            # 全部
node test/bench/speed.mjs 整條 7     # 只跑名稱裡含「整條」的階段，每個重複 7 次
```

它不存取 GitHub，只測本地的讀取、驗證、複製與簽章。彙總與收尾用一份真實產物：沒有可複用的時候，指令碼用一對一次性金鑰現場打包 `examples/plain`（約一分鐘，會覆蓋它的 `dist`）。數字只在同一台機器、同樣的快取狀態下才可比：快取冷（第一次執行，要下載 Sparkle SDK 與 headers、重新解包、重新打包）和快取熱（之後的執行）要分開記。非 macOS 只跑啟動部分。

`node test/bench/release-notes.mjs` 測量大型目錄中的發布說明搜尋時間。可傳入基準的 `src/lib/update/release-notes.mjs` 路徑，在同一份測試資料上比較。

---

## CI 自測體系

儲存庫的 [Kit self-test](../../.github/workflows/selftest.yml) 工作流程以 `dev`/`main` 為分界：發往 `dev` 的 PR 只跑單元測試和靜態檢查（約 1 分鐘）；完整流程（打包演練、安裝包冒煙、真實升級）只在推送到 `main`、目標為 `main` 的 PR（即 `dev`→`main` 發版 PR）或手動執行時觸發，無需預先設定 Secrets。只改文件、授權條款或 Prettier 設定時，即使在完整流程中也只跑單元測試和靜態檢查；按改動檔案判斷的邏輯在 [selftest-paths.yml](../../.github/workflows/selftest-paths.yml)。手動執行一律跑完整自測。

發布工作流程在 GitHub Actions 上以英文顯示工作名稱、步驟名稱、版本檢查結果與已驗證的附件清單。

![Kit self-test CI 流水線實景](../assets/zh-TW/github-actions-pipeline.png)

1. **單元測試與靜態檢查**：執行 `npm test`、`npm run format:check` 與 `actionlint`。
2. **發布設定的 schema 驗證**：用範例應用程式鎖定的 electron-builder 驗證 kit 產生的發布設定，這一步會查出未知或放錯位置的鍵。
3. **原生橋跨版本冒煙（4 矩陣）**：用 `sdk/sparkle.json` 釘死的同一份 headers 編譯內建橋與自訂測試橋（`test/fixtures/custom-bridge.m`），分別在 **Electron 33 與 Electron 45（macOS arm64 + x64）** 上執行真實載入驗證。arm64 + Electron 45 那一組同時再跑一遍完整 `npm test`，所以單元測試在 Linux 和 macOS 上各跑一次。
4. **一次性金鑰 + 全流程 `dry-run` 演練**：現場產生一次性 Sparkle EdDSA 金鑰對，以 `examples/plain`（宣告全部六個目標）為目標跑通 `release.yml` 的版本門禁與各目標建置（演練模式不建立 tag 與 GitHub Release）。演練只等金鑰就緒，與上面幾項平行：最慢的是 Intel Mac 的建置，越早開工越好。同一次執行還會演練只發 Windows 且不提供 Sparkle 金鑰的發布，兩份演練透過成品名稱前綴區分。
5. **安裝包啟動冒煙**：Windows 和 Linux 建置完成後即可開始冒煙，無需等待 macOS。將 Windows（x64 / arm64）或 Linux AppImage（x64 / arm64）安裝包下載到對應架構的 runner 上，靜默安裝或直接啟動（`examples/plain/scripts/smoke.mjs`）。應用程式核對 `process.arch`，頁面載入成功後才依 `ERK_EXAMPLE_QUIT_AFTER_MS` 自動正常退出，以 0 退出才算通過；頁面載入失敗或架構不符都以非零碼退出。冒煙與下一步平行。
6. **彙總驗證**：全部建置完成後 `erk collect` 合併並交叉驗證附件、與上一個公開版本比較（預設拒絕停發架構或提高最低系統版本，可用設定明確放行），再寫出發布計劃（含每個附件的大小與 SHA-256）；演練模式再由 `erk checksums` 回讀計劃並核對附件。它不等冒煙，也不被冒煙等。正式發布由單獨的任務執行：只檢出 kit、只認發布計劃與核對過的附件，不執行專案程式碼。 演練模式由 `erk checksums` 使用與正式發布相同的規則驗證計劃、正文與附件。
7. **真實升級**：macOS 使用已簽章的舊版應用程式與新版 Sparkle 更新包（macOS 這一環隨完整流程 gate 走：`dev`→`main` 發版 PR、推送 `main`、手動；發往 `dev` 的 PR 跳過）。Windows 和 Linux 使用原生安裝包，Windows 平行建置兩個架構的新舊安裝包，兩台 Runner 共用新版。macOS 的範例應用程式演練和真實升級使用 `electron-builder.ci.yml` 的歸檔設定。測試確認遭竄改的更新包會被拒絕，完整的更新包能完成升級並重新啟動。 Windows 執行器一次下載所需安裝包。Linux 在各架構的執行器上並行建置新舊 AppImage。

演練重複使用 Electron、打包工具及 Sparkle SDK 和 headers 的下載快取。SDK 與 headers 命中快取時仍會驗證 SHA-256。

儲存庫裡還有兩個工作流程：

- [Signing self-test](../../.github/workflows/selftest-signing.yml)：用任務裡現場產生的自簽憑證走一遍帶憑證的打包，核對 macOS 與 Windows 的簽章身分。在推送 `main`、目標為 `main` 的 PR、每週一 09:30（UTC+8）排程與手動執行時觸發；發往 `dev` 的 PR 不跑。自簽憑證能做什麼、不能做什麼見[常見問題](./faq.md)第 7 條。
- [Publish to npm](../../.github/workflows/publish-npm.yml)：推送版本標籤時發布，見下一節。

## 發布新版本（維護者指南）

### 1. 常規發布步驟

1. 更新版本號並同步 lockfile，PR 合併到 `dev`，再把 `dev` 合併進 `main`（分支怎麼走見 [Git 工作流程](../workflow/git-workflow.md)）：

   ```bash
   npm version <版本號> --no-git-tag-version
   ```

2. 推送對應版本的 Git 標籤觸發自動發布：

   ```bash
   git tag -a v1.1.2 -m "electron-release-kit 1.1.2"
   git push origin v1.1.2
   ```

3. 推送標籤後，[Publish to npm](../../.github/workflows/publish-npm.yml) 工作流程會自動執行：
   - 驗證標籤名稱與 `package.json` 版本號一致；
   - 執行完整測試 `npm test`；
   - 透過 OIDC Trusted Publisher 發布到 npm（該版本已在 npm 上時跳過；查詢 npm 失敗時直接報錯，不會被誤判成未發布）；
   - 把主版本標籤（如 `v1`）指向新版本提交，保證消費方引用的 `@v1` 對應最新小版本。這一步不以 npm 上是否已有該版本為條件（上一次執行在發布成功後才失敗時，重跑也能把標籤補上）；標籤已經指向不低於本版本的提交時保持不變，後完成的舊版本不會把入口拉回去。

### 2. npm Trusted Publisher、2FA 與暫存區注意事項

> **Trusted Publishing 設定要點**：
>
> - 自動發布依賴 npm 的 OIDC Trusted Publisher，在 npm 套件設定 **Settings → Trusted publishing** 中設定：`PZRvm`、`electron-release-kit`、`publish-npm.yml`，並**勾選允許 `npm publish`**（不勾選時僅允許暫存發布）。
> - npm 儲存設定時不驗證有效性；新建設定必須在 **2 天內**成功完成一次發布才算生效，否則會過期並需要刪除重建。

> **首次發布與暫存發布（Staged Packages）**：
>
> - 首次發布只能在本機執行 `npm login` 與 `npm publish`。
> - npm 要求發布者帳號開啟兩步驗證（2FA），未開啟時會回傳 `403`。
> - 如果發布後在 npm 頁面上只看到佔位版本 `0.0.0-stage`，說明進入了 npm 暫存區，需要由維護者在 npmjs.com 的 **Staged Packages** 頁面點擊 **Approve**，或執行 `npm stage approve <stage-id>` 後才會正式公開。

---

## 範例應用程式

[`examples/plain`](../../examples/plain) 是一個不依賴前端打包工具的純 HTML 最小 Electron 應用程式，既用於展示主程序 `initSparkle()` 的接入方式，也作為 `selftest.yml` 中 `release.yml` 全鏈路演練的真實建置對象。`src/ci-smoke.js` 與 `scripts/smoke.mjs` 只用於 CI 冒煙：前者在應用程式裡核對程序架構、等頁面載入成功後才自動退出，後者在 runner 上靜默安裝並啟動安裝包（Windows 上將安裝與啟動交給同目錄的 `smoke-windows.ps1`，用 `Start-Process -Wait` 等整個安裝過程結束）。
