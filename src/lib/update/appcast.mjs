// Sparkle appcast 的生成与校验，以及更新 ZIP 内实际元数据的核对。
import { execFileSync } from 'node:child_process'
import { verify } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { isBuildVersion } from '../plan/build-version.mjs'
import { publicKey, validateSigningKeys } from '../sparkle/keys.mjs'
import { readPlistDict, sameScalar } from '../sparkle/plist.mjs'
import { artifactNames } from '../plan/plan.mjs'
import { ARCHS, prepareSparkleSdk, STABLE_VERSION } from '../sparkle/sparkle-sdk.mjs'

const requireKit = createRequire(import.meta.url)

/**
 * 更新源里的各个地址。downloadBase 是更新包与发布说明的下载基址：
 * 默认是 GitHub Release；本地联调时指向本地的 HTTP 服务（SPARKLE_DOWNLOAD_URL）。
 */
export function releaseUrls(repository, { downloadBase } = {}) {
  const base = `https://github.com/${repository.owner}/${repository.repo}`
  return {
    feed: (arch) => `${base}/releases/latest/download/appcast-${arch}.xml`,
    download: (version) =>
      downloadBase ? `${downloadBase}/v${version}` : `${base}/releases/download/v${version}`,
    releases: `${base}/releases`
  }
}

function xml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]
  )
}

function checkedNames(baseName, version, arch, buildVersion) {
  if (buildVersion !== undefined && !isBuildVersion(buildVersion)) {
    throw new Error(`appcast 的构建版本（CFBundleVersion）无效：${buildVersion}`)
  }
  if (!STABLE_VERSION.test(version) || !ARCHS.includes(arch)) {
    throw new Error('无效的 appcast 版本或架构')
  }
  return artifactNames(baseName, version)
}

/**
 * buildVersion 是应用实际的 CFBundleVersion（带构建号时与发布版本不同）：Sparkle 按它比较新旧。
 * 不给出时与发布版本相同，渲染结果与不带构建号时逐字节一样。
 */
export function renderAppcast({
  baseName,
  productName,
  version,
  buildVersion,
  arch,
  length,
  signature,
  date,
  repository,
  minimumSystemVersion,
  downloadBase
}) {
  const names = checkedNames(baseName, version, arch, buildVersion)
  const urls = releaseUrls(repository, { downloadBase })
  const base = urls.download(version)
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>${xml(productName)}</title>
    <item>
      <title>${xml(version)}</title>
      <pubDate>${xml(date)}</pubDate>
      <sparkle:version>${xml(buildVersion ?? version)}</sparkle:version>
      <sparkle:shortVersionString>${xml(version)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${xml(minimumSystemVersion)}</sparkle:minimumSystemVersion>
      <sparkle:fullReleaseNotesLink>${xml(urls.releases)}</sparkle:fullReleaseNotesLink>
      <sparkle:releaseNotesLink>${xml(`${base}/${names.notes}`)}</sparkle:releaseNotesLink>
      <enclosure url="${xml(`${base}/${names.mac(arch).zip}`)}" length="${length}" type="application/octet-stream" sparkle:edSignature="${signature}" />
    </item>
  </channel>
</rss>
`
}

/**
 * appcast 必须与之一致的内容（renderAppcast 与 validateAppcast 的输入）。
 * identity 给出这次发布是谁（baseName、productName、version、repository）：收尾步骤用刚写出的构建清单，
 * 汇总用当前的发布计划；manifest 是该架构的构建清单，可以只带核对用到的几项（minimumSystemVersion、
 * builtAt、buildVersion）。附件地址不在这里：始终由 repository 推出的 GitHub Release 地址，不取自清单。
 */
export function appcastExpectation(identity, arch, manifest = {}) {
  return {
    baseName: identity.baseName,
    productName: identity.productName,
    version: identity.version,
    // 带构建号时的 CFBundleVersion；不带构建号的清单没有这一项。
    ...(manifest.buildVersion !== undefined && { buildVersion: manifest.buildVersion }),
    arch,
    repository: identity.repository,
    minimumSystemVersion: manifest.minimumSystemVersion ?? identity.deploymentTarget,
    date: manifest.builtAt
  }
}

/**
 * 仅接受 kit 生成的单版本规范格式：逐字重建比较，拒绝实体、额外条目、重复字段与任意 URL，
 * 签名的 Base64 还要求是规范写法，再核对归档大小与 EdDSA 签名。
 */
export function validateAppcast(directory, expected, { key } = {}) {
  const names = checkedNames(
    expected.baseName,
    expected.version,
    expected.arch,
    expected.buildVersion
  )
  const mac = names.mac(expected.arch)
  const text = readFileSync(join(directory, mac.appcast), 'utf8')
  if (text.length > 8192) throw new Error(`appcast 过大：${mac.appcast}`)
  const signature = text.match(/sparkle:edSignature="([A-Za-z0-9+/]{86}==)"/)?.[1]
  const length = text.match(/length="([1-9]\d*)"/)?.[1]
  const date = text.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]
  // 签名与大小由归档约束，其余内容由 expected 决定，只有发布日期原本只能取自 appcast 自己：
  // 逐字重建时把它原样放回去，改成任何合法日期都能通过。expected 给出 date（取自构建清单）时逐字比对。
  // 不给出时（没有构建清单的本地试用）只要求它是合法日期。
  // 签名另外要求是规范的 Base64：== 前那个字符只有高 2 位参与解码，落在同一组的另一种写法
  // 解码后逐字节相同、验签照样通过，但 kit 不会写出那种写法（用规范写法检查挡住它）。
  if (
    !signature ||
    !length ||
    !date ||
    !Number.isFinite(Date.parse(date)) ||
    (expected.date !== undefined && date !== expected.date) ||
    (signature && Buffer.from(signature, 'base64').toString('base64') !== signature) ||
    text !== renderAppcast({ ...expected, length, signature, date })
  ) {
    throw new Error(`appcast 格式、版本或 URL 不符：${mac.appcast}`)
  }
  // Ed25519 验签需要完整的文件内容，归档要整个读进内存；大小则直接问文件系统。
  const bytes = readFileSync(join(directory, mac.zip))
  if (
    statSync(join(directory, mac.zip)).size !== Number(length) ||
    !verify(null, bytes, publicKey(key), Buffer.from(signature, 'base64'))
  ) {
    throw new Error(`Sparkle 归档大小或 EdDSA 签名不符：${mac.zip}`)
  }
}

/** 更新 ZIP 里唯一那个顶层应用的 Info.plist：所在的 ZIP、条目名与读出的内容。 */
function appInfoPlist(file) {
  const zip = new (requireKit('adm-zip'))(file)
  const infos = zip
    .getEntries()
    .filter((entry) => /^[^/]+\.app\/Contents\/Info\.plist$/.test(entry.entryName))
  if (infos.length !== 1) throw new Error('更新 ZIP 必须包含唯一的顶层应用包')
  return { zip, info: infos[0].entryName, entries: readPlistDict(infos[0].getData()) }
}

/**
 * 归档应用的 Info.plist 必须与之一致的键，逐项取自目标（构建清单）。
 * CFBundleVersion 取自 buildVersion（应用实际的 CFBundleVersion，带构建号时才有）；不给出时必须等于发布版本。
 * CFBundleIdentifier 取自 appId：kit 的发布流程总是给出它；validateArchive 也对外导出给本地试用工具，
 * 已发布的接口里没有这个字段，所以没给时不比对。
 */
const expectedPlistOf = (target) => ({
  ...(target.appId !== undefined && { CFBundleIdentifier: target.appId }),
  CFBundleVersion: target.buildVersion ?? target.version,
  CFBundleShortVersionString: target.version,
  LSMinimumSystemVersion: target.minimumSystemVersion,
  SUPublicEDKey: target.sparkle.publicKey,
  SUFeedURL: target.sparkle.feedUrl,
  ...target.sparkle.policy
})

/** 逐键比对，类型也要一致：字符串 "false" 不是布尔 false。message 说明是哪一方的值对不上。 */
function assertPlist(entries, target, message) {
  for (const [key, value] of Object.entries(expectedPlistOf(target))) {
    if (!sameScalar(entries.get(key), value)) throw new Error(message(key, value))
  }
}

/** 核对更新 ZIP 里应用的 Info.plist 与主程序：它们必须与被签名的目标完全一致。 */
export function validateArchive(file, expected) {
  const { zip, info, entries } = appInfoPlist(file)
  assertPlist(
    entries,
    expected,
    (key, value) => `归档应用的 ${key} 与签名目标不一致：期望 ${value}`
  )
  const executable = entries.get('CFBundleExecutable')
  // 主程序名不能带路径分隔符：它被拼进 ZIP 里的条目名。
  if (executable?.type !== 'string' || !executable.value || /[/\\]/.test(executable.value)) {
    throw new Error('无效的主程序路径')
  }
  const entry = zip.getEntry(info.replace('Info.plist', `MacOS/${executable.value}`))
  if (!entry) throw new Error('归档缺少主程序')
  const binary = entry.getData()
  if (
    binary.length < 8 ||
    binary.readUInt32LE(0) !== 0xfeedfacf ||
    binary.readUInt32LE(4) !== (expected.arch === 'arm64' ? 0x100000c : 0x1000007)
  ) {
    throw new Error('归档主程序架构不匹配')
  }
}

/**
 * 汇总时核对构建清单与已验签的更新 ZIP。
 * 清单是没有签名的 JSON，却是对 appcast 逐字重建的依据：把它用到的每一项都与 ZIP 里应用的 Info.plist 比对，
 * 这些值就有了出处。与 validateArchive 用同一张核对表；读 plist 不依赖系统的 plutil，Linux 上的汇总任务同样能跑。
 */
export function assertManifestMatchesArchive(file, manifest) {
  assertPlist(
    appInfoPlist(file).entries,
    manifest,
    (key, value) => `构建清单与更新 ZIP 里的应用不一致：${key}（清单里是 ${value}）`
  )
}

/** 子进程的环境：不带私钥。私钥只经标准输入传给签名工具，别的过程（验签、冒烟、打包）都不需要它。 */
export function envWithoutPrivateKey(env = process.env) {
  const { SPARKLE_PRIVATE_KEY: _privateKey, ...rest } = env
  return rest
}

/**
 * 用官方 sign_update 签名归档。私钥只走 stdin：不出现在参数、产物、日志或子进程的环境变量中。
 * privateKey 缺省取自环境变量 SPARKLE_PRIVATE_KEY。
 */
export function signArchive(file, sdkRoot, { privateKey = process.env.SPARKLE_PRIVATE_KEY } = {}) {
  return execFileSync(join(sdkRoot, 'bin', 'sign_update'), ['--ed-key-file', '-', '-p', file], {
    input: `${privateKey}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: envWithoutPrivateKey()
  }).trim()
}

/**
 * 校验更新 ZIP、用官方工具签名、写出发布说明与 appcast，再反向校验一遍。
 * privateKey 缺省取自环境变量 SPARKLE_PRIVATE_KEY。
 * 发布日期取 expected.date（构建清单的 builtAt）：同一份清单与归档总是渲染出同一份 appcast；
 * 没给时才用当前时间。
 */
export function generateAppcast(
  outDir,
  expected,
  { privateKey = process.env.SPARKLE_PRIVATE_KEY } = {}
) {
  validateSigningKeys({ privateKey })
  const sdkRoot = prepareSparkleSdk({ projectDir: expected.projectDir })
  const names = checkedNames(
    expected.baseName,
    expected.version,
    expected.arch,
    expected.buildVersion
  )
  const archive = join(outDir, names.mac(expected.arch).zip)
  validateArchive(archive, expected)
  const signature = signArchive(archive, sdkRoot, { privateKey })
  // 长度上限由 readReleaseNotes 按 releaseNotes.maxLength 把关；这里只拦空内容。
  if (!expected.notes?.trim()) throw new Error('版本更新日志为空')
  writeFileSync(join(outDir, names.notes), expected.notes)
  writeFileSync(
    join(outDir, names.mac(expected.arch).appcast),
    // renderAppcast 只取它认识的字段：expected 里多出来的 appId、sparkle 等不影响渲染。
    renderAppcast({
      ...expected,
      length: statSync(archive).size,
      signature,
      date: expected.date ?? new Date().toUTCString()
    })
  )
  validateAppcast(outDir, expected)
  return names.mac(expected.arch).appcast
}
