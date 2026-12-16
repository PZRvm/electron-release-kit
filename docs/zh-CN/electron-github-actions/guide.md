# 用 GitHub Actions 自动发布 Electron 应用

在应用仓库中保留一份简短的入口工作流。符合条件的 PR 合并后，它调用 Electron Release Kit 的可复用工作流，完成打包与发布。

手写多平台 GitHub Actions YAML 往往导致各系统重复脚本、签名机密暴露给构建脚本，或在单个运行器失败时发布残缺产物。使用 erk init 生成简短入口工作流后，所有打包都在只读任务中并行执行，只有最后的隔离发布任务才持有 contents: write 权限。

## 核心工作流输入、机密与版本引用

| 配置项                  | 配置位置         | 用途与默认值                                                                     |
| ----------------------- | ---------------- | -------------------------------------------------------------------------------- |
| build-command           | with:            | 必填，打包前执行的生产构建命令（如 npm run build）                               |
| sparkle-public-ed-key   | GitHub Variables | 写入 Info.plist 的 EdDSA 公钥；当 targets 不包含 macOS 时可留空                  |
| SPARKLE_PRIVATE_KEY     | GitHub Secrets   | 仅注入 macOS 收尾阶段用于签名 appcast 的私钥，其他任务不可见                     |
| working-directory       | with:            | Monorepo 中应用所在目录（默认 .），也是读取 release-kit.config.json 的目录       |
| head-branch             | with:            | 可选的来源分支过滤，只发布从指定分支（如 dev）合并的 PR                          |
| dry-run                 | with:            | 设为 true 时完整执行打包、签名和校验，但不打 tag 也不创建 Release（默认 false）  |
| uses: ...@v1.7.1 与 @v1 | 调用任务         | erk init 默认固定与依赖一致的版本标签；加 --workflow-ref v1 可跟随小版本自动前移 |

## 预览多项目仓库的工作流

先安装工具包。示例指定应用目录 apps/desktop，只接受从 dev 合并到 main 的 PR。应用在根目录时省略 --working-directory。去掉 --print 可生成 .github/workflows/release.yml。

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## GitHub Actions 配置核对清单

- 确认 SPARKLE_PUBLIC_ED_KEY 放在仓库 Variables（而非 Secrets），SPARKLE_PRIVATE_KEY 放在 Secrets。
- 在调用工作流中保留 contents: write 权限，确保最终发布阶段可创建标签和 Release。
- 保持 uses: 引用的标签与 package.json 中安装的 electron-release-kit 版本一致。
- 首次接入 Monorepo 或调整参数时，可先用 dry-run: true 演练整条流水线。

## 可以只演练不发布吗？

在调用任务的 with 中设置 dry-run 为 true。它会构建并校验附件，不创建标签或 GitHub Release。保留检查 PR 已合并、来源仓库相同的条件。

## 更新 npm 包后要改哪里？

用 npm ls electron-release-kit 查看安装版本，与 uses 中的标签比对。生成的工作流默认固定版本，升级依赖时同步调整标签，若失败则检查日志中的能力不匹配提示。

## 只发布 Windows 或 Linux 时还需要 Sparkle 密钥吗？

不需要。自 1.4.0 起，只要 targets 中不含 macOS 目标，sparkle-public-ed-key 和 SPARKLE_PRIVATE_KEY 都可以留空。

## 已有 Apple 或 Windows 签名证书怎么传入？

将 Base64 编码的证书和密码存入仓库 Secrets，并在调用工作流时通过 macos-certificate / macos-certificate-password 或 windows-certificate / windows-certificate-password 传入。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)

## 相关指南

[如何把 Electron 安装包发布到 GitHub Release](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)
