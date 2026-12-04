# 参与开发

## 自测

本仓库的 CI 每次推送都会跑完整流程，不需要预先配置：单元测试与工作流静态检查、原生桥在 Electron 33 / 45 上的加载冒烟、macOS 收尾路径的真实签名测试，以及一次完整的发布流程演练（`dry-run`）。演练用的 Sparkle 密钥由 CI 现场生成、用完即弃，不会创建标签或 Release。

本地运行：`npm test` 执行单元测试，其中 macOS 收尾路径的签名测试只在 macOS 上运行；`npm run format:check` 检查格式；`npm run lint:workflows` 检查工作流文件。

## 发布新版本

合并后推送标签 `v1.x.y`，`Publish to npm` 工作流自动发布，并把 `v1` 标签指向新提交。

首次发布必须在本机执行 `npm login` 和 `npm publish`，之后在 npm 包的设置里把本仓库设为 Trusted Publisher（`PZRvm` / `electron-release-kit` / `publish-npm.yml`），此后的发布不再需要任何 token。

## 示例应用

`examples/plain` 是一个无打包器的最小 Electron 应用，用来演示接入方式，也被自测用作发布流程演练的对象。
