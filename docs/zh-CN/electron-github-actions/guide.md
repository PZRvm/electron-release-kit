# 用 GitHub Actions 自动发布 Electron 应用

在应用仓库中保留一份简短的入口工作流。符合条件的 PR 合并后，它调用 Electron Release Kit 的可复用工作流，完成打包与发布。

## 预览多项目仓库的工作流

先安装工具包。示例指定应用目录 apps/desktop，只接受从 dev 合并到 main 的 PR。应用在根目录时省略 --working-directory。去掉 --print 可生成 .github/workflows/release.yml。

```bash
npx erk init --print --branch main --head-branch dev \
  --working-directory apps/desktop --build-command "npm run build"
```

## 可以只演练不发布吗？

在调用任务的 with 中设置 dry-run 为 true。它会构建并校验附件，不创建标签或 GitHub Release。保留检查 PR 已合并、来源仓库相同的条件。

## 更新 npm 包后要改哪里？

用 npm ls electron-release-kit 查看安装版本，与 uses 中的标签比对。生成的工作流默认固定版本，升级依赖时同步调整标签，若失败则检查日志中的能力不匹配提示。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)

## 相关指南

[如何把 Electron 安装包发布到 GitHub Release](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)
