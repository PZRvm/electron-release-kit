# 如何配置 electron-builder 打包并发布到 GitHub？

用 Electron Release Kit 发布应用时，如何配置 electron-builder 的 publish、为带作用域的 npm 包指定安装包名称，并保留已有的 afterPack 钩子？

将 publish 的第一个 provider 指向接收版本的公开 GitHub 仓库。erk build 默认给 electron-builder 传入 --publish never。打包阶段生成安装包并写入更新源地址，等各平台产物都通过校验，ERK 再统一上传。

## 在 electron-builder.yml 中配置 GitHub 发布仓库

把 acme 和 desktop 换成仓库所有者和仓库名。不要在文件中填写令牌。Windows 和 Linux 打包后，可查看成品中的 resources/app-update.yml，确认更新源指向正确的仓库。

```yaml
publish:
  provider: github
  owner: acme
  repo: desktop
```

## 带作用域项目与现有构建配置说明

| 配置项 / 命令             | 配置位置                             | 作用说明                                                                     |
| ------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| artifacts.baseName        | release-kit.config.json              | 指定 DMG、ZIP、NSIS EXE 与 AppImage 的文件名前缀（仅限字母、数字、-、\_、.） |
| publish / repository      | electron-builder 配置或 package.json | 首个 publish 目标必须与实际接收发布的公开 GitHub 仓库一致                    |
| hooks.afterPack           | release-kit.config.json              | 直接调用 electron-builder 时，通过此项串接你原有的 afterPack 脚本            |
| erk build --config <file> | CLI                                  | 支持复用自定义 electron-builder 配置文件（yml、json5、ts、toml、extends）    |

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

ERK 按顺序查找 release-kit.config.mjs、release-kit.config.cjs 和 release-kit.config.json。TypeScript 支持适用于独立的 electron-builder 配置，ERK 通过项目安装的 electron-builder 加载它。

## 可以单独设置 GitHub Release 页面上的展示名称吗？

可以。在 release-kit.config.json 中设置 release.displayName，只调整 GitHub Release 标题与正文名称，不影响安装包文件名。

- [配置指南](https://pzrvm.github.io/electron-release-kit/zh-CN/configuration/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [Electron 打包发布：如何将应用上传到 GitHub Releases？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)
- [按架构打包 Electron 的 macOS、Windows 和 Linux 版本](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
