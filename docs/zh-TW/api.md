# 主程序 API 與命令列

[简体中文](../api.md) · [繁體中文](./api.md) · [English](../en/api.md)

[返回 README](../../README.zh-TW.md) · [設定指南](./configuration.md) · [工作原理](./how-it-works.md) · [常見問題](./faq.md)

## 目錄

- [主程序接入（electron-release-kit/main）](#主程序接入electron-release-kitmain)
- [Sparkle 事件生命週期](#sparkle-事件生命週期)
- [API 參考](#api-參考)
- [erk 命令列手冊](#erk-命令列手冊)
- [本地試用底層介面（electron-release-kit/sparkle）](#本地試用底層介面electron-release-kitsparkle)

---

## 主程序接入（`electron-release-kit/main`）

主程序包裝層**零執行期相依**，同時支援 ESM 與 CommonJS。Windows 沿用你原有的 `electron-updater` 邏輯。

> **安裝位置提示**：主程序不經過打包工具（Webpack / Vite / esbuild）直接執行的專案，請把 `electron-release-kit` 裝在 `dependencies`；主程序會一起打包的專案裝在 `devDependencies` 即可。

### ESM 範例

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle 即將替換應用程式並重新啟動：只做同步收尾，不要在 before-quit 裡阻止退出
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '說明',
        submenu: [
          {
            label: '檢查更新',
            enabled: sparkle.available,
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
})
```

### CommonJS 範例

```js
const { app, Menu } = require('electron')
const { initSparkle } = require('electron-release-kit/main')
```

### 優雅降級

初始化失敗**絕對不會拋出未捕獲例外**：在非 macOS 平台、未打包的本地開發模式、或原生橋載入失敗時，應用程式照常啟動，`sparkle.available` 為 `false`，具體原因會記錄在 `sparkle.reason` 並印出至主程序日誌。

---

## Sparkle 事件生命週期

![Sparkle 主程序事件生命週期](../assets/zh-TW/sparkle-event-lifecycle.png)

| 事件名稱              | 載荷欄位                                                                                                     | 觸發時機與注意事項                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `found`               | `{ type: 'found', version: string, date: number, stage?: 'not-downloaded' \| 'downloaded' \| 'installing' }` | 發現新版本。`standard` 模式彈出原生視窗；`custom` 模式由宿主自繪 UI，`stage` 僅 `custom` 模式提供，含義見 `ui` 選項 |
| `not-found`           | `{ type: 'not-found' }`                                                                                      | 目前已是最新版本，隨後觸發 `cycle-finished`                                                                         |
| `download-progress`   | `{ type: 'download-progress', receivedBytes: number, expectedBytes: number, percent: number }`               | **僅 `custom` 模式**：下載進度（位元組與百分比）；`expectedBytes` 為 0 表示總大小未知                               |
| `extraction-progress` | `{ type: 'extraction-progress', percent: number }`                                                           | **僅 `custom` 模式**：解壓進度（0-100）                                                                             |
| `downloaded`          | `{ type: 'downloaded', version: string }`                                                                    | 更新檔下載完成。**⚠️ 此時尚未驗簽**，驗簽失敗會直接進入 `cycle-finished`，不會觸發 `will-install`                   |
| `ready-to-install`    | `{ type: 'ready-to-install', version: string }`                                                              | **僅 `custom` 模式**：驗簽與解壓完成，等待 `acceptUpdate()` 安裝或 `cancelUpdate()` 暫緩                            |
| `will-install`        | `{ type: 'will-install', version: string }`                                                                  | EdDSA 驗簽通過，Sparkle 即將替換應用程式並重新啟動。請在此做**同步收尾**（如寫入狀態檔）                            |
| `cycle-finished`      | `{ type: 'cycle-finished', message?: string, signature?: boolean }`                                          | 本次更新檢查會話結束；若 `signature: true` 表示 EdDSA 驗簽失敗遭拒絕                                                |

傳 `ui: 'custom'` 由應用程式自己畫更新介面時，流程多出兩次「等宿主應答」與兩個進度事件：

![Sparkle 自繪更新介面的事件生命週期（ui: 'custom'）](../assets/zh-TW/sparkle-custom-ui-lifecycle.png)

---

## API 參考

完整 TypeScript 型別定義見套件內 [`src/main/index.d.ts`](../../src/main/index.d.ts)。

### 入口函式

| 函式                      | 說明                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `initSparkle(options?)`   | 建立並立即初始化 Sparkle 實例，回傳 `Sparkle` 物件。必須在 `app.whenReady()` 之後、主執行緒呼叫 |
| `createSparkle(options?)` | 只建立不初始化；需要自行控制初始化時機時使用，之後手動呼叫 `sparkle.init(onEvent?)`             |

### `SparkleOptions`

- `onEvent?: (event: SparkleEvent) => void`：監聽所有更新事件（也可以之後透過 `sparkle.on()` 訂閱）。監聽器拋出的例外會被印出（`console.error`，含堆疊），其餘監聽器照常執行。
- `ui?: 'standard' | 'custom' | 'none'`：更新 UI 驅動檔位（預設 `'standard'`）。
  - `'standard'`：官方標準原生更新視窗（原 `interactive: true` 的行為）。
  - `'custom'`：**無任何原生視窗**，宿主應用程式完全自繪更新 UI。發現更新與「可以安裝」的詢問不再自動應答，而是暫存並向 JavaScript 發 `found`（多帶 `stage` 欄位）/ `ready-to-install` 事件，等宿主呼叫 `acceptUpdate()`（安裝）或 `cancelUpdate()`（暫緩／取消下載）再繼續；下載與解壓進度經 `download-progress` / `extraction-progress` 事件外發（帶位元組數與百分比）。要求橋支援命令面：舊橋（1.8.x）會按 `bridge-invalid` 拒絕初始化。
    - `found` 的 `stage` 決定 `acceptUpdate()` 的效果：`'not-downloaded'` 開始下載；`'downloaded'` 已在背景下載完，直接解壓；`'installing'` 表示上次安裝在應用程式退出前沒完成，應答「安裝」會**立即繼續安裝並退出應用程式**，應當作「已就緒」等使用者確認。
    - 何時檢查由宿主決定（呼叫 `checkForUpdates()`）：Sparkle 的「自動檢查更新？」權限詢問按「不自動檢查」應答，不會在背景靜默下載更新檔；確需自動檢查的應用程式在 `Info.plist` 裡設定 `SUEnableAutomaticChecks`。
    - 應用程式取消或延遲退出時安裝會一直等待，直到應用程式自行退出，何時再次退出由宿主自己決定。
    - 與無介面檔位一樣應答不了作業系統彈出的授權對話框。
  - `'none'`：無介面自動應答「安裝」（原 `interactive: false` 的行為，保持相容）；供 CI 升級測試與腳本化演練使用。
  - `none` 檔位：應用延遲退出時驅動會立即重試退出請求，應用持續阻止退出則流程一直等待——升級演練要求應用不阻止退出。
  - `ui` 只在第一次初始化時生效；多個實例共用更新器時以首個實例為準。
- `interactive?: boolean`：**已廢棄**的舊選項，`false` 等價於 `ui: 'none'`，其餘等價於 `ui: 'standard'`；明確給出 `ui` 時被忽略。僅為相容保留。
- `bridgePath?: () => string`：自訂橋檔案路徑（預設 `process.resourcesPath/sparkle/bridge.node`）。
- `load?: (bridgePath: string) => unknown` / `platform?: string`：主要用於測試注入。

### `Sparkle` 實例方法與屬性

| 成員                           | 型別 / 回傳值 | 說明                                                                                                                                                                        |
| ------------------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparkle.available`            | `boolean`     | 原生橋是否已就緒                                                                                                                                                            |
| `sparkle.reason`               | `string`      | 不可用原因：`unsupported-platform`（非 macOS）、`bridge-missing`（開發模式無橋檔案）、`bridge-invalid`（橋匯出介面不完整）、`init-failed`（載入或啟動失敗）；可用時為空字串 |
| `sparkle.init(onEvent?)`       | `boolean`     | 手動啟動 Sparkle；重複呼叫無副作用                                                                                                                                          |
| `sparkle.checkForUpdates()`    | `boolean`     | 彈出官方標準更新視窗。不可用或上一個會話尚未結束時忽略本次呼叫並回傳 `false`                                                                                                |
| `sparkle.canCheckForUpdates()` | `boolean`     | 更新器是否已就緒且可發起新檢查（適合在程式化觸發前輪詢判斷，或控制選單置灰）                                                                                                |
| `sparkle.acceptUpdate()`       | `boolean`     | **僅 `custom` 模式**：應答暫存的 found / ready-to-install 詢問，選擇「安裝」。無可應答項時回傳 `false`，不拋出例外                                                          |
| `sparkle.cancelUpdate()`       | `boolean`     | **僅 `custom` 模式**：應答暫存詢問選擇「暫不」（Dismiss），或中止進行中的下載。無可操作項時回傳 `false`，不拋出例外                                                         |
| `sparkle.on(type, listener)`   | `() => void`  | 依事件類型訂閱，回傳取消訂閱的函式。某個監聽器拋出的例外會被印出（`console.error`，含堆疊），其餘監聽器照常執行，不影響更新流程與其他實例                                   |
| `sparkle.dispose()`            | `void`        | 解除本實例的事件接收：之後 `on` 的訂閱與 `onEvent` 都不再收到事件；不影響已啟動的更新器與其他實例。重複呼叫無副作用                                                         |

> 原生橋只匯出 `init`、`checkForUpdates`、`canCheckForUpdates`、`acceptUpdate`、`cancelUpdate` 幾個底層函式及唯讀的 `buildInfo` 字串，更新介面、下載、驗簽與替換重啟皆由官方 `Sparkle.framework` 完成。

---

## `erk` 命令列手冊

安裝後提供兩個完全等價的 CLI 入口：`npx erk <指令>` 和 `npx electron-release-kit <指令>`。

**多語言支援（`zh-CN` / `zh-TW` / `en`）**：在互動式終端機直接執行 `npx erk init` 時，會先提供語言選擇提示（`1) English` / `2) 简体中文` / `3) 繁體中文`）；在腳本或非互動模式下，`init`、`prepare-release`、`keys generate`、`keys check` 與說明頁面皆支援透過 `--lang <zh-CN|zh-TW|en>`、環境變數 `ERK_LANG` 指定語言，或自動偵測系統 `LC_ALL` / `LC_MESSAGES` / `LANG`（預設回退 `zh-CN`）。

### 日常使用指令

| 指令                        | 說明                                                                                                                                    | 範例                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `init [選項]`               | 在 `.github/workflows/release.yml` 產生發布工作流程入口；加 `--print` 只預覽不寫檔                                                      | `npx erk init --lang zh-TW --branch main --head-branch dev` |
| `prepare-release [--print]` | 互動準備應用程式版本與發行說明                                                                                                          | `npx erk prepare-release`                                   |
| `keys generate`             | 產生一對 Sparkle EdDSA 金鑰（`--stdout` 列印到終端機，`--out <路徑>` 儲存私鑰到**專案目錄外**；目標檔案已存在時拒絕，`--force` 才替換） | `npx erk keys generate --stdout --lang zh-TW`               |
| `keys check`                | 檢查環境變數 `SPARKLE_PUBLIC_ED_KEY` 與 `SPARKLE_PRIVATE_KEY` 格式正確且配對                                                            | `npx erk keys check --lang zh-TW`                           |
| `build [參數]`              | 使用產生的發布設定呼叫 `electron-builder`，原樣透傳參數                                                                                 | `npx erk build --mac --arm64`                               |
| `headers <版本>`            | 下載指定版本 Electron headers 並印出 SHA-256，供設定 `sparkle.headers.sha256` 參考                                                      | `npx erk headers 33.4.11`                                   |

`init` 支援的選用參數：`--branch`（發布分支，預設 `main`）、`--head-branch`（限制來源 PR 分支）、`--working-directory`（Monorepo 子目錄，預設 `.`）、`--build-command`（建置指令，預設 `npm run build`）、`--workflow-ref`（工作流程引用，預設不可變的 `v<kit 完整版本號>`；kit 版本號非穩定版時退回 `v<major>` 並列印提醒）、`--lang`（輸出語言：`zh-CN` / `zh-TW` / `en`）、`--print`。

#### `prepare-release`

在應用程式的 `package.json` 所在目錄執行 `npx erk prepare-release`。選擇 `patch`、`minor`、`major`，也可以輸入目標穩定版本號。指令會預覽版本及檔案清單，確認後呼叫 npm 更新 `package.json` 與現有的 npm 鎖定檔。

若已有同版本的 Markdown，指令會驗證並沿用。選擇產生說明時，每行輸入一項變更，最後輸入空白行。檔案路徑遵循 `releaseNotes.file`，萬用字元目錄預設建議 `YYYY-MM`。當專案設定 `releaseNotes.strict: false` 時，可以略過說明並使用預設內容。

設定 [`releaseNotes.translations`](./configuration.md#多語言發行說明) 後，引導指令只會產生預設檔案。如果預設檔案已存在，指令會先驗證所有已設定的譯文再沿用。請將版本檔案、預設說明和譯文一起提交。

加上 `--print` 可以完成互動並預覽而不寫入檔案。寫入後檢查 `git diff` 和 `git status`，執行 `npx erk version --dry-run`，再依儲存庫規則提交並合併發行 PR。既有 CI 會建立標籤和 Release。

### 工作流程內部與自測指令

以下指令主要在 GitHub Actions 可複用工作流程及儲存庫自測中使用，一般無須手動執行。例外是 `erk appcast`：它給不走 GitHub 發布的自架託管專案手動使用：

| 指令                                                                                                      | 作用                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version [--dry-run]`                                                                                     | 版本門禁，在 `npm ci` 前執行（僅相依 Node 內建模組），輸出 `version` / `publish`，補發時另有 `ref`（要建置的提交）。標籤判斷基於本地標籤，CI 以 `fetch-depth: 0` 檢出                                                                                                                   |
| `workflow-check`                                                                                          | 檢查專案安裝的 `electron-release-kit` 與呼叫工作流程配套：大版本一致，且認得工作流程宣告的全部 CLI 能力（`ERK_WORKFLOW_REQUIRES`，形如 `release-plan@1.4.0`）；全部認得時輸出確認行 `erk-workflow-capabilities: ok`，工作流程以這一行為準（早於 1.4.0 的 CLI 不認識這個約定，不會輸出） |
| `mac-artifacts <arm64\|x64> [--config <檔案>]`                                                            | macOS 收尾：核對更新 ZIP 與 DMG 中的應用程式、程式碼驗簽、原生橋載入冒煙、產生 `appcast-*.xml`、驗證 DMG。私鑰只在這一步使用，經 stdin 交給 `sign_update`，不傳給任何子程序                                                                                                             |
| `appcast <更新包.zip> --notes <發布說明.md> [--base <下載基址>] [--releases <發布頁位址>] [--out <目錄>]` | 自架託管發布：校驗更新包與發布說明，簽名並產生 `appcast-<arch>.xml`。不需要 GitHub，也不需要建置清單；驗證清單與上傳順序見下文                                                                                                                                                          |
| `artifact-list <mac\|win\|linux> <arch> [--config <檔案>]`                                                | 輸出本平台須上傳的建置產物清單                                                                                                                                                                                                                                                          |
| `collect <產物目錄> <輸出目錄> [--plan <檔案>]`                                                           | 彙總各發布目標的產物並交叉驗證一致性，與上一個公開版本比較（停發架構、提高最低系統版本會被拒絕）；`--plan` 另外寫出發布計劃                                                                                                                                                             |
| `checksums <附件目錄> [產物目錄] [--plan <檔案>]`                                                         | 產生 `SHA256SUMS.txt`。只提供既有的 `--plan` 時，依計劃驗證附件與正文；同時提供建置成品目錄時，還會核對更新清單及發布相容性                                                                                                                                                             |
| `publish <附件目錄> [產物目錄] [--plan <檔案>]`                                                           | 原子發布 GitHub Release。`--plan` 只認發布計劃與核對過的附件，不需要專案的設定與相依；不帶 `--plan` 且宣告了 macOS 目標時產物目錄必填（要比對 appcast）                                                                                                                                 |
| `native-smoke --arch <arch> --electron <路徑> [--bridge <原始碼>]`                                        | 在指定 Electron 執行檔上編譯並冒煙載入原生橋（支援 `--bridge` 測試自訂橋）                                                                                                                                                                                                              |

#### `erk appcast`

給自架託管專案用：electron-builder（掛上 kit 的 afterPack 鉤子）產出更新包之後，一條指令完成「驗證安裝包與發布說明 → 簽章 → 產生 appcast → 自校驗」。它不依賴 GitHub，也不依賴 ERK 的建置清單：全部身分資訊直接讀自更新包本身。私鑰從環境變數 `SPARKLE_PRIVATE_KEY` 取走，經 stdin 交給官方 `sign_update`，不進任何子程序；`--base` 預設讀取環境變數 `SPARKLE_DOWNLOAD_URL`，兩者都沒有就報錯（非 HTTPS 位址需要在 `release-kit.config.json` 設定 `sparkle.allowInsecureFeed: true`）。

**安裝包驗證**（任何一項不過都不簽章、不產出檔案）：

1. 更新包是合法的 ZIP；
2. 解包後頂層恰好一個 `.app`；
3. `Info.plist`：`CFBundleIdentifier`、`CFBundleName` 非空；`CFBundleShortVersionString` 是穩定版本號（X.Y.Z）；`CFBundleVersion` 是受支援的建置版本；`LSMinimumSystemVersion` 非空；
4. 是經過 kit 的 afterPack 鉤子嵌入 Sparkle 的應用程式：`SUPublicEDKey` 是有效公鑰、`SUFeedURL` 是 http(s) 位址、包裡有 `Sparkle.framework` 與 `bridge.node`；
5. 主程式的架構是 arm64 或 x64 之一；
6. `codesign --verify --deep --strict` 通過——簽章壞掉的包裝上去也起不來。

**發布說明驗證**：檔案存在；去掉 BOM 與 front matter 後非空，且不超過 `releaseNotes.maxLength`（預設 12000）；檔名或正文第一個標題裡出現更新包的版本號，防止拿錯版本的說明。

**金鑰核對**：私鑰必須與更新包裡嵌的 `SUPublicEDKey` 配對（應用程式裝得上這個更新）；環境變數 `SPARKLE_PUBLIC_ED_KEY` 有給時必須與包裡的一致。`sparkle.signedFeed` 開啟時明確回報「暫不支援」。

**產生與自校驗**：附件位址是 `<基址>/v<版本>/<更新包檔名>`，發布說明位址是 `<基址>/v<版本>/<說明檔名>`——檔名用真實的名字，不要求 kit 的約定命名；`--releases` 作為「完整更新說明」連結，不給就不寫這個元素。`appcast-<arch>.xml` 先通過自校驗（用包裡嵌的公鑰）才寫入磁碟，放在更新包旁邊或 `--out` 指的目錄。

**上傳順序**：指令最後會列出三個檔案。先傳更新包和發布說明到 `<基址>/v<版本>/`，最後用新的 `appcast-<arch>.xml` 取代更新源根目錄裡的舊檔（更新源就是 `SPARKLE_FEED_URL` 指向的位址；沒設定時指令會提醒你）。

> `publish` 與 `collect` 裡對 Release 的操作經 `gh` CLI 完成。gh 的 release 子命令按標籤定位 Release 時，先查已發布的（REST），再按待發布標籤查草稿（GraphQL）——這一查找自 gh v2.21.0（2022-12）起才可靠，更早的版本有按標籤找不到草稿的已知問題（cli/cli#6198）。執行發布的環境裡 gh 不應低於 v2.21.0。

---

## 本地試用底層介面（`electron-release-kit/sparkle`）

如果你的專案自己編寫本地升級演練工具（例如給打過補丁的測試包重新簽章、產生本地 `appcast` 並驗證壓縮檔），可以直接匯入 kit 提供的底層 ESM 助手（**正式發布不需要**）：

```js
import {
  prepareSparkleSdk,
  signArchive,
  renderAppcast,
  releaseUrls,
  validateArchive,
  validateAppcast
} from 'electron-release-kit/sparkle'
```

| 匯出函式                                         | 說明                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepareSparkleSdk({ projectDir, log? })`        | 下載並驗證 `sdk/sparkle.json` 釘死的 Sparkle SDK，回傳解壓縮目錄                                                                                                                                                                                                                                                                                                                                                                              |
| `signArchive(file, sdkRoot, { privateKey }?)`    | 呼叫官方 `sign_update` 給更新 ZIP 簽章。私鑰取自參數或環境變數 `SPARKLE_PRIVATE_KEY`，只經 stdin 傳入；子程序的環境裡沒有它                                                                                                                                                                                                                                                                                                                   |
| `renderAppcast(input)`                           | 渲染 kit 約定的單版本 `appcast` XML 字串。給出 `buildVersion` 時寫進 `sparkle:version`（應用程式實際的 `CFBundleVersion`，Sparkle 按它比較），`version` 用於 `sparkle:shortVersionString` 與標題；不給時兩者相同。`notesSignature`/`notesLength` 給出時，發布說明的簽章與大小會寫進 `sparkle:releaseNotesLink` 屬性；`feedSignature` 給出時在檔案末尾追加 Sparkle 的簽章區塊（`sparkle.signedFeed`）                                          |
| `releaseUrls(repository)`                        | 回傳 GitHub Release 的 `feed(arch)`、`download(version)` 與 `releases` URL                                                                                                                                                                                                                                                                                                                                                                    |
| `validateArchive(file, expected)`                | 驗證更新 ZIP 內的 `Info.plist` 與主程序架構等是否與目標逐項一致（類型也要相同）；目標給出 `appId` 時一併比對 `CFBundleIdentifier`，給出 `buildVersion` 時一併比對 `CFBundleVersion`（不給時必須等於 `version`）                                                                                                                                                                                                                               |
| `validateAppcast(directory, expected, options?)` | 逐字重建比對 `appcast`，並驗證壓縮檔大小與 EdDSA 簽章；簽章要求是規範的 Base64——`==` 前那個字元只有高 2 位參與解碼，同組的其它寫法解碼相同但 kit 不會寫出（一律拒絕）。`expected.date`（取自建置清單的 `builtAt`）給出時發布日期必須逐字一致，`expected.buildVersion` 給出時 `sparkle:version` 必須是它；`expected.sparkle.signedFeed` 為 true 時還要求檔案末尾有 Sparkle 簽章區塊，並用公鑰驗更新來源自身的 EdDSA 簽章，發布說明也必須帶簽章 |

該子路徑僅提供 ES Module 匯入，完整型別定義見套件內 [`src/sparkle/index.d.ts`](../../src/sparkle/index.d.ts)。
