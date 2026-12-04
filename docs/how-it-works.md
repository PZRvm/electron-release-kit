# 工作原理

## 发布流程的每个阶段

| 阶段       | 做什么                                                                                           | 防的是什么                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 版本门禁   | 在 `npm ci` **之前**运行，只用 Node 内置模块                                                     | 版本问题不必等到构建结束；门禁脚本不需要 `node_modules`                        |
| 打包       | macOS arm64 / x64、Windows x64 各一个任务                                                        | 由已合并的 PR 触发时固定 `CSC_FOR_PULL_REQUEST=true`，否则 ad-hoc 签名会被跳过 |
| macOS 收尾 | `codesign --verify --deep --strict`、加载冒烟、官方 `sign_update` 生成 appcast、`hdiutil verify` | 签名失效、桥在目标 Electron 上加载失败、DMG 损坏                               |
| 汇总       | 逐份校验 appcast、`latest.yml` 的大小与 SHA-512、发布说明一致                                    | 缺架构、错签名、日志不一致、多余文件                                           |
| 发布       | 草稿 → 上传 → 远程逐个核对大小与 SHA-256 → 才公开                                                | 已发布版本永不覆盖；草稿用分页接口按 `tag_name` 查找                           |

其他约定：

- 只传 `--config`，不传 `-c.` 点属性参数（Windows PowerShell 会剥掉 `-c` 前缀）。
- 不设置任何镜像变量，Electron 下载遵循项目自己的 `.npmrc`。
- Sparkle 私钥只交给 macOS 的两个构建步骤，Windows 任务拿不到它。
- 已有 `afterPack` 钩子不用动：kit 的钩子会先执行它，再写入 Sparkle。
- tag 已存在且指向别的提交时，只有打包输入有变化才要求更新版本；默认把 `**/*.md`、`docs/**`、`.github/**`、`LICENSE` 视为纯文档改动。

## 本地打包

`electron-builder.yml` 不需要改。`erk build` 会自动补上 `afterPack` 钩子、ad-hoc 签名、`dmg + zip` 目标和安装包命名。本地打包时把 `electron-builder` 换成 `erk build`，其余参数原样保留。

如果本地仍要直接运行 `electron-builder`，在它的配置里加 `afterPack: electron-release-kit/after-pack`，再把你自己的钩子写进 `release-kit.config.json` 的 `hooks.afterPack`。

## Electron headers 策略

桥只用 C 层 Node-API，不碰 V8 或 Node 内部符号，而 Node-API 的 ABI 是稳定的。headers 只在编译期起作用，所以它和消费方运行的 Electron 版本**解耦**：

| `sparkle.headers`                               | 含义                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `"kit"`（默认）                                 | 用 [sdk/sparkle.json](../sdk/sparkle.json) 钉死的 headers（含 SHA-256），与你的 Electron 版本无关 |
| `{ "sha256": "…" }`                             | 版本自动取 `node_modules/electron`，SHA-256 必填                                                  |
| `{ "version": "…", "sha256": "…", "url": "…" }` | 自己钉死版本与 SHA-256；升级 Electron 后对不上就失败，强制人工复核                                |

任何模式都不允许没有 SHA-256 就下载。三道兜底：

1. 钩子把 headers 版本和消费方 Electron 版本写进构建清单并打印。
2. 打包后让成品 `.app` 自己加载 `bridge.node`（加载冒烟），证明桥在真实 Electron 上可用。
3. kit 自己的 CI 用同一份 headers 在 Electron 33 和 45 上各跑一次加载冒烟。

`npx electron-release-kit headers 33.4.11` 下载并打印某个版本的 SHA-256，录入前请与 Electron 官方的 `SHASUMS256.txt` 核对。
