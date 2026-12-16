// release-kit.config 的读取、默认值与校验。只使用 Node 内置模块。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { sparklePin } from '../macos/sparkle-pin.mjs'

export const CONFIG_FILES = [
  'release-kit.config.mjs',
  'release-kit.config.cjs',
  'release-kit.config.json'
]
// 版本已被占用时，仅这些路径有变化视为纯文档改动，不要求新版本。
const DEFAULT_RELEASE_INPUTS_IGNORE = ['**/*.md', 'docs/**', '.github/**', 'LICENSE']
// 可直接用于安装包文件名的包名：不带作用域、URL 安全。
const BASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SMOKE_MODES = ['warn', 'required', 'off']

/**
 * 安装包文件名用的包名：release-kit.config 的 artifacts.baseName 优先，其次是 package.json 的 name。
 * 不能用作文件名时直接报错。版本门禁与发布计划用同一个规则。
 */
export function resolveBaseName(config, pkg) {
  const baseName = config.artifacts.baseName || pkg.name
  if (!BASE_NAME.test(baseName)) {
    throw new Error(
      `包名 "${baseName}" 不能用于安装包文件名：请改用字母、数字、-、_、. 组成的无作用域包名，或在 release-kit.config.json 设置 artifacts.baseName`
    )
  }
  return baseName
}
// 一次发布可以包含的构建目标。release-kit.config 的 targets 从中选取，顺序固定。
export const TARGETS = [
  { id: 'mac-arm64', platform: 'darwin', arch: 'arm64' },
  { id: 'mac-x64', platform: 'darwin', arch: 'x64' },
  { id: 'win-x64', platform: 'win32', arch: 'x64' },
  { id: 'win-arm64', platform: 'win32', arch: 'arm64' },
  { id: 'linux-x64', platform: 'linux', arch: 'x64' },
  { id: 'linux-arm64', platform: 'linux', arch: 'arm64' }
]
// 不写 targets 时只构建这三个。Windows arm64 与 Linux 必须显式声明，
// 已有项目升级 kit 后发布的内容不会自己变多。
// targets 可以只写一个平台甚至一个架构（例如只发 Windows），唯一的要求是不能为空。
const DEFAULT_TARGETS = ['mac-arm64', 'mac-x64', 'win-x64']

/** 不配置 targets 时发布的三个目标，按固定顺序给出。 */
export function defaultTargets() {
  return TARGETS.filter((target) => DEFAULT_TARGETS.includes(target.id))
}

export function defaultConfig() {
  return {
    targets: [...DEFAULT_TARGETS],
    releaseNotes: {
      file: 'changelogs/**/release-notes-v<version>.md',
      strict: true,
      maxLength: 12000,
      translations: []
    },
    releaseInputs: { paths: [], ignore: [...DEFAULT_RELEASE_INPUTS_IGNORE] },
    hooks: { afterPack: '' },
    artifacts: { baseName: '', allowVersionOverride: false },
    release: {
      bodyFooter: '',
      displayName: '',
      allowDroppedTargets: false,
      allowRaisedMinimumSystemVersion: false
    },
    sparkle: {
      bridge: '',
      deploymentTarget: sparklePin.deploymentTarget,
      patchExecutableUUID: true,
      localizedDisplayNames: {},
      infoPlist: {},
      headers: 'kit',
      loadSmoke: 'warn',
      allowInsecureFeed: false,
      signedFeed: false
    },
    sparkleOnly: false
  }
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// 默认值决定每个配置项的类型；未知键与非匹配类型直接报错，避免拼写错误被静默忽略。
function merge(base, extra, path) {
  if (extra === undefined) return base
  if (Array.isArray(base)) {
    if (!Array.isArray(extra)) throw new Error(`${path} 应为数组`)
    return extra
  }
  if (path.endsWith('.sparkle.headers') && isPlainObject(extra)) return extra
  if (isPlainObject(base)) {
    if (!isPlainObject(extra)) throw new Error(`${path} 应为对象`)
    const result = { ...base }
    for (const [key, value] of Object.entries(extra)) {
      if (Object.keys(base).length > 0 && !(key in base)) {
        throw new Error(`${path}.${key} 不是可识别的配置项`)
      }
      result[key] = merge(base[key], value, `${path}.${key}`)
    }
    return result
  }
  if (typeof base === 'string' && typeof extra !== 'string') throw new Error(`${path} 应为字符串`)
  if (typeof base === 'boolean' && typeof extra !== 'boolean') throw new Error(`${path} 应为布尔值`)
  if (typeof base === 'number' && typeof extra !== 'number') throw new Error(`${path} 应为数字`)
  return extra
}

export function validateTranslationPath(path) {
  if (
    typeof path !== 'string' ||
    !/\.md$/i.test(path) ||
    /[\\\r\n]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('译文路径必须是仓库内的 Markdown 文件')
  }
}

// 计划由另一台机器读取，语言代码会进入附件路径，必须在两端校验。
export function validateTranslations(entries, templates = false) {
  if (!Array.isArray(entries)) throw new Error('translations 应为数组')
  const seen = new Set()
  for (const item of entries) {
    if (
      !isPlainObject(item) ||
      typeof item.locale !== 'string' ||
      !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/.test(item.locale) ||
      seen.has(item.locale.toLowerCase()) ||
      typeof item.label !== 'string' ||
      !item.label.trim() ||
      /[<>&\[\]\\\r\n]/.test(item.label) ||
      (templates && (typeof item.file !== 'string' || !item.file.includes('<version>')))
    ) {
      throw new Error('translations 需要唯一的 locale、纯文本 label 和带 <version> 的 file 模板')
    }
    if (!templates) validateTranslationPath(item.path)
    seen.add(item.locale.toLowerCase())
  }
}

function validate(config, projectDir) {
  const { releaseNotes, releaseInputs, hooks, artifacts, release, sparkle } = config
  if (!releaseNotes.file.includes('<version>')) {
    throw new Error('releaseNotes.file 必须包含 <version> 占位符')
  }
  if (!(releaseNotes.maxLength > 0)) throw new Error('releaseNotes.maxLength 应为正数')
  validateTranslations(releaseNotes.translations, true)
  if (releaseNotes.translations.length && (!releaseNotes.strict || sparkle.signedFeed)) {
    throw new Error('多语言发布说明需要 strict 校验，且汇总阶段无法为 signedFeed 重签清单')
  }
  if (release.displayName && (!release.displayName.trim() || /[\r\n]/.test(release.displayName)))
    throw new Error('release.displayName 需要单行名称')
  const known = TARGETS.map((target) => target.id)
  if (!Array.isArray(config.targets) || !config.targets.every((id) => known.includes(id))) {
    throw new Error(`targets 只能是 ${known.join(' / ')} 的组合`)
  }
  // 至少要发一个目标，否则工作流没有任何构建可做。
  if (!config.targets.length) {
    throw new Error(`targets 不能为空：至少声明一个发布目标（${known.join(' / ')}）`)
  }
  if (new Set(config.targets).size !== config.targets.length) {
    throw new Error('targets 不能重复')
  }
  for (const [label, list] of [
    ['releaseInputs.paths', releaseInputs.paths],
    ['releaseInputs.ignore', releaseInputs.ignore]
  ]) {
    if (!list.every((item) => typeof item === 'string' && item.trim())) {
      throw new Error(`${label} 应为非空字符串数组`)
    }
  }
  if (artifacts.baseName && !BASE_NAME.test(artifacts.baseName)) {
    throw new Error(`artifacts.baseName 只能使用字母、数字、-、_、.：${artifacts.baseName}`)
  }
  if (sparkle.bridge) {
    // 路径相对于应用目录；构建时直接交给 clang，所以必须是现成的源文件。
    const source = resolve(projectDir, sparkle.bridge)
    if (!sparkle.bridge.endsWith('.m') || !existsSync(source) || !statSync(source).isFile()) {
      throw new Error(
        `sparkle.bridge 应指向应用目录下存在的 Objective-C 源文件（.m）：${sparkle.bridge}`
      )
    }
  }
  if (!/^\d+\.\d+$/.test(sparkle.deploymentTarget)) {
    throw new Error(`sparkle.deploymentTarget 应形如 13.0：${sparkle.deploymentTarget}`)
  }
  for (const [language, name] of Object.entries(sparkle.localizedDisplayNames)) {
    // 反斜杠与双引号同待遇：写 InfoPlist.strings 时不转义，带它们的名字会写出不可解析的 .strings。
    if (!/^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(language) || !/^[^"\\\r\n]+$/.test(name)) {
      throw new Error(`sparkle.localizedDisplayNames 配置无效：${language}`)
    }
  }
  for (const [key, value] of Object.entries(sparkle.infoPlist)) {
    if (
      !/^[A-Za-z][A-Za-z0-9]*$/.test(key) ||
      ['SUPublicEDKey', 'SUFeedURL', 'LSMinimumSystemVersion'].includes(key) ||
      !['string', 'boolean', 'number'].includes(typeof value)
    ) {
      throw new Error(`sparkle.infoPlist 配置无效或为保留键：${key}`)
    }
  }
  // SURequireSignedFeed 由 sparkle.signedFeed 托管：打开 signedFeed 时 kit 自己签发更新源并写这个键，
  // 用户手设既多余又会跟 kit 写入的值打架。签名需要 sparkle.signedFeed: true。
  if (sparkle.infoPlist.SURequireSignedFeed !== undefined) {
    throw new Error(
      'sparkle.infoPlist 不能设置 SURequireSignedFeed：它由 sparkle.signedFeed 托管，请在 release-kit.config.json 设置 sparkle.signedFeed: true，由 kit 签发更新源并写入该键'
    )
  }
  // signedFeed 打开时 kit 把 SUVerifyUpdateBeforeExtraction 一并写成 true：Sparkle 2.10 要求它与
  // SURequireSignedFeed 成对启用，缺了它更新器起不来。infoPlist 里的值排在 kit 写的之后，会把它盖掉。
  if (sparkle.signedFeed && sparkle.infoPlist.SUVerifyUpdateBeforeExtraction === false) {
    throw new Error(
      'sparkle.infoPlist 不能把 SUVerifyUpdateBeforeExtraction 设为 false：sparkle.signedFeed 打开时 Sparkle 要求它与 SURequireSignedFeed 成对启用，关掉后应用的更新器起不来'
    )
  }
  if (sparkle.headers !== 'kit') {
    const headers = sparkle.headers
    if (
      !isPlainObject(headers) ||
      !/^[0-9a-f]{64}$/.test(headers.sha256 || '') ||
      (headers.version !== undefined && typeof headers.version !== 'string') ||
      (headers.url !== undefined && typeof headers.url !== 'string')
    ) {
      throw new Error('sparkle.headers 应为 "kit" 或 { version?, sha256, url? }，其中 sha256 必填')
    }
  }
  if (!SMOKE_MODES.includes(sparkle.loadSmoke)) {
    throw new Error(`sparkle.loadSmoke 只能是 ${SMOKE_MODES.join(' / ')}`)
  }
  if (typeof hooks.afterPack !== 'string') throw new Error('hooks.afterPack 应为字符串')
  if (typeof release.bodyFooter !== 'string') throw new Error('release.bodyFooter 应为字符串')
}

async function loadConfigModule(file) {
  if (file.endsWith('.json')) return JSON.parse(readFileSync(file, 'utf8'))
  const loaded = await import(pathToFileURL(file).href)
  return loaded.default !== undefined ? loaded.default : loaded
}

// 试用构建用另一份配置（例如允许版本号覆盖、允许非 HTTPS 的更新源）时，用这个环境变量指定。
const KIT_CONFIG_ENV = 'ERK_KIT_CONFIG'

/** 读取项目根目录下的 release-kit.config.*，不存在时全部使用默认值。ERK_KIT_CONFIG 可指定另一份文件。 */
export async function loadKitConfig(projectDir = process.cwd()) {
  let file = CONFIG_FILES.map((name) => join(projectDir, name)).find((item) => existsSync(item))
  if (process.env[KIT_CONFIG_ENV]) {
    file = resolve(process.env[KIT_CONFIG_ENV])
    if (!existsSync(file)) {
      throw new Error(`${KIT_CONFIG_ENV} 指向的配置文件不存在：${file}`)
    }
  }
  if (!file) return { config: defaultConfig(), file: null }
  const loaded = await loadConfigModule(file)
  if (!isPlainObject(loaded)) throw new Error(`${basename(file)} 应导出对象`)
  const config = merge(defaultConfig(), loaded, 'release-kit.config')
  validate(config, projectDir)
  return { config, file }
}

/** 配置声明的发布目标，按固定顺序给出对应的平台与架构。 */
export function resolveTargets(config) {
  return TARGETS.filter((target) => config.targets.includes(target.id))
}

/** 替换 <key> 占位符，遇到未知占位符直接报错。 */
export function fill(template, values) {
  return template.replace(/<([a-z]+)>/g, (match, key) => {
    if (!(key in values)) throw new Error(`模板含有未知占位符：${match}（模板：${template}）`)
    return values[key]
  })
}

/**
 * 更新源（SPARKLE_FEED_URL）和下载基址（SPARKLE_DOWNLOAD_URL）都显式给出时，
 * 应用不从 GitHub 取任何东西：更新清单和更新包都在项目自己的服务器上。
 */
export function hasCustomUpdateSource(env = process.env) {
  return Boolean(env.SPARKLE_FEED_URL && env.SPARKLE_DOWNLOAD_URL)
}

/**
 * 确定发布到哪个 GitHub 仓库：electron-builder 配置的 publish 优先，其次 package.json 的 repository，
 * 最后回退到 GITHUB_REPOSITORY。
 *
 * electron-builder 会把解析后的第一个 publish provider 写进应用（Windows / Linux 的 app-update.yml），
 * 应用以后就去那里查更新。所以第一个 provider 必须就是这次发布要用的 GitHub 仓库，
 * 否则更新源与实际发布位置对不上；provider 配置里的 token / password 也会随之打进安装包，直接拒绝。
 *
 * optional 只给只用 Sparkle 的打包钩子用（见 release-kit.config 的 sparkleOnly）：kit 不替这个项目
 * 发布，更新源和下载基址又都已显式给出，publish 就可以是任何 provider，也不需要仓库地址，
 * 这时返回 null。其余命令仍要求仓库地址。
 */
export function resolveRepository({ publish, pkg, env = process.env, optional = false } = {}) {
  const selfHosted = optional && hasCustomUpdateSource(env)
  const fromPublish = () => {
    const list = Array.isArray(publish)
      ? publish
      : publish && typeof publish === 'object'
        ? [publish]
        : []
    if (!list.length) return null
    for (const item of list) {
      if (item && typeof item === 'object' && ('token' in item || 'password' in item)) {
        throw new Error(
          `electron-builder 的 publish 配置里不能写 ${'token' in item ? 'token' : 'password'}：它会被写进应用内的 app-update.yml，随安装包分发。发布授权只在发布任务里通过 GitHub 令牌获得`
        )
      }
    }
    const first = list[0]
    const provider = typeof first === 'string' ? first : first?.provider
    // "github" 不带 owner / repo 时，electron-builder 回退到 package.json 的 repository，与这里一致。
    if (provider !== 'github') {
      if (selfHosted) return null
      throw new Error(
        `electron-builder 会把 publish 的第一个 provider（${provider ?? '未知'}）写进应用：kit 只支持它是以 GitHub 为目标的发布，否则应用读取的更新源与实际发布位置不一致。请把 github 放在 publish 的第一项，或去掉其它 provider`
      )
    }
    const github = first && typeof first === 'object' ? first : {}
    return github.owner && github.repo
      ? { owner: github.owner, repo: github.repo, source: 'publish' }
      : null
  }
  const fromPackage = () => {
    const repository = pkg?.repository
    const url = typeof repository === 'string' ? repository : repository?.url
    // ssh 形式（git+ssh:// 与 ssh://）也按文本读出 owner/repo：发布走 gh 与令牌，不需要 ssh 密钥。
    // 仍然只接受 github.com 的地址，别的 host 照旧不认。
    const match =
      typeof url === 'string' &&
      url.match(
        /^(?:github:|git\+https:\/\/github\.com\/|https?:\/\/github\.com\/|git\+ssh:\/\/git@github\.com\/|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git|\/)?$/
      )
    return match ? { owner: match[1], repo: match[2], source: 'package.json#repository' } : null
  }
  const fromEnv = () => {
    const value = env.GITHUB_REPOSITORY
    if (typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value)) {
      const [owner, repo] = value.split('/')
      return { owner, repo, source: 'GITHUB_REPOSITORY' }
    }
    return null
  }
  const repository = fromPublish() || fromPackage() || fromEnv()
  if (!repository) {
    // 仓库地址只用来拼 GitHub 上的默认地址；更新源和下载基址都显式给出时用不到它。
    if (selfHosted) return null
    throw new Error(
      '无法确定 GitHub 仓库：请在 electron-builder 配置里填写 publish.owner/repo，或 package.json 的 repository，或设置 GITHUB_REPOSITORY'
    )
  }
  return repository
}

/**
 * 应用读取更新源的地址。默认指向 GitHub Latest Release；
 * SPARKLE_FEED_URL 可在构建期覆盖，用于本地联调（非 HTTPS 需显式允许）。
 */
export function resolveFeedUrl({ arch, repository, config, env = process.env }) {
  const value = env.SPARKLE_FEED_URL || ''
  const secure = /^https:\/\//.test(value)
  const insecure = Boolean(value) && !secure
  if (insecure && !config.sparkle.allowInsecureFeed) {
    throw new Error(
      'SPARKLE_FEED_URL 不是 HTTPS：本地联调请在 release-kit.config.json 设置 sparkle.allowInsecureFeed: true'
    )
  }
  const url =
    value ||
    `https://github.com/${repository.owner}/${repository.repo}/releases/latest/download/appcast-${arch}.xml`
  // 与 resolveDownloadBase 同一道字符白名单（^https?:\/\/[^\s<>"']+$）。占位符（<arch> 等）
  // 先展开再校验：写进 Info.plist 与 appcast 的是展开后的地址，空白与引号一定会写坏 XML，
  // 非 http(s) 的协议（如 ftp://）在这道校验一并拦下。
  const filled = fill(url, { ...repository, arch })
  if (!/^https?:\/\/[^\s<>"']+$/.test(filled)) {
    throw new Error(
      'SPARKLE_FEED_URL 必须是 http(s) 地址，且除 <arch> 等占位符外不含空白、引号或尖括号，例如 http://127.0.0.1:8787/appcast-<arch>.xml'
    )
  }
  return {
    url: filled,
    overridden: Boolean(value),
    insecure
  }
}

/**
 * 更新包与发布说明的下载基址。默认是 GitHub Release；SPARKLE_DOWNLOAD_URL 让本地联调时
 * appcast 里的附件地址也指向本地服务（只改 SPARKLE_FEED_URL 的话，应用会去 GitHub 下载一个并不存在的版本）。
 * 非 HTTPS 需要显式允许，与 SPARKLE_FEED_URL 的要求一致。
 */
export function resolveDownloadBase({ config, env = process.env } = {}) {
  const value = env.SPARKLE_DOWNLOAD_URL || ''
  if (!value) return undefined
  if (!/^https?:\/\/[^\s<>"']+$/.test(value)) {
    throw new Error('SPARKLE_DOWNLOAD_URL 必须是 http(s) 地址，例如 http://127.0.0.1:8787')
  }
  if (!/^https:\/\//.test(value) && !config.sparkle.allowInsecureFeed) {
    throw new Error(
      'SPARKLE_DOWNLOAD_URL 不是 HTTPS：本地联调请在 release-kit.config.json 设置 sparkle.allowInsecureFeed: true'
    )
  }
  return value.replace(/\/+$/, '')
}
