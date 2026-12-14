# 工作原理與安全設計

[简体中文](../how-it-works.md) · [繁體中文](./how-it-works.md) · [English](../en/how-it-works.md)

[返回 README](../../README.zh-TW.md) · [設定指南](./configuration.md) · [API 與命令列](./api.md) · [常見問題](./faq.md)

## 目錄

- [全鏈路架構](#全鏈路架構)
- [發布流程的 5 個階段](#發布流程的-5-個階段)
- [發布產物清單](#發布產物清單)
- [關鍵工程與安全約定](#關鍵工程與安全約定)
- [本地打包方式](#本地打包方式)
- [Electron headers 策略](#electron-headers-策略)

---

## 全鏈路架構

![electron-release-kit 全鏈路架構](../assets/zh-TW/architecture-overview.png)

---

## 發布流程的 5 個階段

| 階段                                    | 執行內容                                                                                                                                                                        | 解決的風險 / 防線                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 版本門禁** (`erk version`)         | 在 `npm ci` **之前**執行，只相依 Node 內建模組                                                                                                                                  | 版本號不合法、lockfile 不一致或缺少發布說明時秒級攔截，不必浪費建置機時間；標籤已在別的提交上時讀取 Release 狀態，沒公開就補發            |
| **2. 多平台平行打包** (`erk build`)     | `targets` 宣告的目標（預設 `macOS arm64`、`macOS x64`、`Windows x64`；Windows arm64 與 Linux AppImage 選用，也可以只發其中一個平台）各自獨立建置                                | 合併 PR 觸發時固定注入 `CSC_FOR_PULL_REQUEST=true`，防止 `electron-builder` 跳過 ad-hoc 簽章；檢出前關閉 git autocrlf，按倉庫原始行尾打包 |
| **3. macOS 收尾** (`erk mac-artifacts`) | `codesign --verify --deep --strict`、原生橋載入冒煙、官方 `sign_update` 產生 `appcast`、`hdiutil verify`                                                                        | 攔截簽章失效、橋在目標 Electron 上無法載入、DMG 映像檔損壞                                                                                |
| **4. 彙總交叉驗證** (`erk collect`)     | 驗證 `appcast-*.xml` 簽章、大小與發布時間（與建置清單一致）、建置清單與已驗簽的更新包一致、`latest*.yml` SHA-512、各平台發布說明一致、無多餘檔案；合併 Windows 各架構的更新清單 | 防止缺架構、錯簽章、更新日誌不匹配或打包進意外檔案                                                                                        |
| **5. 原子發布** (`erk publish`)         | 建立草稿 Release → 上傳全部附件與 `SHA256SUMS.txt` → 遠端逐一核對大小與 SHA-256 → 正式公開                                                                                      | **已發布版本永不覆蓋**；上傳中途失敗只留下草稿（透過分頁介面依 `tag_name` 定位重試），使用者端永不看到半成品                              |

---

## 發布產物清單

每次正式發布會在 GitHub Release 產出以下標準檔案集：

![GitHub Release 標準附件清單](../assets/zh-TW/release-assets-preview.png)

| 平台 / 用途              | 檔名格式                                                                                                                                                    | 驗證方式                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| macOS 首次安裝           | `<baseName>-<version>-mac-arm64.dmg`<br>`<baseName>-<version>-mac-x64.dmg`                                                                                  | `hdiutil verify` 映像檔驗證 + SHA-256                                          |
| macOS 自動更新           | `<baseName>-<version>-mac-arm64.zip`<br>`<baseName>-<version>-mac-x64.zip`<br>`appcast-arm64.xml` / `appcast-x64.xml`                                       | 壓縮檔 `Info.plist` 逐項核對 + 官方 `sign_update` EdDSA 簽章與反向驗簽         |
| Windows 安裝與更新       | `<baseName>-<version>-win-x64-setup.exe`<br>`latest.yml`<br>`<baseName>-<version>-win-x64-setup.exe.blockmap`（選用）                                       | `latest.yml` 內版本號、檔名、位元組數與 SHA-512 全部核對                       |
| Windows arm64（選用）    | `<baseName>-<version>-win-arm64-setup.exe`<br>`<baseName>-<version>-win-arm64-setup.exe.blockmap`（選用）                                                   | 與 x64 共用 `latest.yml`，`electron-updater` 依裝置架構選擇安裝包              |
| Linux 安裝與更新（選用） | `<baseName>-<version>-linux-x86_64.AppImage`<br>`<baseName>-<version>-linux-arm64.AppImage`<br>`latest-linux.yml`（x64）/ `latest-linux-arm64.yml`（arm64） | 清單內版本號、檔名與 SHA-512 全部核對；每個架構一份清單                        |
| 發布說明與校驗和         | `release-notes-v<version>.md`<br>`SHA256SUMS.txt`                                                                                                           | 由 afterPack 鉤子在每個平台寫出，內容逐字一致；遠端附件大小與 SHA-256 逐一匹配 |

啟用[多語言說明](./configuration.md#多語言發行說明)後，逐一開啟 GitHub 語言連結，確認連到本次版本標籤下的譯文。Windows 用戶端從 `latest.yml` 讀取 `localizedReleaseNotes[locale]`，macOS 用戶端選用 `appcast-<arch>.<locale>.xml`。應用程式依目前語言選擇，找不到時改用預設說明或預設更新來源。各語言共用同一組安裝檔。

---

## 關鍵工程與安全約定

- **權限最小化**：版本門禁、打包、安裝包冒煙、彙總驗證都只需要讀權限；只有最後建立標籤與 Release 的發布任務持有寫權限，演練模式下它根本不執行。
- **私鑰嚴格隔離**：`SPARKLE_PRIVATE_KEY` 僅注入 macOS 的收尾步驟（`erk mac-artifacts`），Windows / Linux 任務、打包過程與版本門禁均無法讀取它——打包只需要寫進應用程式的公鑰。收尾指令把私鑰從自己的環境裡取走後經 `stdin` 傳給官方 `sign_update`，之後啟動的子程序（驗簽、冒煙用的 Electron、hdiutil）環境裡都沒有它。
- **不覆蓋已發布版本**：如果目標版本 tag 的 Release 已正式公開，發布流程會拒絕覆蓋。如果是因網路抖動留下的草稿 Release，重新執行工作流程可透過分頁列表介面依 `tag_name` 找回並繼續對帳完成發布。
- **純文件異動自動跳過**：當 `package.json` 對應版本 tag 已存在且指向更早的提交時，門禁會檢查 git diff；如果只改動了 `**/*.md`、`docs/**`、`.github/**`、`LICENSE`（可在 `releaseInputs` 自訂），則自動跳過建置與發布。
- **不為 DMG 計算 blockmap**：Sparkle 只讀 appcast，kit 也不發布 blockmap，所以打包時直接關掉這一步（`dmg.writeUpdateInfo: false`），省下 Intel 建置機上約 70 秒；DMG 檔案本身不變。
- **macOS 收尾的兩路校驗並行**：更新 ZIP 一路（解包後核對簽章與主程序、原生橋載入冒煙、簽發 appcast）與 DMG 一路（`hdiutil verify`、掛載後核對是同一份應用程式）互不依賴，同時進行，耗時由較慢的一路決定。DMG 一路只讀取映像，它的子程序與其餘步驟一樣拿不到私鑰；兩路都通過才算完成。
- **帶寫權限的任務不執行專案程式碼**：正式發布由一個只檢出 kit 自己、只安裝 kit 相依的任務執行：它讀取彙總任務寫好的發布計劃（含每個附件的大小與 SHA-256），核對附件後發布。安裝消費方相依、執行消費方建置指令碼的任務只有讀權限。
- **發布設定與實際發布位置一致**：electron-builder 會把 `publish` 的第一個 provider 寫進應用程式內的 `app-update.yml`，應用程式之後就去那裡查更新。kit 因此要求第一個 provider 就是這次發布要用的 GitHub 儲存庫，並拒絕設定裡的 token / password（它們會隨設定打進安裝套件）。這個一致性還有成品層面的校驗：每個 Windows / Linux 建置在 `erk artifact-list` 時從 `win-unpacked` / `linux-unpacked` 讀出實際寫進應用程式的更新來源並與發布計劃比對，不一致或缺失直接失敗；儲存庫還必須公開——`erk collect` 查詢儲存庫可見性，私有時明確拒絕，因為公開下載位址對私有儲存庫回傳 404，已安裝的用戶端將收不到更新。
- **停發架構需要顯式確認**：發布前與上一個公開版本比較，少了某個架構或提高了 macOS 的最低系統版本都會被拒絕——那部分舊用戶將再也收不到更新；確認影響後在設定裡放行。
- **建置版本與發布版本分開記錄**：macOS 應用程式的 `CFBundleVersion` 可以帶建置號（electron-builder 的 `buildVersion` / `buildNumber` / `mac.bundleVersion`）。Sparkle 按它判斷新舊，所以建置清單把它（`buildVersion`）與發布版本（`version`）分開記：appcast 的 `sparkle:version` 用應用程式實際的 `CFBundleVersion`，`sparkle:shortVersionString` 用發布版本；封存校驗核對更新 ZIP 裡的應用程式確實寫著這個值，發布計劃按架構記下它。建置版本只能是以點分隔的非負整數，並且 `erk collect` 會與上一個公開版本逐個架構比較——回退就拒絕，沒有放行開關，因為 Sparkle 只在它更大時才提示更新。不帶建置號的專案一切照舊。
- **原有 `afterPack` 鉤子自動保留**：kit 的鉤子會先執行你專案原有的 `afterPack`，確保原有鉤子看到的是原始打包產物，再把發布說明寫進輸出目錄並嵌入 Sparkle。發布說明因此在每個平台都有，只發 Windows / Linux 時同樣是發布附件。
- **跨平台 CLI 參數相容**：工作流程統一使用 `--config` 傳參，不使用 `-c.` 點屬性寫法（Windows PowerShell 會剝掉 `-c` 前綴）。
- **尊重專案鏡像設定**：kit 不覆蓋任何 Electron 下載鏡像環境變數，完全遵循專案自身的 `.npmrc`。

---

## 本地打包方式

專案的 `electron-builder.yml` **不需要做任何改造**。本地打包時只需把 `electron-builder` 替換為 `erk build`，其餘參數原樣保留：

```bash
npx erk build --mac --arm64
npx erk build --win --x64
npx erk build --linux --x64   # 需在 Linux 上執行，或在 macOS / Windows 上透過 Docker
```

`erk build` 會在暫存發布設定中自動補全：

- `afterPack` 鉤子（並串接你原有的鉤子）
- macOS 無憑證時的 ad-hoc 簽章（`identity: "-"`）
- `dmg + zip`（macOS）與標準安裝檔檔名範本

> 如果本地仍想直接執行 `electron-builder` 而不走 `erk build`，請在其設定中加入 `afterPack: electron-release-kit/after-pack`，並在 `release-kit.config.json` 的 `hooks.afterPack` 中填寫你原本的鉤子路徑。

---

## Electron headers 策略

原生橋（`native/sparkle/bridge.m`）僅使用 C 層 **Node-API（N-API v8）**，不接觸 V8 或 Node.js 內部符號，而 Node-API 的 ABI 是跨版本穩定的。headers 僅在編譯期使用，因此它可以和消費方實際執行的 Electron 版本**解耦**。

`release-kit.config.json` 中的 `sparkle.headers` 支援三種寫法：

| 設定值                                           | 含義                                                                                                      | 適用場景                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `"kit"`（預設）                                  | 使用 [`sdk/sparkle.json`](../../sdk/sparkle.json) 釘死的 headers 與 SHA-256，與你專案的 Electron 版本解耦 | **絕大多數專案推薦**，省去每次升級 Electron 都要查驗 SHA-256 的維護成本 |
| `{ "sha256": "<64位hex>" }`                      | 自動讀取 `node_modules/electron` 的版本號，SHA-256 必填                                                   | 希望編譯期 headers 嚴格與目前 Electron 版本一致                         |
| `{ "version": "…", "sha256": "…", "url"?: "…" }` | 手動釘死 headers 版本與 SHA-256（可選自訂下載位址）                                                       | 企業內網鏡像或嚴格版本鎖定；升級 Electron 後若不匹配會強制人工複核      |

### 三重相容與安全保障

任何模式都**不允許在沒有 SHA-256 驗證的情況下載 headers**，並設有三道兜底驗證：

1. **建置清單記錄**：打包鉤子將編譯用的 headers 版本與消費方 Electron 版本寫入建置清單並印出。
2. **成品冒煙測試**：打包完成後直接讓成品 `.app` 載入 `bridge.node`（`sparkle.loadSmoke`，預設 `warn`），確認橋能在你的真實 Electron 上跑通。
3. **CI 跨版本回歸**：kit 自身的 CI 會在每次包含程式碼改動的推送時使用同一份釘死 headers，在 **Electron 33 與 Electron 45（arm64 + x64）** 上各執行一次載入冒煙測試。

如需查詢某個 Electron 版本的 headers SHA-256，可執行以下指令（寫入設定前建議再與 Electron 官方的 `SHASUMS256.txt` 核對）：

```bash
npx electron-release-kit headers 33.4.11
```
