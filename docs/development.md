# 参与开发

## 自测

本仓库的 CI 每次推送都会跑完整流程，不需要预先配置：单元测试与工作流静态检查、原生桥在 Electron 33 / 45 上的加载冒烟、macOS 收尾路径的真实签名测试，以及一次完整的发布流程演练（`dry-run`）。演练用的 Sparkle 密钥由 CI 现场生成、用完即弃，不会创建标签或 Release。

本地运行：`npm test` 执行单元测试，其中 macOS 收尾路径的签名测试只在 macOS 上运行；`npm run format:check` 检查格式；`npm run lint:workflows` 检查工作流文件。

## 发布新版本

合并后推送标签 `v1.x.y`，`Publish to npm` 工作流自动发布。`v1` 这类主版本标签不会自动移动，发布新版本后需要手动指向新提交：

```bash
git tag -f v1 && git push origin v1 --force
```

首次发布必须在本机执行 `npm login` 和 `npm publish`。npm 要求发布者账号开启两步验证，发布时需要输入验证码，没有开启时会返回 403。如果发布后包页面上只有占位版本 `0.0.0-stage`，说明它进入了 npm 的暂存区，要由维护者批准后才公开：在 npmjs.com 的 Staged Packages 页点击 Approve，或执行 `npm stage approve <stage-id>`。

之后在 npm 包的设置里把本仓库设为 Trusted Publisher（`PZRvm` / `electron-release-kit` / `publish-npm.yml`），此后的发布由工作流完成，不再需要 token 和验证码。

## 示例应用

`examples/plain` 是一个无打包器的最小 Electron 应用，用来演示接入方式，也被自测用作发布流程演练的对象。
