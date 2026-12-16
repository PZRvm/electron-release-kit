/** 供本地试用工具使用的底层接口：下载并校验 Sparkle SDK、用官方 sign_update 签名、渲染与校验 appcast。 */
export interface SparkleRepository {
  owner: string
  repo: string
}

export type SparkleArch = 'arm64' | 'x64'

export interface AppcastInput {
  /**
   * 更新包的基础名，只用于推导缺省的更新包与发布说明文件名（见 archiveName / notesName）。
   * 两个文件名都显式给出时（自托管发布写真实文件名）可以省略。
   */
  baseName?: string
  productName: string
  version: string
  /**
   * 应用实际的 CFBundleVersion。带构建号时它与 version 不同：Sparkle 按它比较新旧（`sparkle:version`），
   * version 只用来展示（`sparkle:shortVersionString`）。不给时两者相同。
   * 只能是以点分隔的非负整数（每个分量不带前导零、不超过有符号 64 位整数），例如 `1.2.3.7`、`20261207`。
   */
  buildVersion?: string
  arch: SparkleArch
  /** 更新 ZIP 的字节数。 */
  length: number
  /** signArchive 返回的 Base64 签名。 */
  signature: string
  /** RFC 1123 格式的发布时间。 */
  date: string
  /** GitHub 仓库：feed / 发布页 / 缺省附件地址都由它推导。自托管发布没有它时必须给出 downloadBase。 */
  repository?: SparkleRepository
  minimumSystemVersion: string
  /**
   * 更新包与发布说明的下载基址。不给时是 GitHub Release；本地联调时指向本地的 HTTP 服务。
   * validateAppcast 给出它时，appcast 里的地址必须与它一致。
   */
  downloadBase?: string
  /**
   * 「完整更新说明」链接（sparkle:fullReleaseNotesLink）。缺省是 GitHub Release 的发布页；
   * 没有 repository 也没有它时，appcast 里不写这个元素。
   */
  releasesUrl?: string
  /**
   * 发布说明的文件名。缺省是 kit 的约定命名（release-notes-v<version>.md）；
   * 自托管发布用它写说明的真实文件名。
   */
  notesName?: string
  /**
   * 更新包的文件名。缺省是 kit 的约定命名（<baseName>-<version>-mac-<arch>.zip）；
   * 自托管发布用它写更新包的真实文件名。
   */
  archiveName?: string
  /**
   * 发布说明的 EdDSA 签名与字节数。两者都给出时，会写进 sparkle:releaseNotesLink 的属性
   * （sparkle.signedFeed 时 Sparkle 校验发布说明）。
   */
  notesSignature?: string
  notesLength?: number
  /**
   * 更新源自身的 EdDSA 签名。给出时在文件末尾追加 Sparkle 的签名注释块
   * （sparkle.signedFeed 打开时，官方工具按这个格式渲染）。
   */
  feedSignature?: string
}

/** generateAppcast 与 validateArchive 共用的目标描述：逐项取自构建清单。 */
export interface AppcastTarget {
  baseName: string
  productName: string
  version: string
  arch: SparkleArch
  repository: SparkleRepository
  minimumSystemVersion: string
  /**
   * 应用的 CFBundleIdentifier，取自构建清单。给出时逐项比对；不给出时不比对这一项。
   * kit 的发布流程总是给出它。
   */
  appId?: string
  /** 应用实际的 CFBundleVersion，取自构建清单。给出时逐项比对；不给出时它必须等于 version。 */
  buildVersion?: string
  /** 写进应用 Info.plist 的更新配置。 */
  sparkle: { feedUrl: string; publicKey: string; policy: Record<string, boolean | number | string> }
}

/**
 * validateAppcast 的期望值：appcast 里除签名、大小、发布时间之外的内容都由它决定，
 * 签名与大小由归档本身约束。
 */
export type AppcastExpectation = Omit<AppcastInput, 'length' | 'signature' | 'date'> & {
  /**
   * 发布时间，取自构建清单的 builtAt。给出时逐字比对，appcast 的日期被改动就会被拒绝；
   * 不给出时（没有构建清单的本地试用）只要求它是合法日期。
   */
  date?: string
}

/** 下载并校验 sdk/sparkle.json 钉死的 Sparkle SDK，返回解包后的目录。 */
export function prepareSparkleSdk(options: {
  projectDir: string
  log?: (message: string) => void
}): string

/** GitHub Release 的 feed、下载与发布页地址。downloadBase 是本地联调或自托管时的附件下载基址。 */
export function releaseUrls(
  repository: SparkleRepository,
  options?: { downloadBase?: string }
): {
  feed: (arch: string) => string
  download: (version: string) => string
  releases: string
}

/** 渲染 kit 约定的单版本 appcast。 */
export function renderAppcast(input: AppcastInput): string

/**
 * 用官方 sign_update 给更新包签名。私钥取自 options.privateKey 或环境变量 SPARKLE_PRIVATE_KEY
 * （参数优先，供不想到处传环境变量的调用方），只经 stdin 传入。sdkRoot 是 prepareSparkleSdk 的返回值。
 */
export function signArchive(
  file: string,
  sdkRoot: string,
  options?: { privateKey?: string }
): string

/** 校验更新 ZIP 里应用的 Info.plist 与主程序，必须与目标逐项一致（类型也要相同）；不符时抛错。 */
export function validateArchive(file: string, expected: AppcastTarget): void

/** 校验目录里的 appcast：逐字重建比较，再核对归档大小与 EdDSA 签名；不符时抛错。 */
export function validateAppcast(
  directory: string,
  expected: AppcastExpectation,
  options?: { key?: string }
): void
