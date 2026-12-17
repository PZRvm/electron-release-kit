# Can Electron update on macOS without an Apple Developer certificate?

Yes, for an app that already embeds Sparkle and trusts your EdDSA public key. This verifies subsequent update archives. It does not provide Apple notarization or remove Gatekeeper checks.

Electron's default macOS updater relies on Squirrel.Mac, which fails on ad-hoc signed apps with Could not get code signature for running application. By replacing Squirrel.Mac with the official Sparkle framework and EdDSA (Ed25519) signatures, Electron Release Kit (ERK) lets macOS apps with ad-hoc signing (identity: "-") verify and install updates automatically without paying for an Apple Developer ID certificate, while staying ready to adopt one later.

## Generate EdDSA keys for ad-hoc signed macOS updates

Run npx erk keys generate --stdout once on a trusted machine. ERK automatically selects ad-hoc signing (identity: "-") when no Apple certificate secret is passed, and embeds your EdDSA public key into Info.plist.

```bash
# 1. Generate an EdDSA (Ed25519) keypair once
npx erk keys generate --stdout

# 2. Store line 1 in GitHub Variable SPARKLE_PUBLIC_ED_KEY
# 3. Store line 2 in GitHub Secret SPARKLE_PRIVATE_KEY
# Without CSC_LINK, erk build uses mac.identity: "-" (ad-hoc) automatically
```

## Squirrel.Mac vs Sparkle EdDSA without an Apple certificate

| Capability                       | Squirrel.Mac (electron-updater)        | Sparkle + EdDSA (electron-release-kit)                     |
| -------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| Apple Developer ID ($99/yr)      | Required for macOS auto-updates        | Optional (falls back to ad-hoc identity: "-")              |
| Update archive verification      | Relies on Apple code signature         | EdDSA (Ed25519) key pair verified by Sparkle               |
| First launch on user's Mac       | Requires notarization for zero prompts | Requires manual first install + Gatekeeper allow once      |
| Subsequent app updates           | Blocked if unsigned or ad-hoc signed   | Downloads, verifies EdDSA, replaces, and relaunches        |
| Upgrading to Apple signing later | N/A                                    | Pass macos-certificate secret without changing update code |

## Check your signing setup

On a trusted local Mac with SPARKLE_PUBLIC_ED_KEY and SPARKLE_PRIVATE_KEY already set, run the key check. In GitHub Actions store the public value as a variable and the private value as a secret. Keep an offline backup.

```bash
npx erk keys check
```

## EdDSA key and Gatekeeper safety checklist

- Generate keys with npx erk keys generate and store SPARKLE_PRIVATE_KEY offline as a permanent backup.
- Never lose or rotate the key pair casually: installed apps only trust the public key baked into Info.plist.
- Document first-launch Gatekeeper allowance (Right-click -> Open or System Settings -> Privacy & Security) in your README for un-notarized builds.
- If you ship an Apple Developer certificate later, pass secrets.macos-certificate without rewriting your updater.

## What happens to existing installations?

An older build with no Sparkle bridge cannot use this path on its own. Users must first install a compatible build manually. Keep the key pair stable so installed apps can verify future archives.

## How can I verify the demo?

Inspect the ZIP signature recorded in the appcast and the ZIP in v1.0.1. On a test Mac with the v1.0.0 demo installed, choose Check for Updates. Confirm the version after restart. Follow your organization’s first-install policy.

## Does EdDSA replace Apple notarization?

No. EdDSA cryptographically proves that an update archive was signed by your private key so Sparkle can install it safely, but only an Apple Developer ID signature and notarization remove first-launch Gatekeeper prompts.

## What happens if an update archive is tampered with?

Sparkle rejects the archive before installation and emits a cycle-finished event with signature: true instead of will-install.

## How should users handle the first-launch "App is damaged" or Gatekeeper prompt?

Un-notarized DMGs downloaded from a browser receive macOS quarantine on first install. Users can Right-click -> Open (or run xattr -cr /Applications/YourApp.app once). Subsequent Sparkle EdDSA in-app updates do not re-trigger Gatekeeper.

- [FAQ & Debugging](https://pzrvm.github.io/electron-release-kit/faq/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)
- [Sparkle or electron-updater for Electron?](https://pzrvm.github.io/electron-release-kit/electron-updater-alternatives/)
- [Demo releases v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [Demo releases v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [Successful build](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## Related guide

[Connect Sparkle to the Electron main process](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)

[HTML](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)
