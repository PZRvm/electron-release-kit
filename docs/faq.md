# 常见问题

**安装更新时应用不退出。** 不要在 `before-quit` 里无条件 `preventDefault`。需要保存状态时监听 `will-install` 做同步收尾。kit 自带的桥只提供同步收尾，不能在一次安装开始后取消或延迟它；应用需要自己的放行或取消逻辑时，用[项目自己的原生桥](./configuration.md#使用项目自己的原生桥)。

**第一个 Sparkle 版本要手动安装。** EdDSA 验证的是更新包来源，不能消除未公证应用首次安装时的 Gatekeeper 限制。之后的老版本沿原 feed 升级。

**有 Apple 开发者证书。** 在 `electron-builder` 配置里设置 `mac.identity`，并配置 electron-builder 的证书材料（如 `CSC_LINK`）。kit 只在没有证书材料时才默认 `mac.identity: "-"`。

**CI 里 macOS 签名校验失败。** 确认发布由 `erk build` 打包，且不是自己绕过工作流直接调用 `electron-builder`。

**国内网络。** Sparkle 与 headers 从 GitHub 和 Electron 官方地址下载；安装包走项目自己的 `.npmrc` 镜像。

## 本地联调更新

构建时设置 `SPARKLE_FEED_URL`（模板里可用 `<arch>`）指向本地 appcast，并在配置里打开 `sparkle.allowInsecureFeed`。要用临时版本号构造新旧两个包时，见[本地试用构建](./configuration.md#本地试用构建)。

示例应用（`examples/plain`）提供三个开关：

- `ERK_EXAMPLE_CHECK=1`：启动后自动检查一次更新。
- `ERK_EXAMPLE_QUIT_ON=downloaded`：下载完成后自动退出，用来演练安装与重启。
- `ERK_EXAMPLE_EVENT_LOG=<文件>`：把每个事件追加到文件。安装重启时进程会被 Sparkle 结束，终端输出可能丢失。
