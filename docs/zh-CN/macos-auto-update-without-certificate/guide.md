# Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？

使用 Sparkle 验证更新包时，无需 Apple 开发者证书。已安装的应用必须包含 Sparkle 并信任你的 EdDSA 公钥。更新签名不能代替 Apple 公证，也不会取消 Gatekeeper 检查。

Electron 默认的 macOS 更新机制依赖 Squirrel.Mac，在未购买苹果签名证书或仅做 ad-hoc 签名时会报 Could not get code signature for running application 而更新失败。Electron Release Kit（ERK）通过嵌入官方 Sparkle 框架并使用 EdDSA（Ed25519）签名验证更新包，让应用本体仅做免费 ad-hoc 签名（identity: "-"）即可完成下载、验签与重启升级；未来购买证书后也可无缝接入。

## 为 ad-hoc 签名的 macOS 应用生成 EdDSA 密钥

在本地可信终端运行一次 npx erk keys generate --stdout。未传入 Apple 证书机密时，ERK 会自动采用 ad-hoc 签名（identity: "-"），并将公钥写入 Info.plist。

```bash
# 1. Generate an EdDSA (Ed25519) keypair once
npx erk keys generate --stdout

# 2. Store line 1 in GitHub Variable SPARKLE_PUBLIC_ED_KEY
# 3. Store line 2 in GitHub Secret SPARKLE_PRIVATE_KEY
# Without CSC_LINK, erk build uses mac.identity: "-" (ad-hoc) automatically
```

## Squirrel.Mac 与 Sparkle EdDSA 方案对比

| 对比维度                   | Squirrel.Mac (electron-updater) | Sparkle + EdDSA (electron-release-kit)                |
| -------------------------- | ------------------------------- | ----------------------------------------------------- |
| Apple 开发者证书（$99/年） | macOS 自动更新必需              | 非必需（默认采用 ad-hoc 签名 identity: "-"）          |
| 更新包安全校验             | 依赖 Apple 代码签名体系         | Sparkle 校验 EdDSA（Ed25519）公私钥签名               |
| 用户首次下载安装           | 需签名与公证才无拦截提示        | 需手动安装首个版本，并按 Gatekeeper 提示首次放行      |
| 后续版本自动更新           | 无证书或 ad-hoc 签名会被拦截    | 应用内原生弹窗下载、EdDSA 验签、自动替换并重启        |
| 后续补齐 Apple 证书        | 需从头配置签名发布流            | 直接传入 macos-certificate 机密即可，无需改动更新代码 |

## 检查签名配置

在可信的本地 Mac 上设置好 SPARKLE_PUBLIC_ED_KEY 和 SPARKLE_PRIVATE_KEY 后，运行以下命令核对密钥。GitHub Actions 中将公钥存为变量、私钥存为机密，并离线备份。

```bash
npx erk keys check
```

## EdDSA 密钥与首次安装核对清单

- 使用 npx erk keys generate 生成密钥对，并将 SPARKLE_PRIVATE_KEY 离线永久备份。
- 切勿随意更换密钥对：已安装的客户端只信任打包时写入 Info.plist 的公钥。
- 未做 Apple 公证时，在应用发布说明中提醒用户首次打开需通过 Gatekeeper 放行（右键 → 打开，或系统设置 → 隐私与安全性）。
- 如果未来购买了 Apple Developer ID 证书，只需补充 macos-certificate 机密即可复用同一套流程。

## 已经安装旧版本的用户怎么办？

没有集成 Sparkle 的旧版无法自行使用此更新方式。用户需要先手动安装一个兼容版本。后续沿用同一对密钥，已安装的客户端才能验证更新包。

## 怎样验证示例？

查看 v1.0.1 的 appcast 中的签名和对应 ZIP。在已安装示例 v1.0.0 的测试 Mac 上点击检查更新，重启后确认版本。首次安装请遵守所在组织的安全要求。

## EdDSA 签名能代替 Apple 公证吗？

不能。EdDSA 负责向 Sparkle 证明更新 ZIP 未被篡改且来自你的私钥；只有 Apple 开发者证书签名并公证，才能免除用户首次下载 DMG 时的 Gatekeeper 提示。

## 如果更新包被篡改了会怎样？

Sparkle 会在安装前拒绝该更新包，不会触发 will-install，而是发出带有 signature: true 的 cycle-finished 事件。

## 首次打开提示“已损坏，无法打开”或 Gatekeeper 拦截怎么办？

未公证应用首次通过浏览器下载的 DMG 会带有隔离属性。用户只需在首次安装时右键 → 打开（或执行一次 xattr -cr /Applications/你的应用.app）放行，之后通过 Sparkle + EdDSA 下发的应用内更新不会再次触发拦截。

- [常见问题](https://pzrvm.github.io/electron-release-kit/zh-CN/faq/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)
- [Electron 自动更新选 Sparkle 还是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[在 Electron 主进程接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)
