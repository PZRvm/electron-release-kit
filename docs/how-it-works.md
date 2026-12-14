# 工作原理与安全设计

[简体中文](./how-it-works.md) · [繁體中文](./zh-TW/how-it-works.md) · [English](./en/how-it-works.md)

[返回 README](../README.zh-CN.md) · [配置指南](./configuration.md) · [API 与命令行](./api.md) · [常见问题](./faq.md)

## 目录

- [全链路架构](#全链路架构)
- [发布流程的 5 个阶段](#发布流程的-5-个阶段)
- [发布产物清单](#发布产物清单)
- [关键工程与安全约定](#关键工程与安全约定)
- [本地打包方式](#本地打包方式)
- [Electron headers 策略](#electron-headers-策略)

---

## 全链路架构

![electron-release-kit 全链路架构](./assets/architecture-overview.png)

---

## 发布流程的 5 个阶段

| 阶段                                    | 执行内容                                                                                                                                                                        | 解决的风险 / 防线                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 版本门禁** (`erk version`)         | 在 `npm ci` **之前**运行，只依赖 Node 内置模块                                                                                                                                  | 版本号非法、lockfile 不一致或缺失发布说明时秒级拦截，不必浪费构建机时间；标签已在别的提交上时读 Release 状态，没公开就补发                |
| **2. 多平台并行打包** (`erk build`)     | `targets` 声明的目标（默认 `macOS arm64`、`macOS x64`、`Windows x64`；Windows arm64 与 Linux AppImage 可选，也可以只发其中一个平台）各自独立构建                                | 合并 PR 触发时固定注入 `CSC_FOR_PULL_REQUEST=true`，防止 `electron-builder` 跳过 ad-hoc 签名；检出前关闭 git autocrlf，按仓库原始行尾打包 |
| **3. macOS 收尾** (`erk mac-artifacts`) | `codesign --verify --deep --strict`、原生桥加载冒烟、官方 `sign_update` 生成 `appcast`、`hdiutil verify`                                                                        | 拦截签名失效、桥在目标 Electron 上无法加载、DMG 镜像损坏                                                                                  |
| **4. 汇总交叉校验** (`erk collect`)     | 校验 `appcast-*.xml` 签名、大小与发布时间（与构建清单一致）、构建清单与已验签的更新包一致、`latest*.yml` SHA-512、各平台发布说明一致、无多余文件；合并 Windows 各架构的更新清单 | 防止缺架构、错签名、更新日志不匹配或打包进意外文件                                                                                        |
| **5. 原子发布** (`erk publish`)         | 创建草稿 Release → 上传全部附件与 `SHA256SUMS.txt` → 远端逐个核对大小与 SHA-256 → 正式公开                                                                                      | **已发布版本永不覆盖**；上传中途失败只留下草稿（通过分页接口按 `tag_name` 定位重试），用户端永不看到半成品                                |

---

## 发布产物清单

每次正式发布会在 GitHub Release 产出以下标准文件集：

![GitHub Release 标准附件清单](./assets/release-assets-preview.png)

| 平台 / 用途              | 文件名格式                                                                                                                                                  | 校验方式                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| macOS 首次安装           | `<baseName>-<version>-mac-arm64.dmg`<br>`<baseName>-<version>-mac-x64.dmg`                                                                                  | `hdiutil verify` 镜像校验 + SHA-256                                            |
| macOS 自动更新           | `<baseName>-<version>-mac-arm64.zip`<br>`<baseName>-<version>-mac-x64.zip`<br>`appcast-arm64.xml` / `appcast-x64.xml`                                       | 归档 `Info.plist` 逐项核对 + 官方 `sign_update` EdDSA 签名与反向验签           |
| Windows 安装与更新       | `<baseName>-<version>-win-x64-setup.exe`<br>`latest.yml`<br>`<baseName>-<version>-win-x64-setup.exe.blockmap`（可选）                                       | `latest.yml` 内版本号、文件名、字节数与 SHA-512 全部核对                       |
| Windows arm64（可选）    | `<baseName>-<version>-win-arm64-setup.exe`<br>`<baseName>-<version>-win-arm64-setup.exe.blockmap`（可选）                                                   | 与 x64 共用 `latest.yml`，`electron-updater` 按设备架构选择安装包              |
| Linux 安装与更新（可选） | `<baseName>-<version>-linux-x86_64.AppImage`<br>`<baseName>-<version>-linux-arm64.AppImage`<br>`latest-linux.yml`（x64）/ `latest-linux-arm64.yml`（arm64） | 清单内版本号、文件名与 SHA-512 全部核对；每个架构一份清单                      |
| 发布说明与校验和         | `release-notes-v<version>.md`<br>`SHA256SUMS.txt`                                                                                                           | 由 afterPack 钩子在每个平台写出，内容逐字一致；远端附件大小与 SHA-256 逐一匹配 |

启用[多语言说明](./configuration.md#多语言发布说明)后，逐个打开 GitHub 语言链接，确认它指向本次版本标签下的译文。Windows 客户端从 `latest.yml` 读取 `localizedReleaseNotes[locale]`，macOS 客户端选择 `appcast-<arch>.<locale>.xml`。应用按当前语言选择，找不到时回退到默认说明或默认更新源。各语言共用同一套安装包。

---

## 关键工程与安全约定

- **权限最小化**：版本门禁、打包、安装包冒烟、汇总校验都只需要读权限；只有最后创建标签与 Release 的发布任务持有写权限，演练模式下它根本不运行。
- **私钥严格隔离**：`SPARKLE_PRIVATE_KEY` 仅注入 macOS 的收尾步骤（`erk mac-artifacts`），Windows / Linux 任务、打包过程与版本门禁均无法读取它——打包只需要写进应用的公钥。收尾命令把私钥从自己的环境里取走后经 `stdin` 传给官方 `sign_update`，之后启动的子进程（验签、冒烟用的 Electron、hdiutil）环境里都没有它。
- **不覆盖已发布版本**：如果目标版本 tag 的 Release 已正式公开，发布流程会拒绝覆盖。如果是因网络抖动留下的草稿 Release，重新运行工作流可通过分页列表接口按 `tag_name` 找回并继续对账完成发布。
- **纯文档改动自动跳过**：当 `package.json` 对应版本 tag 已存在且指向更早的提交时，门禁会检查 git diff；如果只改动了 `**/*.md`、`docs/**`、`.github/**`、`LICENSE`（可在 `releaseInputs` 自定义），则自动跳过构建与发布。
- **不为 DMG 计算 blockmap**：Sparkle 只读 appcast，kit 也不发布 blockmap，所以打包时直接关掉这一步（`dmg.writeUpdateInfo: false`），省下 Intel 构建机上约 70 秒；DMG 文件本身不变。
- **macOS 收尾的两路校验并行**：更新 ZIP 一路（解包后核对签名与主程序、原生桥加载冒烟、签发 appcast）与 DMG 一路（`hdiutil verify`、挂载后核对是同一份应用）互不依赖，同时进行，耗时由较慢的一路决定。DMG 一路只读镜像，它的子进程和其余步骤一样拿不到私钥；两路都通过才算完成。
- **带写权限的任务不运行项目代码**：正式发布由一个只检出 kit 自己、只安装 kit 依赖的任务执行：它读取汇总任务写好的发布计划（含每个附件的大小与 SHA-256），核对附件后发布。安装消费方依赖、运行消费方构建脚本的任务只有读权限。
- **发布配置与实际发布位置一致**：electron-builder 会把 `publish` 的第一个 provider 写进应用内的 `app-update.yml`，应用以后就去那里查更新。kit 因此要求第一个 provider 就是这次发布要用的 GitHub 仓库，并拒绝配置里的 token / password（它们会随配置打进安装包）。这个一致性还有成品层面的校验：每个 Windows / Linux 构建在 `erk artifact-list` 时从 `win-unpacked` / `linux-unpacked` 读出实际写进应用的更新源并与发布计划比对，不一致或缺失直接失败；仓库还必须公开——`erk collect` 查询仓库可见性，私有时明确拒绝，因为公开下载地址对私有仓库返回 404，已安装的客户端将收不到更新。
- **停发架构需要显式确认**：发布前与上一个公开版本比较，少了某个架构或提高了 macOS 的最低系统版本都会被拒绝——那部分老用户将再也收不到更新；确认影响后在配置里放行。
- **构建版本与发布版本分开记录**：macOS 应用的 `CFBundleVersion` 可以带构建号（electron-builder 的 `buildVersion` / `buildNumber` / `mac.bundleVersion`）。Sparkle 按它判断新旧，所以构建清单把它（`buildVersion`）与发布版本（`version`）分开记：appcast 的 `sparkle:version` 用应用实际的 `CFBundleVersion`，`sparkle:shortVersionString` 用发布版本；归档校验核对更新 ZIP 里的应用确实写着这个值，发布计划按架构记下它。构建版本只能是以点分隔的非负整数，并且 `erk collect` 会与上一个公开版本逐个架构比较——回退就拒绝，没有放行开关，因为 Sparkle 只在它更大时才提示更新。不带构建号的项目一切照旧。
- **原有 `afterPack` 钩子自动保留**：kit 的钩子会先执行你项目原有的 `afterPack`，确保原有钩子看到的是原始打包产物，再把发布说明写进输出目录并嵌入 Sparkle。发布说明因此在每个平台都有，只发 Windows / Linux 时同样是发布附件。
- **跨平台 CLI 参数兼容**：工作流统一使用 `--config` 传参，不使用 `-c.` 点属性写法（Windows PowerShell 会剥掉 `-c` 前缀）。
- **尊重项目镜像配置**：kit 不覆盖任何 Electron 下载镜像环境变量，完全遵循项目自身的 `.npmrc`。

---

## 本地打包方式

项目的 `electron-builder.yml` **不需要做任何改造**。本地打包时只需把 `electron-builder` 替换为 `erk build`，其余参数原样保留：

```bash
npx erk build --mac --arm64
npx erk build --win --x64
npx erk build --linux --x64   # 需要在 Linux 上执行，或在 macOS / Windows 上通过 Docker
```

`erk build` 会在临时发布配置中自动补全：

- `afterPack` 钩子（并串接你原有的钩子）
- macOS 无证书时的 ad-hoc 签名（`identity: "-"`）
- `dmg + zip`（macOS）与标准安装包文件名模板

> 如果本地仍想直接运行 `electron-builder` 而不走 `erk build`，请在其配置中添加 `afterPack: electron-release-kit/after-pack`，并在 `release-kit.config.json` 的 `hooks.afterPack` 中填写你原本的钩子路径。

---

## Electron headers 策略

原生桥（`native/sparkle/bridge.m`）仅使用 C 层 **Node-API（N-API v8）**，不接触 V8 或 Node.js 内部符号，而 Node-API 的 ABI 是跨版本稳定的。headers 仅在编译期使用，因此它可以和消费方实际运行的 Electron 版本**解耦**。

`release-kit.config.json` 中的 `sparkle.headers` 支持三种写法：

| 配置值                                           | 含义                                                                                                   | 适用场景                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `"kit"`（默认）                                  | 使用 [`sdk/sparkle.json`](../sdk/sparkle.json) 钉死的 headers 与 SHA-256，与你项目的 Electron 版本解耦 | **绝大多数项目推荐**，省去每次升级 Electron 都要查验 SHA-256 的维护成本 |
| `{ "sha256": "<64位hex>" }`                      | 自动读取 `node_modules/electron` 的版本号，SHA-256 必填                                                | 希望编译期 headers 严格与当前 Electron 版本一致                         |
| `{ "version": "…", "sha256": "…", "url"?: "…" }` | 手动钉死 headers 版本与 SHA-256（可选自定义下载地址）                                                  | 企业内网镜像或严格版本锁定；升级 Electron 后若不匹配会强制人工复核      |

### 三重兼容与安全保障

任何模式都**不允许在没有 SHA-256 校验的情况下下载 headers**，并设有三道兜底验证：

1. **构建清单记录**：打包钩子将编译用的 headers 版本与消费方 Electron 版本写入构建清单并打印。
2. **成品冒烟测试**：打包完成后直接让成品 `.app` 加载 `bridge.node`（`sparkle.loadSmoke`，默认 `warn`），确认桥能在你的真实 Electron 上跑通。
3. **CI 跨版本回归**：kit 自身的 CI 会在每次包含代码改动的提交时使用同一份钉死 headers，在 **Electron 33 与 Electron 45（arm64 + x64）** 上各执行一次加载冒烟测试。

如需查询某个 Electron 版本的 headers SHA-256，可运行以下命令（写入配置前建议再与 Electron 官方的 `SHASUMS256.txt` 核对）：

```bash
npx electron-release-kit headers 33.4.11
```
