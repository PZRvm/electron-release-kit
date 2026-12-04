# 参与开发

## 自测

本仓库的 CI 每次推送都会跑完整流程，不需要预先配置：单元测试与工作流静态检查、原生桥在 Electron 33 / 45 上的加载冒烟、macOS 收尾路径的真实签名测试，以及一次完整的发布流程演练（`dry-run`）。演练用的 Sparkle 密钥由 CI 现场生成、用完即弃，不会创建标签或 Release。

本地运行：`npm test` 执行单元测试，其中 macOS 收尾路径的签名测试只在 macOS 上运行；`npm run format:check` 检查格式；`npm run lint:workflows` 检查工作流文件。

## 发布新版本

1. 更新版本号：`npm version <版本号> --no-git-tag-version` 会同时更新 `package.json` 和 lockfile，然后合并到 `main`。
2. 推送对应的版本标签，例如 `git tag -a v1.0.1 -m "electron-release-kit 1.0.1" && git push origin v1.0.1`。

`Publish to npm` 工作流会校验标签与 `package.json` 的版本一致，跑完测试后发布，再把 `v<major>` 标签（如 `v1`）指向新版本，所以消费方引用的 `@v1` 总是对应最新的小版本。该版本已经在 npm 上时会跳过发布，重复推送标签不会报错。

自动发布依赖 npm 的 Trusted Publisher，在 npm 包的 Settings → Trusted publishing 里配置：`PZRvm`、`electron-release-kit`、`publish-npm.yml`，并勾选允许 `npm publish`（不勾选时只允许暂存发布）。npm 保存时不校验配置，新配置还必须在 2 天内成功发布一次才算生效，否则过期，需要删除后重建。

首次发布只能在本机执行 `npm login` 和 `npm publish`。npm 要求发布者账号开启两步验证，发布时需要验证，没有开启时会返回 403。如果发布后包页面上只有占位版本 `0.0.0-stage`，说明它进入了 npm 的暂存区，要由维护者批准后才公开：在 npmjs.com 的 Staged Packages 页点击 Approve，或执行 `npm stage approve <stage-id>`。

## 示例应用

`examples/plain` 是一个无打包器的最小 Electron 应用，用来演示接入方式，也被自测用作发布流程演练的对象。
