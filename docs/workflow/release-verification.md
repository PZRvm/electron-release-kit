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

| 提交                                                             | 已有证据与缺口                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `32ce9f8`                                                        | 对全部六个目标生成平铺和分目录夹具，比较发布计划及校验结果。 [flow-release](../../test/flow-release.test.mjs)                                                                                                                                                                                                                        |
| `11f4c0a`、`f7fb32c`                                             | 生成附件 ID、停发安装包的原始版本及连续提高系统版本时的旧条目；整个平台停发和跨平台过渡仍用固定流程覆盖。 [carryover](../../test/carryover.test.mjs) · [flow-release](../../test/flow-release.test.mjs)                                                                                                                              |
| `11e8fa2`、`bc4a221`                                             | 生成不同的 `--build-id`，加载生成配置并检查产物；其他 CLI、签名源和 ZIP 条目偏移修复有固定用例。 [concurrent-build](../../test/concurrent-build.test.mjs) · [signed-feed](../../test/signed-feed.test.mjs) · [zip-entries](../../test/zip-entries.test.mjs)                                                                          |
| `5075f8b`、`b8c3bf4`、`4950d99`                                  | 生成覆盖版本和参数写法、附加 plist 字段、同字节的 Base64 拼写。 [flow-build](../../test/flow-build.test.mjs) · [mac-app](../../test/mac-app.test.mjs) · [appcast](../../test/appcast.test.mjs)                                                                                                                                       |
| `5662d64`、`e74ca70`                                             | 生成配置发现组合、优先级、解包目录后缀和发布仓库配置；上游配置合并还用 electron-builder 对照用例。 [property-config](../../test/property-config.test.mjs) · [property-publish](../../test/property-publish.test.mjs) · [builder-config-formats](../../test/builder-config-formats.test.mjs)                                          |
| `7a36243`、`446a707`                                             | 生成大整数版本与能力组合；汇总幂等、更新源一致性、两处能力登记保留固定断言。 [property-version](../../test/property-version.test.mjs) · [invariants-collect](../../test/invariants-collect.test.mjs) · [invariants-appcast](../../test/invariants-appcast.test.mjs) · [invariants-workflow](../../test/invariants-workflow.test.mjs) |
| `bde6db8`、`0ef4f2e`、`2526c4d`、`6c4681f`                       | 生成 appcast 字节变更与 plist 类型对照；构建清单和归档身份及旧 API 的可选 `appId` 有固定回归。 [property-tamper](../../test/property-tamper.test.mjs) · [invariants-plist](../../test/invariants-plist.test.mjs) · [invariants-collect](../../test/invariants-collect.test.mjs) · [mac-finish](../../test/mac-finish.test.mjs)       |
| `63eb769`、`febba16`                                             | 生成 Latest 版本对、兼容性规则和草稿附件状态；完整发布计划、无项目发布和六目标附件对账使用固定场景。 [property-publish](../../test/property-publish.test.mjs) · [property-compat](../../test/property-compat.test.mjs) · [flow-release](../../test/flow-release.test.mjs)                                                            |
| `3d929cb`、`c93cc2b`                                             | 生成打包环境变量组合；真实 macOS 签名子进程与演练的兼容性检查使用流程测试。 [property-env-keys](../../test/property-env-keys.test.mjs) · [mac-finish](../../test/mac-finish.test.mjs) · [flow-release](../../test/flow-release.test.mjs)                                                                                             |
| `d10a1d8`、`653eaa4`、`66dd31a`、`ee07cfa`                       | 生成下载内容及中断点；重试预算、缓存替换失败与多进程竞争由本地服务器和并发测试覆盖。 [property-download](../../test/property-download.test.mjs) · [download](../../test/download.test.mjs) · [invariants-cache](../../test/invariants-cache.test.mjs) · [invariants-download](../../test/invariants-download.test.mjs)               |
| `1c00d92`、`399b91f`                                             | 按生成的版本号和 Release 状态验证补发，保留已有规则用例。无依赖启动用真实子进程检查。 [version-gate](../../test/version-gate.test.mjs)                                                                                                                                                                                               |
| `198d242`、`616d9e8`、`98ae696`、`0bc1429`                       | 有 Windows ARM 选包和依赖约束、Linux 命名、模板等效、runner 设置和打包器 schema 固定用例。 [update-assets](../../test/update-assets.test.mjs) · [flow-build](../../test/flow-build.test.mjs) · [plan](../../test/plan.test.mjs) · [tools](../../test/tools.test.mjs) · [builder-schema](../../test/builder-schema.test.mjs)          |
| `1a22151`、`ee9d26b`                                             | 生成原生桥事件与检查结果验证立即初始化；CLI 与构建边界有固定回归，混合提交仍需逐项关联属性。 [main-wrapper](../../test/main-wrapper.test.mjs) · [cli](../../test/cli.test.mjs) · [flow-build](../../test/flow-build.test.mjs)                                                                                                        |
| `f7b549e`、`d5b02a6`                                             | 用 npm 生产依赖元数据和启动过滤基准直接验证。                                                                                                                                                                                                                                                                                        |
| `ec39004`、`17ce0ca`、`c4b1e06`、`4888f66`、`f49773e`、`19c4c22` | 页面、安装器、升级交接、端口与平台测试环境的行为依赖原生或真实 CI 演练，其中冒烟入口还有本地固定断言。 [example-smoke](../../test/example-smoke.test.mjs) · [selftest](../../.github/workflows/selftest.yml)                                                                                                                         |
| `18d3330`、`780139f`、`1a83716`、`33a4a1b`、`d0676f0`            | 检出引用、重跑清理、签名条件和 Bash 兼容性使用工作流断言、actionlint 或对应平台演练。 [tools](../../test/tools.test.mjs) · [selftest](../../.github/workflows/selftest.yml) · [selftest-signing](../../.github/workflows/selftest-signing.yml)                                                                                       |

精确筛选命令为 `git log 7012407 --no-merges --format='%h %s' --extended-regexp --grep='^fix(\\([^)]*\\))?:'`。以 `ci:`、`test:` 或其他标题提交的修复，以及尚无 Git 记录的缺陷，不在这 45 项的计数内。

## 不变性、证明与反例

### 版本比较与 Latest

设稳定版本为三元组 `v ∈ ℕ³`。比较器遇到第一个不同的整数分量就返回其差值的符号，找不到不同分量时返回 0。整数大小关系在第一个不同位置确定顺序，所以对任意两个稳定版本有三歧性。对 `a < b < c`，设前两次比较的首个不同位置为 `i`、`j`。在 `min(i,j)` 之前三者相同。若 `i < j`，在位置 `i` 有 `aᵢ < bᵢ = cᵢ`。若 `j < i`，在位置 `j` 有 `aⱼ = bⱼ < cⱼ`。若 `i = j`，由整数的传递性有 `aᵢ < cᵢ`。因此 `a < c`。

当每次发布的读取 Latest 和提交之间没有其他写入，且读到最新已提交值时，对于稳定版本，单步满足 `Latest' = max(Latest, v)`。从任意初值归纳，每一步都单调。可复用工作流通过同一个发布并发组串行化自己的发布任务。两次直接调用 CLI 时没有该串行前提。模型反例为两个版本都读到 `1.0.0`，`1.0.2` 先提交，`1.0.1` 后按早先的判断提交。对应测试穷举二者各自先读后写的六种调度。[版本比较](../../src/lib/plan/version-compare.mjs) · [有界模型](../../test/invariants-compare.test.mjs)

### Windows 清单的架构顺序

支持命名中的 Windows 安装包后缀是 `-win-x64-setup.exe` 或 `-win-arm64-setup.exe`。两者互斥。排序键 `k(filename)` 为是否具有第一个后缀。按 `k` 降序比较得到 `1 > 0`，对任意包名前缀和版本都将 x64 排在 arm64 前面，包括停发后随新 Release 带入的旧 x64 包。

基线反例为包名前缀 `demo-x64-0`，本次发 arm64，上一版的 x64 包随后合并。旧比较器在两个文件名上都匹配到 `x64`，比较相等，保留了先出现的 arm64。生成式回归将包名前缀、活跃架构与过渡架构作为输入。[汇总实现](../../src/lib/update/update-assets.mjs) · [属性测试](../../test/update-assets.test.mjs)

### 构建版本与附件

发布计划通过附件校验时，对于每个有构建版本的 macOS 架构 `a`，其 `appcast-a.xml` 必须在计划附件集合中。该文件必须是普通文件、大小及 SHA-256 与计划相等，而且文件的首个 `sparkle:version` 等于计划值。逐条循环检查构建版本到附件的映射，再核对全部附件即可推出结论，条件是文件在本次本地校验期间维持同一份内容。

基线反例是一份只有版本对应发布说明的计划，额外记有 macOS 构建版本，同时附件清单省略相应 appcast。旧校验走不到该 appcast 的逐文件检查。修复后在发布前明确拒绝。[发布计划校验](../../src/lib/release/release-plan.mjs) · [属性测试](../../test/invariants-plan.test.mjs)

### 查找发布说明

把相对路径按目录分隔符拆为分量。在第一个 `**` 之前，`*`、`?` 只匹配单一路径分量。若深度 `i` 的目录名与第 `i` 段不匹配，则其任意后代的第 `i` 段相同，整条路径也无法匹配。若模板没有 `**`，文件深度固定，深层目录也无法包含匹配。对遍历深度归纳，剪枝只能移除没有匹配的子树。保留的文件仍交给原完整正则匹配，两个实现的匹配集合和排序一致。这个结论针对同一棵搜索期间稳定、可读取的目录树。[说明查找](../../src/lib/update/release-notes.mjs) · [属性测试](../../test/release-notes.test.mjs)

### 构建目录隔离

隔离需要构建标识解析到不同的实际路径。仅比较字符串就判定隔离存在反例。在本机不区分大小写的 APFS 上，创建 `Build` 后读取 `Build` 和 `build` 的 inode，结果相同。这两个值都通过 CLI 格式校验。生成式用例覆盖实际解析到不同目录的标识，三语配置指南已写明大小写边界。[并发构建测试](../../test/concurrent-build.test.mjs) · [配置指南](../configuration.md)

其他约束由架构、缓存、签名和工作流测试守护。缓存磁盘操作、真实 GitHub 请求、原生更新器以及跨进程调度分别依赖外部模型。这里的推导和有界检查覆盖本节列出的输入与前提，尚未覆盖仓库的全部隐式不变性。
