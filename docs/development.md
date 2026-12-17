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
├── docs/                    # 三语文档；docs/ 根目录 = 简中用户文档 + 英文站点页，docs/zh-CN/ = 简中站点页（scripts/site 生成）；分支与合并的工作流在 docs/workflow/git-workflow.md
├── sdk/sparkle.json         # 钉死的 Sparkle SDK 与默认 Electron headers 版本及 SHA-256
├── native/sparkle/bridge.m  # macOS Objective-C 原生桥源码（Node-API v8）
├── src/
│   ├── main/                # electron-release-kit/main 主进程零依赖包装层与类型定义
│   ├── sparkle/             # electron-release-kit/sparkle 底层签名/校验接口与类型定义
│   ├── hooks/               # electron-builder afterPack 钩子入口
│   └── lib/                 # 核心模块，按功能分目录，详见 docs/architecture.md
│       ├── cli/             # 命令行参数解析、多语言文案、辅助命令（init、keys、headers、native-smoke）
│       ├── config/          # release-kit.config 与 electron-builder 配置的读取和校验
│       ├── plan/            # 产物约定：文件名、构建清单、版本号
│       ├── shared/          # kit 信息、版本号、文件哈希与下载
│       ├── macos/           # Sparkle SDK、Electron headers、原生桥、签名密钥与 plist 读取
│       ├── update/          # appcast、附件校验、更新源、发布说明
│       ├── build/           # 打包阶段：erk build / mac-artifacts / artifact-list，afterPack 嵌入 Sparkle
│       └── release/         # 发布阶段：版本门禁、汇总校验、原子发布
├── examples/plain/          # 无打包器最小 Electron 示例（同时用于 CI 全流程演练）
├── test/                    # test/suites/ 按模块组织的单元测试与回归测试，test/bench/ 性能基准
└── .github/workflows/       # release.yml（可复用发布流）、pages.yml、selftest.yml、selftest-signing.yml、selftest-paths.yml、publish-npm.yml
```

代码放在哪里、目录之间怎么依赖、哪些约束不能破，见[代码架构](./architecture.md)。

---

## 本地开发与自测

本仓库基于 Node.js >= 20，直接使用 Node 内置测试框架，无需额外安装测试运行时：

| 命令                     | 说明                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `npm test`               | 运行全部单元测试（macOS 收尾真实签名与 `plutil` 校验测试仅在 macOS 上执行，其余平台自动跳过） |
| `npm run format`         | 使用 Prettier 格式化全部文件                                                                  |
| `npm run format:check`   | 检查代码与文档格式是否符合 `.prettierrc`                                                      |
| `npm run lint:workflows` | 使用 `actionlint` 静态检查 `.github/workflows/*.yml`                                          |
| `npm run build:site`     | 重新生成三语首页、专题、文档、站点地图、`404.html`、`llms.txt` 与 `llms-full.txt`             |

测试按模块放在 `test/suites/`。例如，可用 `node --test test/suites/build/builder-schema.test.mjs` 单独校验生成的构建配置。

### 官网发布与搜索收录

GitHub Pages 当前从 `gh-pages` 分支的 `/docs` 发布，仓库也提供了 [Deploy docs to GitHub Pages](../.github/workflows/pages.yml) 工作流（在仓库 Settings → Pages 将来源切为 **GitHub Actions** 后，`main` 分支的 `docs/**` 改动会自动部署，不再依赖 `gh-pages` 手动同步）。合入 `dev` 后仍需核对 Pages 部署记录。修改 `scripts/site/` 或官网引用的三语 Markdown 后，运行 `npm run build:site` 和 `node --test test/suites/repo/site.test.mjs`，将生成文件一起提交。正文实质更新时，在 `scripts/site/build.mjs` 的 `contentDates` 里记录相对路径和修改日期，首页路径为空字符串。只重新构建时保留原日期。

1. 在 [Google Search Console](https://search.google.com/search-console/) 验证网址前缀 `https://pzrvm.github.io/electron-release-kit/`。可在 [Bing 网站管理员工具](https://www.bing.com/webmasters/) 从 Google 导入。两边都要核对 [sitemap.xml](https://pzrvm.github.io/electron-release-kit/sitemap.xml) 的处理结果。爬虫读取主机根目录的 `/robots.txt`，项目子目录的文件无法替代它。
2. 上线后只为新增或更新的页面发送 [IndexNow](https://www.indexnow.org/documentation) 通知。以下以三语首页、发版指南和自动更新指南为例，依次预览、只读核对、提交。后两条命令都会检查项目路径下的公开密钥和线上 HTML，任何一页与本地不符即停止。HTTP 200 表示收到通知，202 表示密钥待验证。
3. 分别用两家的网址检查工具确认抓取与索引状态。按页面跟踪 `electron-release-kit`、`Electron release`、`Electron 打包发布`、`Electron 自动发版`、`erk electron`、`Electron 应用内更新`、`Electron 自动更新` 和 `Electron in-app updates` 的展示与点击，在 Bing AI Performance 查看引用。通知成功不保证收录或排名。

```bash
npm run site:indexnow -- ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
npm run site:indexnow -- --check ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
npm run site:indexnow -- --submit ./ zh-CN/ zh-TW/ electron-release/ zh-CN/electron-release/ zh-TW/electron-release/ electron-auto-update/ zh-CN/electron-auto-update/ zh-TW/electron-auto-update/ electron-auto-update-troubleshooting/ zh-CN/electron-auto-update-troubleshooting/ zh-TW/electron-auto-update-troubleshooting/
```

### 性能基准

`node test/bench/speed.mjs` 给 `erk` 的启动、汇总 / 演练 / 发布的各个阶段、macOS 收尾和原生桥编译计时（每个阶段先预热一次，再重复若干次取中位数），用来在改动前后对比：

```bash
node test/bench/speed.mjs            # 全部
node test/bench/speed.mjs 整条 7     # 只跑名称里含“整条”的阶段，每个重复 7 次
```

它不访问 GitHub，只测本地的读取、校验、复制与签名。汇总与收尾用一份真实产物：没有可复用的时候，脚本用一对一次性密钥现场打包 `examples/plain`（约一分钟，会覆盖它的 `dist`）。数字只在同一台机器、同样的缓存状态下才可比：缓存冷（第一次运行，要下载 Sparkle SDK 与 headers、重新解包、重新打包）和缓存热（之后的运行）要分开记。非 macOS 只跑启动部分。

`node test/bench/release-notes.mjs` 测量大型目录里的发布说明查找。可传入基线的 `src/lib/update/release-notes.mjs` 路径，在同一份夹具上比较。

---

## CI 自测体系

仓库的 [Kit self-test](../.github/workflows/selftest.yml) 工作流的分界线在 `dev` 与 `main` 之间：发往 `dev` 的 PR 只跑单元测试与静态检查（约 1 分钟）；全流程（打包演练、安装包冒烟、真实升级）只在推送到 `main`、目标为 `main` 的 PR（即 `dev`→`main` 发版 PR）或手动运行时触发，无需预先配置 Secrets。仅改文档、许可证或 Prettier 配置时，即使全流程也只跑单元测试和静态检查；按改动文件判断的逻辑在 [selftest-paths.yml](../.github/workflows/selftest-paths.yml)。手动运行始终执行全量自测。

发布工作流在 GitHub Actions 上用英文显示任务名、步骤名、版本检查结果和已校验的附件列表。

![Kit self-test CI 流水线实景](./assets/github-actions-pipeline.png)

1. **单元测试与静态检查**：运行 `npm test`、`npm run format:check` 与 `actionlint`。
2. **发布配置的 schema 校验**：用示例应用锁定的 electron-builder 校验 kit 生成的发布配置，这一步会查出未知或放错位置的键。
3. **原生桥跨版本冒烟（4 矩阵）**：用 `sdk/sparkle.json` 钉死的同一份 headers 编译内置桥与自定义测试桥（`test/fixtures/custom-bridge.m`），分别在 **Electron 33 与 Electron 45（macOS arm64 + x64）** 上执行真实加载验证。arm64 + Electron 45 那一组同时再跑一遍全量 `npm test`，所以单元测试在 Linux 和 macOS 上各跑一次。
4. **一次性密钥 + 全流程 `dry-run` 演练**：现场生成一次性 Sparkle EdDSA 密钥对，以 `examples/plain`（声明了全部六个目标）为目标跑通 `release.yml` 的版本门禁与各目标构建（演练模式不创建 tag 与 GitHub Release）。演练只等密钥就绪，与上面几项并行：最慢的是 Intel Mac 的打包，越早开工越好。同一次运行还会演练只发 Windows 且不提供 Sparkle 密钥的发布，两份演练通过产物名前缀区分。
5. **安装包启动冒烟**：Windows 和 Linux 构建完成后即可开始冒烟，无需等待 macOS。将 Windows（x64 / arm64）或 Linux AppImage（x64 / arm64）安装包下载到对应架构的 runner 上，静默安装或直接启动（`examples/plain/scripts/smoke.mjs`）。应用核对 `process.arch`，页面加载成功后才按 `ERK_EXAMPLE_QUIT_AFTER_MS` 自动正常退出，以 0 退出才算通过；页面加载失败或架构不符都以非零码退出。冒烟与下一步并行。
6. **汇总校验**：全部构建完成后 `erk collect` 合并并交叉校验附件、与上一个公开版本比较（默认拒绝停发架构或提高最低系统版本，可用配置显式放行），再写出发布计划（含每个附件的大小与 SHA-256）；演练模式再由 `erk checksums` 回读计划并核对附件。它不等冒烟，也不被冒烟等。正式发布由单独的任务执行：只检出 kit、只认发布计划与核对过的附件，不运行项目代码。 演练模式由 `erk checksums` 用与正式发布相同的规则核对计划、正文和附件。
7. **真实升级**：macOS 用已签名的旧版应用和新版 Sparkle 更新包（macOS 这一环随全流程 gate 走：`dev`→`main` 发版 PR、推送 `main`、手动；发往 `dev` 的 PR 跳过）。Windows 和 Linux 用原生安装包，Windows 并行构建两个架构的新旧安装包，两台 Runner 共用新版。macOS 的示例应用演练和真实升级使用 `electron-builder.ci.yml` 的归档设置。测试会确认篡改包被拒绝，以及完整包能升级并重启。 Windows 安装包按架构批量下载，Linux 在各架构的运行器上并行构建新旧 AppImage。

演练复用 Electron、打包工具以及 Sparkle SDK 和 headers 的下载缓存；Sparkle SDK 和 headers 命中后仍校验 SHA-256。

仓库里还有两个工作流：

- [Signing self-test](../.github/workflows/selftest-signing.yml)：用任务里现场生成的自签证书走一遍带证书的打包，核对 macOS 与 Windows 的签名身份。在推送 `main`、目标为 `main` 的 PR、每周一 09:30（UTC+8）定时与手动运行时触发；发往 `dev` 的 PR 不跑。自签证书能做什么、不能做什么见[常见问题](./faq.md)第 7 条。
- [Publish to npm](../.github/workflows/publish-npm.yml)：推送版本标签时发版，见下一节。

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
   - 通过 OIDC Trusted Publisher 发布到 npm（该版本已在 npm 上时跳过；查询 npm 失败时直接报错，不会被误判成未发布）；
   - 把主版本标签（如 `v1`）指向新版本提交，保证消费方引用的 `@v1` 对应最新小版本。这一步不以 npm 上是否已有该版本为条件（上一次运行在发布成功后才失败时，重跑也能把标签补上）；标签已经指向不低于本版本的提交时保持不变，后完成的旧版本不会把入口拉回去。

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

[`examples/plain`](../examples/plain) 是一个不依赖前端打包器的纯 HTML 最小 Electron 应用，既用于展示主进程 `initSparkle()` 的接入方式，也作为 `selftest.yml` 中 `release.yml` 全链路演练的真实构建对象。`src/ci-smoke.js` 与 `scripts/smoke.mjs` 只用于 CI 冒烟：前者在应用里核对进程架构、等页面加载成功后才自动退出，后者在构建机上静默安装并启动安装包（Windows 上的安装与启动交给同目录的 `smoke-windows.ps1`，用 `Start-Process -Wait` 等整个安装过程结束）。
