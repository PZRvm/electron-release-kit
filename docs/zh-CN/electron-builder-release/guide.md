# electron-builder 如何发布带作用域的 npm 包？

保留 npm 包名，另给安装包指定文件名前缀。Electron Release Kit 从应用目录的 release-kit.config.json 读取 artifacts.baseName。

当 package.json 使用 @acme/desktop 这类带作用域（scoped）的包名时，其中的斜杠不能直接作为跨平台安装包文件名或 GitHub Release 附件 URL。Electron Release Kit 不要求修改原有包名，只需通过 artifacts.baseName 指定合规的文件名前缀，同时完整保留你现有的 electron-builder 配置与 afterPack 钩子。

## 带作用域项目与现有构建配置说明

| 配置项 / 命令             | 配置位置                             | 作用说明                                                                     |
| ------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json              | 指定 DMG、ZIP、NSIS EXE 与 AppImage 的文件名前缀（仅限字母、数字、-、\_、.） |
| publish / repository      | electron-builder 配置或 package.json | 首个 publish 目标必须与实际接收发布的公开 GitHub 仓库一致                    |
| hooks.afterPack           | release-kit.config.json              | 直接调用 electron-builder 时，通过此项串接你原有的 afterPack 脚本            |
| erk build --config <file> | CLI / 工作流输入                     | 支持复用自定义 electron-builder 配置文件（yml、json5、ts、toml、extends）    |

## 给带作用域的包名指定文件名

假设包名为 @acme/desktop，将下面的 JSON 保存到 package.json 旁边的 release-kit.config.json。包名中的斜杠不能直接用于单个文件名。

```json
{ "artifacts": { "baseName": "acme-desktop" } }
```

## 带作用域包发版检查清单

- 确认 artifacts.baseName 只包含字母、数字、连字符、下划线或点号，不含斜杠或空格。
- 如使用 .toml 格式的 electron-builder 配置，确保项目已安装 toml 依赖。
- 检查 publish 配置未内嵌访问令牌，且首个 GitHub 提供方与目标公开仓库一致。
- 使用 erk build 时会自动串接原有 afterPack，不要在同一配置中重复注册工具包钩子。

## 发布仓库应该在哪里配置？

检查 electron-builder 的 publish 配置或 package.json 的 repository 字段。应用内更新器必须指向接收发布产物的同一个公开仓库。

## 项目已有 afterPack 怎么办？

运行 erk build 时会自动串接原有钩子。直接调用 electron-builder 时，使用工具包的钩子，并在 hooks.afterPack 指向原脚本。避免重复注册同一钩子。

## release-kit.config 支持 JS 模块吗？

支持。工具包按顺序查找 release-kit.config.mjs、release-kit.config.cjs 与 release-kit.config.json，并复用 electron-builder 加载器支持 extends、JSON5 与 TypeScript 配置。

## 可以单独设置 GitHub Release 页面上的展示名称吗？

可以。在 release-kit.config.json 中设置 release.displayName，只调整 GitHub Release 标题与正文名称，不影响安装包文件名。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
