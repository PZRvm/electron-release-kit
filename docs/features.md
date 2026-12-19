# 功能清单

[返回参与开发](./development.md) · [代码架构](./architecture.md) · [Git 工作流](./workflow/git-workflow.md)

记录 electron-release-kit 有哪些功能：做完的勾掉，想做的记进来。这份清单是维护者自己的记录，只维护简体中文这一份，不跟三语文档翻译。

2026-12-08 第一次整理。当时 npm 上最新的是 1.3.0，`dev` 比它多 78 个提交，都还没发版。

## 目录

- [怎么记](#怎么记)
- [命令行](#命令行)
- [配置](#配置)
- [发布工作流](#发布工作流)
- [版本门禁](#版本门禁)
- [打包与钩子](#打包与钩子)
- [macOS 收尾](#macos-收尾)
- [汇总校验](#汇总校验)
- [发布](#发布)
- [应用主进程](#应用主进程)
- [本地联调](#本地联调)
- [测试与自测](#测试与自测)
- [文档与仓库](#文档与仓库)
- [待办](#待办)

---

## 怎么记

- 做完一项就把它勾掉（`[x]`），想做的记成没勾的（`[ ]`）。
- 条目后面括号里是引入它的版本。什么都没写的，1.0.0 就有；写着「未发版」的，代码已经在 `dev` 上，但还没合进 `main`、npm 上也没有。发版时把它换成版本号。
- 同一个功能在不同版本里陆续补强时拆成几条，各标各的版本。
- 这里只列名字和一句话，完整行为以[配置指南](./configuration.md)、[API 与命令行](./api.md)和[工作原理](./how-it-works.md)为准。
- `erk version`、`erk build`、`erk mac-artifacts`、`erk artifact-list`、`erk collect`、`erk checksums`、`erk publish` 不在「命令行」里，分别记在下面它们所属的阶段。

---

## 命令行

`erk` 和 `electron-release-kit` 是两个等价的入口。

- [x] `erk init`：在 `.github/workflows/release.yml` 生成调用可复用工作流的入口文件；`--print` 只预览不写文件，`--branch`、`--head-branch`、`--working-directory`、`--build-command` 可调
- [x] 命令行文案有简体、繁体、英文三套：`erk init` 在交互式终端里先选语言，其它情况用 `--lang` 或 `ERK_LANG` 指定，不指定时按系统区域（1.1.2 起）
- [x] `erk init` 默认生成不可变的版本标签（`@v<版本>`），kit 升级后发布流程不会悄悄跟着变；版本号不是稳定版时退回 `@v<major>` 并提醒，`--workflow-ref` 可以显式指定（1.4.0 起）
- [x] `erk keys generate`：生成一对 Sparkle EdDSA 密钥；`--stdout` 打印到终端，`--out` 把私钥存到项目目录外，目标文件已存在时拒绝，`--force` 才替换
- [x] `erk keys check`：校验 `SPARKLE_PUBLIC_ED_KEY` 与 `SPARKLE_PRIVATE_KEY` 格式正确且配对
- [x] `erk headers <版本>`：下载指定版本的 Electron headers 并打印 SHA-256，供配置 `sparkle.headers.sha256` 参考
- [x] `erk native-smoke`：在指定的 Electron 上编译并加载原生桥；1.1.0 起可以用 `--bridge` 测项目自己的桥
- [x] `erk workflow-check`：核对项目安装的 CLI 与调用它的工作流大版本一致
- [x] `erk workflow-check` 确认工作流声明的 CLI 能力（`ERK_WORKFLOW_REQUIRES`），全部认识才输出 `erk-workflow-capabilities: ok`；项目还装着旧版 CLI 时在打包前停下（1.4.0 起）
- [x] `erk build --build-id`：并发构建各用独占的输出子目录，`erk mac-artifacts` / `erk artifact-list` 用同一标识找到自己的产物（1.4.0 起）
- [x] 拼错的命令以非零码退出并提示用法，不会被脚本当成已经执行（1.4.0 起）
- [x] `ERK_DEBUG`：出错时打印堆栈

---

## 配置

`release-kit.config.json`，所有字段都可以省略。

- [x] 零配置起步：不写配置文件也按默认约定发版
- [x] 配置文件按 `release-kit.config.mjs`、`release-kit.config.cjs`、`release-kit.config.json` 的顺序自动查找
- [x] `ERK_KIT_CONFIG` 指定另一份配置文件，覆盖自动查找（1.1.0 起）
- [x] 未知字段或类型不匹配直接报错，拼写错误不会被悄悄忽略
- [x] `targets`：发布目标可配置，`mac-x64` 可以不发；产物里出现没声明的目标会直接报错（1.2.0 起）
- [x] `win-arm64`、`linux-x64`、`linux-arm64` 三个目标，默认不构建（1.3.0 起）
- [x] 只发 macOS、只发 Windows 或只发 Linux：`targets` 不要求一定同时有 macOS 和 Windows，但不能为空（1.4.0 起）
- [x] [多语言发布说明](configuration.md#多语言发布说明)（1.7.0 起）支持 GitHub 同版本译文链接、Windows 按语言读取正文和 macOS 按语言选择更新源。可用 `release.displayName` 指定 GitHub 上的产品名。
- [x] `releaseNotes`：发布说明的路径模板（必须带 `<version>`）、缺失时是否阻断（`strict`）、最大长度（`maxLength`）
- [x] `releaseInputs`：变更检测的范围（`paths`）与哪些路径算纯文档改动（`ignore`）
- [x] `artifacts.baseName`：包名带 `@scope/` 或有特殊字符时，用它指定安装包文件名前缀
- [x] `artifacts.allowVersionOverride`：允许实际打包的版本号与 `package.json` 不一致，仅用于本地试用（1.1.0 起）
- [x] `hooks.afterPack`：直接运行 `electron-builder` 时，用它串接项目原有的钩子
- [x] `release.bodyFooter`：自定义 Release 正文页脚，支持 `<version>`、`<commit>`、`<repository>` 占位符
- [x] `release.allowRaisedMinimumSystemVersion`、`release.allowDroppedTargets`：确认提高最低系统版本或停发某个架构后放行（1.4.0 起）
- [x] `sparkle.bridge`：使用项目自己的原生桥（1.1.0 起）
- [x] `sparkle.deploymentTarget`：macOS 最低支持版本
- [x] `sparkle.patchExecutableUUID`：按 `appId` 给主程序派生稳定的 `LC_UUID`
- [x] `sparkle.localizedDisplayNames`：写入应用的本地化名称
- [x] `sparkle.infoPlist`：追加或覆盖 `Info.plist` 里的键；`SUPublicEDKey`、`SUFeedURL`、`LSMinimumSystemVersion` 是保留键，不能覆盖
- [x] `sparkle.headers`：Electron headers 的三种来源——kit 钉死、跟随项目的 Electron 版本、手动钉死；任何一种都必须校验 SHA-256
- [x] `sparkle.loadSmoke`：打包后用成品 `.app` 加载原生桥的冒烟策略（`warn`、`required`、`off`）
- [x] `sparkle.allowInsecureFeed`：本地联调时允许非 HTTPS 的更新源
- [x] `sparkle.signedFeed`：kit 签发 appcast 与发布说明，应用带 `SURequireSignedFeed`（与 `SUVerifyUpdateBeforeExtraction` 成对启用），只认有签名的更新源；`infoPlist` 不能手设这两个键（1.4.0 起）
- [x] 复用 electron-builder 自己的配置加载器：`extends`、JSON5、TOML、TypeScript 配置与工厂函数都支持，kit 读到的有效配置与实际打包用的相同（1.4.0 起）

---

## 发布工作流

`.github/workflows/release.yml`，由已合并的 PR 触发。

- [x] 可复用工作流：合并 PR 后自动走完版本门禁、多平台并行打包、校验与签名、原子发布
- [x] 只认本仓库内部发起并已合并的 PR；`head-branch` 可以再限制来源分支
- [x] 常用输入：`build-command`、`sparkle-public-ed-key`、`working-directory`（Monorepo）、`output-directory`、`lint-command`、`install-command`、`node-version`、`node-cache`
- [x] `dry-run`：只做版本门禁、构建和校验，不创建 tag 和 Release
- [x] 每个目标的 runner 都可以换：`macos-arm64-runner`、`macos-x64-runner`、`windows-runner`，以及 1.3.0 起的 `windows-arm64-runner`、`linux-x64-runner`、`linux-arm64-runner`；声明了目标而 runner 留空时，版本门禁报错（1.3.0 起）
- [x] `kit-config`：指定另一份 release-kit 配置文件（1.4.0 起）
- [x] `smoke-command`：把每个 Windows / Linux 安装包下载到对应架构的机器上执行冒烟命令，带着 `ERK_INSTALLER_PATH` 与 `ERK_EXPECT_ARCH`；设置了它，正式发布会等冒烟通过才公开（1.4.0 起）
- [x] 代码签名证书：`macos-certificate`、`macos-certificate-password`、`windows-certificate`、`windows-certificate-password` 四个机密，只注入对应平台的打包步骤，互不可见（1.4.0 起）
- [x] 合并 PR 触发时固定注入 `CSC_FOR_PULL_REQUEST=true`，`electron-builder` 不会跳过签名
- [x] 各步骤的命令统一在 `bash` 里执行（Windows 上是 Git Bash），跨平台只写一种语法；检出前关闭 git autocrlf，按仓库原始行尾打包（1.2.0 起）
- [x] 权限最小化：版本门禁、打包、冒烟、汇总校验只要读权限，只有发布任务持有写权限，演练模式下它根本不运行（1.4.0 起）

---

## 版本门禁

- [x] `erk version` 在 `npm ci` 之前运行，只依赖 Node 内置模块；版本号非法、lockfile 不一致或缺发布说明时，不占构建机就被拦下
- [x] 版本 tag 已存在、这次只改了文档时，跳过构建与发版
- [x] tag 已存在时读 Release 的状态：已经公开就跳过；只有 tag 或还是草稿，就从 tag 所在的提交重新构建并补发（1.4.0 起）
- [x] 声明了 macOS 目标却缺 Sparkle 公钥或私钥时直接报错，并指出缺的是哪一个（1.4.0 起）

---

## 打包与钩子

`erk build` 和它挂进 `electron-builder` 的 afterPack 钩子。

- [x] `erk build`：替代 `electron-builder`，参数原样透传，自动生成发布配置
- [x] 项目原有的 `electron-builder` 配置不用改，本地打包只需把命令换成 `erk build`
- [x] 自动串接项目原有的 `afterPack` 钩子：先执行它，再嵌入 Sparkle
- [x] `electron-release-kit/after-pack`：需要直接运行 `electron-builder` 时用的钩子入口
- [x] macOS 没有证书时默认 ad-hoc 签名（`identity: "-"`）
- [x] macOS 同时产出 `dmg` 与 `zip`，安装包用统一的文件名模板
- [x] 不为 DMG 计算 blockmap，省下打包时间（1.4.0 起）
- [x] 下载钉死的 Sparkle SDK（`sdk/sparkle.json`）与 Electron headers，校验 SHA-256 后缓存复用
- [x] 下载失败重试（1.2.2 起）
- [x] 下载支持断点续传，按错误类型重试，并设总时长预算（1.4.0 起）
- [x] 缓存更稳：损坏的缓存重新下载，并发下载互不破坏，旧的半成品先挪走再删，删不掉只提醒、不中断构建（1.4.0 起）
- [x] 编译原生桥（只用 Node-API v8，与 Electron 版本解耦）并嵌入官方 `Sparkle.framework`
- [x] 写 `Info.plist`：Sparkle 公钥、更新源地址、最低系统版本
- [x] macOS 最低系统版本取应用自带的、`sparkle.deploymentTarget`、kit 下限（13.0）三者最高，同一个值写进编译参数、`Info.plist` 与 appcast（1.4.0 起）
- [x] 写出构建清单：成品位置和关键参数，后面的步骤都以它为准
- [x] 依赖版本提醒：electron-builder、Electron、electron-updater 与已验证范围有差距时提醒，不阻断（1.4.0 起）
- [x] 发布 `win-arm64` 时要求应用里的 `electron-updater` 不低于 6.6.4，否则直接报错；包名里不能带 `arm64`（1.3.0 起）
- [x] electron-builder 配置里 `publish` 的第一项必须是这次发布的 GitHub 仓库，写在里面的 token / password 被拒绝（1.4.0 起）
- [x] 用 electron-builder 的 schema 校验生成的发布配置，放错位置的键会被发现（1.4.0 起）
- [x] `erk build` 指定的 electron-builder 配置（`--config` 或 `ERK_BUILDER_CONFIG`），后面的 `erk mac-artifacts`、`erk artifact-list` 沿用（1.4.0 起）
- [x] 配置告警只针对本次构建的平台：只打 macOS 或 Windows 时，不为 electron-builder 配置里的 Linux 目标和文件名提示（1.6.2 起）
- [x] `erk artifact-list`：列出本平台要上传的产物
- [x] `erk artifact-list` 读出成品里实际写进应用的更新源（`app-update.yml`），与发布计划不一致或缺失时构建失败（1.4.0 起）

---

## macOS 收尾

- [x] `erk mac-artifacts`：核对更新 ZIP 里的应用，`Info.plist` 逐项、主程序架构都与目标一致
- [x] `codesign --verify --deep --strict` 校验代码签名
- [x] 用成品 `.app` 加载原生桥做冒烟
- [x] 调用官方 `sign_update` 给更新包签名（EdDSA），生成 `appcast-<架构>.xml`；私钥只经标准输入传入
- [x] 收尾命令先把私钥从自己的环境里取走再交给 `sign_update`；验签、冒烟、`hdiutil` 这些子进程的环境里都没有它（1.4.0 起）
- [x] 公钥、私钥的格式与配对在校验开始前核对，缺了或不配对时不先跑归档核对、原生桥冒烟和 DMG 校验（1.6.2 起）
- [x] `hdiutil verify` 校验 DMG，挂载后核对里面是同一份应用
- [x] 更新 ZIP 与 DMG 两路校验并行，耗时由较慢的一路决定（1.4.0 起）
- [x] appcast 的发布时间取自构建清单，汇总时逐字核对（1.4.0 起）
- [x] 签名更新源：`sign_update` 给 appcast 与发布说明签名，appcast 末尾嵌 Sparkle 的签名块；校验时逐字重建、验签名块，篡改一个字节都被拒（1.4.0 起）
- [x] 归档校验比对 `CFBundleIdentifier` 与清单里的 `appId`，换包不换签名会被拦下（1.4.0 起）
- [x] macOS 构建号：`CFBundleVersion` 可以带构建号，发布版本与构建版本分开记录（1.4.0 起）

---

## 汇总校验

- [x] `erk collect` 交叉校验全部附件：appcast 的签名与大小，`latest*.yml` 的 SHA-512，各平台发布说明一致，没有多余文件
- [x] 合并 Windows 两个架构的 `latest.yml`，`electron-updater` 按设备架构选安装包（1.3.0 起）
- [x] Linux 每个架构各一份更新清单：`latest-linux.yml`、`latest-linux-arm64.yml`（1.3.0 起）
- [x] 与上一个公开版本比较：停发了架构或提高了 macOS 最低系统版本会被拒绝，确认影响后在配置里放行（1.4.0 起）
- [x] 放行后的过渡：上一版该架构的更新源或安装包与清单条目按摘要核对后带进这次发布，停发之后的每次发布都继续带着；提高最低系统版本时 appcast 保留上一版的全部条目（1.4.0 起）
- [x] 更新 ZIP 按需只读需要的条目，大文件验签挪到子进程：校验的峰值内存不随更新包大小增长（实测 341 MB → 48 MB，1.4.0 起）
- [x] 构建版本回退（不高于上一版）直接拒绝，没有放行开关（1.4.0 起）
- [x] 私有仓库明确拒绝（1.4.0 起）
- [x] 汇总时把构建清单与已验签的更新 ZIP 再核对一遍（1.4.0 起）
- [x] 发布计划（`--plan`）：校验通过后写下每个附件的大小与 SHA-256，发布任务只认它（1.4.0 起）
- [x] `erk checksums`：写出 `SHA256SUMS.txt`；`--plan` 回读发布计划并核对附件（`--plan` 1.4.0 起）
- [x] 只提供已有发布计划时，`erk checksums` 与正式发布共用计划、正文和附件校验（1.6.1 起）

---

## 发布

- [x] `erk publish` 原子发布：先建草稿 Release，上传全部附件，远端逐个核对大小与 SHA-256，最后才公开，用户端不会看到半成品
- [x] 已发布的版本永不覆盖
- [x] 中断后重跑：按 tag 找回草稿，只补传缺的附件（1.4.0 起）
- [x] 后完成的旧版本不会抢走 Latest（1.4.0 起）
- [x] `--plan`：只认发布计划与核对过的附件，不需要项目的配置与依赖；带写权限的发布任务不运行项目代码（1.4.0 起）

---

## 应用主进程

`electron-release-kit/main`。

- [x] `initSparkle()` 与 `createSparkle()`：零运行时依赖，ESM 和 CommonJS 都能用，带 TypeScript 类型定义
- [x] 优雅降级：非 macOS、未打包的开发模式、原生桥加载失败时都不抛错，`available` 为 `false`，`reason` 说明原因
- [x] 标准模式下 `checkForUpdates()` 弹出官方标准更新窗口，下载、验签、替换重启都由 `Sparkle.framework` 完成；`canCheckForUpdates()` 判断能否发起新一次检查
- [x] 标准模式的五个事件：`found`、`not-found`、`downloaded`、`will-install`、`cycle-finished`，用 `on()` 按类型订阅（custom 模式另有三个事件，见下面 1.9.0 那条）
- [x] `dispose()`：解除单个实例的事件接收，不影响已启动的更新器与其他实例；重复调用无副作用（1.4.0 起）
- [x] 无界面模式覆盖说明：OS 授权弹窗不经用户驱动、无法自动应答，升级演练要求应用不阻止退出（见 API 文档）
- [x] 无界面模式 `ui: 'none'`（旧写法 `interactive: false`）：所有询问自动应答「安装」，供 CI 升级测试和脚本化演练（1.4.0 起）
- [x] 自绘更新界面 `ui: 'custom'`：没有任何原生窗口，发现更新与“可以安装”的询问暂存等宿主应答（`acceptUpdate()` / `cancelUpdate()`），下载与解压进度以 `download-progress` / `extraction-progress` 事件外发（1.9.0 起）
- [x] `electron-release-kit/sparkle`：给本地试用工具的底层接口——下载 SDK、给更新包签名、渲染 appcast、校验归档与 appcast（1.1.0 起）

---

## 本地联调

- [x] `SPARKLE_FEED_URL` 让应用读取本地的更新源
- [x] `SPARKLE_DOWNLOAD_URL` 让 appcast 里的附件地址也指向本地服务（1.4.0 起）
- [x] 用 `-c.extraMetadata.version=…` 构造旧版与新版两个安装包，在本机演练「发现更新 → 下载 → 验签 → 重启」（1.1.0 起）
- [x] 示例应用 `examples/plain`：不依赖打包器的最小 Electron 应用，也是 CI 演练的构建对象
- [x] 示例应用的联调开关：启动后自动检查更新（`ERK_EXAMPLE_CHECK`）、事件落盘（`ERK_EXAMPLE_EVENT_LOG`）、收到指定事件后退出（`ERK_EXAMPLE_QUIT_ON`）
- [x] 示例应用的无界面开关 `ERK_EXAMPLE_HEADLESS`（1.4.0 起）
- [x] 示例应用的自绘更新界面开关 `ERK_EXAMPLE_CUSTOM_UI=1|auto`：不弹任何原生窗口，示例自己画带下载进度的更新窗口（1.9.1 起）
- [x] 示例应用在 Windows / Linux 上的 `electron-updater` 入口 `ERK_EXAMPLE_EU_FEED`（1.4.0 起）

---

## 测试与自测

- [x] 用 Node 自带的 test runner 跑单元测试（`npm test`），不引入测试运行时
- [x] Prettier 格式检查与 actionlint 工作流静态检查
- [x] Kit self-test（`selftest.yml`）：单元测试与静态检查、原生桥跨版本冒烟（Electron 33 与 45，arm64 与 x64；1.1.0 起连同自定义桥一起测）、一次性密钥的全流程 `dry-run` 演练
- [x] Kit self-test：Windows / Linux 安装包下载到对应架构的机器上，静默安装或直接启动，以 0 退出才算通过（1.3.0 起）
- [x] Kit self-test：macOS 真实升级，旧版升到新版，含篡改包被拒绝、签名更新源被篡改必须被拒、签名更新源照常升级等反例与正例（1.4.0 起）
- [x] Kit self-test：macOS 真实升级补一条自绘更新界面（`ui: 'custom'`）的正例，核对进度事件按顺序到达、宿主应答后照常重启（1.9.1 起）
- [x] Kit self-test：Windows 升级补停发架构过渡的正例与反证（ARM 设备不被回退装成 x64）；构建产物里逐字节扫描一次性私钥（1.4.0 起）
- [x] Kit self-test：Windows / Linux 真实升级，四个架构，含篡改反例（1.4.0 起）
- [x] 不变量测试与属性测试（fast-check）：历史缺陷的生成式回归及覆盖缺口见[发布流程验证记录](./workflow/release-verification.md)（1.4.0 起）
- [x] 架构测试：`src/lib` 的目录结构与依赖方向，写死的 `src/lib` 路径都指向存在的文件（1.4.0 起）
- [x] 文档同步测试：工作流的每个输入与机密、每个配置项、每个发布目标都在三语文档里有说明（1.4.0 起）
- [x] 签名自测（`selftest-signing.yml`）：用现场生成的自签证书走一遍带证书的打包（1.4.0 起）
- [x] 单平台自测：只发 Windows、不配任何 Sparkle 密钥的发布演练（1.4.0 起）
- [x] Kit self-test 在同一次运行内并行演练六目标发布和仅 Windows 发布，用 `artifact-name-prefix` 区分产物（1.6.1 起）
- [x] 按改动路径取舍（`selftest-paths.yml`）：只改文档、许可证或 Prettier 配置时，跳过构建、发布演练和真实升级（1.4.0 起）
- [x] 自测提速：缓存 Electron 下载目录、演练与单元测试并行、Windows 升级包并行构建（1.4.0 起）
- [x] CI 分层：发往 `dev` 的 PR 只跑单元测试与静态检查（约 1 分钟）；全流程（六目标演练、安装包冒烟、真实升级、签名自测）只在 `dev`→`main` 发版 PR、推送 `main`、手动时走；签名自测每周一定时兜底（1.5.0 起）
- [x] 性能基准脚本 `test/bench/speed.mjs`：给 `erk` 启动、汇总 / 演练 / 发布各阶段、macOS 收尾计时（1.4.0 起）

---

## 文档与仓库

- [x] 三语文档（`docs/`、`docs/en/`、`docs/zh-TW/`）与三份 README：配置指南、主进程 API 与命令行、工作原理、常见问题、参与开发（文档的繁体与英文版 1.1.2 起）
- [x] 架构图、配置截图、流水线实景图与 CLI 演示动图，三种语言各一套（1.1.2 起）
- [x] `docs/architecture.md`：代码放哪里、目录之间怎么依赖、哪些约束不能破（1.4.0 起）
- [x] `docs/workflow/git-workflow.md` 与 `AGENTS.md`：分支与合并的工作流，给自动化代理的说明（1.4.0 起）
- [x] `src/lib` 按功能分目录，目录之间只能往下依赖（1.4.0 起）
- [x] 发布到 npm（`publish-npm.yml`）：推送 tag 后校验 tag 与版本号一致、跑测试、经 OIDC Trusted Publisher 发布；发完把 `v<major>` 标签指向新版本（移动标签是 1.0.1 起）
- [x] 发布到 npm：查询 npm 失败时直接报错，不当作「还没发布」；移动 `v<major>` 标签不以 npm 上有没有这个版本为条件（1.4.0 起）

---

## 待办

### 候选的新功能

下面几条是从文档里写明的限制整理出来的，做不做、先做哪个都还没定。新的想法记在这里。

- [ ] 私有仓库的自动更新：现在 `erk collect` 直接拒绝私有仓库
- [ ] Linux 更新包的来源验证：现在只有更新清单里的校验和这一层（2026-12-08 决定不做：现成的更新器不验签，要做得自己写一套校验）
- [ ] Linux 的其它包格式（deb、rpm、snap、Flatpak）：现在只发 AppImage

### 已完成的重构（1.6.0）

这里记录内部改动，功能版本以各功能条目的标注为准。重构后的目录和依赖关系见[代码架构](./architecture.md)。

- [x] 拆分原 `sparkle-sdk.mjs`：kit 信息、哈希、下载、SDK、Electron headers 与原生桥分别有独立模块
- [x] 拆分原 `flow-build.mjs`：打包、产物列表、macOS 收尾与工作流检查有各自的命令入口，生成配置和归档校验由独立模块负责
- [x] 移除 `flow-build.mjs`，将 `flow-release.mjs` 更名为 `release-commands.mjs`
- [x] 测试在 `test/suites/` 按模块分目录
- [x] 内部 macOS 模块移到 `src/lib/macos/`，`src/sparkle/` 对应公开的 Sparkle API
