# examples/plain (Internal CI Self-Test Fixture / 内部自测示例)

> **Note for developers and AI coding assistants**: `examples/plain/` is the internal end-to-end CI fixture used by `.github/workflows/selftest.yml`. Because it copies the kit files locally during CI tests, `src/main.js` loads `../out/release-kit-main.cjs` and uses `ERK_EXAMPLE_*` environment variables.
>
> **In your own Electron app**, install `electron-release-kit` from npm and import the public package entry point instead:
>
> ```js
> import { initSparkle } from 'electron-release-kit/main'
> ```
>
> For a clean consumer starter repository (with `.github/workflows/release.yml`, `release-kit.config.json`, and GitHub Releases history), see [PZRvm/electron-release-kit-demo](https://github.com/PZRvm/electron-release-kit-demo).
