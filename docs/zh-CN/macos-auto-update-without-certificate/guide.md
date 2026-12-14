# Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？

使用 Sparkle 验证更新包时，无需 Apple 开发者证书。已安装的应用必须包含 Sparkle 并信任你的 EdDSA 公钥。更新签名不能代替 Apple 公证，也不会取消 Gatekeeper 检查。

## 检查签名配置

在可信的本地 Mac 上设置好 SPARKLE_PUBLIC_ED_KEY 和 SPARKLE_PRIVATE_KEY 后，运行以下命令核对密钥。GitHub Actions 中将公钥存为变量、私钥存为机密，并离线备份。

```bash
npx erk keys check
```

## 已经安装旧版本的用户怎么办？

没有集成 Sparkle 的旧版无法自行使用此更新方式。用户需要先手动安装一个兼容版本。后续沿用同一对密钥，已安装的客户端才能验证更新包。

## 怎样验证示例？

查看 v1.0.1 的 appcast 中的签名和对应 ZIP。在已安装示例 v1.0.0 的测试 Mac 上点击检查更新，重启后确认版本。首次安装请遵守所在组织的安全要求。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/faq.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[在 Electron 主进程接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)
