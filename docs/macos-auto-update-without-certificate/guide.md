# Can Electron update on macOS without an Apple Developer certificate?

Yes, for an app that already embeds Sparkle and trusts your EdDSA public key. This verifies subsequent update archives. It does not provide Apple notarization or remove Gatekeeper checks.

## Check your signing setup

On a trusted local Mac with SPARKLE_PUBLIC_ED_KEY and SPARKLE_PRIVATE_KEY already set, run the key check. In GitHub Actions store the public value as a variable and the private value as a secret. Keep an offline backup.

```bash
npx erk keys check
```

## What happens to existing installations?

An older build with no Sparkle bridge cannot use this path on its own. Users must first install a compatible build manually. Keep the key pair stable so installed apps can verify future archives.

## How can I verify the demo?

Inspect the ZIP signature recorded in the appcast and the ZIP in v1.0.1. On a test Mac with the v1.0.0 demo installed, choose Check for Updates. Confirm the version after restart. Follow your organization’s first-install policy.

- [Project documentation](https://github.com/PZRvm/electron-release-kit/blob/main/docs/en/faq.md)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/#start)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Connect Sparkle to the Electron main process](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)
