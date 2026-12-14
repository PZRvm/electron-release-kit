# electron-builder 如何发布带作用域的 npm 包？

保留 npm 包名，另给安装包指定文件名前缀。Electron Release Kit 从应用目录的 release-kit.config.json 读取 artifacts.baseName。

## 给带作用域的包名指定文件名

假设包名为 @acme/desktop，将下面的 JSON 保存到 package.json 旁边的 release-kit.config.json。包名中的斜杠不能直接用于单个文件名。

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## 发布仓库应该在哪里配置？

检查 electron-builder 的 publish 配置或 package.json 的 repository 字段。应用内更新器必须指向接收发布产物的同一个公开仓库。

## 项目已有 afterPack 怎么办？

运行 erk build 时会自动串接原有钩子。直接调用 electron-builder 时，使用工具包的钩子，并在 hooks.afterPack 指向原脚本。避免重复注册同一钩子。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
