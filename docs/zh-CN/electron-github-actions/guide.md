# 用 GitHub Actions 自动发布 Electron 应用

用 GitHub Actions 实现 Electron 自动发版。运行 npx erk init 生成工作流，先用 dry-run 演练打包与校验，再发布到 GitHub Releases。

在 Electron Release Kit（ERK）生成的工作流中，同仓库的 PR 合入发布分支后触发发布。入口任务需要 contents: write。可复用工作流为各平台的打包任务分配只读权限，只有最后的发布任务可以写入仓库。

## 可直接复制的 .github/workflows/release.yml 调用工作流

这是 npx erk init 生成的标准调用文件。它固定引用 @v1.8.0，按配置并行打包各平台，并在所有附件通过大小与 SHA-256 校验后原子发布。

```yaml
name: Release

on:
  pull_request:
    branches: ['main']
    types: [closed]

jobs:
  release:
    if: >-
      github.event.pull_request.merged == true &&
      github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.8.0
    permissions:
      contents: write
    with:
      build-command: 'npm run build'
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

## 核心工作流输入、机密与版本引用

| 配置项                  | 配置位置         | 用途与默认值                                                                     |
| ----------------------- | ---------------- | -------------------------------------------------------------------------------- |
| build-command           | with:            | 必填，打包前执行的生产构建命令（如 npm run build）                               |
| sparkle-public-ed-key   | GitHub Variables | 写入 Info.plist 的 EdDSA 公钥；当 targets 不包含 macOS 时可留空                  |
| SPARKLE_PRIVATE_KEY     | GitHub Secrets   | 用于签名 macOS 更新 ZIP。开启 sparkle.signedFeed 后还会签名 appcast 和发布说明。 |
| working-directory       | with:            | Monorepo 中应用所在目录（默认 .），也是读取 release-kit.config.json 的目录       |
| head-branch             | with:            | 可选的来源分支过滤，只发布从指定分支（如 dev）合并的 PR                          |
| dry-run                 | with:            | 设为 true 时完整执行打包、签名和校验，但不打 tag 也不创建 Release（默认 false）  |
| uses: ...@v1.8.0 与 @v1 | 调用任务         | erk init 默认固定与依赖一致的版本标签；加 --workflow-ref v1 可跟随小版本自动前移 |

## 预览多项目仓库的工作流

在仓库根目录预览工作流。示例应用位于 apps/desktop，只有从 dev 合入 main 才触发发布。应用在根目录时省略 --working-directory。去掉 --print 后运行即可生成 .github/workflows/release.yml。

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

- [配置指南](https://pzrvm.github.io/electron-release-kit/zh-CN/configuration/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [如何配置 electron-builder 打包并发布到 GitHub？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
- [按架构打包 Electron 的 macOS、Windows 和 Linux 版本](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)

## 相关指南

[Electron 打包发布：如何将应用上传到 GitHub Releases？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)
