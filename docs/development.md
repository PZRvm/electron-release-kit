# 参与开发与发版维护

[简体中文](./development.md) · [繁體中文](./zh-TW/development.md) · [English](./en/development.md)

[返回 README](../README.zh-CN.md) · [配置指南](./configuration.md) · [API 与命令行](./api.md) · [工作原理](./how-it-works.md)

## 目录

- [仓库结构](#仓库结构)
- [本地开发与自测](#本地开发与自测)
- [CI 自测体系](#ci-自测体系)
- [发布新版本（维护者指南）](#发布新版本维护者指南)
- [示例应用](#示例应用)

---

## 仓库结构

```text
electron-release-kit/
├── cli.mjs                  # erk / electron-release-kit 命令行入口
├── AGENTS.md                # 给自动化代理的说明：长期文档都在 docs/ 下，开工前先读哪些
├── docs/                    # 三语文档；分支与合并的工作流在 docs/workflow/git-workflow.md
├── sdk/sparkle.json         # 钉死的 Sparkle SDK 与默认 Electron headers 版本及 SHA-256
├── native/sparkle/bridge.m  # macOS Objective-C 原生桥源码（Node-API v8）
├── src/
│   ├── main/                # electron-release-kit/main 主进程零依赖包装层与类型定义
│   ├── sparkle/             # electron-release-kit/sparkle 底层签名/校验接口与类型定义
│   ├── hooks/               # electron-builder afterPack 钩子入口
│   └── lib/                 # 版本门禁、打包配置、appcast、原子发布、i18n 等核心模块
├── examples/plain/          # 无打包器最小 Electron 示例（同时用于 CI 全流程演练）
├── test/                    # Node 原生 test runner 单元测试与回归测试
└── .github/workflows/       # release.yml（可复用发布流）、selftest.yml、publish-npm.yml
```

---

## 本地开发与自测

本仓库基于 Node.js >= 20，直接使用 Node 内置测试框架，无需额外安装测试运行时：

| 命令                     | 说明                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `npm test`               | 运行全部单元测试（macOS 收尾真实签名与 `plutil` 校验测试仅在 macOS 上执行，其余平台自动跳过） |
| `npm run format`         | 使用 Prettier 格式化全部文件                                                                  |
| `npm run format:check`   | 检查代码与文档格式是否符合 `.prettierrc`                                                      |
| `npm run lint:workflows` | 使用 `actionlint` 静态检查 `.github/workflows/*.yml`                                          |

---

## CI 自测体系

仓库的 [Kit self-test](../.github/workflows/selftest.yml) 工作流在每次推送到 `main` 或发起 PR 时自动运行完整验证（无需预先配置任何 Secrets）：

![Kit self-test CI 流水线实景](./assets/github-actions-pipeline.png)

1. **单元测试与静态检查**：运行 `npm test`、`npm run format:check` 与 `actionlint`。
2. **原生桥跨版本冒烟（4 矩阵）**：用 `sdk/sparkle.json` 钉死的同一份 headers 编译内置桥与自定义测试桥（`test/fixtures/custom-bridge.m`），分别在 **Electron 33 与 Electron 45（macOS arm64 + x64）** 上执行真实加载验证。
3. **一次性密钥 + 全流程 `dry-run` 演练**：现场生成一次性 Sparkle EdDSA 密钥对，以 `examples/plain`（声明了全部六个目标）为目标跑通 `release.yml` 的版本门禁、各目标构建与产物汇总校验（演练模式不创建 tag 与 GitHub Release）。
4. **安装包启动冒烟**：把演练产出的 Windows（x64 / arm64）与 Linux AppImage（x64 / arm64）下载到对应架构的 runner 上，静默安装或直接启动；应用按 `ERK_EXAMPLE_QUIT_AFTER_MS` 自动正常退出即视为通过，用来代替手头没有的实体机。

---

## 发布新版本（维护者指南）

### 1. 常规发布步骤

1. 更新版本号并同步 lockfile，PR 合并到 `dev`，再把 `dev` 合并进 `main`（分支怎么走见 [Git 工作流](workflow/git-workflow.md)）：

   ```bash
   npm version <版本号> --no-git-tag-version
   ```

2. 推送对应版本的 Git 标签触发自动发版：

   ```bash
   git tag -a v1.1.2 -m "electron-release-kit 1.1.2"
   git push origin v1.1.2
   ```

3. 推送标签后，[Publish to npm](../.github/workflows/publish-npm.yml) 工作流会自动执行：
   - 校验标签名与 `package.json` 版本号一致；
   - 运行完整测试 `npm test`；
   - 通过 OIDC Trusted Publisher 发布到 npm（若该版本已存在则安全跳过，重复推标签不报错）；
   - 自动将主版本标签（如 `v1`）强制指向新版本提交，保证消费方引用的 `@v1` 始终对应最新小版本。

### 2. npm Trusted Publisher、2FA 与暂存区注意事项

> **Trusted Publishing 配置要点**：
>
> - 自动发布依赖 npm 的 OIDC Trusted Publisher，在 npm 包设置 **Settings → Trusted publishing** 中配置：`PZRvm`、`electron-release-kit`、`publish-npm.yml`，并**勾选允许 `npm publish`**（不勾选时仅允许暂存发布）。
> - npm 保存配置时不校验有效性；新建配置必须在 **2 天内**成功完成一次发布才算生效，否则会过期并需要删除重建。

> **首次发布与暂存发布（Staged Packages）**：
>
> - 首次发布只能在本机运行 `npm login` 与 `npm publish`。
> - npm 要求发布者账号开启两步验证（2FA），未开启时会返回 `403`。
> - 如果发布后在 npm 页面上只看到占位版本 `0.0.0-stage`，说明进入了 npm 暂存区，需要由维护者在 npmjs.com 的 **Staged Packages** 页面点击 **Approve**，或执行 `npm stage approve <stage-id>` 后才会正式公开。

---

## 示例应用

[`examples/plain`](../examples/plain) 是一个不依赖前端打包器的纯 HTML 最小 Electron 应用，既用于展示主进程 `initSparkle()` 的接入方式，也作为 `selftest.yml` 中 `release.yml` 全链路演练的真实构建对象。
