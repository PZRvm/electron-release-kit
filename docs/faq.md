# 常见问题与本地联调

[简体中文](./faq.md) · [繁體中文](./zh-TW/faq.md) · [English](./en/faq.md)

[返回 README](../README.zh-CN.md) · [配置指南](./configuration.md) · [API 与命令行](./api.md) · [工作原理](./how-it-works.md)

## 目录

- [更新与安装体验](#更新与安装体验)
- [签名与包名问题](#签名与包名问题)
- [网络与版本门禁](#网络与版本门禁)
- [本地联调更新完整指南](#本地联调更新完整指南)

---

## 更新与安装体验

### 1. 安装更新时应用不退出，卡在重启前

- **原因**：Electron 主进程的 `before-quit` 事件里如果无条件调用了 `event.preventDefault()`（例如常见托盘应用“点关闭只隐藏不退出”的拦截写法），会阻断 Sparkle 发起重启替换。
- **解决方法**：不要在 `before-quit` 里无条件 `preventDefault()`。需要在更新前保存状态时，监听 `sparkle.on('will-install', () => flushState())` 做同步收尾即可。

> 想在安装前让用户确认、取消或暂缓？1.9.0 起给 `initSparkle` 传 `ui: 'custom'`：没有任何原生窗口，发现更新与“可以安装”时等你调用 `acceptUpdate()` / `cancelUpdate()`，下载与解压进度以事件给出（见 [API 参考](./api.md#sparkleoptions)）。应用延迟退出时，安装会等应用自行退出。只有需要更深的原生定制才用[项目自己的原生桥](./configuration.md#4-使用项目自己的原生桥)。

### 2. 为什么带 Sparkle 的第一个版本还是需要手动安装？

- **原因**：Sparkle 的 EdDSA 签名验证的是**更新包来源是否可信**，它无法消除 macOS 对**未公证（un-notarized）应用首次下载打开时**的 Gatekeeper 限制。
- **说明**：用户手动安装第一个包含 Sparkle 的版本后，后续所有新版本都会通过 `appcast` 静默验证并无缝升级。

### 3. 本地开发运行 `electron .` 时点击「检查更新」没反应

- **原因**：未打包的本地开发模式下，`.app/Contents/Resources/sparkle/bridge.node` 不存在，`initSparkle()` 会安全降级，返回 `sparkle.available === false` 且 `sparkle.reason === 'bridge-missing'`。
- **解决方法**：这是正常设计，避免开发模式报错中断调试。如需真实测试 Sparkle 更新弹窗和升级流程，请按下方[本地联调更新完整指南](#本地联调更新完整指南)打包后运行。

---

## 签名与包名问题

### 4. 我有 Apple 开发者证书，怎么配合本工具使用？

- **解决方法**：在项目的 `electron-builder` 配置里设置 `mac.identity`。本地打包时按 `electron-builder` 文档设置证书环境变量（`CSC_LINK`、`CSC_KEY_PASSWORD`）；在 GitHub Actions 里，仓库 Secret 不会自动变成环境变量——把证书（p12 的 Base64）与密码填进仓库 Secrets，再在调用可复用工作流时通过 `secrets.macos-certificate` / `secrets.macos-certificate-password` 传入，它们只会注入 macOS 的打包步骤。Windows 证书同理（`windows-certificate` / `windows-certificate-password`）。kit 只在 **macOS 没有提供证书材料**时才默认使用 `mac.identity: "-"`（ad-hoc 签名）；只提供 Windows 证书不影响 macOS。

### 5. CI 里 macOS 签名校验失败

- **原因**：常见原因是在工作流或脚本里绕过了 `erk build` 直接调用 `electron-builder`，或未正确设置 `CSC_FOR_PULL_REQUEST=true` 导致 PR 触发场景跳过了签名。
- **解决方法**：确认通过 `.github/workflows/release.yml`（或本地 `npx erk build`）打包，且密钥填写在了正确的仓库标签页（公钥在 **Variables**，私钥在 **Secrets**）。

### 6. 报错：`包名 "@scope/app" 不能用于安装包文件名`

- **原因**：带 `@scope/` 的 npm 包名包含 `/` 等字符，无法直接用于跨平台安装包文件名和 URL。
- **解决方法**：保持 `package.json` 的 `name` 不变，在 `release-kit.config.json` 中设置 `artifacts.baseName`（仅使用字母、数字、`-`、`_`、`.`）：

```json
{
  "artifacts": {
    "baseName": "my-app"
  }
}
```

### 7. 自签证书能验证打包签名吗？

- **能验证代码路径，不能用于分发**：自签证书可以把"配了证书"这条路径完整跑一遍——`CSC_LINK` 导入钥匙串、`codesign` 用指定身份签名、`Get-AuthenticodeSignature` 与 electron-updater 读回发布者。但它过不了 Gatekeeper（macOS 提示"无法验证开发者"），也过不了 SmartScreen（Windows 提示"未知发布者"），只适合自测与 CI。
- **macOS：证书要先设为受信任根**。electron-builder 只认钥匙串里"有效"的身份（`security find-identity -v`）；未受信任的自签证书会被过滤掉，打包会**跳过签名而不报错**，日志里是 `skipped macOS application code signing … 0 valid identities found`。CI 里先执行 `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain cert.pem`。
- **Windows：发布者要写在两处**。`win.signtoolOptions.publisherName`（electron-builder 26 的合法位置，顶层的 `win.publisherName` 过不了 schema），以及 `publish.publisherName`（**数组**）。后者决定 `app-update.yml` 里有没有 `publisherName`：app-builder-lib 只在 `win.forceCodeSigning` 打开时才把证书的发布者自动写进去，否则要显式配置。缺了它，electron-updater 的 `verifySignature()` 直接返回 `null`——**更新时根本不校验发布者**。

```yaml
win:
  signtoolOptions:
    publisherName: 'My Company Ltd'
publish:
  publisherName:
    - 'My Company Ltd'
```

- **参考实现**：`.github/workflows/selftest-signing.yml` 配 `examples/plain/signing-builder.yml`（证书现场生成，私钥不进仓库）。注意 electron-builder 26 在 macOS 上签名时总会带 `--timestamp`（`@electron/osx-sign` 的行为，`mac.timestamp` 关不掉），应用里每个嵌套二进制都会请求一次 Apple 的时间戳服务器，这一步可能占掉自测的大部分时间。

---

## 网络与版本门禁

### 8. 如何自定义下载镜像（例如 `.npmrc`）？

- **说明**：Sparkle 框架与编译期 headers 分别从 GitHub Releases 和 Electron 官方地址下载（可通过 `release-kit.config.json` 的 `sparkle.headers.url` 自定义）；应用依赖安装和 Electron 二进制下载完全遵循项目自己的 `.npmrc` 镜像设置，kit 不会强行覆盖任何镜像变量。

### 9. 只改了 README 或文档，合并 PR 会重复发版吗？

- **不会**，前提是这个版本已经发布过。如果 `package.json` 当前版本对应的 tag（如 `v1.2.0`）已存在，版本门禁会比对变更文件；若全部改动都位于 `**/*.md`、`docs/**`、`.github/**`、`LICENSE`（可通过 `releaseInputs` 自定义），门禁再去读 GitHub 上这个 tag 的 Release 状态：
  - **已公开**：跳过打包与发布，工作流直接绿灯通过。
  - **只有标签，或 Release 还是草稿**：上一次发布建好标签后中断了。门禁不跳过：后面的任务检出标签所在的提交，重新构建并续发，已有的草稿只补传缺的附件，然后公开。
- 读 Release 状态需要 GitHub 的读取权限：工作流只把只读的令牌交给版本门禁这一步。本地手动运行 `erk version` 需要 `GH_TOKEN` 或已登录的 `gh`；只想核对版本号可以用 `erk version --dry-run`。读不到状态时门禁报错，不会按“跳过”处理。
- 在自己的工作流里调用 `erk version` 时同理：给这一步带上只读的 `GH_TOKEN`（GitHub Actions 里用 `${{ github.token }}`）。版本发出去之后再合并纯文档的 PR，门禁要靠它读 Release 的状态才能跳过；演练用的 `--dry-run` 走不到这一步，容易漏掉。
- 标签指向的提交不在当前分支的历史里，或那个提交里的版本号与标签不符时，门禁拒绝补发，并提示删除标签后重新运行。

### 10. 版本门禁报错：`package.json 与 package-lock.json 版本不一致`

- **解决方法**：不要只手改 `package.json`，使用 `npm version <新版本> --no-git-tag-version` 同时更新 `package.json` 和 `package-lock.json` 后提交。

### 11. 发布时被拒绝：仓库是私有的（或成品里的更新源与发布计划不一致）

- **私有仓库**：自动更新要求仓库公开。Sparkle 与 electron-updater 的更新源都是公开下载地址（`…/releases/latest/download/<文件>`），对私有仓库返回 404，已安装的客户端将收不到任何更新；把访问令牌写进更新源配置又会随安装包分发，kit 不会这样做。`erk collect` 在汇总阶段查询仓库可见性（只需读权限），私有即失败。**解决方法**：把发布目标换成公开仓库。
- **成品更新源不一致（Windows / Linux）**：`erk artifact-list` 会从 `win-unpacked` / `linux-unpacked` 读出实际写进应用的 `resources/app-update.yml` 并与发布计划比对；不一致或文件缺失（electron-builder 没有解析出 GitHub 更新源）都会让构建任务失败。**解决方法**：检查 electron-builder 配置的 `publish`（github 必须是第一项、带 owner/repo），或让 package.json 的 `repository` 指向 GitHub，再重新打包。

### 12. 发布时被拒绝：`macOS 构建版本（CFBundleVersion）不高于上一版`

这次发布的 `CFBundleVersion` 没有比上一个公开版本的大。Sparkle 只在 appcast 的 `sparkle:version` 比已安装应用的大时才提示更新，这样的版本发出去，上一版的用户也收不到，所以 kit 直接拒绝，没有放行开关。**解决方法**：把构建号提到比上一版大（见[配置指南第 10 条](./configuration.md#10-给-macos-安装包加构建号)）。常见原因：纯计数的 `buildVersion` 比上一版小或相等（例如配置写过一次忘了改）、构建机的计数被重置、上一版带构建号而这一版去掉了。接在版本号后面的写法（`buildNumber`，如 `1.2.3.7`）不会出现这个问题。

### 13. 怎样升级 electron-release-kit？构建任务提示“与这份工作流不配套”是什么原因？

- **依赖与工作流引用是两处，升级时一起改**：可复用工作流按 `uses:` 引用的版本运行，`erk build` 等命令用的是项目里安装的那一份。升级依赖（如 `npm install -D electron-release-kit@^1.9.1`）之后，把 `.github/workflows/release.yml` 的 `uses:` 改成同一个版本的标签（`npm ls electron-release-kit` 可查安装的版本）。
- **构建任务在打包前停下，提示项目安装的 electron-release-kit“与这份工作流不配套”**：工作流比项目里安装的 CLI 新。引用 `@v<major>` 的项目容易遇到：这个标签随 kit 每次发版前移，工作流已经是新版，依赖却还停在旧版。这是有意留的拦截，kit 不会带着旧 CLI 继续打包。**解决方法**：升级项目依赖里的 kit；或者把 `uses:` 改回与已安装版本对应的标签。引用不可变版本标签（如 `@v1.9.1`）的项目，工作流与依赖一起升级，不会出现这种情况。
- **升级之后要发一个新版本**：依赖升级改动了 `package.json` 与锁文件，属于打包输入。版本号不变时，版本门禁会报“已被使用且应用或打包文件发生变化，请先更新版本号”。用 `npx erk prepare-release` 准备好新版本与发布说明，再按平常的流程发布。

### 14. macOS 报错 `Could not get code signature for running application` 与“已损坏，无法打开”提示怎么处理？

- **Squirrel.Mac 报错（`Could not get code signature for running application` / `Code signature at URL ... did not pass validation`）**：`electron-updater` 在 macOS 上底层依赖 Squirrel.Mac，而 Squirrel.Mac 强制要求付费 Apple Developer ID 签名，未签名或仅做 ad-hoc 签名的应用会直接更新失败。**解决方法**：改用 `electron-release-kit`（ERK）内置的 Sparkle + EdDSA（Ed25519）方案，即使应用本体采用 ad-hoc 签名（`identity: "-"`）也能完成原生应用内更新。
- **首次打开 DMG 提示“已损坏，无法打开”或“无法验证开发者”**：未经过 Apple 公证的应用首次从浏览器下载并拖入后，macOS 会为文件加上隔离属性（quarantine）。用户只需在首次安装时**右键 → 打开**（或到**系统设置 → 隐私与安全性 → 仍要打开**，或执行 `xattr -cr /Applications/你的应用.app`）放行一次；之后通过 Sparkle + EdDSA 下发的应用内更新不会再次触发 Gatekeeper 拦截。

---

## 本地联调更新完整指南

不需要推送到 GitHub，你可以在本机启动一个 HTTP 服务，演练「旧版本发现更新 → 下载 → EdDSA 验签 → 替换重启 → 新版本启动」全流程：

### 第 1 步：准备试用配置与临时密钥

在项目外或临时目录生成测试用密钥，并新建试用配置文件 `release-kit.trial.json`：

```json
{
  "artifacts": { "allowVersionOverride": true },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": { "MSBSparkleTestBuild": true }
  }
}
```

### 第 2 步：构建旧版本与新版本

`SPARKLE_FEED_URL`（模板支持 `<arch>` 占位符）让应用读取本地的更新源，`SPARKLE_DOWNLOAD_URL` 让 appcast 里的附件地址（更新包与发布说明）也指向本地服务，`ERK_KIT_CONFIG` 指定试用配置：

```bash
export ERK_KIT_CONFIG=./release-kit.trial.json
export SPARKLE_PUBLIC_ED_KEY="<你的测试公钥>"
export SPARKLE_PRIVATE_KEY="<你的测试私钥>"
export SPARKLE_FEED_URL="http://127.0.0.1:8787/appcast-<arch>.xml"
export SPARKLE_DOWNLOAD_URL="http://127.0.0.1:8787"
feed=$(mktemp -d)   # 本地服务目录；appcast 里的附件地址是 <SPARKLE_DOWNLOAD_URL>/v<版本>/…

# 旧版（例如 1.0.0）：安装它，用来演练“发现更新 → 下载 → 验签 → 替换重启”
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.0
npx erk mac-artifacts arm64

# 新版（例如 1.0.1）：打包、签发 appcast，再把新版的产物放进本地服务目录
npx erk build --mac --arm64 -c.extraMetadata.version=1.0.1
npx erk mac-artifacts arm64
mkdir -p "$feed/v1.0.1"
cp dist/appcast-arm64.xml "$feed/"
cp dist/<包名>-1.0.1-mac-arm64.zip dist/release-notes-v1.0.1.md "$feed/v1.0.1/"

# 在 8787 端口启动服务：服务根目录就是 appcast 里附件地址的基址
python3 -m http.server 8787 --directory "$feed"
```

`SPARKLE_DOWNLOAD_URL` 不可省略：只改 `SPARKLE_FEED_URL` 的话，应用会从本地拿到 appcast，却按里面指向 GitHub 的地址去下载一个并不存在的版本。

如需在自定义脚本中为打补丁后的测试归档重新签名与生成 `appcast`，可使用 [`electron-release-kit/sparkle`](./api.md#本地试用底层接口electron-release-kitsparkle)。

### 第 3 步：使用示例应用联调开关（可选）

仓库内置的 `examples/plain` 提供了六个环境变量开关，方便自动化观察完整升级事件：

| 环境变量                           | 作用                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ERK_EXAMPLE_CHECK=1`              | 应用启动就绪后自动调用 `sparkle.checkForUpdates()`                                                                                                                                   |
| `ERK_EXAMPLE_HEADLESS=1`           | 无界面模式：所有 Sparkle 询问自动应答“安装”，不弹更新窗口；脚本化升级演练用（本地与 CI 同一路径）                                                                                    |
| `ERK_EXAMPLE_CUSTOM_UI=1\|auto`    | 自绘更新界面（`ui: 'custom'`）：不弹任何原生窗口，示例自己画一个带下载进度的更新窗口，用 `acceptUpdate()` / `cancelUpdate()` 应答。`1` 等用户点；`auto` 自动应答“安装”，供升级演练用 |
| `ERK_EXAMPLE_EU_FEED=<url>`        | 只在 Windows / Linux 生效：让应用里的 electron-updater 指向这个更新服务，自动检查、下载，下载完成后静默安装并重启。不设置时不会加载 electron-updater                                 |
| `ERK_EXAMPLE_QUIT_ON=<事件名>`     | 收到指定事件（如 `downloaded`）后自动退出。注意：退出会丢弃尚未确认的更新，不会触发安装——安装要走标准窗口的“安装更新”按钮，或用上面的无界面模式、自绘更新界面的 `auto`               |
| `ERK_EXAMPLE_EVENT_LOG=<文件路径>` | 将每个 Sparkle 事件同步追加写入文件（因重启时终端输出可能丢失，落盘更可靠）                                                                                                          |
