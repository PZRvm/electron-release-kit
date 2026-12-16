# 代码架构

[返回参与开发](./development.md) · [Git 工作流](./workflow/git-workflow.md) · [工作原理与安全设计](./how-it-works.md)

写给要改这个仓库代码的人：代码放在哪里，目录之间怎么依赖，哪些约束不能破。怎么配置、怎么使用见其它文档。

## 目录

- [一次发布的流程](#一次发布的流程)
- [源码目录](#源码目录)
- [依赖方向](#依赖方向)
- [不能破的约束](#不能破的约束)
- [对外入口](#对外入口)
- [测试](#测试)

---

## 一次发布的流程

`cli.mjs` 是唯一的命令入口，按子命令把参数交给对应的模块。构建命令各有入口，`erk version` 从 `release/version-gate.mjs` 进入，汇总、校验和与发布从 `release/release-commands.mjs` 进入。

| 步骤           | 命令                                                      | 主要代码                                                                                                            | 做什么                                                                                                                                                                          |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 接入（一次性） | `erk init`、`erk keys generate`                           | `cli/tools.mjs`、`macos/keys.mjs`                                                                                   | 生成调用方可复用工作流的入口文件；生成一对 Sparkle EdDSA 密钥                                                                                                                   |
| 能力确认       | `erk workflow-check`                                      | `cli/workflow-check.mjs`                                                                                            | 工作流声明的 `ERK_WORKFLOW_REQUIRES` 都被这版 CLI 认识时，输出 `erk-workflow-capabilities: ok`                                                                                  |
| 1 版本门禁     | `erk version`                                             | `release/version-gate.mjs`                                                                                          | 在 `npm ci` 之前判断这次合并要不要发版、版本号能不能用；标签已存在时读 Release 的状态，决定跳过还是补发                                                                         |
| 2 打包         | `erk build`                                               | `build/build-command.mjs`、`build/release-config.mjs`，读 `config/`、`plan/`                                        | 读 kit 配置和 electron-builder 配置，写出生成的发布配置，只带公钥调用 electron-builder                                                                                          |
| 2 打包钩子     | electron-builder 的 afterPack：`src/hooks/after-pack.cjs` | `build/mac-app.mjs`，用 `macos/`、`update/release-notes.mjs`、`plan/manifest.mjs`                                   | 先执行项目自己的钩子；写出发布说明；macOS 上准备 SDK 与 headers、编译并嵌入原生桥、写 Info.plist、补 ad-hoc 签名；最后写构建清单                                                |
| 2 产物清单     | `erk artifact-list`                                       | `build/artifact-list.mjs`、`update/update-source.mjs`                                                               | 列出这次构建的产物；从 `win-unpacked`、`linux-unpacked` 读出实际写进应用的 `app-update.yml`，与发布计划比对 。macOS 目标的必需产物含 appcast，要在 `erk mac-artifacts` 之后运行 |
| 3 macOS 收尾   | `erk mac-artifacts <arch>`                                | `build/mac-artifacts.mjs`、`build/mac-artifact-validation.mjs`、`update/appcast.mjs`                                | 核对 `.app` 的签名和更新 ZIP 里的应用，冒烟原生桥；私钥经标准输入交给官方 `sign_update` 签发 appcast；DMG 的校验在另一路并行                                                    |
| 3 自托管收尾   | `erk appcast <更新包> --notes <发布说明>`                 | `build/appcast-command.mjs`、`build/mac-artifact-validation.mjs`、`update/appcast.mjs`                              | 不走 GitHub 发布的项目在打包后校验更新包（含验签与代码签名）与发布说明，私钥经标准输入交给官方 `sign_update` 签名并生成 appcast，自校验后列出要上传的文件                       |
| 4 汇总校验     | `erk collect`                                             | `release/release-commands.mjs`、`update/update-assets.mjs`、`release/compatibility.mjs`、`release/release-plan.mjs` | 在临时目录里交叉校验全部附件，合并 Windows 两个架构的 `latest.yml`，与上一个公开版本比较，拒绝私有仓库，写出发布计划                                                            |
| 4 校验和       | `erk checksums`                                           | `release/release-commands.mjs`                                                                                      | 回读发布计划、核对附件，写出 `SHA256SUMS.txt`                                                                                                                                   |
| 5 发布         | `erk publish --plan`                                      | `release/release-commands.mjs`、`release/github-release.mjs`                                                        | 只认发布计划和核对过的附件：建标签、建草稿、上传、远端逐个核对大小与 SHA-256，最后公开                                                                                          |

`erk prepare-release` 由应用维护者在本地运行，交互预览并写入应用版本和发布说明，入口在 `release/prepare-release.mjs`。

启用[多语言发布说明](configuration.md#多语言发布说明)时，`update/release-notes.mjs` 按版本读取每种语言的文件。`release/release-commands.mjs` 汇总时核对译文与发布提交，发布计划记录语言代码、链接文案和仓库路径。`release/github-release.mjs` 生成指向版本标签的链接，`update/update-assets.mjs` 生成并校验各语言的更新文件。

`erk keys check`、`erk headers <版本>`、`erk native-smoke` 是辅助命令，都在 `cli/tools.mjs`，底层用 `macos/`。

应用运行时用到的代码不在发布流程里：`src/main/index.cjs` 是应用主进程里的 Sparkle 包装层，`native/sparkle/bridge.m` 是它加载的原生桥的源码，`src/sparkle/index.mjs` 是给本地试用工具用的底层接口。

---

## 源码目录

```text
src/lib/
├── cli/        命令行：参数解析、多语言文案、辅助命令
├── config/     配置：release-kit.config 与 electron-builder 配置
├── plan/       产物约定：文件名、构建清单、版本号
├── shared/     通用模块：kit 信息、版本号、文件哈希与下载
├── macos/      macOS 支持：Sparkle SDK、Electron headers、原生桥、签名密钥与 plist
├── update/     更新包：appcast、附件校验、更新源、发布说明
├── build/      打包阶段：erk build / mac-artifacts / artifact-list，以及 afterPack 嵌入
└── release/    发布阶段：版本门禁、汇总校验、发布计划、GitHub 发布
```

| 文件                                | 职责                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `cli/cli-args.mjs`                  | 解析 `--name value` 和 `--name=value`                                             |
| `cli/i18n.mjs`                      | 简体、繁体、英文三套 CLI 文案                                                     |
| `cli/tools.mjs`                     | `erk init`、`keys`、`headers`、`native-smoke`                                     |
| `cli/workflow-check.mjs`            | `erk workflow-check` 与工作流能力登记                                             |
| `config/config.mjs`                 | `release-kit.config` 的读取、默认值、校验                                         |
| `config/builder-config.mjs`         | 读消费方的 electron-builder 配置，优先用 electron-builder 自己的加载器            |
| `plan/plan.mjs`                     | 从应用配置推导产物名、仓库与输出目录，从构建清单读取实际版本                      |
| `plan/manifest.mjs`                 | 构建清单的读写：记录成品位置、版本与关键参数                                      |
| `plan/build-version.mjs`            | macOS 构建版本（`CFBundleVersion`）的来源、格式与比较                             |
| `shared/kit.mjs`                    | kit 根目录、包信息、版本与缓存路径                                                |
| `shared/versions.mjs`               | 稳定版本格式与版本号比较                                                          |
| `shared/file-hash.mjs`              | 文件哈希，包括用于大附件的流式计算                                                |
| `shared/download.mjs`               | 下载、断点续传、重试与下载文件的 SHA-256 校验                                     |
| `macos/sparkle-pin.mjs`             | 读取 sdk/sparkle.json 的固定版本与哈希，定义支持的架构                            |
| `macos/sparkle-sdk.mjs`             | 下载并准备 Sparkle SDK                                                            |
| `macos/electron-headers.mjs`        | 解析 Electron headers 的来源并准备头文件                                          |
| `macos/sdk-cache.mjs`               | Sparkle SDK 与 headers 共用的缓存校验和并发解包                                   |
| `macos/native-bridge.mjs`           | 编译原生桥、检查 RunAsNode fuse、执行加载冒烟                                     |
| `macos/keys.mjs`                    | Sparkle EdDSA 密钥的校验与生成                                                    |
| `macos/plist.mjs`                   | 只读的 XML plist 读取器                                                           |
| `update/appcast.mjs`                | appcast 的渲染、签发与校验；更新 ZIP 内元数据的核对                               |
| `update/zip-entries.mjs`            | 只读 ZIP 需要的条目：不整包入内存，只碰 EOCD、中央目录与命中的条目                |
| `update/update-assets.mjs`          | 各平台更新附件的校验与汇总                                                        |
| `update/update-source.mjs`          | 成品里的更新源与发布计划比对；私有仓库拒绝                                        |
| `update/release-notes.mjs`          | 发布说明的查找与读取                                                              |
| `build/build-options.mjs`           | 解析构建参数及并发构建的输出目录标识                                              |
| `build/build-command.mjs`           | erk build 入口，准备构建并启动 electron-builder                                   |
| `build/release-config.mjs`          | 补全并生成发布配置，串接原有 afterPack 钩子                                       |
| `build/toolchain.mjs`               | 工具链版本提醒与 Windows arm64 的更新器版本要求                                   |
| `build/artifact-list.mjs`           | erk artifact-list，核对更新源并列出要上传的产物                                   |
| `build/mac-artifacts.mjs`           | erk mac-artifacts，安排归档校验、原生桥冒烟与 appcast 签发                        |
| `build/appcast-command.mjs`         | erk appcast：自托管发布的签名与 appcast 生成，身份信息读自更新包本身              |
| `build/mac-artifact-validation.mjs` | 核对更新 ZIP 与 DMG 中的应用、代码签名与主程序                                    |
| `build/mac-app.mjs`                 | afterPack 阶段把 Sparkle 和原生桥嵌入 `.app`                                      |
| `build/mac-uuid.mjs`                | 按 appId 和 CPU 类型给主程序派生稳定的 UUID                                       |
| `release/release-commands.mjs`      | `erk collect`、`checksums`、`publish`                                             |
| `release/version-gate.mjs`          | 版本门禁                                                                          |
| `release/compatibility.mjs`         | 与上一个公开版本比较：停发架构、提高最低系统版本                                  |
| `release/carryover.mjs`             | 停发架构 / 提高最低系统版本放行后的过渡：把上一版对应架构的附件带进这次发布并核对 |
| `release/release-plan.mjs`          | 发布计划文件：汇总校验通过后固化要发的附件、大小与 SHA-256，发布任务只认它        |
| `release/github-release.mjs`        | 原子发布 GitHub Release                                                           |

---

## 依赖方向

目录之间只能往下依赖，`test/suites/repo/architecture.test.mjs` 守着这条规则。

- `shared` 只依赖 Node 内置模块，`macos` 可以依赖 `shared`。
- `cli` 和 `config` 可以依赖 `macos`、`shared`。
- `plan` 可以依赖 `config`、`macos`、`shared`。
- `update` 可以依赖 `plan`、`config`、`macos`、`shared`。
- `build` 和 `release` 可以依赖 `update`、`plan`、`config`、`macos`、`shared`，两者互不依赖。
- 同一个目录内可以互相引用。入口（见下一节）不受这条限制。

新增模块时放进职责最贴近的目录。放进去会让依赖绕回去，说明它属于更下层的目录。

---

## 不能破的约束

- **`cli.mjs` 和它引入的模块，在顶层只能用 Node 内置模块。** 版本门禁要在 `npm ci` 之前运行，那时项目还没装依赖。第三方包（`js-yaml`、消费方的 electron-builder）用到时再引入，写法是模块里的 `createRequire(import.meta.url)`。
- **打包只需要 Sparkle 公钥。** 私钥只在 `erk mac-artifacts` 里出现：命令先把它从自己的环境里取走，经标准输入交给官方 `sign_update`，之后启动的子进程都拿不到。工作流也只把私钥注入这一步。
- **哈希、验签、对账不能省。** 发布计划里每个附件的大小和 SHA-256 与磁盘上的文件一致，`erk publish` 才发第一个请求。
- **工作流用到的 CLI 能力登记在两处，必须同步。** `cli/workflow-check.mjs` 的 `WORKFLOW_CAPABILITIES` 和 `.github/workflows/release.yml` 的 `ERK_WORKFLOW_REQUIRES`，由 `test/suites/repo/invariants-workflow.test.mjs` 守着。
- **现有用户的默认行为不悄悄变。** 必须变的写进三语文档。

---

## 对外入口

`package.json` 的 `bin` 和 `exports` 指向的路径是对外接口，整理目录时不能动：

| 入口                                                | 文件                       | 谁在用                                            |
| --------------------------------------------------- | -------------------------- | ------------------------------------------------- |
| `erk`、`electron-release-kit`（`bin`）              | `cli.mjs`                  | 命令行：工作流和 `npx erk`                        |
| `electron-release-kit`、`electron-release-kit/main` | `src/main/index.cjs`       | 应用的主进程，`initSparkle()`                     |
| `electron-release-kit/sparkle`                      | `src/sparkle/index.mjs`    | 本地试用工具要自己下载 SDK、签名、渲染 appcast 时 |
| `electron-release-kit/after-pack`                   | `src/hooks/after-pack.cjs` | electron-builder 配置里的 `afterPack`             |

除了测试，`src/lib` 之外引用它的只有这三处入口和仓库根目录的 `cli.mjs`。npm 包的 `files` 只带 `cli.mjs`、`src/`、`native/`、`sdk/`、`LICENSE` 和 `README.md`，`src/lib` 的目录结构会原样进包。

这些代码按文件自身的位置找路径，移动文件时要跟着改：

- `src/hooks/after-pack.cjs` 用 `../lib/<名字>` 取模块。`test/suites/repo/architecture.test.mjs` 会检查这些模块还在。
- `shared/kit.mjs` 用 `import.meta.url` 定位 kit 根目录和 `package.json`，`macos/sparkle-pin.mjs` 用它定位 `sdk/sparkle.json`。

---

## 测试

`npm test` 递归运行 `test/suites/`，用例放在对应模块的目录里。例如，appcast 的测试放在 `test/suites/update/`。共享辅助函数在 `test/helpers.mjs`，升级脚本等夹具在 `test/fixtures/`。

| 位置                                                               | 内容                                                  |
| ------------------------------------------------------------------ | ----------------------------------------------------- |
| `test/suites/{build,cli,config,macos,plan,release,shared,update}/` | 按源码模块组织的单元、属性和回归测试                  |
| `test/suites/runtime/`                                             | 应用运行时与公开入口测试                              |
| `test/suites/repo/`                                                | 架构约束、三语文档同步、GitHub Actions 与示例工程测试 |
| `test/bench/speed.mjs`                                             | 性能基准，单独运行                                    |

CI 里还有真实演练：`.github/workflows/selftest.yml` 用 `examples/plain` 跑全量、仅 Windows 两份发布演练和各目标的真实升级测试，`selftest-signing.yml` 跑带证书的打包。触发时机分层：发往 `dev` 的 PR 只跑单元测试与静态检查，全流程只在 `dev`→`main` 发版 PR、推送 `main`、手动时走，细节见[参与开发](./development.md)。

测试里不要往 stdout 打印纯文本：`node --test` 的结果走 stdout，文本会打乱结果帧。需要输出时写到 stderr。
