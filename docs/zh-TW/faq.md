# 常見問題與本地聯調

[简体中文](../faq.md) · [繁體中文](./faq.md) · [English](../en/faq.md)

[返回 README](../../README.zh-TW.md) · [設定指南](./configuration.md) · [API 與命令列](./api.md) · [工作原理](./how-it-works.md)

## 目錄

- [更新與安裝體驗](#更新與安裝體驗)
- [簽章與套件名稱問題](#簽章與套件名稱問題)
- [網路與版本門禁](#網路與版本門禁)
- [本地聯調更新完整指南](#本地聯調更新完整指南)

---

## 更新與安裝體驗

### 1. 安裝更新時應用程式不退出，卡在重啟前

- **原因**：Electron 主程序的 `before-quit` 事件裡如果無條件呼叫了 `event.preventDefault()`（例如常見系統匣應用「點關閉只隱藏不退出」的攔截寫法），會阻斷 Sparkle 發起重啟替換。
- **解決方法**：不要在 `before-quit` 裡無條件 `preventDefault()`。需要在更新前保存狀態時，監聽 `sparkle.on('will-install', () => flushState())` 做同步收尾即可。

> 想在安裝前讓使用者確認、取消或暫緩？1.9.0 起給 `initSparkle` 傳 `ui: 'custom'`：沒有任何原生視窗，發現更新與「可以安裝」時等你呼叫 `acceptUpdate()` / `cancelUpdate()`，下載與解壓進度以事件給出（見 [API 參考](./api.md#sparkleoptions)）。應用程式延遲退出時，安裝會等應用程式自行退出。只有需要更深的原生客製才用[專案自己的原生橋](./configuration.md#4-使用專案自己的原生橋)。

### 2. 為什麼帶 Sparkle 的第一個版本還是需要手動安裝？

- **原因**：Sparkle 的 EdDSA 簽章驗證的是**更新檔來源是否可信**，它無法消除 macOS 對**未公證（un-notarized）應用程式首次下載開啟時**的 Gatekeeper 限制。
- **說明**：使用者手動安裝第一個包含 Sparkle 的版本後，後續所有新版本都會透過 `appcast` 靜默驗證並無縫升級。

### 3. 本地開發執行 `electron .` 時點擊「檢查更新」沒反應

- **原因**：未打包的本地開發模式下，`.app/Contents/Resources/sparkle/bridge.node` 不存在，`initSparkle()` 會安全降級，回傳 `sparkle.available === false` 且 `sparkle.reason === 'bridge-missing'`。
- **解決方法**：這是正常設計，避免開發模式報錯中斷除錯。如需真實測試 Sparkle 更新視窗與升級流程，請依下方[本地聯調更新完整指南](#本地聯調更新完整指南)打包後執行。

---

## 簽章與套件名稱問題

### 4. 我有 Apple 開發者憑證，怎麼配合本工具使用？

- **解決方法**：在專案的 `electron-builder` 設定裡設定 `mac.identity`。本地打包時依 `electron-builder` 文件設定憑證環境變數（`CSC_LINK`、`CSC_KEY_PASSWORD`）；在 GitHub Actions 裡，儲存庫 Secret 不會自動變成環境變數——把憑證（p12 的 Base64）與密碼填進儲存庫 Secrets，再在呼叫可複用工作流程時透過 `secrets.macos-certificate` / `secrets.macos-certificate-password` 傳入，它們只會注入 macOS 的打包步驟。Windows 憑證同理（`windows-certificate` / `windows-certificate-password`）。kit 只在 **macOS 沒有提供憑證材料**時才預設使用 `mac.identity: "-"`（ad-hoc 簽章）；只提供 Windows 憑證不影響 macOS。

### 5. CI 裡 macOS 簽章驗證失敗

- **原因**：常見原因是在工作流程或腳本裡繞過了 `erk build` 直接呼叫 `electron-builder`，或未正確設定 `CSC_FOR_PULL_REQUEST=true` 導致 PR 觸發場景跳過了簽章。
- **解決方法**：確認透過 `.github/workflows/release.yml`（或本地 `npx erk build`）打包，且金鑰填寫在了正確的儲存庫分頁（公鑰在 **Variables**，私鑰在 **Secrets**）。

### 6. 報錯：`包名 "@scope/app" 不能用于安装包文件名`

- **原因**：帶 `@scope/` 的 npm 套件名稱包含 `/` 等字元，無法直接用於跨平台安裝檔檔名和 URL。
- **解決方法**：保持 `package.json` 的 `name` 不變，在 `release-kit.config.json` 中設定 `artifacts.baseName`（僅使用字母、數字、`-`、`_`、`.`）：

```json
{
  "artifacts": {
    "baseName": "my-app"
  }
}
```

### 7. 自簽憑證能驗證打包簽章嗎？

- **能驗證程式路徑，不能用於散布**：自簽憑證可以把「設定了憑證」這條路徑完整跑一遍——`CSC_LINK` 匯入鑰匙圈、`codesign` 用指定身分簽章、`Get-AuthenticodeSignature` 與 electron-updater 讀回發行者。但它過不了 Gatekeeper（macOS 提示「無法驗證開發者」），也過不了 SmartScreen（Windows 提示「未知發行者」），只適合自測與 CI。
- **macOS：憑證要先設為受信任根**。electron-builder 只認鑰匙圈裡「有效」的身分（`security find-identity -v`）；未受信任的自簽憑證會被過濾掉，打包會**跳過簽章而不報錯**，日誌裡是 `skipped macOS application code signing … 0 valid identities found`。CI 裡先執行 `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain cert.pem`。
- **Windows：發行者要寫在兩處**。`win.signtoolOptions.publisherName`（electron-builder 26 的合法位置，頂層的 `win.publisherName` 過不了 schema），以及 `publish.publisherName`（**陣列**）。後者決定 `app-update.yml` 裡有沒有 `publisherName`：app-builder-lib 只在 `win.forceCodeSigning` 打開時才把憑證的發行者自動寫進去，否則要明確設定。缺了它，electron-updater 的 `verifySignature()` 直接回傳 `null`——**更新時根本不校驗發行者**。

```yaml
win:
  signtoolOptions:
    publisherName: 'My Company Ltd'
publish:
  publisherName:
    - 'My Company Ltd'
```

- **參考實作**：`.github/workflows/selftest-signing.yml` 配 `examples/plain/signing-builder.yml`（憑證現場產生，私鑰不進儲存庫）。注意 electron-builder 26 在 macOS 上簽章時總會帶 `--timestamp`（`@electron/osx-sign` 的行為，`mac.timestamp` 關不掉），應用程式裡每個巢狀二進位都會請求一次 Apple 的時間戳伺服器，這一步可能佔掉自測的大部分時間。

---

## 網路與版本門禁

### 8. 如何自訂下載鏡像（例如 `.npmrc`）？

- **說明**：Sparkle 框架與編譯期 headers 分別從 GitHub Releases 和 Electron 官方位址下載（可透過 `release-kit.config.json` 的 `sparkle.headers.url` 自訂）；應用程式相依套件安裝與 Electron 執行檔下載完全遵循專案自己的 `.npmrc` 鏡像設定，kit 不會強行覆蓋任何鏡像變數。

### 9. 只改了 README 或文件，合併 PR 會重複發布嗎？

- **不會**，前提是這個版本已經發布過。如果 `package.json` 目前版本對應的 tag（如 `v1.2.0`）已存在，版本門禁會比對異動檔案；若全部異動都位於 `**/*.md`、`docs/**`、`.github/**`、`LICENSE`（可透過 `releaseInputs` 自訂），門禁再去讀取 GitHub 上這個 tag 的 Release 狀態：
  - **已公開**：跳過打包與發布，工作流程直接綠燈通過。
  - **只有標籤，或 Release 還是草稿**：上一次發布建好標籤後中斷了。門禁不跳過：後面的任務檢出標籤所在的提交，重新建置並續發，已有的草稿只補傳缺少的附件，然後公開。
- 讀取 Release 狀態需要 GitHub 的讀取權限：工作流程只把唯讀的 token 交給版本門禁這一步。本機手動執行 `erk version` 需要 `GH_TOKEN` 或已登入的 `gh`；只想核對版本號可以用 `erk version --dry-run`。讀不到狀態時門禁會報錯，不會當成「跳過」。
- 在自己的工作流程裡呼叫 `erk version` 時同理：給這一步帶上唯讀的 `GH_TOKEN`（GitHub Actions 裡用 `${{ github.token }}`）。版本發出去之後再合併純文件的 PR，門禁要靠它讀 Release 的狀態才能跳過；演練用的 `--dry-run` 走不到這一步，容易漏掉。
- 標籤指向的提交不在目前分支的提交歷史裡，或那個提交裡的版本號與標籤不符時，門禁拒絕補發，並提示刪除標籤後重新執行。

### 10. 版本門禁報錯：`package.json 与 package-lock.json 版本不一致`

- **解決方法**：不要只手改 `package.json`，請使用 `npm version <新版本> --no-git-tag-version` 同時更新 `package.json` 和 `package-lock.json` 後提交。

### 11. 發布被拒絕：儲存庫是私有的（或成品裡的更新來源與發布計劃不一致）

- **私有儲存庫**：自動更新要求儲存庫公開。Sparkle 與 electron-updater 的更新來源都是公開下載位址（`…/releases/latest/download/<檔案>`），對私有儲存庫回傳 404，已安裝的用戶端將收不到任何更新；把存取權杖寫進更新來源設定又會隨安裝套件散布，kit 不會這樣做。`erk collect` 在彙總階段查詢儲存庫可見性（只需讀權限），私有即失敗。**解決方法**：把發布目標換成公開儲存庫。
- **成品更新來源不一致（Windows / Linux）**：`erk artifact-list` 會從 `win-unpacked` / `linux-unpacked` 讀出實際寫進應用程式的 `resources/app-update.yml` 並與發布計劃比對；不一致或檔案缺失（electron-builder 沒有解析出 GitHub 更新來源）都會讓建置工作失敗。**解決方法**：檢查 electron-builder 設定的 `publish`（github 必須是第一項、帶 owner/repo），或讓 package.json 的 `repository` 指向 GitHub，再重新打包。

### 12. 發布被拒絕：`macOS 建置版本（CFBundleVersion）不高於上一版`

這次發布的 `CFBundleVersion` 沒有比上一個公開版本的大。Sparkle 只在 appcast 的 `sparkle:version` 比已安裝應用程式的大時才提示更新，這樣的版本發出去，上一版的使用者也收不到，所以 kit 直接拒絕，沒有放行開關。**解決方法**：把建置號提到比上一版大（見[設定指南第 10 條](./configuration.md#10-給-macos-安裝套件加建置號)）。常見原因：純計數的 `buildVersion` 比上一版小或相等（例如設定寫過一次忘了改）、建置機的計數被重置、上一版帶建置號而這一版去掉了。接在版本號後面的寫法（`buildNumber`，如 `1.2.3.7`）不會出現這個問題。

### 13. 怎樣升級 electron-release-kit？建置工作提示「與這份工作流程不配套」是什麼原因？

- **相依套件與工作流程引用是兩處，升級時一起改**：可重複使用的工作流程按 `uses:` 引用的版本執行，`erk build` 等命令用的是專案裡安裝的那一份。升級相依套件（如 `npm install -D electron-release-kit@^1.9.0`）之後，把 `.github/workflows/release.yml` 的 `uses:` 改成同一個版本的標籤（`npm ls electron-release-kit` 可查已安裝版本）。
- **建置工作在打包前停下，提示專案安裝的 electron-release-kit「與這份工作流程不配套」**：工作流程比專案裡安裝的 CLI 新。引用 `@v<major>` 的專案容易遇到：這個標籤隨 kit 每次發版前移，工作流程已經是新版，相依套件卻還停在舊版。這是有意留的攔截，kit 不會帶著舊 CLI 繼續打包。**解決方法**：升級專案相依套件裡的 kit；或者把 `uses:` 改回與已安裝版本對應的標籤。引用不可變版本標籤（如 `@v1.9.0`）的專案，工作流程與相依套件一起升級，不會出現這種情況。
- **升級之後要發一個新版本**：相依套件升級改動了 `package.json` 與鎖檔案，屬於打包輸入。版本號不變時，版本門禁會報「已被使用且應用或打包檔案發生變化，請先更新版本號」。用 `npx erk prepare-release` 準備好新版本與發布說明，再按平常的流程發布。

### 14. macOS 報錯 `Could not get code signature for running application` 與「已損壞，無法打開」提示如何處理？

- **Squirrel.Mac 報錯（`Could not get code signature for running application` / `Code signature at URL ... did not pass validation`）**：`electron-updater` 在 macOS 上底層依賴 Squirrel.Mac，而 Squirrel.Mac 強制要求付費 Apple Developer ID 簽章，未簽章或僅做 ad-hoc 簽章的應用程式會直接更新失敗。**解決方法**：改用 `electron-release-kit`（ERK）內建的 Sparkle + EdDSA（Ed25519）方案，即使應用程式本體採用 ad-hoc 簽章（`identity: "-"`）也能完成原生應用程式內更新。
- **首次打開 DMG 提示「已損壞，無法打開」或「無法驗證開發者」**：未經過 Apple 公證的應用程式首次從瀏覽器下載並拖入後，macOS 會為檔案加上隔離屬性（quarantine）。使用者只需在首次安裝時**右鍵 → 打開**（或到**系統設定 → 隱私權與安全性 → 仍要打開**，或執行 `xattr -cr /Applications/你的應用.app`）放行一次；之後透過 Sparkle + EdDSA 派發的應用程式內更新不會再次觸發 Gatekeeper 攔截。

---

## 本地聯調更新完整指南

不需要推送到 GitHub，你可以在本機啟動一個 HTTP 服務，演練「舊版本發現更新 → 下載 → EdDSA 驗簽 → 替換重啟 → 新版本啟動」全流程：

### 第 1 步：準備試用設定與暫時金鑰

在專案外或暫存目錄產生測試用金鑰，並新增試用設定檔 `release-kit.trial.json`：

```json
{
  "artifacts": { "allowVersionOverride": true },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": { "MSBSparkleTestBuild": true }
  }
}
```

### 第 2 步：建置舊版本與新版本

`SPARKLE_FEED_URL`（範本支援 `<arch>` 佔位符）讓應用程式讀取本地的更新來源，`SPARKLE_DOWNLOAD_URL` 讓 appcast 裡的附件位址（更新套件與發布說明）也指向本地服務，`ERK_KIT_CONFIG` 指定試用設定：

```bash
export ERK_KIT_CONFIG=./release-kit.trial.json
export SPARKLE_PUBLIC_ED_KEY="<你的測試公鑰>"
export SPARKLE_PRIVATE_KEY="<你的測試私鑰>"
export SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml"
export SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787"
feed=$(mktemp -d)   # 本地服務目錄；appcast 裡的附件位址是 <SPARKLE_DOWNLOAD_URL>/v<版本>/…

# 舊版（例如 1.0.0）：安裝它，用來演練「發現更新 → 下載 → 驗簽 → 取代重啟」
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.0
npx erk mac-artifacts arm64

# 新版（例如 1.0.1）：打包、簽發 appcast，再把新版的產物放進本地服務目錄
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.1
npx erk mac-artifacts arm64
mkdir -p "$feed/v1.0.1"
cp dist/appcast-arm64.xml "$feed/"
cp dist/<套件名>-1.0.1-mac-arm64.zip dist/release-notes-v1.0.1.md "$feed/v1.0.1/"

# 在 8787 連接埠啟動服務：服務根目錄就是 appcast 裡附件位址的基準位址
python3 -m http.server 8787 --directory "$feed"
```

`SPARKLE_DOWNLOAD_URL` 不可省略：只改 `SPARKLE_FEED_URL` 的話，應用程式會從本地拿到 appcast，卻按裡面指向 GitHub 的位址去下載一個並不存在的版本。

如需在自訂腳本中為打過補丁的測試壓縮檔重新簽章與產生 `appcast`，可使用 [`electron-release-kit/sparkle`](./api.md#本地試用底層介面electron-release-kitsparkle)。

### 第 3 步：使用範例應用程式聯調開關（選用）

儲存庫內建的 `examples/plain` 提供了六個環境變數開關，方便自動化觀察完整升級事件：

| 環境變數                           | 作用                                                                                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERK_EXAMPLE_CHECK=1`              | 應用程式啟動就緒後自動呼叫 `sparkle.checkForUpdates()`                                                                                                                                   |
| `ERK_EXAMPLE_HEADLESS=1`           | 無介面模式：所有 Sparkle 詢問自動應答「安裝」，不彈更新視窗；腳本化升級演練用（本地與 CI 同一路徑）                                                                                      |
| `ERK_EXAMPLE_CUSTOM_UI=1\|auto`    | 自繪更新介面（`ui: 'custom'`）：不彈任何原生視窗，範例自己畫一個帶下載進度的更新視窗，用 `acceptUpdate()` / `cancelUpdate()` 應答。`1` 等使用者點；`auto` 自動應答「安裝」，供升級演練用 |
| `ERK_EXAMPLE_EU_FEED=<url>`        | 只在 Windows / Linux 生效：讓應用程式裡的 electron-updater 指向這個更新服務，自動檢查、下載，下載完成後靜默安裝並重啟。不設定時不會載入 electron-updater                                 |
| `ERK_EXAMPLE_QUIT_ON=<事件名>`     | 收到指定事件（如 `downloaded`）後自動退出。注意：退出會丟棄尚未確認的更新，不會觸發安裝——安裝要走標準視窗的「安裝更新」按鈕，或用上面的無介面模式、自繪更新介面的 `auto`                 |
| `ERK_EXAMPLE_EVENT_LOG=<檔案路徑>` | 將每個 Sparkle 事件同步追加寫入檔案（因重啟時終端機輸出可能遺失，寫入檔案更可靠）                                                                                                        |
