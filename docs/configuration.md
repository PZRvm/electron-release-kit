# 配置指南

[简体中文](./configuration.md) · [繁體中文](./zh-TW/configuration.md) · [English](./en/configuration.md)

[返回 README](../README.zh-CN.md) · [API 与命令行](./api.md) · [工作原理](./how-it-works.md) · [常见问题](./faq.md)

**零配置即可起步**：在绝大多数项目中，你完全不需要创建任何配置文件，直接按默认约定即可发版。  
需要自定义行为时，在**应用根目录**（即工作流输入 `working-directory` 指向的目录）放置配置文件即可，会按以下顺序自动查找：

1. `release-kit.config.mjs`
2. `release-kit.config.cjs`
3. `release-kit.config.json`

本地试用或演练时，也可以通过环境变量 `ERK_KIT_CONFIG` 指定另一份配置文件路径（会覆盖上述自动查找）；工作流里对应的输入是 `kit-config`。

这份指南里说的 electron-builder 配置（`electron-builder.yml`、`package.json` 的 `build` 字段等）同理：`erk build --config <文件>` 指定的配置，后续的 `erk mac-artifacts` / `erk artifact-list` 可以用同样的 `--config` 参数或环境变量 `ERK_BUILDER_CONFIG` 沿用；不指定时按 electron-builder 自己的顺序查找（先看 `package.json` 的 `build` 字段，再找 `electron-builder.yml` 等文件）。

**同一个检出里并发构建（需要 1.4.0 或更高版本）**：`erk build --build-id <标识>` 让这次构建的产物进入输出目录下的独占子目录（例如 `dist/build-1/`），并行的两次构建（比如一个打 macOS、一个打 Windows）互不覆盖；后续的 `erk mac-artifacts` / `erk artifact-list` 用同样的 `--build-id` 找到这一次的产物。标识只能用字母、数字、`-`、`_`、`.`（字母或数字开头，64 字符以内），不能是 Windows 保留设备名（con、prn、aux、nul、com1–9、lpt1–9），也不能以点号结尾。不给 `--build-id` 时行为与以前完全一样。 在不区分大小写的文件系统上，仅大小写不同的构建标识指向同一目录。

**支持的配置格式（需要 1.4.0 或更高版本）**：kit 直接复用项目里 electron-builder 自己的配置加载器，`extends` 继承、JSON5、TOML、TypeScript 配置与工厂函数都支持，kit 读到的有效配置与实际打包用的完全相同。注意两点：`.toml` 需要 `toml` 包，electron-builder 26.x 没有自带（装到自己项目里）；合并后的配置包含函数值（比如 `extends` 的 JS 父配置里的钩子函数）且配置文件不是 JS 模块时，kit 生成的发布配置无法保留它，会明确报错——把钩子写成模块路径字符串即可。项目没装 electron-builder 时（比如还没有 `npm install`），kit 退回内置加载器，只支持 yml/yaml/json/js/cjs/mjs，遇到 `extends` 与新格式会明确报错。

## 目录

- [完整配置结构](#完整配置结构)
- [依赖版本支持矩阵](#依赖版本支持矩阵)
- [配置项详解](#配置项详解)
- [常见场景配置配方](#常见场景配置配方)
- [工作流输入与机密](#工作流输入与机密)

---

## 完整配置结构

所有字段都可以省略，未填写的字段自动使用以下默认值（未知字段或类型不匹配会直接报错，避免拼写错误被静默忽略）：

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

## 依赖版本支持矩阵

kit 在 `erk build` 开始时检查依赖的大版本，超出已验证范围时给出提醒（不阻断）。

| 依赖                       | 支持范围                       | 已验证版本                                 | 说明                                                                           |
| -------------------------- | ------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------ |
| Node.js（构建机）          | ≥ 20                           | 22（CI）、26                               | 版本门禁等命令只依赖 Node 内置模块，可在 `npm ci` 之前运行                     |
| electron-builder           | 26.x                           | 26.18.0                                    | 其它大版本的打包配置、更新清单格式可能与约定不一致                             |
| Electron                   | 33 – 45                        | 33、45（原生桥加载冒烟）；45.3.0（全流程） | 原生桥用钉死的 headers 编译，与 Electron 版本解耦                              |
| electron-updater（应用内） | ≥ 6.6.4（发布 `win-arm64` 时） | 6.6.4                                      | 更早的版本在 ARM 设备上会装成 x64 安装包，`erk build --win --arm64` 会直接报错 |
| Sparkle                    | 2.10.1（钉死）                 | 2.10.1                                     | 版本与 SHA-256 记录在 `sdk/sparkle.json`                                       |

## 配置项详解

### `targets` · 发布目标

| 字段      | 默认值                                | 说明                                                                                                                                                                                          |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `targets` | `["mac-arm64", "mac-x64", "win-x64"]` | 本次发布要构建的目标，六个里任选，顺序不影响结果。可以只发 macOS、只发 Windows，或只发其中某个架构；唯一的要求是不能为空。Windows arm64 与 Linux 默认不构建，需要在这里声明（见配方 6、7、8） |

### `releaseNotes` · 发布说明

| 字段        | 默认值                                      | 说明                                                                                 |
| ----------- | ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `file`      | `changelogs/**/release-notes-v<version>.md` | 更新说明文件路径模板，必须包含 `<version>` 占位符                                    |
| `strict`    | `true`                                      | `true` 时缺失文件会在版本门禁直接阻断；`false` 时退回为带 Release 页面链接的默认说明 |
| `maxLength` | `12000`                                     | 发布说明最大字符数（正数），防止过长正文截断或超限                                   |

可以用 `npx erk prepare-release` 按同一模板复用或生成说明。若想省略手写说明，将应用的 `releaseNotes.strict` 设置为 `false`，向导中选择跳过即可。

#### 多语言发布说明

把英文放在默认文件里，另备简繁中文。GitHub 在英文正文上方按配置顺序列出语言链接，页脚用英文。每个链接打开该版本标签下的 Markdown 文件（例如 `/blob/v1.2.3/changelogs/2026-12/zh-CN/release-notes-v1.2.3.md`）。用语言自名作 label。汇总前须将译文提交到发布提交，文件缺失或内容不同会阻止汇总。可用 release.bodyFooter 自定义页脚。`release.displayName` 只改 GitHub 标题和正文里的产品名。省略 `releaseNotes.translations` 时沿用单语行为。

每个语言代码必须唯一。prepare-release 只生成默认文件，译文需自行准备。每种语言按版本独立校验唯一性和长度，模板不要重叠。需要 strict 为 true。汇总时没有签名私钥，因此不支持与 sparkle.signedFeed 同时启用，不能为了翻译关闭已有的签名要求。

collect 保留原有清单和默认日志，另生成 release-notes-v1.2.3.zh-CN.md 和 appcast-arm64.zh-CN.xml 等附件。Windows latest.yml 新增 localizedReleaseNotes，键为语言代码。客户端自行选择译文或对应架构的清单，缺失时回退默认语言。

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

### `releaseInputs` · 触发版本更新的输入范围

| 字段     | 默认值                                            | 说明                                                                                                                                                                                                      |
| -------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paths`  | `[]`                                              | 打包输入路径白名单，相对仓库根目录；留空表示除 `ignore` 外的仓库全部文件。变更检测覆盖整个仓库（Monorepo 里共享包、根 lockfile 变了也要重新发布），只想把检测限定到某个应用自己的输入时在这里列出它的路径 |
| `ignore` | `["**/*.md", "docs/**", ".github/**", "LICENSE"]` | 仅这些路径发生变更且版本 tag 已存在时，视为纯文档改动，跳过构建与发版                                                                                                                                     |

### `artifacts` · 安装包命名与版本策略

| 字段                   | 默认值  | 说明                                                                                                             |
| ---------------------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| `baseName`             | `""`    | 安装包文件名前缀（仅允许字母、数字、`-`、`_`、`.`）。当 `package.json` 的 `name` 带 `@scope/` 或含特殊字符时必填 |
| `allowVersionOverride` | `false` | 允许实际打包版本号与 `package.json` 不一致（例如用 `extraMetadata.version` 生成测试包），**仅用于本地试用构建**  |

### `hooks` 与 `release`

| 字段                                      | 默认值  | 说明                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hooks.afterPack`                         | `""`    | 仅在直接运行 `electron-builder` 时用于串接项目原有的 `afterPack` 钩子；使用 `erk build` 时自动串接，无需填写。与 electron-builder 原有的钩子同时配置时，本项先执行                                                                                                                                                    |
| `release.bodyFooter`                      | `""`    | 自定义 GitHub Release 正文页脚，支持 `<version>`、`<commit>`、`<repository>` 占位符                                                                                                                                                                                                                                   |
| `release.allowRaisedMinimumSystemVersion` | `false` | 确认提高 macOS 的最低系统版本。比上一版高时被拒绝；放行后 kit 把上一版 appcast 里的全部条目带进这次发布，旧系统上的客户端挑到的就是它装得上的那一条（Sparkle 在兼容条目里挑最高的），不会被推一个装不上的版本；之后再提高也照样成立。与 `sparkle.signedFeed` 不能同时使用（插入条目需要重签更新源，汇总步骤没有私钥） |
| `release.allowDroppedTargets`             | `false` | 确认停发某个架构。上一版发布过、这次不再发布的目标会被拒绝；放行后 kit 把上一版该架构的更新源（macOS 的 appcast 与更新 ZIP）或安装包与清单条目（Windows / Linux）按摘要核对后原样带进这次 Release，老客户端照旧读到自己的更新源，不会再拿到 404；停发之后的每一次发布都会继续带着，这个开关要保持打开                 |

### `sparkle` · macOS Sparkle 与原生桥

| 字段                    | 默认值   | 说明                                                                                                                                                                                                                                                                                  |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bridge`                | `""`     | 自定义 Objective-C 原生桥源码路径（`.m`，相对于应用目录）；留空则使用 kit 内置的最小桥                                                                                                                                                                                                |
| `deploymentTarget`      | `"13.0"` | macOS 最低支持版本（形如 `13.0`）。实际取三个值的最高者——应用自带的最低系统版本（Electron 决定）、这个配置、kit 的下限（13.0）——同一个值写入编译参数、`Info.plist` 与 appcast                                                                                                         |
| `patchExecutableUUID`   | `true`   | 基于 `appId` 派生稳定的 `LC_UUID`，避免 ad-hoc 签名在版本升级后丢失 macOS 本地网络等权限                                                                                                                                                                                              |
| `localizedDisplayNames` | `{}`     | 写入应用 `*.lproj/InfoPlist.strings` 的本地化名称，例：`{ "zh_CN": "示例应用", "en": "Example App" }`                                                                                                                                                                                 |
| `infoPlist`             | `{}`     | 追加或覆盖 `Info.plist` 中的键（值支持字符串/布尔/数字）；`SUPublicEDKey`、`SUFeedURL`、`LSMinimumSystemVersion` 为保留键，不能覆盖；`SURequireSignedFeed` 由 `signedFeed` 托管，不能手动设置；`signedFeed` 打开时 `SUVerifyUpdateBeforeExtraction` 也不能设为 `false`                |
| `headers`               | `"kit"`  | 编译原生桥使用的 Electron headers 来源，详见[Electron headers 策略](./how-it-works.md#electron-headers-策略)                                                                                                                                                                          |
| `loadSmoke`             | `"warn"` | 打包后用成品 `.app` 加载 `bridge.node` 的冒烟策略：`warn` \| `required` \| `off`                                                                                                                                                                                                      |
| `allowInsecureFeed`     | `false`  | 允许构建期通过 `SPARKLE_FEED_URL` 指定非 HTTPS（如 `http://127.0.0.1`）更新源，仅用于[本地联调更新](./faq.md#本地联调更新完整指南)                                                                                                                                                    |
| `signedFeed`            | `false`  | 让 kit 签发 appcast 与发布说明，并把 `SURequireSignedFeed` 与 `SUVerifyUpdateBeforeExtraction` 写进应用（Sparkle 要求成对启用，缺了后者更新器起不来）：应用只认有 kit 签名的更新源，被篡改的更新源会被拒绝。默认关闭；需要 macOS 收尾步骤能取到 Sparkle 私钥（`SPARKLE_PRIVATE_KEY`） |

### `sparkleOnly` · 只借用 Sparkle 能力

| 字段          | 默认值  | 说明                                                                                                                                                                                  |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparkleOnly` | `false` | 项目已经有自己的发布流程和更新服务器时打开。kit 只做一件事：在 afterPack 里把 Sparkle 嵌进 macOS 应用；其他平台上什么都不做，也不写发布说明和构建清单。见「常见场景配置配方」第 11 条 |

---

## 常见场景配置配方

### 1. 包名带作用域（如 `@acme/desktop`）

npm scoped 包名不能直接作为安装包文件名，通过 `artifacts.baseName` 指定前缀即可：

```json
{
  "artifacts": {
    "baseName": "acme-desktop"
  }
}
```

### 2. Monorepo 项目

将 `release-kit.config.json` 放在应用子目录（如 `apps/desktop/release-kit.config.json`），并在 `.github/workflows/release.yml` 传入 `working-directory`：

```yaml
with:
  working-directory: 'apps/desktop'
  build-command: 'npm run build'
  sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
```

### 3. 直接运行 `electron-builder` 时串接原有 `afterPack`

平时推荐用 `npx erk build` 打包，它会自动串联你原有配置里的 `afterPack` 钩子。  
如果本地仍需直接执行 `electron-builder`，按如下方式配置：

1. 在 `electron-builder` 配置中设置 `afterPack: electron-release-kit/after-pack`
2. 在 `release-kit.config.json` 中填写你原本的钩子路径：

```json
{
  "hooks": {
    "afterPack": "./scripts/my-after-pack.cjs"
  }
}
```

kit 会先执行你自己的钩子，再嵌入 `Sparkle.framework` 并生成构建清单。

### 4. 使用项目自己的原生桥

kit 内置桥有三档更新界面，由 `initSparkle({ ui })` 选择：`'standard'`（默认）使用官方 `SPUStandardUserDriver` 标准更新窗口；`'custom'`（1.9.0 起）不弹任何原生窗口，由应用自己画更新界面——发现更新与“可以安装”两次询问等应用调用 `acceptUpdate()` / `cancelUpdate()`，下载与解压进度以事件给出；`'none'` 无界面，供脚本化演练。**想在安装前放行、取消或暂缓，用 `ui: 'custom'` 就够了**，不用自己写桥，见 [API 参考](./api.md#sparkleoptions)。

只有需要更深的原生定制时（例如 Sparkle 的标准窗口和事件都满足不了的交互），才实现 `SPUUserDriver` 并在 `sparkle.bridge` 指定源码路径（相对于应用目录的 `.m` 文件）：

```json
{
  "sparkle": {
    "bridge": "./native/custom-sparkle-bridge.m"
  }
}
```

使用自定义桥时，kit 依然负责下载并校验 Sparkle SDK 与 headers、编译（链接 `Cocoa` 与 `Sparkle` 框架）、嵌入 `Sparkle.framework`、写入 `Info.plist` 和签名。桥产物会被放置到 `Contents/Resources/sparkle/bridge.node`，打包后的加载冒烟只验证它能否被成品 Electron 正常加载，不限制导出符号。

### 5. 本地试用构建（演练从旧版升级到新版）

需要临时构造旧版/新版两个安装包并指向本地 HTTP 更新源时，可单独新建一份 `release-kit.trial.json`（勿提交到正式发布配置中）：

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

打包时通过环境变量指向这份配置。`SPARKLE_FEED_URL` 改应用读取的更新源；`SPARKLE_DOWNLOAD_URL` 让 appcast 里的附件地址（更新包与发布说明）也指向本地服务——只改前者的话，应用会从本地拿到 appcast、却按里面的地址去 GitHub 下载一个并不存在的版本：

```bash
ERK_KIT_CONFIG=./release-kit.trial.json \
SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml" \
SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787" \
npx erk build --mac --arm64
```

打开 `allowVersionOverride` 后，构建清单、appcast 与发布说明都会以应用实际写入的版本号（如 `extraMetadata.version`）为准。

### 6. 暂不支持 Intel Mac：只发 Apple Silicon 与 Windows

去掉 `mac-x64` 后，工作流不再启动 Intel 构建任务，`collect` 与 `publish` 也只按声明的目标校验。产物目录里如果出现未声明目标的构建，会直接报错而不是被悄悄发布。

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

### 7. 增加 Windows arm64 与 Linux

在 `targets` 里声明需要构建的目标（以下新增目标需要 1.3.0 或更高版本）。如果启用了 `release.allowDroppedTargets`，Release 仍可携带停发目标上一次发布的更新附件：

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

- **Linux 只发布 AppImage**：它是 `electron-updater` 在 Linux 上能自动更新、又不依赖具体发行版的格式。`electron-builder` 配置里的其它 Linux 目标会被忽略，构建 Linux 目标时有提示；只打 macOS 或 Windows 时，不为这些 Linux 配置提示。
- **更新清单**：Windows 的两个安装包共用一份 `latest.yml`（`x64` 排在前面），`electron-updater` 按设备架构选择安装包，应用里的版本需要是 6.6.4 或更高（更早的版本在 ARM 设备上会装成 x64，`erk build --win --arm64` 会直接报错）；Linux 的每个架构各有一份（`latest-linux.yml`、`latest-linux-arm64.yml`）。
- **建议 Linux 使用静态运行时**：在 `electron-builder` 配置里加 `toolsets: { appimage: "1.0.3" }`，打出的 AppImage 不依赖 FUSE2，在 Ubuntu 24.04+、Fedora、Arch 上可以直接启动。
- **自动更新**：Windows 与 Linux 都由应用里的 `electron-updater` 完成，kit 只负责产出安装包与清单；`initSparkle()` 在这两个平台照旧返回不可用。
- **运行环境**：三个新目标默认使用 GitHub 托管的 `windows-11-arm`、`ubuntu-24.04`、`ubuntu-24.04-arm`，公开仓库免费；私有仓库按对应费率计入套餐时长。

### 8. 只发 Windows，或只发 macOS

`targets` 不要求一定有 macOS 或 Windows，只写一个平台也可以（需要 1.4.0 或更高版本）。只发 Windows 时没有 macOS 目标，工作流不需要任何 Sparkle 密钥：`sparkle-public-ed-key` 与 `SPARKLE_PRIVATE_KEY` 留空即可。声明了 macOS 目标却没有提供密钥时，版本门禁会直接报错，不会占用 macOS 构建机。

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

- **发布说明照常是发布附件**：它由 afterPack 钩子在每个平台的输出目录里写出，不依赖 macOS 收尾步骤；各平台的内容必须逐字一致。
- **没有 macOS 时**：Release 里没有 `.dmg`、`.zip` 与 `appcast-*.xml`，`initSparkle()` 在 Windows / Linux 上照旧返回不可用。
- **停发某个架构前请确认**：已经装了该架构旧版本的用户将收不到后续更新。

### 9. 更新源与私有仓库

kit 从两个方向保证「应用里的更新源 = 实际发布位置」：

- **成品校验（需要 1.4.0 或更高版本）**：每个 Windows / Linux 构建任务在 `erk artifact-list` 时读取 `win-unpacked` / `linux-unpacked` 下 `resources/app-update.yml`（electron-builder 把 `publish` 的第一个 provider 写在那里，应用以后就去那里查更新），与发布计划的仓库比对；不一致或文件缺失都会让构建失败，不会悄悄放过。
- **私有仓库明确拒绝（需要 1.4.0 或更高版本）**：`erk collect` 会查询仓库可见性（只需读权限）。私有仓库无法提供自动更新：Sparkle 与 electron-updater 的更新源都是公开下载地址（`…/releases/latest/download/<文件>`），对私有仓库返回 404，已安装的客户端收不到任何更新；把访问令牌写进更新源配置又会随安装包分发，kit 不会这样做。演练模式同样拒绝。

### 10. 给 macOS 安装包加构建号

Sparkle 判断「有没有新版本」，比较的是应用里的 `CFBundleVersion`（appcast 里的 `sparkle:version`）；显示给用户的是发布版本（`sparkle:shortVersionString`）。不带构建号时两者都是 `package.json` 的版本号（如 `1.2.3`），不需要任何配置，kit 的行为与以前完全一样。想让每次构建的 `CFBundleVersion` 都不同（例如与 CI 的构建次数对齐），用 electron-builder 自己的配置（需要 1.4.0 或更高版本）：

```yaml
# electron-builder.yml
buildNumber: '7' # CFBundleVersion 是「版本号.构建号」：1.2.3.7
# 也可以完全自己指定，原样写进 CFBundleVersion：
# buildVersion: "20261207"
# mac:
#   bundleVersion: "20261207" # 只影响 macOS，优先于上面两项
```

- **来源与优先级和 electron-builder 一致**：`mac.bundleVersion` → `buildVersion` → `buildNumber`（配置里的，或构建机环境变量 `BUILD_NUMBER`、`TRAVIS_BUILD_NUMBER`、`APPVEYOR_BUILD_NUMBER`、`CIRCLE_BUILD_NUM`、`BUILD_BUILDNUMBER`、`CI_PIPELINE_IID` 中第一个非空的）。GitHub Actions 不设置这些变量；想用运行序号，在 `build-command` 里写 `echo "BUILD_NUMBER=$GITHUB_RUN_NUMBER" >> "$GITHUB_ENV"`，后面的打包步骤就能读到。多个 macOS 架构的构建号建议取自配置或整个运行共有的值，各架构才一致。
- **格式受控**：构建版本只能由以点分隔的非负整数组成，每个分量不带前导零、不超过 `9223372036854775807`（Sparkle 用 64 位整数逐段比较）。例如 `7`、`1.2.3.7`、`20261207`；`1.2.3-rc.7`、`01` 这类值在 `erk build` 打包之前就被拒绝，写在命令行上的（如 `-c.buildNumber=…`）在 afterPack 钩子里、编译原生桥之前拒绝。Apple 对 `CFBundleVersion` 的约定是一至三个以点分隔的整数；`buildNumber` 的写法是四个分量（electron-builder 的默认行为，kit 的真实升级测试覆盖的就是它），要严格符合约定就用 `buildVersion` 或 `mac.bundleVersion`。
- **kit 怎么用它**：构建清单里分开记录发布版本（`version`）与应用实际的 `CFBundleVersion`（`buildVersion`）。appcast 的 `sparkle:version` 用后者，`sparkle:shortVersionString` 与标题用前者；归档校验核对更新 ZIP 里的应用确实写着清单记的构建版本；发布计划（`erk collect --plan`）在 `buildVersions` 里按架构记下它，发布时再与附件里的 appcast 核对一次。
- **不许回退**：`erk collect` 把这次的构建版本与上一个公开版本 appcast 里的 `sparkle:version` 逐个架构比较，不高于上一版就拒绝，**没有放行开关**——Sparkle 只在它更大时才提示更新，回退的版本对上一版的用户等于不存在。常见原因：纯计数的 `buildVersion` 比上一版小或相等（例如配置写过一次忘了改）、构建机的计数被重置、上一版带构建号而这一版去掉了。接在版本号后面的写法（`buildNumber`）不会出现这个问题。

### 11. 项目已有发布流程和更新服务器：只借用 Sparkle

有的项目不走 kit 的发布流程：CI 自己打包、自己发布，更新包放在自己的服务器上（对象存储、CDN 或自建站点），只是想借 kit 的 Sparkle 解决 macOS 不买 Apple 证书也能应用内更新的问题。这时不用改 `publish`，也不用补发布说明文件：

1. 在 `electron-builder` 配置里设置 `afterPack: electron-release-kit/after-pack`（与配方 3 相同）。
2. 在 `release-kit.config.json` 里打开 `sparkleOnly`，原来串接的钩子照旧写在 `hooks.afterPack`：

   ```json
   {
     "sparkleOnly": true,
     "hooks": { "afterPack": "./scripts/my-after-pack.cjs" }
   }
   ```

3. 打包时给出公钥和两个地址：`SPARKLE_PUBLIC_ED_KEY`、`SPARKLE_FEED_URL`（应用读取的更新清单，可用 `<arch>` 占位符）和 `SPARKLE_DOWNLOAD_URL`（更新包所在目录的根地址）。

打开之后：

- **其他平台什么都不做**：Windows、Linux 的输出目录里不会多出 kit 的文件，只执行你自己串接的钩子。
- **macOS 只嵌入 Sparkle**：不写发布说明，也不写构建清单，输出目录里只有 electron-builder 自己的产物。
- **不要求 GitHub**：只要更新源和下载基址都给出了，`publish` 可以是任何 provider，也不需要仓库地址；能从 `GITHUB_REPOSITORY` 或 `package.json` 得到仓库时照常带上。两个地址缺一个时，kit 仍按原来的规则要求 GitHub。
- **包名不再受限于文件名**：带作用域的包名（如 `@scope/desktop`）不需要再设 `artifacts.baseName`。
- **打包之后用 `erk appcast` 收尾**：签名与生成 appcast 不用自己写脚本调底层函数，一条命令完成「校验更新包与发布说明 → 签名 → 生成 appcast → 自校验」：

  ```bash
  SPARKLE_PRIVATE_KEY="$SPARKLE_PRIVATE_KEY" \
  npx erk appcast dist/MyApp-1.2.3-mac-arm64.zip \
    --notes changelogs/release-notes-1.2.3.md \
    --base "$SPARKLE_DOWNLOAD_URL" \
    --releases "https://example.com/releases" # 可选：「完整更新说明」链接
  ```

  appcast 里的附件地址用更新包与发布说明的真实文件名（`<基址>/v<版本>/<文件名>`）：产物叫什么名字都行，不用在服务器上另放一份改名的文件；`--notes` 必须给一个本版的 Markdown 说明文件。上传顺序由命令最后列出：先把更新包和发布说明传到 `<基址>/v<版本>/`，最后用新的 `appcast-<arch>.xml` 替换更新源根目录里的旧文件——切换时机仍由你的流程保证。`erk appcast` 不要求 `sparkleOnly`，验证清单见 [API 与命令行](./api.md#erk-appcast)。

- **`erk build` 和发布命令不可用**：`erk build`、`erk mac-artifacts`、`erk artifact-list`、`erk collect`、`erk checksums`、`erk publish` 都假定附件发到 GitHub，这个模式下会直接说明原因；`erk keys generate` 与 `erk appcast` 照常可用。

---

## 工作流输入与机密

调用 `PZRvm/electron-release-kit/.github/workflows/release.yml@<引用>` 时支持以下参数。引用可以是移动的 `v<major>` 标签（如 `@v1`），也可以是发版时打出的不可变版本标签（如 `@v1.7.0`）：`erk init` 默认生成后者（kit 版本号非稳定版时退回 `@v<major>` 并打印提醒），`--workflow-ref` 可显式指定。移动标签会随每次发版指到最新小版本，不可变标签需要升级 kit 后手动更新（迁移办法见 README 第 2 步）。两种引用都支持。打包前，`workflow-check` 确认已安装的 kit 与工作流主版本一致，并确认 CLI 具备工作流声明的能力。

### 必填参数与机密

| 名称            | 类型  | 默认值 | 说明                                     |
| --------------- | ----- | ------ | ---------------------------------------- |
| `build-command` | Input | 必填   | 产出生产构建的命令，例如 `npm run build` |

### 声明了 macOS 目标时必填

| 名称                    | 类型       | 默认值 | 说明                                                                               |
| ----------------------- | ---------- | ------ | ---------------------------------------------------------------------------------- |
| `sparkle-public-ed-key` | Input      | 空     | Sparkle EdDSA 公钥（32 字节 Base64），非机密，建议放在仓库 **Variables**           |
| `SPARKLE_PRIVATE_KEY`   | **Secret** | 空     | Sparkle EdDSA 私钥（32 字节 seed Base64），放在仓库 **Secrets**，仅注入 macOS 任务 |

`targets` 里没有 macOS 目标时这两项留空即可；声明了 macOS 目标却缺少任意一项时，版本门禁会报错并指出缺的是哪一个。

### 可选的代码签名证书（Secret）

| 名称                           | 平台    | 说明                                                                   |
| ------------------------------ | ------- | ---------------------------------------------------------------------- |
| `macos-certificate`            | macOS   | p12 证书的 Base64，作为 `CSC_LINK` 注入 macOS 的打包步骤               |
| `macos-certificate-password`   | macOS   | 证书密码（`CSC_KEY_PASSWORD`）                                         |
| `windows-certificate`          | Windows | p12 证书的 Base64，作为 `WIN_CSC_LINK` 注入 Windows / Linux 的打包步骤 |
| `windows-certificate-password` | Windows | 证书密码（`WIN_CSC_KEY_PASSWORD`）                                     |

留空时 macOS 做 ad-hoc 签名，Windows 不签名。证书只注入对应平台的打包步骤，互不可见。

Windows 的更新校验还取决于发布者：把证书的发布者写进 `publish.publisherName`（数组），它才会进 `app-update.yml`，electron-updater 才会在更新时核对安装包的 Authenticode 签名；不写就跳过这一步。自签证书能做什么、不能做什么（过不了 Gatekeeper / SmartScreen）、以及 `win.signtoolOptions.publisherName` 该写在哪，见[常见问题](./faq.md#自签证书能验证打包签名吗)。

### 可选参数

| 输入                   | 默认值               | 说明                                                                                                                                                                                                                                                              |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint-command`         | `""`                 | 构建前运行的检查命令（如 `npm run lint`），留空则跳过                                                                                                                                                                                                             |
| `install-command`      | `"npm ci"`           | 安装依赖的命令（支持替换为 `pnpm install --frozen-lockfile` 等）                                                                                                                                                                                                  |
| `node-version`         | `"22"`               | 传给 `actions/setup-node` 的 Node.js 版本                                                                                                                                                                                                                         |
| `node-cache`           | `"npm"`              | 传给 `actions/setup-node` 的依赖缓存类型。从应用目录向上查找匹配的锁文件，留空或找不到锁文件时跳过依赖缓存                                                                                                                                                        |
| `working-directory`    | `"."`                | 应用所在目录，Monorepo 项目使用                                                                                                                                                                                                                                   |
| `output-directory`     | `"dist"`             | `electron-builder` 的输出目录                                                                                                                                                                                                                                     |
| `artifact-name-prefix` | `""`                 | 给工作流产物加前缀。同一次运行里多次调用发布工作流时，每次使用不同的前缀，例如 `win-only-`。留空时使用默认产物名                                                                                                                                                  |
| `head-branch`          | `""`                 | 只允许来自该分支的已合并 PR 触发发布，留空则不限制来源分支                                                                                                                                                                                                        |
| `kit-config`           | `""`                 | 另一份 release-kit 配置文件的路径（相对 `working-directory`），对应环境变量 `ERK_KIT_CONFIG`；留空用项目自己的配置                                                                                                                                                |
| `smoke-command`        | `""`                 | 可选的安装包冒烟命令：工作流把每个 Windows / Linux 安装包下载到对应架构的机器上，带着环境变量 `ERK_INSTALLER_PATH`（安装包路径）与 `ERK_EXPECT_ARCH`（期望的进程架构）执行它，例如 `node scripts/smoke.mjs`。留空则跳过；设置后正式发布会等冒烟通过才公开 Release |
| `macos-arm64-runner`   | `"macos-15"`         | macOS arm64 构建 runner                                                                                                                                                                                                                                           |
| `macos-x64-runner`     | `"macos-15-intel"`   | macOS x64 构建 runner；`targets` 未包含 `mac-x64` 时不构建；声明了而此处留空，版本门禁会报错                                                                                                                                                                      |
| `windows-runner`       | `"windows-2025"`     | Windows x64 构建 runner                                                                                                                                                                                                                                           |
| `windows-arm64-runner` | `"windows-11-arm"`   | Windows arm64 构建 runner；`targets` 未包含 `win-arm64` 时不构建；声明了而此处留空，版本门禁会报错                                                                                                                                                                |
| `linux-x64-runner`     | `"ubuntu-24.04"`     | Linux x64 构建 runner；`targets` 未包含 `linux-x64` 时不构建；声明了而此处留空，版本门禁会报错                                                                                                                                                                    |
| `linux-arm64-runner`   | `"ubuntu-24.04-arm"` | Linux arm64 构建 runner；`targets` 未包含 `linux-arm64` 时不构建；声明了而此处留空，版本门禁会报错                                                                                                                                                                |
| `dry-run`              | `false`              | 只执行版本门禁、各目标构建与产物校验，不创建 tag 和 GitHub Release                                                                                                                                                                                                |

> **命令的执行环境**：`install-command`、`lint-command`、`build-command` 都在 `bash` 中执行（Windows runner 上是 Git Bash），跨平台只需写一种语法，也可以用 `VAR=value command` 给单条命令传环境变量。

> **触发保护机制**：正式发布仅认**本仓库内部发起并已合并的 PR**（拒绝 Fork PR 触发发布）；`head-branch` 留空时不限制来源分支名称。
