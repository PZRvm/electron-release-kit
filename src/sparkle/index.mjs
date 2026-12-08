// 供本地试用工具使用的底层接口：下载并校验 Sparkle SDK、用官方 sign_update 签名、渲染与校验 appcast。
// 正式发布不需要它们，erk 命令已经覆盖；需要自己构造新旧版本、给打补丁的应用签名时才用。
export { prepareSparkleSdk } from '../lib/sparkle/sparkle-sdk.mjs'
export {
  releaseUrls,
  renderAppcast,
  signArchive,
  validateAppcast,
  validateArchive
} from '../lib/update/appcast.mjs'
