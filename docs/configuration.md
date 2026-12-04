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
  "artifacts": {
    "baseName": "", // 包名带作用域或大写时，用它指定安装包文件名
    "allowVersionOverride": false // 允许应用版本与 package.json 不同，仅用于本地试用构建
  },
  "release": { "bodyFooter": "" }, // 自定义 Release 页脚，可用 <version> <commit> <repository>
  "sparkle": {
    "bridge": "", // 项目自己的原生桥源码路径（.m），留空用 kit 的最小桥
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

## 使用项目自己的原生桥

kit 自带的桥是最小设计：用官方 `SPUStandardUserDriver` 的标准更新窗口，只上报几个关键事件。应用如果需要在安装前做自己的放行或取消，可以实现 `SPUUserDriver`，再把源码路径填进 `sparkle.bridge`。路径相对于应用目录，必须是现成的 `.m` 文件。

这时 kit 照样负责下载并校验 Sparkle SDK 与 headers、编译、嵌入 `Sparkle.framework`、写 Info.plist 和签名；编译参数与 kit 自带的桥相同，链接 `Cocoa` 和 `Sparkle` 两个框架。桥会被放到应用的 `Contents/Resources/sparkle/bridge.node`，加载冒烟只验证它能被应用里的 Electron 加载，不检查它导出什么。

## 本地试用构建

需要构造新旧两个版本来演练升级时，通常会用 electron-builder 的 `extraMetadata.version` 写入临时版本号，并把更新源指向本地服务。为此准备一份单独的配置，例如：

```json
{
  "artifacts": { "allowVersionOverride": true },
  "sparkle": {
    "allowInsecureFeed": true,
    "infoPlist": { "MSBSparkleTestBuild": true }
  }
}
```

再用环境变量 `ERK_KIT_CONFIG` 指向它，kit 就不读应用目录下的 `release-kit.config.*` 了。`allowVersionOverride` 打开后，构建清单与 appcast 以应用的实际版本号为准；它只应该出现在试用配置里，正式发布仍要求应用版本与 `package.json` 一致。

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
