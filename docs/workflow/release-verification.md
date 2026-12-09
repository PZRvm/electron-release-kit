# 发布流程验证记录

基线为 `origin/dev` 的 `7012407`。本文记录这次改动的测量、Git 历史中的缺陷覆盖，以及已经定位到代码或外部前提的不变量。

## 运行速度

Apple Silicon、Node.js 26.13.1、热缓存。发布阶段使用同一份 macOS arm64 的已签名 ZIP 与 DMG，以及四份 98 MiB 的模拟 Windows／Linux 安装包，共 619 MiB。每阶段先预热，再取 5 次运行的中位数。发布基准生成校验和并校验本地文件，GitHub 请求与上传由假实现替代。

| 操作                                               |       基线 |     改动后 |  加速 |
| -------------------------------------------------- | ---------: | ---------: | ----: |
| `erk mac-artifacts`（打包完成后）                  | 3,991.6 ms | 4,003.2 ms | 约 1× |
| `erk collect`（带发布计划）                        | 1,540.3 ms |   910.6 ms | 1.69× |
| `erk checksums`（回读计划）                        |   852.5 ms |   635.8 ms | 1.34× |
| `erk publish --plan`（校验计划及附件、生成校验和） |   468.9 ms |   222.2 ms | 2.11× |
| 1,201 个顶层目录中按包名前缀和深度查找说明         | 728.158 ms |   1.336 ms |  545× |
| 同一目录树，`**` 查找所有目录                      | 269.168 ms | 218.905 ms | 1.23× |

`collect` 在暂存目录中校验准备发布的字节，复制时由文件系统尝试写时复制，必要时回退到普通复制。`checksums` 和计划发布共用当前运行已经实测核对的 SHA-256。发布会继续核对 GitHub 返回的每个附件的大小和摘要。目录查找跳过模板不可能匹配的子树。

发布阶段运行 `node test/bench/speed.mjs 整条 5`。在两个检出中使用同一份热缓存和产物，并用同版本的基准脚本，确保都计入发布的校验和生成。目录查找运行 `node test/bench/release-notes.mjs <基线检出的 release-notes.mjs 路径>`，在同一目录夹具上交替测量各实现 11 次。

## 代码量

`cli.mjs`、`src/`、`native/` 的受 Git 跟踪的文本源码（含类型声明、空行及注释）从 6,822 行减至 6,771 行，净减 51 行（0.75%）。过渡产物的下载和复验共用上一版清单解析、选包、合并与版本定位。删除一半的目标尚未达到。

## 历史缺陷与属性测试

按基线可达历史中的 45 个非合并 `fix:` 提交组织。一项提交可能有多个修复，表中标出混合覆盖。生成式回归的失败可用 fast-check 输出的种子和路径复现。有限组合、原生工具或工作流测试的现有证据也保留。

| 提交                                                             | 已有证据与缺口                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `32ce9f8`                                                        | 对全部六个目标生成平铺和分目录夹具，比较发布计划及校验结果。 [flow-release](../../test/suites/release/release-commands.test.mjs)                                                                                                                                                                                                                                                                                        |
| `11f4c0a`、`f7fb32c`                                             | 生成附件 ID、停发安装包的原始版本及连续提高系统版本时的旧条目；整个平台停发和跨平台过渡仍用固定流程覆盖。 [carryover](../../test/suites/release/carryover.test.mjs) · [flow-release](../../test/suites/release/release-commands.test.mjs)                                                                                                                                                                               |
| `11e8fa2`、`bc4a221`                                             | 生成不同的 `--build-id`，加载生成配置并检查产物；其他 CLI、签名源和 ZIP 条目偏移修复有固定用例。 [concurrent-build](../../test/suites/build/concurrent-build.test.mjs) · [signed-feed](../../test/suites/update/signed-feed.test.mjs) · [zip-entries](../../test/suites/update/zip-entries.test.mjs)                                                                                                                    |
| `5075f8b`、`b8c3bf4`、`4950d99`                                  | 生成覆盖版本和参数写法、附加 plist 字段、同字节的 Base64 拼写。 [flow-build](../../test/suites/build/build-commands.test.mjs) · [mac-app](../../test/suites/build/mac-app.test.mjs) · [appcast](../../test/suites/update/appcast.test.mjs)                                                                                                                                                                              |
| `5662d64`、`e74ca70`                                             | 生成配置发现组合、优先级、解包目录后缀和发布仓库配置；上游配置合并还用 electron-builder 对照用例。 [property-config](../../test/suites/config/property-config.test.mjs) · [property-publish](../../test/suites/release/property-publish.test.mjs) · [builder-config-formats](../../test/suites/config/builder-config-formats.test.mjs)                                                                                  |
| `7a36243`、`446a707`                                             | 生成大整数版本与能力组合；汇总幂等、更新源一致性、两处能力登记保留固定断言。 [property-version](../../test/suites/shared/property-version.test.mjs) · [invariants-collect](../../test/suites/release/invariants-collect.test.mjs) · [invariants-appcast](../../test/suites/update/invariants-appcast.test.mjs) · [invariants-workflow](../../test/suites/repo/invariants-workflow.test.mjs)                             |
| `bde6db8`、`0ef4f2e`、`2526c4d`、`6c4681f`                       | 生成 appcast 字节变更与 plist 类型对照；生成归档应用 ID、浮点数、整数、布尔类型及两种架构，覆盖构建身份与旧 API 的可选 `appId`。 [property-tamper](../../test/suites/update/property-tamper.test.mjs) · [invariants-plist](../../test/suites/macos/invariants-plist.test.mjs) · [invariants-collect](../../test/suites/release/invariants-collect.test.mjs) · [mac-finish](../../test/suites/build/mac-finish.test.mjs) |
| `63eb769`、`febba16`                                             | 生成 Latest 版本对、兼容性规则和草稿附件状态；完整发布计划、无项目发布和六目标附件对账使用固定场景。 [property-publish](../../test/suites/release/property-publish.test.mjs) · [property-compat](../../test/suites/release/property-compat.test.mjs) · [flow-release](../../test/suites/release/release-commands.test.mjs)                                                                                              |
| `3d929cb`、`c93cc2b`                                             | 生成打包环境变量组合；真实 macOS 签名子进程与演练的兼容性检查使用流程测试。 [property-env-keys](../../test/suites/build/property-env-keys.test.mjs) · [mac-finish](../../test/suites/build/mac-finish.test.mjs) · [flow-release](../../test/suites/release/release-commands.test.mjs)                                                                                                                                   |
| `d10a1d8`、`653eaa4`、`66dd31a`、`ee07cfa`                       | 生成下载内容及中断点；重试预算、缓存替换失败与多进程竞争由本地服务器和并发测试覆盖。 [property-download](../../test/suites/shared/property-download.test.mjs) · [download](../../test/suites/shared/download.test.mjs) · [invariants-cache](../../test/suites/macos/invariants-cache.test.mjs) · [invariants-download](../../test/suites/shared/invariants-download.test.mjs)                                           |
| `1c00d92`、`399b91f`                                             | 按生成的版本号和 Release 状态验证补发，保留已有规则用例。无依赖启动用真实子进程检查。 [version-gate](../../test/suites/release/version-gate.test.mjs)                                                                                                                                                                                                                                                                   |
| `198d242`、`616d9e8`、`98ae696`、`0bc1429`                       | 有 Windows ARM 选包和依赖约束、Linux 命名、模板等效、runner 设置和打包器 schema 固定用例。 [update-assets](../../test/suites/update/update-assets.test.mjs) · [flow-build](../../test/suites/build/build-commands.test.mjs) · [plan](../../test/suites/plan/plan.test.mjs) · [tools](../../test/suites/cli/tools.test.mjs) · [builder-schema](../../test/suites/build/builder-schema.test.mjs)                          |
| `1a22151`、`ee9d26b`                                             | 生成原生桥事件与检查结果验证立即初始化；CLI 与构建边界有固定回归，混合提交仍需逐项关联属性。 [main-wrapper](../../test/suites/runtime/main-wrapper.test.mjs) · [cli](../../test/suites/cli/cli.test.mjs) · [flow-build](../../test/suites/build/build-commands.test.mjs)                                                                                                                                                |
| `f7b549e`、`d5b02a6`                                             | 用 npm 生产依赖元数据和启动过滤基准直接验证。                                                                                                                                                                                                                                                                                                                                                                           |
| `ec39004`、`17ce0ca`、`c4b1e06`、`4888f66`、`f49773e`、`19c4c22` | 页面、安装器、升级交接、端口与平台测试环境的行为依赖原生或真实 CI 演练，其中冒烟入口还有本地固定断言。 [example-smoke](../../test/suites/repo/example-smoke.test.mjs) · [selftest](../../.github/workflows/selftest.yml)                                                                                                                                                                                                |
| `18d3330`、`780139f`、`1a83716`、`33a4a1b`、`d0676f0`            | 检出引用、重跑清理、签名条件和 Bash 兼容性使用工作流断言、actionlint 或对应平台演练。 [tools](../../test/suites/cli/tools.test.mjs) · [selftest](../../.github/workflows/selftest.yml) · [selftest-signing](../../.github/workflows/selftest-signing.yml)                                                                                                                                                               |

精确筛选命令为 `git log 7012407 --no-merges --format='%h %s' --extended-regexp --grep='^fix(\\([^)]*\\))?:'`。以 `ci:`、`test:` 或其他标题提交的修复，以及尚无 Git 记录的缺陷，不在这 45 项的计数内。

## 不变性、证明与反例

### 版本比较与 Latest

设稳定版本为三元组 `v ∈ ℕ³`。比较器遇到第一个不同的整数分量就返回其差值的符号，找不到不同分量时返回 0。整数大小关系在第一个不同位置确定顺序，所以对任意两个稳定版本有三歧性。对 `a < b < c`，设前两次比较的首个不同位置为 `i`、`j`。在 `min(i,j)` 之前三者相同。若 `i < j`，在位置 `i` 有 `aᵢ < bᵢ = cᵢ`。若 `j < i`，在位置 `j` 有 `aⱼ = bⱼ < cⱼ`。若 `i = j`，由整数的传递性有 `aᵢ < cᵢ`。因此 `a < c`。

当每次发布的读取 Latest 和提交之间没有其他写入，且读到最新已提交值时，对于稳定版本，单步满足 `Latest' = max(Latest, v)`。从任意初值归纳，每一步都单调。可复用工作流通过同一个发布并发组串行化自己的发布任务。两次直接调用 CLI 时没有该串行前提。模型反例为两个版本都读到 `1.0.0`，`1.0.2` 先提交，`1.0.1` 后按早先的判断提交。对应测试穷举二者各自先读后写的六种调度。[版本比较](../../src/lib/shared/versions.mjs) · [有界模型](../../test/suites/shared/invariants-compare.test.mjs)

### Windows 清单的架构顺序

支持命名中的 Windows 安装包后缀是 `-win-x64-setup.exe` 或 `-win-arm64-setup.exe`。两者互斥。排序键 `k(filename)` 为是否具有第一个后缀。按 `k` 降序比较得到 `1 > 0`，对任意包名前缀和版本都将 x64 排在 arm64 前面，包括停发后随新 Release 带入的旧 x64 包。

基线反例为包名前缀 `demo-x64-0`，本次发 arm64，上一版的 x64 包随后合并。旧比较器在两个文件名上都匹配到 `x64`，比较相等，保留了先出现的 arm64。生成式回归将包名前缀、活跃架构与过渡架构作为输入。[汇总实现](../../src/lib/update/update-assets.mjs) · [属性测试](../../test/suites/update/update-assets.test.mjs)

### 构建版本与附件

发布计划通过附件校验时，对于每个有构建版本的 macOS 架构 `a`，其 `appcast-a.xml` 必须在计划附件集合中。该文件必须是普通文件、大小及 SHA-256 与计划相等，而且文件的首个 `sparkle:version` 等于计划值。逐条循环检查构建版本到附件的映射，再核对全部附件即可推出结论，条件是文件在本次本地校验期间维持同一份内容。

基线反例是一份只有版本对应发布说明的计划，额外记有 macOS 构建版本，同时附件清单省略相应 appcast。旧校验走不到该 appcast 的逐文件检查。修复后在发布前明确拒绝。[发布计划校验](../../src/lib/release/release-plan.mjs) · [属性测试](../../test/suites/release/invariants-plan.test.mjs)

### 查找发布说明

把相对路径按目录分隔符拆为分量。在第一个 `**` 之前，`*`、`?` 只匹配单一路径分量。若深度 `i` 的目录名与第 `i` 段不匹配，则其任意后代的第 `i` 段相同，整条路径也无法匹配。若模板没有 `**`，文件深度固定，深层目录也无法包含匹配。对遍历深度归纳，剪枝只能移除没有匹配的子树。保留的文件仍交给原完整正则匹配，两个实现的匹配集合和排序一致。这个结论针对同一棵搜索期间稳定、可读取的目录树。[说明查找](../../src/lib/update/release-notes.mjs) · [属性测试](../../test/suites/update/release-notes.test.mjs)

### 构建目录隔离

隔离需要构建标识解析到不同的实际路径。仅比较字符串就判定隔离存在反例。在本机不区分大小写的 APFS 上，创建 `Build` 后读取 `Build` 和 `build` 的 inode，结果相同。这两个值都通过 CLI 格式校验。生成式用例覆盖实际解析到不同目录的标识，三语配置指南已写明大小写边界。[并发构建测试](../../test/suites/build/concurrent-build.test.mjs) · [配置指南](../configuration.md)

其他约束由架构、缓存、签名和工作流测试守护。缓存磁盘操作、真实 GitHub 请求、原生更新器以及跨进程调度分别依赖外部模型。这里的推导和有界检查覆盖本节列出的输入与前提，尚未覆盖仓库的全部隐式不变性。

## 全项目复查

本轮以 `78ebcab` 为增量基线，保留上面的 `7012407` 作为任务总基线。检查范围覆盖 CLI、配置与构建钩子、原生桥、三平台更新链路、版本门禁、发布、示例和 CI。文件量以 Git 跟踪文本为准，安装包、缓存和图像字节不计为源码。

### 热点与配对实测

Apple Silicon、Node.js 26.13.1。同一目录、相同环境，轮换先运行哪个 CLI，各预热一次后取 15 次的中位数。旧版 macOS 演练比较同一份示例和相同工具缓存下的两种构建编排，单次实际构建各验证两份应用签名。

| 路径                           | 本轮基线 |   改动后 |
| ------------------------------ | -------: | -------: |
| `erk --help`                   | 88.29 ms | 82.38 ms |
| `erk version --dry-run`        | 98.71 ms | 95.07 ms |
| `erk workflow-check`           | 92.09 ms | 89.35 ms |
| `erk keys generate --stdout`   | 91.96 ms | 86.68 ms |
| macOS 升级演练构建两种旧版应用 |  32.99 s |  19.31 s |

CLI 按子命令加载模块。版本门禁一次写完 GitHub Actions 输出。macOS 嵌入 Sparkle 时，通常的 8 个顶层 plist 写入从 16 次 PlistBuddy 调用合为一次，超长或含控制字符的值沿用单条命令。Windows、Linux 和过渡发布共享产物命名。旧版 macOS 演练使用不同的 `--build-id` 同时构建普通与签名更新源应用，两次构建都通过签名检查后才进入下一阶段。

真实 CI 基线中，Intel Mac 安装包生成占 106 秒，收尾占 5 秒，上传占 7 秒。该演练使用 GitHub 的托管 runner，与本地并行测试是两组不同的测量。在托管 runner 上重跑才能确认 CI 总时长的实际变化。 [运行记录](https://github.com/PZRvm/electron-release-kit/actions/runs/48002487707)

### 整仓行数与验证结果

| Git 跟踪文本              | 总基线 `7012407` | 上一轮 `78ebcab` |   本轮 |
| ------------------------- | ---------------: | ---------------: | -----: |
| 全仓含测试、文档和锁文件  |           35,140 |           35,499 | 35,697 |
| CLI、`src/`、`native/`    |            6,822 |            6,771 |  6,799 |
| GitHub Actions 定义与脚本 |            1,478 |            1,478 |  1,454 |

三份采用锚点的工作流展开后与基线结构相等。完整 macOS 真实升级在本机验证通过。Windows、Linux 的原生升级仍由托管 CI 执行，本轮使用固定与生成式输入验证了本地可运行的清单、矩阵及发布逻辑。

### 覆盖面核对

| 功能面                                       | 验证证据                                                                                                                                                                                                                                                             |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI 启动、参数、三语输出、无依赖门禁         | [CLI](../../test/suites/cli/cli.test.mjs) · [三语键集](../../test/suites/cli/invariants-i18n.test.mjs) · [版本门禁](../../test/suites/release/version-gate.test.mjs)                                                                                                 |
| 配置发现、继承、版本覆盖、生成配置、并行构建 | [配置属性](../../test/suites/config/property-config.test.mjs) · [配置格式](../../test/suites/config/builder-config-formats.test.mjs) · [打包配置](../../test/suites/build/build-commands.test.mjs) · [并行构建](../../test/suites/build/concurrent-build.test.mjs)   |
| Sparkle 与 headers 下载、哈希和缓存          | [下载属性](../../test/suites/shared/property-download.test.mjs) · [HTTP 分类](../../test/suites/shared/download.test.mjs) · [多进程缓存](../../test/suites/macos/invariants-cache.test.mjs)                                                                          |
| 原生桥、plist、签名、ZIP 和应用更新          | [实际嵌入](../../test/suites/build/invariants-embed.test.mjs) · [plist 差分](../../test/suites/macos/invariants-plist.test.mjs) · [macOS 收尾](../../test/suites/build/mac-finish.test.mjs) · [主进程](../../test/suites/runtime/main-wrapper.test.mjs)              |
| Windows／Linux 更新清单、过渡附件、示例冒烟  | [更新附件](../../test/suites/update/update-assets.test.mjs) · [过渡](../../test/suites/release/carryover.test.mjs) · [冒烟属性](../../test/suites/repo/example-smoke.test.mjs)                                                                                       |
| GitHub Release、npm、发布计划与版本比较      | [GitHub 发布属性](../../test/suites/release/property-publish.test.mjs) · [计划属性](../../test/suites/release/invariants-plan.test.mjs) · [上一版选择](../../test/suites/release/property-compat.test.mjs) · [npm 属性](../../test/suites/repo/publish-npm.test.mjs) |
| 工作流、权限和真实平台演练                   | [工作流穷举与断言](../../test/suites/cli/tools.test.mjs) · [变更路径](../../test/suites/repo/selftest-paths.test.mjs) · [自测](../../.github/workflows/selftest.yml)                                                                                                 |

### 历史补查

在原来的 45 个 `fix:` 提交之外，逐条检查了基线的 23 个非合并 `ci:` 和 `test:` 提交。测试添加、性能调度和修复混在这两类标题中，下面按实际行为列出验证。

| 补查提交                                              | 证据                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `c525364`、`d40ae95`、`f91084f`、`1808cbe`、`a34f811` | 枚举构建矩阵、断言冒烟路径和任务依赖、核对版本门禁与发布的权限边界。 [工作流测试](../../test/suites/cli/tools.test.mjs)                                                                                                               |
| `0bcace6`、`2827ac2`、`7e2e32d`、`e824a21`            | 隔离假 gh、用无项目目录发布测试计划、校验附件并回收测试目录。 [GitHub 模拟](../../test/suites/release/github-release.test.mjs) · [发布命令](../../test/suites/release/release-commands.test.mjs) · [测试目录](../../test/helpers.mjs) |
| `66444ac`、`e8c9aab`、`f89219a`、`19e7de3`            | macOS、Windows、Linux 的真实升级及 macOS 嵌入用例。 [平台演练](../../.github/workflows/selftest.yml) · [实际嵌入](../../test/suites/build/invariants-embed.test.mjs)                                                                  |
| `cf28661`、`674fb87`、`93426bd`                       | 属性失败可用种子重跑，兼容性对象按目标排序，依赖日志改道。 [兼容性属性](../../test/suites/release/property-compat.test.mjs) · [配置格式](../../test/suites/config/builder-config-formats.test.mjs)                                    |
| `5edc4e5`、`a46f41c`、`b0971aa`、`3cadf67`            | 演练缓存、压缩以及 Windows 构建并行，使用工作流结构和真实 CI 用时作为证据。 [自测](../../.github/workflows/selftest.yml)                                                                                                              |
| `ef746b9`、`2ee6393`、`d6729d1`                       | 使用保留的场景断言覆盖开发收尾的测试事项；Windows 文件句柄释放仍依靠实际升级演练。 [并发构建](../../test/suites/build/concurrent-build.test.mjs) · [Windows／Linux 升级](../../test/fixtures/upgrade-electron-updater.mjs)            |

部分提交中的宿主行为仍只有固定用例或原生演练。提交标题本身无法给出完整的缺陷全集。

### 新增证明与反例

- **目标矩阵。** 六个开关共有 `2⁶ = 64` 种输入。在 runner 与 macOS 所需密钥都齐备的前提下，测试对真实工作流的矩阵脚本穷举全部输入。空集报错。每个非空集合被分成互斥的 macOS 和其它目标，冒烟集合与后者恰好相等。runner 缺失和密钥守卫有单独覆盖。 [有限穷举](../../test/suites/cli/tools.test.mjs)
- **上一公开版本。** 处理第 `k` 项后，候选是已处理项中低于当前的最高公开稳定版。初始为空。遇到较高的合法候选时替换，遇到较低或不合格的项时保持，相同则取最后一项。因此扫描结果与稳定排序后取最后一项一致。该结论的全集是 API 返回的这页，不涵盖之后的分页。 [线性选择](../../src/lib/release/compatibility.mjs) · [差分属性](../../test/suites/release/property-compat.test.mjs)
- **附件名唯一与跨阶段一致。** 基线允许包名 `demo..app`，却拒绝由此生成的附件名。修复让文件名内部可以包含相邻的点，同时拒绝路径分隔符、单独的点目录名和重复附件名。对通过校验的列表归纳，遍历第 `k` 项时，集合恰含前 `k` 个不重复的文件名，后续按文件名对账有唯一键。生成式回归核对六个目标的打包模板和发布计划。 [计划属性](../../test/suites/release/invariants-plan.test.mjs)
- **npm 主版本标签。** 基线脚本在合成用例 `1.0.9007199254740992` 与 `1.0.9007199254740993` 上把两个版本比较成相等，从而能将主版本标签移向较旧提交。现在复用按整数比较的实现。在串行、读取到最新目标的前提下，版本值单调；合成反例只针对脚本的比较范围。 [工作流属性](../../test/suites/repo/publish-npm.test.mjs)
- **plist 保留长值。** 本机 PlistBuddy 通过标准输入接收 4,096 字节的值时退出 0，但写入值变短。短批处理与长值回退在真实嵌入测试中分别执行，含多字节及换行的长值用原有单命令参数传法。 [实际嵌入](../../test/suites/build/invariants-embed.test.mjs)
- **同一检出中的旧版构建。** 两个变体各使用独立的 ASCII 输出子目录，备份路径也不同。父命令等待两个子进程，并仅在两个都成功后继续。两份备份仍分别核对签名、构建版本和签名更新源设置。共享下载缓存的场景由多进程缓存用例验证。 [旧版演练](../../test/fixtures/upgrade-macos.sh) · [多进程缓存](../../test/suites/macos/invariants-cache.test.mjs)

## CI 与代码清理

本轮增量基线为 `d5f530f`。构建产物清单、汇总及原生测试夹具使用同一份必选和可选附件定义。汇总和直接发布复用发布上下文与兼容性检查。CI 演练按正式发布的路径回读计划，逐件比对大小和 SHA-256。调用演练时额外给出产物目录，仍会重跑更新清单校验和兼容性检查。

同一台 Apple Silicon、Node.js 26.13.1，沿用 619 MiB 的发布夹具。两条校验路径各预热一次，交替运行 9 次取中位数，GitHub 请求使用测试替身。产物目录加已有计划耗时 607.7 ms，只用已有计划耗时 210.2 ms，快 2.89 倍。`node test/bench/speed.mjs 整条 5` 会分别测这两条路径。

基线 CI 的 Intel 打包用时 106 秒。其中 Electron ZIP 解包约 27 秒，应用签名约 34 秒。两步仍是可复用发布工作流的主要耗时。全链路耗时包含不同 runner 的排队、缓存、签名与网络波动，小阶段的本地加速不能外推为整条链路的倍数。 [CI 基线](https://github.com/PZRvm/electron-release-kit/actions/runs/48002487707)

代码扫描移除了无调用的构建清单识别函数、测试专用的版本门禁转导出、未使用的测试变量和夹具。逐项核查了根包及示例的直接依赖。`js-yaml` 是 kit 的唯一生产直接依赖，`toml` 由 electron-builder 的实际配置加载器间接使用，其余开发依赖和示例依赖均有调用或测试入口。

### GitHub Actions 原生验证

提交 `d2dac07` 的 Kit self-test 用时 4 分 19 秒，上一条同类快速基线用时 4 分 38 秒，另一条基线用时 6 分 16 秒。Windows x64、Windows ARM64、Linux x64、Linux arm64 和 macOS 的真实升级均通过，六目标发布演练通过。 [本轮 CI](https://github.com/PZRvm/electron-release-kit/actions/runs/48014588781) · [第二条基线](https://github.com/PZRvm/electron-release-kit/actions/runs/48002534563)

| CI 阶段                                | 快速基线 |  本轮 |
| -------------------------------------- | -------: | ----: |
| Windows x64 下载本架构旧版及两份新版   |      8 s |   5 s |
| Windows ARM64 下载本架构旧版及两份新版 |     13 s |   7 s |
| Linux x64 构建新旧版本                 |     31 s |  37 s |
| Linux arm64 构建新旧版本               |     31 s |  25 s |
| 六目标演练校验并生成校验和             |      3 s |   1 s |
| Intel Mac 生成安装包                   |    106 s | 108 s |

第二条基线的 Linux x64 构建为 38 秒，同一次基线中 Linux arm64 为 32 秒。Linux x64 的收益因此未稳定复现；Linux arm64 本轮比两条基线都快。原生任务使用真实的旧版到新版升级，并检查篡改包被拒绝以及重启后的应用版本和进程架构。Windows ARM64 也验证了停发过渡清单阻止 x64 回退的场景和对应的反例。

本轮 `cli.mjs`、`src/`、`native/` 从 6,799 行减至 6,743 行，较总基线 6,822 行净减 79 行。构建、源码、测试及 CI 共净减 207 行（不计文档），其中测试净减 138 行。后续仅收紧内部导出并调整测试和文档，Node 20、22、26 各 420 项测试全通过。

### 新增证明与反例

- **归档身份与策略类型。** 对必校字段集合 `K`，两处校验共用同一份期望映射。通过意味着对任意 `k ∈ K`，归档的值与类型都与构建清单相同，否则循环在第一个差异处抛错。给定 `appId` 时，`CFBundleIdentifier ∈ K`；省略时它不进入比较。最小反例是归档和清单只有该 ID 不同，两种调用边界的结论因此不同。另一个反例是字符串 `"false"` 和布尔值 `false`，它们具有相同的文本内容却被类型检查区分。 [属性测试](../../test/suites/build/mac-finish.test.mjs)
- **发布目标与附件集合。** 设 `S` 是声明的目标集合，`A(t)` 是目标 `t` 的安装和更新文件，包含存在的可选 blockmap。没有过渡附件时，最终文件集合为 `{发布说明} ∪ ⋃(t∈S) A(t)`。逐个目标验证并复制附件时，共用的说明先比对字节，Windows 的 `latest.yml` 先收集各架构条目，再生成一份；其它文件的后缀或平台区分目标。最终遍历要求所有必选文件出现并排除额外文件。测试用独立的文件名表穷举全部 63 个非空集合，且在无 macOS 的集合中不设置 Sparkle 公钥。 [目标组合穷举](../../test/suites/update/update-assets.test.mjs)
- **计划校验与输出。** 设计划记录为 `P(n) = (size, sha256)`。对任意已通过计划校验的附件名 `n`，当前普通文件的大小及摘要与 `P(n)` 相等。在校验期间文件内容稳定的前提下，演练直接从校验结果生成校验和，正式发布也使用同一份记录编制待对账清单。测试对同一计划生成不同字节与变更位置，验证改动导致两条路径都在写校验和或发布前失败。 [计划属性](../../test/suites/release/invariants-plan.test.mjs)
- **本地汇总目录替换。** 内容校验失败发生在移除旧目录之前，因此失败不会发布一份未通过校验的目录。并发读取始终能看到目录，则有最小反例：在 `rmSync(output)` 返回以后、`renameSync(staging, output)` 开始以前读取 `output`，结果为 `ENOENT`。这是本地目录可见性的边界。 [暂存替换实现](../../src/lib/update/update-assets.mjs)
