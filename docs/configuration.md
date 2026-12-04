# 配置

所有配置都可以省略。`release-kit.config.json` 放在应用目录下，也就是工作流输入 `working-directory` 指向的目录；也支持 `release-kit.config.mjs` 和 `release-kit.config.cjs`。

## `release-kit.config.json`

```jsonc
{
  "releaseNotes": {
    "file": "changelogs/**/release-notes-v<version>.md", // 模板，必须含 <version>
    "strict": true, // false：文件缺失时用带发布页链接的说明，不阻断
    "maxLength": 12000
  },
  "releaseInputs": {
    "paths": [], // 打包输入范围；留空表示除 ignore 外的全部文件
    "ignore": ["**/*.md", "docs/**", ".github/**", "LICENSE"]
  },
  "hooks": { "afterPack": "" }, // 直接运行 electron-builder 时，用它串接你自己的钩子
  "artifacts": { "baseName": "" }, // 包名带作用域或大写时，用它指定安装包文件名
  "release": { "bodyFooter": "" }, // 自定义 Release 页脚，可用 <version> <commit> <repository>
  "sparkle": {
    "deploymentTarget": "13.0",
    "patchExecutableUUID": true, // 按 appId 派生稳定的 LC_UUID，避免本地网络权限串用
    "localizedDisplayNames": {}, // 例：{ "zh_CN": "示例应用", "en": "Example App" }
    "infoPlist": {}, // 追加或覆盖 Info.plist 里的 Sparkle 键
    "headers": "kit", // 见「工作原理」里的 Electron headers 策略
    "loadSmoke": "warn", // warn | required | off
    "allowInsecureFeed": false // 本地联调时允许 SPARKLE_FEED_URL 为非 HTTPS
  }
}
```

几项常用说明：

- `artifacts.baseName`：包名带作用域或含大写字母、不能直接当文件名时，用它指定安装包文件名。
- `hooks.afterPack`：只有直接运行 `electron-builder` 时才需要，见[本地打包](./how-it-works.md#本地打包)。
- `sparkle.headers`：取值见 [Electron headers 策略](./how-it-works.md#electron-headers-策略)。
- `sparkle.allowInsecureFeed`：只用于[本地联调更新](./faq.md#本地联调更新)。
- `sparkle.infoPlist`：`SUPublicEDKey`、`SUFeedURL`、`LSMinimumSystemVersion` 由 kit 维护，不能在这里覆盖。

## 工作流输入

| 输入                                                         | 默认值                                         | 说明                                                 |
| ------------------------------------------------------------ | ---------------------------------------------- | ---------------------------------------------------- |
| `build-command`                                              | 必填                                           | 生产构建命令                                         |
| `sparkle-public-ed-key`                                      | 必填                                           | Sparkle 公钥，不是机密                               |
| `lint-command`                                               | 空                                             | 构建前的检查命令                                     |
| `install-command`                                            | `npm ci`                                       | 安装依赖的命令                                       |
| `node-version` / `node-cache`                                | `22` / `npm`                                   | 传给 `actions/setup-node`，`node-cache` 留空则不缓存 |
| `working-directory`                                          | `.`                                            | 应用所在目录                                         |
| `output-directory`                                           | `dist`                                         | electron-builder 的输出目录                          |
| `head-branch`                                                | 空                                             | 只允许来自该分支的已合并 PR 触发发布                 |
| `macos-arm64-runner` / `macos-x64-runner` / `windows-runner` | `macos-15` / `macos-15-intel` / `windows-2025` | 运行环境                                             |
| `dry-run`                                                    | `false`                                        | 只构建并校验，不创建标签和 Release                   |

机密：`SPARKLE_PRIVATE_KEY`（必填）。

发布只认本仓库的已合并 PR；`head-branch` 留空时不限制来源分支。
