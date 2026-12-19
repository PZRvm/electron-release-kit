# 設定指南

[简体中文](../configuration.md) · [繁體中文](./configuration.md) · [English](../en/configuration.md)

[返回 README](../../README.zh-TW.md) · [API 與命令列](./api.md) · [工作原理](./how-it-works.md) · [常見問題](./faq.md)

**零設定即可起步**：在絕大多數專案中，你完全不需要建立任何設定檔，直接依照預設約定即可發布。  
需要自訂行為時，在**應用程式根目錄**（即工作流程輸入 `working-directory` 指向的目錄）放置設定檔即可，會依以下順序自動尋找：

1. `release-kit.config.mjs`
2. `release-kit.config.cjs`
3. `release-kit.config.json`

本地試用或演練時，也可以透過環境變數 `ERK_KIT_CONFIG` 指定另一份設定檔路徑（會覆蓋上述自動尋找）；工作流程中對應的輸入是 `kit-config`。

這份指南裡說的 electron-builder 設定（`electron-builder.yml`、`package.json` 的 `build` 欄位等）同理：`erk build --config <檔案>` 指定的設定，後續的 `erk mac-artifacts` / `erk artifact-list` 可以用同樣的 `--config` 參數或環境變數 `ERK_BUILDER_CONFIG` 沿用；不指定時按 electron-builder 自己的順序尋找（先看 `package.json` 的 `build` 欄位，再找 `electron-builder.yml` 等檔案）。

**同一個檢出裡並行建置（需要 1.4.0 或更高版本）**：`erk build --build-id <識別碼>` 讓這次建置的產物進入輸出目錄下的獨佔子目錄（例如 `dist/build-1/`），並行的兩次建置（比如一個打 macOS、一個打 Windows）互不覆蓋；後續的 `erk mac-artifacts` / `erk artifact-list` 用同樣的 `--build-id` 找到這一次的產物。識別碼只能用字母、數字、`-`、`_`、`.`（字母或數字開頭，64 字元以內），不能是 Windows 保留裝置名稱（con、prn、aux、nul、com1–9、lpt1–9），也不能以句點結尾。不給 `--build-id` 時行為與以前完全一樣。 在不區分大小寫的檔案系統上，只有大小寫不同的建置識別碼會指向同一目錄。

**支援的設定格式（需要 1.4.0 或更高版本）**：kit 直接複用專案裡 electron-builder 自己的設定載入器，`extends` 繼承、JSON5、TOML、TypeScript 設定與工廠函式都支援，kit 讀到的有效設定與實際打包用的完全相同。注意兩點：`.toml` 需要 `toml` 套件，electron-builder 26.x 沒有自帶（裝到自己的專案裡）；合併後的設定包含函式值（比如 `extends` 的 JS 父設定裡的鉤子函式）且設定檔不是 JS 模組時，kit 產生的發布設定無法保留它，會明確報錯——把鉤子寫成模組路徑字串即可。專案沒裝 electron-builder 時（比如還沒有 `npm install`），kit 退回內建載入器，只支援 yml/yaml/json/js/cjs/mjs，遇到 `extends` 與新格式會明確報錯。

## 目錄

- [完整設定結構](#完整設定結構)
- [相依版本支援矩陣](#相依版本支援矩陣)
- [設定項詳解](#設定項詳解)
- [常見場景設定配方](#常見場景設定配方)
- [工作流程輸入與機密](#工作流程輸入與機密)

---

## 完整設定結構

所有欄位都可以省略，未填寫的欄位自動使用以下預設值（未知欄位或型別不符會直接報錯，避免拼字錯誤被靜默忽略）：

```jsonc
{
  "targets": ["mac-arm64", "mac-x64", "win-x64"],
  "releaseNotes": {
    "file": "changelogs/**/release-notes-v<version>.md",
    "strict": true,
    "maxLength": 12000,
    "translations": []
  },
  "releaseInputs": {
    "paths": [],
    "ignore": ["**/*.md", "docs/**", ".github/**", "LICENSE"]
  },
  "hooks": {
    "afterPack": ""
  },
  "artifacts": {
    "baseName": "",
    "allowVersionOverride": false
  },
  "release": {
    "displayName": "",
    "bodyFooter": "",
    "allowDroppedTargets": false,
    "allowRaisedMinimumSystemVersion": false
  },
  "sparkle": {
    "bridge": "",
    "deploymentTarget": "13.0",
    "patchExecutableUUID": true,
    "localizedDisplayNames": {},
    "infoPlist": {},
    "headers": "kit",
    "loadSmoke": "warn",
    "allowInsecureFeed": false,
    "signedFeed": false
  },
  "sparkleOnly": false
}
```

---

## 相依版本支援矩陣

kit 在 `erk build` 開始時檢查相依的大版本，超出已驗證範圍時給出提醒（不阻斷）。

| 相依                           | 支援範圍                       | 已驗證版本                                 | 說明                                                                             |
| ------------------------------ | ------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------- |
| Node.js（建置機）              | ≥ 20                           | 22（CI）、26                               | 版本門禁等指令只相依 Node 內建模組，可在 `npm ci` 之前執行                       |
| electron-builder               | 26.x                           | 26.18.0                                    | 其它大版本的打包設定、更新清單格式可能與約定不一致                               |
| Electron                       | 33 – 45                        | 33、45（原生橋載入冒煙）；45.3.0（全流程） | 原生橋用釘死的 headers 編譯，與 Electron 版本解耦                                |
| electron-updater（應用程式內） | ≥ 6.6.4（發布 `win-arm64` 時） | 6.6.4                                      | 更早的版本在 ARM 裝置上會裝成 x64 安裝套件，`erk build --win --arm64` 會直接報錯 |
| Sparkle                        | 2.10.1（釘死）                 | 2.10.1                                     | 版本與 SHA-256 記錄在 `sdk/sparkle.json`                                         |

## 設定項詳解

### `targets` · 發布目標

| 欄位      | 預設值                                | 說明                                                                                                                                                                                          |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `targets` | `["mac-arm64", "mac-x64", "win-x64"]` | 本次發布要建置的目標，六個裡任選，順序不影響結果。可以只發 macOS、只發 Windows，或只發其中某個架構；唯一的要求是不能為空。Windows arm64 與 Linux 預設不建置，需要在這裡宣告（見配方 6、7、8） |

### `releaseNotes` · 發布說明

| 欄位        | 預設值                                      | 說明                                                                                 |
| ----------- | ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `file`      | `changelogs/**/release-notes-v<version>.md` | 更新說明檔案路徑範本，必須包含 `<version>` 佔位符                                    |
| `strict`    | `true`                                      | `true` 時缺少檔案會在版本門禁直接阻斷；`false` 時退回為帶 Release 頁面連結的預設說明 |
| `maxLength` | `12000`                                     | 發布說明最大字元數（正數），避免過長內文截斷或超限                                   |

可使用 `npx erk prepare-release` 依照相同的範本沿用或產生說明。若想省略手寫說明，將應用程式的 `releaseNotes.strict` 設為 `false`，並在引導指令中選擇略過。

#### 多語言發行說明

預設檔案使用英文，另備簡繁中文。GitHub 在英文正文上方依設定順序列出語言連結，頁尾使用英文。每個連結開啟該版本標籤下的 Markdown 檔案。請用語言自稱作為 label。彙整前須將譯文納入發行提交，檔案缺少或內容不同會阻止彙整。可用 release.bodyFooter 自訂頁尾。`release.displayName` 只更改 GitHub 標題與內文的產品名稱。省略 `releaseNotes.translations` 時沿用單語行為。

每個語言代碼須唯一。prepare-release 只產生預設檔案，請自行準備譯文。每種語言依版本獨立檢查唯一性與長度，範本不可重疊。需要 strict 為 true。彙整時沒有簽署私鑰，無法與 sparkle.signedFeed 同時啟用，請勿為翻譯停用既有簽署要求。

collect 保留原有清單和預設說明，另產生 release-notes-v1.2.3.zh-CN.md 和 appcast-arm64.zh-CN.xml 等附件。Windows latest.yml 新增 localizedReleaseNotes，以語言代碼為鍵。用戶端自行選擇譯文或對應架構的清單，缺少時使用預設語言。

```json
{
  "releaseNotes": {
    "file": "changelogs/*/release-notes-v<version>.md",
    "translations": [
      {
        "locale": "zh-CN",
        "label": "简体中文",
        "file": "changelogs/*/zh-CN/release-notes-v<version>.md"
      },
      {
        "locale": "zh-TW",
        "label": "繁體中文",
        "file": "changelogs/*/zh-TW/release-notes-v<version>.md"
      }
    ]
  },
  "release": { "displayName": "Demo App" }
}
```

### `releaseInputs` · 觸發版本更新的輸入範圍

| 欄位     | 預設值                                            | 說明                                                                                                                                                                                                            |
| -------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paths`  | `[]`                                              | 打包輸入路徑白名單，相對倉庫根目錄；留空表示除 `ignore` 外的倉庫全部檔案。變更偵測覆蓋整個倉庫（Monorepo 裡共享套件、根 lockfile 變了也要重新發布），只想把偵測限定到某個應用程式自己的輸入時在這裡列出它的路徑 |
| `ignore` | `["**/*.md", "docs/**", ".github/**", "LICENSE"]` | 僅這些路徑發生變更且版本 tag 已存在時，視為純文件異動，跳過建置與發布                                                                                                                                           |

### `artifacts` · 安裝檔命名與版本策略

| 欄位                   | 預設值  | 說明                                                                                                            |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `baseName`             | `""`    | 安裝檔檔名前綴（僅允許字母、數字、`-`、`_`、`.`）。當 `package.json` 的 `name` 帶 `@scope/` 或含特殊字元時必填  |
| `allowVersionOverride` | `false` | 允許實際打包版本號與 `package.json` 不一致（例如用 `extraMetadata.version` 產生測試包），**僅用於本地試用建置** |

### `hooks` 與 `release`

| 欄位                                      | 預設值  | 說明                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hooks.afterPack`                         | `""`    | 僅在直接執行 `electron-builder` 時用於串接專案原有的 `afterPack` 鉤子；使用 `erk build` 時自動串接，無需填寫。與 electron-builder 原有的鉤子同時設定時，本項先執行                                                                                                                                                        |
| `release.bodyFooter`                      | `""`    | 自訂 GitHub Release 內文頁尾，支援 `<version>`、`<commit>`、`<repository>` 佔位符                                                                                                                                                                                                                                         |
| `release.allowDroppedTargets`             | `false` | 確認停發某個架構。上一版發布過、這次不再發布的目標會被拒絕；放行後 kit 會把上一版該架構的更新來源（macOS 的 appcast 與更新 ZIP）或安裝套件與清單條目（Windows / Linux）按摘要核對後原樣帶進這次 Release，舊用戶端照舊讀到自己的更新來源，不會再拿到 404；停發之後的每一次發布都會繼續帶著，這個開關要保持打開             |
| `release.allowRaisedMinimumSystemVersion` | `false` | 確認提高 macOS 的最低系統版本。比上一版高時被拒絕；放行後 kit 會把上一版 appcast 裡的全部條目帶進這次發布，舊系統上的用戶端挑到的就是它裝得上的那一條（Sparkle 在相容條目裡挑最高的），不會被推一個裝不上的版本；之後再提高也照樣成立。與 `sparkle.signedFeed` 不能同時使用（插入條目需要重簽更新來源，彙總步驟沒有私鑰） |

### `sparkle` · macOS Sparkle 與原生橋

| 欄位                    | 預設值   | 說明                                                                                                                                                                                                                                                                                              |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bridge`                | `""`     | 自訂 Objective-C 原生橋原始碼路徑（`.m`，相對於應用程式目錄）；留空則使用 kit 內建的最小橋                                                                                                                                                                                                        |
| `deploymentTarget`      | `"13.0"` | macOS 最低支援版本（形如 `13.0`）。實際取三個值的最高者——應用程式自帶的最低系統版本（由 Electron 決定）、這個設定、kit 的下限（13.0）——同一個值寫入編譯參數、`Info.plist` 與 appcast                                                                                                              |
| `patchExecutableUUID`   | `true`   | 依據 `appId` 派生穩定的 `LC_UUID`，避免 ad-hoc 簽章在版本升級後遺失 macOS 本地網路等權限                                                                                                                                                                                                          |
| `localizedDisplayNames` | `{}`     | 寫入應用程式 `*.lproj/InfoPlist.strings` 的在地化名稱，例：`{ "zh_TW": "範例應用", "en": "Example App" }`                                                                                                                                                                                         |
| `infoPlist`             | `{}`     | 追加或覆蓋 `Info.plist` 中的鍵（值支援字串 / 布林 / 數字）；`SUPublicEDKey`、`SUFeedURL`、`LSMinimumSystemVersion` 為保留鍵，不能覆蓋；`SURequireSignedFeed` 由 `signedFeed` 託管，不能手動設定；`signedFeed` 打開時 `SUVerifyUpdateBeforeExtraction` 也不能設為 `false`                          |
| `headers`               | `"kit"`  | 編譯原生橋使用的 Electron headers 來源，詳見 [Electron headers 策略](./how-it-works.md#electron-headers-策略)                                                                                                                                                                                     |
| `loadSmoke`             | `"warn"` | 打包後用成品 `.app` 載入 `bridge.node` 的冒煙策略：`warn` \| `required` \| `off`                                                                                                                                                                                                                  |
| `allowInsecureFeed`     | `false`  | 允許建置期透過 `SPARKLE_FEED_URL` 指定非 HTTPS（如 `http://127.0.0.1`）更新來源，僅用於[本地聯調更新](./faq.md#本地聯調更新完整指南)                                                                                                                                                              |
| `signedFeed`            | `false`  | 讓 kit 簽發 appcast 與發布說明，並把 `SURequireSignedFeed` 與 `SUVerifyUpdateBeforeExtraction` 寫進應用程式（Sparkle 要求成對啟用，缺了後者更新器起不來）：應用程式只認有 kit 簽名的更新來源，被竄改的更新來源會被拒絕。預設關閉；需要 macOS 收尾步驟能取到 Sparkle 私鑰（`SPARKLE_PRIVATE_KEY`） |

### `sparkleOnly` · 只借用 Sparkle 能力

| 欄位          | 預設值  | 說明                                                                                                                                                                                      |
| ------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparkleOnly` | `false` | 專案已經有自己的發布流程和更新伺服器時開啟。kit 只做一件事：在 afterPack 裡把 Sparkle 嵌進 macOS 應用程式；其他平台上什麼都不做，也不寫發布說明和建置清單。見「常見場景設定配方」第 11 條 |

---

## 常見場景設定配方

### 1. 套件名稱帶作用域（如 `@acme/desktop`）

npm scoped 套件名稱不能直接作為安裝檔檔名，透過 `artifacts.baseName` 指定前綴即可：

```json
{
  "artifacts": {
    "baseName": "acme-desktop"
  }
}
```

### 2. Monorepo 專案

將 `release-kit.config.json` 放在應用程式子目錄（如 `apps/desktop/release-kit.config.json`），並在 `.github/workflows/release.yml` 傳入 `working-directory`：

```yaml
with:
  working-directory: 'apps/desktop'
  build-command: 'npm run build'
  sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
```

### 3. 直接執行 `electron-builder` 時串接原有 `afterPack`

平時推薦用 `npx erk build` 打包，它會自動串聯你原有設定裡的 `afterPack` 鉤子。  
如果本地仍須直接執行 `electron-builder`，依以下方式設定：

1. 在 `electron-builder` 設定中指定 `afterPack: electron-release-kit/after-pack`
2. 在 `release-kit.config.json` 中填寫你原本的鉤子路徑：

```json
{
  "hooks": {
    "afterPack": "./scripts/my-after-pack.cjs"
  }
}
```

kit 會先執行你自己的鉤子，再嵌入 `Sparkle.framework` 並產生建置清單。

### 4. 使用專案自己的原生橋

kit 內建橋有三檔更新介面，由 `initSparkle({ ui })` 選擇：`'standard'`（預設）使用官方 `SPUStandardUserDriver` 標準更新視窗；`'custom'`（1.9.0 起）不彈任何原生視窗，由應用程式自己畫更新介面——發現更新與「可以安裝」兩次詢問等應用程式呼叫 `acceptUpdate()` / `cancelUpdate()`，下載與解壓進度以事件給出；`'none'` 無介面，供腳本化演練。**想在安裝前放行、取消或暫緩，用 `ui: 'custom'` 就夠了**，不用自己寫橋，見 [API 參考](./api.md#sparkleoptions)。

只有需要更深的原生客製時（例如 Sparkle 的標準視窗和事件都滿足不了的互動），才實作 `SPUUserDriver` 並在 `sparkle.bridge` 指定原始碼路徑（相對於應用程式目錄的 `.m` 檔案）：

```json
{
  "sparkle": {
    "bridge": "./native/custom-sparkle-bridge.m"
  }
}
```

使用自訂橋時，kit 依然負責下載並驗證 Sparkle SDK 與 headers、編譯（連結 `Cocoa` 與 `Sparkle` 框架）、嵌入 `Sparkle.framework`、寫入 `Info.plist` 與簽章。橋產物會放置到 `Contents/Resources/sparkle/bridge.node`，打包後的載入冒煙只驗證它能否被成品 Electron 正常載入，不限制匯出符號。

### 5. 本地試用建置（演練從舊版升級到新版）

需要臨時製作舊版與新版兩個安裝檔並指向本地 HTTP 更新來源時，可單獨建立一份 `release-kit.trial.json`（勿提交到正式發布設定中）：

```json
{
  "artifacts": {
    "allowVersionOverride": true
  },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": {
      "MSBSparkleTestBuild": true
    }
  }
}
```

打包時透過環境變數指向這份設定。`SPARKLE_FEED_URL` 改應用程式讀取的更新來源；`SPARKLE_DOWNLOAD_URL` 讓 appcast 裡的附件位址（更新套件與發布說明）也指向本地服務——只改前者的話，應用程式會從本地拿到 appcast、卻按裡面的位址去 GitHub 下載一個並不存在的版本：

```bash
ERK_KIT_CONFIG=./release-kit.trial.json \
SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml" \
SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787" \
npx erk build --mac --arm64
```

開啟 `allowVersionOverride` 後，建置清單、appcast 與發布說明都會以應用程式實際寫入的版本號（如 `extraMetadata.version`）為準。

### 6. 尚不支援 Intel Mac：只發 Apple Silicon 與 Windows

去掉 `mac-x64` 後，工作流程不再啟動 Intel 建置任務，`collect` 與 `publish` 也只按宣告的目標驗證。產物目錄裡如果出現未宣告目標的建置，會直接報錯而不是被悄悄發布。

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

### 7. 加上 Windows arm64 與 Linux

在 `targets` 裡宣告需要建置的目標（以下新增目標需要 1.3.0 或更高版本）。啟用 `release.allowDroppedTargets` 後，Release 仍可攜帶停發目標上一次發布的更新附件：

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

- **Linux 只發布 AppImage**：它是 `electron-updater` 在 Linux 上能自動更新、又不依賴具體發行版的格式。`electron-builder` 設定裡的其它 Linux 目標會被忽略，建置 Linux 目標時有提示；只打 macOS 或 Windows 時，不為這些 Linux 設定提示。
- **更新清單**：Windows 的兩個安裝包共用一份 `latest.yml`（`x64` 排在前面），`electron-updater` 依裝置架構選擇安裝包，應用裡的版本需要是 6.6.4 或更高（更早的版本在 ARM 裝置上會裝成 x64，`erk build --win --arm64` 會直接報錯）；Linux 的每個架構各有一份（`latest-linux.yml`、`latest-linux-arm64.yml`）。
- **建議 Linux 使用靜態執行環境**：在 `electron-builder` 設定裡加上 `toolsets: { appimage: "1.0.3" }`，產出的 AppImage 不依賴 FUSE2，在 Ubuntu 24.04+、Fedora、Arch 上可以直接啟動。
- **自動更新**：Windows 與 Linux 都由應用裡的 `electron-updater` 完成，kit 只負責產出安裝包與清單；`initSparkle()` 在這兩個平台照舊回報不可用。
- **執行環境**：三個新目標預設使用 GitHub 託管的 `windows-11-arm`、`ubuntu-24.04`、`ubuntu-24.04-arm`，公開儲存庫免費；私有儲存庫依對應費率計入方案的分鐘數。

### 8. 只發 Windows，或只發 macOS

`targets` 不要求一定有 macOS 或 Windows，只寫一個平台也可以（需要 1.4.0 或更新版本）。只發 Windows 時沒有 macOS 目標，工作流程不需要任何 Sparkle 金鑰：`sparkle-public-ed-key` 與 `SPARKLE_PRIVATE_KEY` 留空即可。宣告了 macOS 目標卻沒有提供金鑰時，版本門禁會直接報錯，不會佔用 macOS 建置機。

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

- **發布說明照常是發布附件**：它由 afterPack 鉤子在每個平台的輸出目錄裡寫出，不依賴 macOS 收尾步驟；各平台的內容必須逐字一致。
- **沒有 macOS 時**：Release 裡沒有 `.dmg`、`.zip` 與 `appcast-*.xml`，`initSparkle()` 在 Windows / Linux 上照舊回報不可用。
- **停發某個架構前請確認**：已經安裝了該架構舊版本的使用者將收不到後續更新。

### 9. 更新來源與私有儲存庫

kit 從兩個方向保證「應用程式裡的更新來源 = 實際發布位置」：

- **成品校驗（需要 1.4.0 或更高版本）**：每個 Windows / Linux 建置工作在 `erk artifact-list` 時讀取 `win-unpacked` / `linux-unpacked` 下 `resources/app-update.yml`（electron-builder 把 `publish` 的第一個 provider 寫在那裡，應用程式之後就去那裡查更新），與發布計劃比對；不一致或檔案缺失都會讓建置失敗，不會悄悄放過。
- **私有儲存庫明確拒絕（需要 1.4.0 或更高版本）**：`erk collect` 會查詢儲存庫可見性（只需讀權限）。私有儲存庫無法提供自動更新：Sparkle 與 electron-updater 的更新來源都是公開下載位址（`…/releases/latest/download/<檔案>`），對私有儲存庫回傳 404，已安裝的用戶端收不到任何更新；把存取權杖寫進更新來源設定又會隨安裝套件散布，kit 不會這樣做。演練模式同樣拒絕。

### 10. 給 macOS 安裝套件加建置號

Sparkle 判斷「有沒有新版本」，比較的是應用程式裡的 `CFBundleVersion`（appcast 裡的 `sparkle:version`）；顯示給使用者的是發布版本（`sparkle:shortVersionString`）。不帶建置號時兩者都是 `package.json` 的版本號（如 `1.2.3`），不需要任何設定，kit 的行為與以前完全一樣。想讓每次建置的 `CFBundleVersion` 都不同（例如與 CI 的建置次數對齊），用 electron-builder 自己的設定（需要 1.4.0 或更高版本）：

```yaml
# electron-builder.yml
buildNumber: '7' # CFBundleVersion 是「版本號.建置號」：1.2.3.7
# 也可以完全自己指定，原樣寫進 CFBundleVersion：
# buildVersion: "20261207"
# mac:
#   bundleVersion: "20261207" # 只影響 macOS，優先於上面兩項
```

- **來源與優先順序和 electron-builder 一致**：`mac.bundleVersion` → `buildVersion` → `buildNumber`（設定裡的，或建置機環境變數 `BUILD_NUMBER`、`TRAVIS_BUILD_NUMBER`、`APPVEYOR_BUILD_NUMBER`、`CIRCLE_BUILD_NUM`、`BUILD_BUILDNUMBER`、`CI_PIPELINE_IID` 中第一個非空的）。GitHub Actions 不設定這些變數；想用執行序號，在 `build-command` 裡寫 `echo "BUILD_NUMBER=$GITHUB_RUN_NUMBER" >> "$GITHUB_ENV"`，後面的打包步驟就能讀到。多個 macOS 架構的建置號建議取自設定或整個執行共有的值，各架構才一致。
- **格式受控**：建置版本只能由以點分隔的非負整數組成，每個分量不帶前導零、不超過 `9223372036854775807`（Sparkle 用 64 位元整數逐段比較）。例如 `7`、`1.2.3.7`、`20261207`；`1.2.3-rc.7`、`01` 這類值在 `erk build` 打包之前就被拒絕，寫在命令列上的（如 `-c.buildNumber=…`）在 afterPack 鉤子裡、編譯原生橋之前拒絕。Apple 對 `CFBundleVersion` 的約定是一至三個以點分隔的整數；`buildNumber` 的寫法是四個分量（electron-builder 的預設行為，kit 的真實升級測試覆蓋的就是它），要嚴格符合約定就用 `buildVersion` 或 `mac.bundleVersion`。
- **kit 怎麼用它**：建置清單裡分開記錄發布版本（`version`）與應用程式實際的 `CFBundleVersion`（`buildVersion`）。appcast 的 `sparkle:version` 用後者，`sparkle:shortVersionString` 與標題用前者；封存校驗核對更新 ZIP 裡的應用程式確實寫著清單記的建置版本；發布計劃（`erk collect --plan`）在 `buildVersions` 裡按架構記下它，發布時再與附件裡的 appcast 核對一次。
- **不許回退**：`erk collect` 把這次的建置版本與上一個公開版本 appcast 裡的 `sparkle:version` 逐個架構比較，不高於上一版就拒絕，**沒有放行開關**——Sparkle 只在它更大時才提示更新，回退的版本對上一版的使用者等於不存在。常見原因：純計數的 `buildVersion` 比上一版小或相等（例如設定寫過一次忘了改）、建置機的計數被重置、上一版帶建置號而這一版去掉了。接在版本號後面的寫法（`buildNumber`）不會出現這個問題。

### 11. 專案已有發布流程和更新伺服器：只借用 Sparkle

有的專案不走 kit 的發布流程：CI 自己建置、自己發布，更新套件放在自己的伺服器上（物件儲存、CDN 或自架站台），只是想借 kit 的 Sparkle 解決 macOS 不買 Apple 憑證也能應用程式內更新的問題。這時不用改 `publish`，也不用補發布說明檔案：

1. 在 `electron-builder` 設定裡設定 `afterPack: electron-release-kit/after-pack`（與配方 3 相同）。
2. 在 `release-kit.config.json` 裡開啟 `sparkleOnly`，原來串接的鉤子照舊寫在 `hooks.afterPack`：

   ```json
   {
     "sparkleOnly": true,
     "hooks": { "afterPack": "./scripts/my-after-pack.cjs" }
   }
   ```

3. 建置時給出公鑰和兩個位址：`SPARKLE_PUBLIC_ED_KEY`、`SPARKLE_FEED_URL`（應用程式讀取的更新清單，可用 `<arch>` 佔位符）和 `SPARKLE_DOWNLOAD_URL`（更新套件所在目錄的根位址）。

開啟之後：

- **其他平台什麼都不做**：Windows、Linux 的輸出目錄裡不會多出 kit 的檔案，只執行你自己串接的鉤子。
- **macOS 只嵌入 Sparkle**：不寫發布說明，也不寫建置清單，輸出目錄裡只有 electron-builder 自己的產物。
- **不要求 GitHub**：只要更新來源和下載基址都給出了，`publish` 可以是任何 provider，也不需要儲存庫位址；能從 `GITHUB_REPOSITORY` 或 `package.json` 得到儲存庫時照舊帶上。兩個位址缺一個時，kit 仍按原來的規則要求 GitHub。
- **套件名稱不再受限於檔案名稱**：帶作用域的套件名稱（如 `@scope/desktop`）不需要再設 `artifacts.baseName`。
- **打包之後用 `erk appcast` 收尾**：簽章與產生 appcast 不用自己寫腳本呼叫底層函式，一條指令完成「校驗更新包與發布說明 → 簽章 → 產生 appcast → 自校驗」：

  ```bash
  SPARKLE_PRIVATE_KEY="$SPARKLE_PRIVATE_KEY" \
  npx erk appcast dist/MyApp-1.2.3-mac-arm64.zip \
    --notes changelogs/release-notes-1.2.3.md \
    --base "$SPARKLE_DOWNLOAD_URL" \
    --releases "https://example.com/releases" # 可選：「完整更新說明」連結
  ```

  appcast 裡的附件位址用更新包與發布說明的真實檔名（`<基址>/v<版本>/<檔名>`）：產物叫什麼名字都行，不用在伺服器上另放一份改名的檔案；`--notes` 必須給一個本版的 Markdown 說明檔。上傳順序由指令最後列出：先把更新包和發布說明傳到 `<基址>/v<版本>/`，最後用新的 `appcast-<arch>.xml` 取代更新源根目錄裡的舊檔——切換時機仍由你的流程保證。`erk appcast` 不要求 `sparkleOnly`，驗證清單見 [API 與命令列](./api.md#erk-appcast)。

- **`erk build` 和發布命令不可用**：`erk build`、`erk mac-artifacts`、`erk artifact-list`、`erk collect`、`erk checksums`、`erk publish` 都假定附件發到 GitHub，這個模式下會直接說明原因；`erk keys generate` 與 `erk appcast` 照常可用。

---

## 工作流程輸入與機密

呼叫 `PZRvm/electron-release-kit/.github/workflows/release.yml@<引用>` 時支援以下參數。引用可以是移動的 `v<major>` 標籤（如 `@v1`），也可以是發版時打出的不可變版本標籤（如 `@v1.7.0`）：`erk init` 預設產生後者（kit 版本號非穩定版時退回 `@v<major>` 並列印提醒），`--workflow-ref` 可顯式指定。移動標籤會隨每次發版指到最新小版本，不可變標籤需要升級 kit 後手動更新（遷移辦法見 README 第 2 步）。兩種引用都支援。打包前，`workflow-check` 確認已安裝的 kit 與工作流程主版本一致，並確認 CLI 具備工作流程宣告的能力。

### 必填參數與機密

| 名稱            | 型別  | 預設值 | 說明                                     |
| --------------- | ----- | ------ | ---------------------------------------- |
| `build-command` | Input | 必填   | 產出正式建置的指令，例如 `npm run build` |

### 宣告了 macOS 目標時必填

| 名稱                    | 型別       | 預設值 | 說明                                                                                   |
| ----------------------- | ---------- | ------ | -------------------------------------------------------------------------------------- |
| `sparkle-public-ed-key` | Input      | 空     | Sparkle EdDSA 公鑰（32 位元組 Base64），非機密，建議放在儲存庫 **Variables**           |
| `SPARKLE_PRIVATE_KEY`   | **Secret** | 空     | Sparkle EdDSA 私鑰（32 位元組 seed Base64），放在儲存庫 **Secrets**，僅注入 macOS 任務 |

`targets` 裡沒有 macOS 目標時這兩項留空即可；宣告了 macOS 目標卻缺少任意一項時，版本門禁會報錯並指出缺的是哪一個。

### 選用的程式碼簽章憑證（Secret）

| 名稱                           | 平台    | 說明                                                                   |
| ------------------------------ | ------- | ---------------------------------------------------------------------- |
| `macos-certificate`            | macOS   | p12 憑證的 Base64，作為 `CSC_LINK` 注入 macOS 的打包步驟               |
| `macos-certificate-password`   | macOS   | 憑證密碼（`CSC_KEY_PASSWORD`）                                         |
| `windows-certificate`          | Windows | p12 憑證的 Base64，作為 `WIN_CSC_LINK` 注入 Windows / Linux 的打包步驟 |
| `windows-certificate-password` | Windows | 憑證密碼（`WIN_CSC_KEY_PASSWORD`）                                     |

留空時 macOS 做 ad-hoc 簽章，Windows 不簽章。憑證只注入對應平台的打包步驟，互不可見。

Windows 的更新校驗還取決於發行者：把憑證的發行者寫進 `publish.publisherName`（陣列），它才會進 `app-update.yml`，electron-updater 才會在更新時核對安裝檔的 Authenticode 簽章；不寫就跳過這一步。自簽憑證能做什麼、不能做什麼（過不了 Gatekeeper / SmartScreen）、以及 `win.signtoolOptions.publisherName` 該寫在哪，見[常見問題](./faq.md#自簽憑證能驗證打包簽章嗎)。

### 選用參數

| 輸入                   | 預設值               | 說明                                                                                                                                                                                                                                                                |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint-command`         | `""`                 | 建置前執行的檢查指令（如 `npm run lint`），留空則跳過                                                                                                                                                                                                               |
| `install-command`      | `"npm ci"`           | 安裝相依套件的指令（支援替換為 `pnpm install --frozen-lockfile` 等）                                                                                                                                                                                                |
| `node-version`         | `"22"`               | 傳給 `actions/setup-node` 的 Node.js 版本                                                                                                                                                                                                                           |
| `node-cache`           | `"npm"`              | 傳給 `actions/setup-node` 的相依套件快取類型。從應用程式目錄向上尋找對應的鎖定檔，留空或找不到鎖定檔時跳過相依套件快取                                                                                                                                              |
| `working-directory`    | `"."`                | 應用程式所在目錄，Monorepo 專案使用                                                                                                                                                                                                                                 |
| `output-directory`     | `"dist"`             | `electron-builder` 的輸出目錄                                                                                                                                                                                                                                       |
| `artifact-name-prefix` | `""`                 | 為工作流程成品加上前綴。同一次執行多次呼叫發布工作流程時，每次使用不同前綴，例如 `win-only-`。留空時使用預設成品名稱                                                                                                                                                |
| `head-branch`          | `""`                 | 只允許來自該分支的已合併 PR 觸發發布，留空則不限制來源分支                                                                                                                                                                                                          |
| `kit-config`           | `""`                 | 另一份 release-kit 設定檔的路徑（相對 `working-directory`），對應環境變數 `ERK_KIT_CONFIG`；留空用專案自己的設定                                                                                                                                                    |
| `smoke-command`        | `""`                 | 選用的安裝包冒煙指令：工作流程把每個 Windows / Linux 安裝包下載到對應架構的機器上，帶著環境變數 `ERK_INSTALLER_PATH`（安裝包路徑）與 `ERK_EXPECT_ARCH`（期望的程序架構）執行它，例如 `node scripts/smoke.mjs`。留空則跳過；設定後正式發布會等冒煙通過才公開 Release |
| `macos-arm64-runner`   | `"macos-15"`         | macOS arm64 建置 runner                                                                                                                                                                                                                                             |
| `macos-x64-runner`     | `"macos-15-intel"`   | macOS x64 建置 runner；`targets` 未包含 `mac-x64` 時不建置；宣告了而此處留空，版本門禁會報錯                                                                                                                                                                        |
| `windows-runner`       | `"windows-2025"`     | Windows x64 建置 runner                                                                                                                                                                                                                                             |
| `windows-arm64-runner` | `"windows-11-arm"`   | Windows arm64 建置 runner；`targets` 未包含 `win-arm64` 時不建置；宣告了而此處留空，版本門禁會報錯                                                                                                                                                                  |
| `linux-x64-runner`     | `"ubuntu-24.04"`     | Linux x64 建置 runner；`targets` 未包含 `linux-x64` 時不建置；宣告了而此處留空，版本門禁會報錯                                                                                                                                                                      |
| `linux-arm64-runner`   | `"ubuntu-24.04-arm"` | Linux arm64 建置 runner；`targets` 未包含 `linux-arm64` 時不建置；宣告了而此處留空，版本門禁會報錯                                                                                                                                                                  |
| `dry-run`              | `false`              | 只執行版本門禁、各目標建置與產物驗證，不建立 tag 和 GitHub Release                                                                                                                                                                                                  |

> **指令的執行環境**：`install-command`、`lint-command`、`build-command` 都在 `bash` 中執行（Windows runner 上是 Git Bash），跨平台只需寫一種語法，也可以用 `VAR=value command` 給單條指令傳環境變數。

> **觸發保護機制**：正式發布僅認**本儲存庫內部發起並已合併的 PR**（拒絕 Fork PR 觸發發布）；`head-branch` 留空時不限制來源分支名稱。
