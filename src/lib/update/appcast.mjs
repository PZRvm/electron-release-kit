// Sparkle appcast 的生成与校验，以及更新 ZIP 内实际元数据的核对。
import { execFileSync } from 'node:child_process'
import { verify } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isBuildVersion } from '../plan/build-version.mjs'
import { compareVersions } from '../shared/versions.mjs'
import { readZipEntries } from './zip-entries.mjs'
import { publicKey, validateSigningKeys } from '../macos/keys.mjs'
import { readPlistDict, sameScalar } from '../macos/plist.mjs'
import { artifactNames } from '../plan/plan.mjs'
import { ARCHS } from '../macos/sparkle-pin.mjs'
import { prepareSparkleSdk } from '../macos/sparkle-sdk.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'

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
 *
 * releaseUrls / names 推导出的地址与文件名可以按条目覆盖（自托管发布用它把真实文件名写进 appcast）：
 *   - releasesUrl：「完整更新说明」链接。缺省是 GitHub 的发布页；没有 repository 也没有它时不写这个元素。
 *   - notesName / archiveName：发布说明与更新包的文件名。缺省是 kit 的约定命名。
 * 附件地址始终是 <基址>/v<版本>/：downloadBase 给出时是它，否则由 repository 推出 GitHub Release。
 *
 * sparkle.signedFeed 打开时还带三样（对照 Sparkle 2.10.1 的源码 common_cli/Signing.swift 与
 * Sparkle/SUAppcastItem.m）：
 *   - notesSignature / notesLength：发布说明的 EdDSA 签名与大小，写在 sparkle:releaseNotesLink 的
 *     sparkle:edSignature / length 属性里（SUAppcastItem.m 的 releaseNotesLinkDictionary 解析）。
 *   - feedSignature：更新源自身的 EdDSA 签名。Sparkle 的官方工具把它嵌在文件末尾的
 *     `<!-- sparkle-signatures: -->` 注释块里，签名覆盖注释块之前的全部字节；kit 照这个格式渲染。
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
  downloadBase,
  notesSignature,
  notesLength,
  feedSignature,
  carriedItem,
  releasesUrl,
  notesName,
  archiveName
}) {
  const names = checkedNames(baseName, version, arch, buildVersion)
  // 自托管发布没有 GitHub 仓库：附件地址用 downloadBase，「完整更新说明」只在显式给出时写。
  const urls = repository ? releaseUrls(repository, { downloadBase }) : undefined
  const base = downloadBase !== undefined ? `${downloadBase}/v${version}` : urls?.download(version)
  if (base === undefined) {
    throw new Error('appcast 缺少附件地址：需要 GitHub 仓库或下载基址（downloadBase）')
  }
  const releasesLink = releasesUrl ?? urls?.releases
  const releasesLine =
    releasesLink !== undefined
      ? `      <sparkle:fullReleaseNotesLink>${xml(releasesLink)}</sparkle:fullReleaseNotesLink>\n`
      : ''
  const notesAttributes =
    notesSignature !== undefined
      ? ` sparkle:edSignature="${notesSignature}" length="${notesLength}"`
      : ''
  const carried = carriedItem
    ? `
${carriedItem}`
    : ''
  const content = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>${xml(productName)}</title>
    <item>
      <title>${xml(version)}</title>
      <pubDate>${xml(date)}</pubDate>
      <sparkle:version>${xml(buildVersion ?? version)}</sparkle:version>
      <sparkle:shortVersionString>${xml(version)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${xml(minimumSystemVersion)}</sparkle:minimumSystemVersion>
${releasesLine}      <sparkle:releaseNotesLink${notesAttributes}>${xml(`${base}/${notesName ?? names.notes}`)}</sparkle:releaseNotesLink>
      <enclosure url="${xml(`${base}/${archiveName ?? names.mac(arch).zip}`)}" length="${length}" type="application/octet-stream" sparkle:edSignature="${signature}" />
    </item>${carried}
  </channel>
</rss>
`
  if (feedSignature === undefined) return content
  // 签名块的格式与 Sparkle 的 sign_update 一致（Signing.swift 的 signAppcast）：签名覆盖注释块
  // 之前的全部字节，length 是这些字节数，块以换行结尾。框架只认注释块本身，警告注释可有可无。
  const feedLength = Buffer.byteLength(content)
  return `${content}<!-- sparkle-signatures:\nedSignature: ${feedSignature}\nlength: ${feedLength}\n-->\n`
}

/**
 * appcast 必须与之一致的内容（renderAppcast 与 validateAppcast 的输入）。
 * identity 给出这次发布是谁（baseName、productName、version、repository）：收尾步骤用刚写出的构建清单，
 * 汇总用当前的发布计划；manifest 是该架构的构建清单，可以只带核对用到的几项（minimumSystemVersion、
 * builtAt、buildVersion）。附件地址不在这里：由 repository 推出 GitHub Release 地址，
 * 本地联调或自托管时以 downloadBase 为准，不取自清单。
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
    date: manifest.builtAt,
    // signedFeed 从构建清单透传：打开时 appcast 校验要求末尾有 Sparkle 的签名块。
    ...(manifest.sparkle?.signedFeed !== undefined && {
      sparkle: { signedFeed: manifest.sparkle.signedFeed === true }
    })
  }
}

/**
 * 大文件的 Ed25519 验签挪到子进程：kit 进程不把几百 MB 的更新包读进内存，峰值内存不随更新包
 * 大小增长。小文件（不超过 VERIFY_INLINE_LIMIT）直接在进程内验，省掉一次进程启动。
 */
const VERIFY_INLINE_LIMIT = 16 * 1024 * 1024
const VERIFY_CHILD_SCRIPT = `
const { createPublicKey, verify } = require('node:crypto')
const { readFileSync } = require('node:fs')
const [file, signature, spki] = process.argv.slice(1)
const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
process.exit(verify(null, readFileSync(file), key, Buffer.from(signature, 'base64')) ? 0 : 1)
`

/** 验更新 ZIP 的 EdDSA 签名；返回 false 或抛错都算验签失败。 */
export function verifyArchiveSignature(file, signature, key) {
  // 公钥在大小分支之前求值一次、两个分支共用：缺钥或非法是配置错误，两个分支都抛同一条
  // 「缺少有效的 SPARKLE_PUBLIC_ED_KEY」。此前大文件分支的求值落在 try 里，抛错被吞成 false，
  // 调用方把「少配了公钥」误报成「归档大小或签名不符」。
  const archiveKey = publicKey(key)
  const size = statSync(file).size
  if (size <= VERIFY_INLINE_LIMIT) {
    return verify(null, readFileSync(file), archiveKey, Buffer.from(signature, 'base64'))
  }
  try {
    execFileSync(
      process.execPath,
      [
        '-e',
        VERIFY_CHILD_SCRIPT,
        file,
        signature,
        archiveKey.export({ type: 'spki', format: 'der' }).toString('base64')
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], env: envWithoutPrivateKey() }
    )
    return true
  } catch {
    // 子进程退出非零（验签不过）或启动失败都算验签失败：execFileSync 抛错时会把整段子进程
    // 脚本塞进错误消息，这里吞掉它，调用方照常报既定的「EdDSA 签名不符」。
    return false
  }
}

/**
 * appcast 的文本必须与规范格式一致：逐字重建比较，拒绝实体、额外条目、重复字段与任意 URL，
 * 签名的 Base64 还要求是规范写法。只看文本，不读文件、不核对归档——带进这次发布的上一版 appcast
 * 手头只有文本，用它核对。返回 enclosure 里的归档大小与签名，调用方再拿它们去核对归档。
 *
 * sparkle.signedFeed 打开时（expected.sparkle.signedFeed === true）还要求文件末尾有 Sparkle 的
 * 签名块：解析出签名与内容长度，内容必须逐字重建一致、长度必须等于内容字节数、Base64 必须规范，
 * 再用公钥验 Ed25519。这正是 Sparkle 应用端（SUAppcastDriver.m）在 SURequireSignedFeed 下做的事。
 */
export function validateAppcastText(text, expected, { key } = {}) {
  const file = `appcast-${expected.arch}.xml`
  // 这个上限只是防御不可信文本的提前退出：超长文本不可能是 kit 渲染出的 appcast，先用最便宜的
  // 长度检查挡掉，避免对无谓的大文本做正则匹配。真正的防线是下面的逐字重建比较与 EdDSA 验签，
  // 超长与否不影响它们。65536 给「连续提高最低系统版本」留足余量：每次提高都把上一版全部条目
  // 原样追进这次的 appcast（每条约 800 字符），连续几十次提高后的合法 appcast 仍装得下。
  if (text.length > 65536) throw new Error(`appcast 过大：${file}`)
  const signedFeed = expected.sparkle?.signedFeed === true
  // 签名块只在 signedFeed 打开时出现，也只能在它打开时出现：未打开时规范格式里没有签名块，
  // 逐字重建自然拒绝多余的块，无需单独检查。
  const block = signedFeed ? parseFeedSignatureBlock(text) : null
  if (signedFeed && !block) {
    throw new Error(`appcast 缺少 Sparkle 签名块：${file}`)
  }
  const content = block ? block.content : text
  // enclosure 的签名与大小只从 enclosure 元素里取：signedFeed 打开时 releaseNotesLink 也带
  // sparkle:edSignature / length 属性（发布说明的签名与大小），先出现在文档里，泛匹配会先撞上它。
  const enclosure = content.match(/<enclosure [^>]*\/>/)?.[0]
  const signature = enclosure?.match(/sparkle:edSignature="([A-Za-z0-9+/]{86}==)"/)?.[1]
  const length = enclosure?.match(/ length="([1-9]\d*)"/)?.[1]
  const date = content.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]
  // 签名与大小由归档约束，其余内容由 expected 决定，只有发布日期原本只能取自 appcast 自己：
  // 逐字重建时把它原样放回去，改成任何合法日期都能通过。expected 给出 date（取自构建清单）时逐字比对。
  // 不给出时（没有构建清单的本地试用）只要求它是合法日期。
  // 签名另外要求是规范的 Base64：== 前那个字符只有高 2 位参与解码，落在同一组的另一种写法
  // 解码后逐字节相同、验签照样通过，但 kit 不会写出那种写法（用规范写法检查挡住它）。
  const notesAttributes = content.match(
    /<sparkle:releaseNotesLink sparkle:edSignature="([A-Za-z0-9+/]{86}==)" length="([1-9]\d*)">/
  )
  // 渲染规则与校验规则对称：发布说明的签名属性只在 signedFeed 打开时出现（renderAppcast 只在
  // 那时渲染它们）。关闭时文本带着属性就不是 kit 的规范格式——放行会让被改过的属性原样流进
  // 下一次发布的 appcast。
  if (notesAttributes && !signedFeed) {
    throw new Error(`appcast 格式、版本或 URL 不符：${file}`)
  }
  const notesSignature = notesAttributes?.[1]
  const notesLength = notesAttributes?.[2]
  // 先做签名块的校验（与 Sparkle 应用端一致）：内容长度必须等于块里声明的 length，签名必须
  // 是规范的 Base64 且能用公钥验过。内容被改、长度被改都走不到后面的逐字重建——报验签失败，
  // 而不是笼统的格式不符。
  if (block) {
    if (
      Number(block.length) !== Buffer.byteLength(content, 'utf8') ||
      Buffer.from(block.signature, 'base64').toString('base64') !== block.signature ||
      !verify(
        null,
        Buffer.from(content, 'utf8'),
        publicKey(key),
        Buffer.from(block.signature, 'base64')
      )
    ) {
      throw new Error(`appcast 的 EdDSA 签名不符：${file}`)
    }
    // kit 打开 signedFeed 时总是给发布说明签名（签名写在这个属性里）：规范格式里它必须在。
    if (!notesAttributes) throw new Error(`appcast 缺少发布说明的签名：${file}`)
  }
  if (
    !signature ||
    !length ||
    !date ||
    !Number.isFinite(Date.parse(date)) ||
    (expected.date !== undefined && date !== expected.date) ||
    (signature && Buffer.from(signature, 'base64').toString('base64') !== signature) ||
    content !==
      renderAppcast({
        ...expected,
        length,
        signature,
        date,
        notesSignature,
        notesLength,
        carriedItem: expected.carriedItem
      }) ||
    (block &&
      text !==
        renderAppcast({
          ...expected,
          length,
          signature,
          date,
          notesSignature,
          notesLength,
          feedSignature: block.signature,
          carriedItem: expected.carriedItem
        }))
  ) {
    throw new Error(`appcast 格式、版本或 URL 不符：${file}`)
  }
  return { signature, length }
}

/**
 * 仅接受 kit 生成的规范格式：逐字重建比较（validateAppcastText），再核对归档大小与 EdDSA 签名。
 */
export function validateAppcast(directory, expected, options = {}) {
  const mac = checkedNames(
    expected.baseName,
    expected.version,
    expected.arch,
    expected.buildVersion
  ).mac(expected.arch)
  const { signature, length } = validateAppcastText(
    readFileSync(join(directory, mac.appcast), 'utf8'),
    expected,
    options
  )
  // Ed25519 验签需要完整的文件内容：小文件直接在进程内验，大文件挪到子进程（见 verifyArchiveSignature）。
  if (
    statSync(join(directory, mac.zip)).size !== Number(length) ||
    !verifyArchiveSignature(join(directory, mac.zip), signature, options.key)
  ) {
    throw new Error(`Sparkle 归档大小或 EdDSA 签名不符：${mac.zip}`)
  }
}

/** 解开 renderAppcast 转义的五个 XML 实体。 */
function unxml(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

const GITHUB_RELEASE = /^https:\/\/github\.com\/([^/"]+)\/([^/"]+)\/releases$/
const GITHUB_ASSET =
  /^https:\/\/github\.com\/([^/"]+)\/([^/"]+)\/releases\/download\/v([^/"]+)\/(.+)-\d+\.\d+\.\d+-mac-(?:arm64|x64)\.zip$/
const itemSource = (text) => text.match(/^ {4}<item>\n[\s\S]*?^ {4}<\/item>$/m)?.[0]

/** 渲染一个条目用的输入，全部取自条目自身的字段；条目不是 kit 渲染出来的原文时返回 null。 */
function itemInputOf(item, arch) {
  const match =
    /^ {4}<item>\n {6}<title>([^<]*)<\/title>\n {6}<pubDate>([^<]*)<\/pubDate>\n {6}<sparkle:version>([^<]*)<\/sparkle:version>\n {6}<sparkle:shortVersionString>([^<]*)<\/sparkle:shortVersionString>\n {6}<sparkle:minimumSystemVersion>([^<]*)<\/sparkle:minimumSystemVersion>\n {6}<sparkle:fullReleaseNotesLink>([^<]*)<\/sparkle:fullReleaseNotesLink>\n {6}<sparkle:releaseNotesLink(?: sparkle:edSignature="([A-Za-z0-9+/]{86}==)" length="([1-9]\d*)")?>([^<]*)<\/sparkle:releaseNotesLink>\n {6}<enclosure url="([^"]*)" length="([1-9]\d*)" type="application\/octet-stream" sparkle:edSignature="([A-Za-z0-9+/]{86}==)" \/>\n {4}<\/item>$/.exec(
      item
    )
  if (!match) return null
  const [
    ,
    title,
    date,
    built,
    short,
    minimum,
    releases,
    notesSignature,
    notesLength,
    ,
    url,
    length,
    signature
  ] = match
  const version = unxml(title)
  const release = GITHUB_RELEASE.exec(unxml(releases))
  const enclosure = GITHUB_ASSET.exec(unxml(url))
  // 发布说明、更新包与发布页面必须同在一个仓库，版本也都得是条目自己声明的那个。
  if (
    !release ||
    !enclosure ||
    release[1] !== enclosure[1] ||
    release[2] !== enclosure[2] ||
    enclosure[3] !== version ||
    unxml(short) !== version
  ) {
    return null
  }
  const input = {
    baseName: enclosure[4],
    version,
    ...(unxml(built) !== version && { buildVersion: unxml(built) }),
    arch,
    repository: { owner: release[1], repo: release[2] },
    minimumSystemVersion: unxml(minimum),
    date: unxml(date),
    length,
    signature,
    ...(notesSignature && { notesSignature, notesLength })
  }
  // 重新渲染必须逐字相同：字段之外不能有多余的属性、元素或实体，发布说明的地址也得是约定推出来的那个。
  try {
    return itemSource(renderAppcast(input)) === item ? input : null
  } catch {
    return null
  }
}

/**
 * 读出一份 kit 规范格式的 appcast（上一版的）：停发架构时整份带进这次发布，提高最低系统版本时
 * 把它的条目带进这次的 appcast。返回 { expectation, items }：
 *   items        全部条目的原文，按出现顺序，新的在前。
 *   expectation  渲染第一个条目用的输入，带上其余条目（carriedItem）与签名更新源的标记，
 *                可以直接交给 validateAppcast / validateAppcastText。
 * 每一条都必须是 kit 渲染出来的原文（字段重新渲染后逐字相同），否则抛错：带进这次发布的东西里
 * 不能夹带别的属性、元素或实体。条目的版本号必须一条比一条低：兼容性检查把第一条当作上一版。
 */
export function parseAppcast(text, arch) {
  const notCanonical = () =>
    new Error(`上一版 appcast 不是 kit 的规范格式，无法带进这次发布：appcast-${arch}.xml`)
  const items = text.match(/^ {4}<item>\n[\s\S]*?^ {4}<\/item>$/gm) ?? []
  if (!items.length || items.length !== (text.match(/^ {4}<item>$/gm) ?? []).length) {
    throw notCanonical()
  }
  const inputs = items.map((item) => itemInputOf(item, arch))
  const productName = /<channel>\n {4}<title>([^<]*)<\/title>\n {4}<item>/.exec(text)?.[1]
  if (inputs.some((input) => !input) || productName === undefined) throw notCanonical()
  // 与 validateAppcastText 对称：signedFeed 未打开（文本没有签名块）时，规范格式里没有
  // 发布说明的签名属性，条目解析同样不收。
  const signedFeedText = text.includes('<!-- sparkle-signatures:')
  if (!signedFeedText && inputs.some((input) => input.notesSignature !== undefined)) {
    throw notCanonical()
  }
  for (let index = 1; index < inputs.length; index++) {
    if (compareVersions(inputs[index - 1].version, inputs[index].version) <= 0) throw notCanonical()
  }
  return {
    items,
    expectation: {
      ...inputs[0],
      productName: unxml(productName),
      ...(items.length > 1 && { carriedItem: items.slice(1).join('\n') }),
      ...(text.includes('<!-- sparkle-signatures:') && { sparkle: { signedFeed: true } })
    }
  }
}

/**
 * 解析 Sparkle 的 feed 签名块（sign_update 的嵌入格式，SPUExtractSignedFeed.m 照此解析：
 * 从后往前找最后一个 `<!-- sparkle-signatures:\n`，取它到其后第一个 `-->` 之间的行）。
 * 返回 null 表示文件里没有签名块。
 */
function parseFeedSignatureBlock(text) {
  const marker = '<!-- sparkle-signatures:\n'
  const start = text.lastIndexOf(marker)
  if (start === -1) return null
  const end = text.indexOf('-->', start + marker.length)
  if (end === -1) return null
  const lines = text.slice(start + marker.length, end)
  const signature = /^edSignature: ([A-Za-z0-9+/]{86}==)$/m.exec(lines)?.[1]
  const lengthValue = /^length: ([1-9]\d*)$/m.exec(lines)?.[1]
  if (!signature || !lengthValue) return null
  return {
    signature,
    length: lengthValue,
    content: text.slice(0, start)
  }
}

/** 更新 ZIP 里唯一那个顶层应用的 Info.plist：条目名与读出的内容。只读这一个条目，不整包读入。 */
function appInfoPlist(file) {
  const entries = readZipEntries(file, (name) => /^[^/]+\.app\/Contents\/Info\.plist$/.test(name))
  const names = Object.keys(entries)
  if (names.length !== 1) throw new Error('更新 ZIP 必须包含唯一的顶层应用包')
  const info = names[0]
  return { info, entries: readPlistDict(entries[info]) }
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
  const { info, entries } = appInfoPlist(file)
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
  const executableEntry = readZipEntries(
    file,
    (name) => name === info.replace('Info.plist', `MacOS/${executable.value}`)
  )
  const binary = Object.values(executableEntry)[0]
  if (!binary) throw new Error('归档缺少主程序')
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
 * 调官方 sign_update 一次的公共样板：私钥只经标准输入传入（不出现在参数、产物、日志或子进程的
 * 环境变量中），输出按 UTF-8 文本读回。args 是除私钥通道外的命令行参数。
 */
function runSignUpdate(sdkRoot, args, privateKey) {
  return execFileSync(join(sdkRoot, 'bin', 'sign_update'), args, {
    input: `${privateKey}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: envWithoutPrivateKey()
  })
}

/**
 * 用官方 sign_update 签名归档。privateKey 缺省取自环境变量 SPARKLE_PRIVATE_KEY。
 */
export function signArchive(file, sdkRoot, { privateKey = process.env.SPARKLE_PRIVATE_KEY } = {}) {
  return runSignUpdate(sdkRoot, ['--ed-key-file', '-', '-p', file], privateKey).trim()
}

/**
 * 用官方 sign_update 签一个文件，只打印签名（-p）且不往文件里加警告注释（--disable-signing-warning）。
 * 用于发布说明：文件保持原样，签名写进 appcast 的 releaseNotesLink 属性（对照 SUAppcastItem.m 的
 * releaseNotesLinkDictionary：sparkle:edSignature 与 length 属性）。
 */
function signReleaseNotes(file, sdkRoot, privateKey) {
  return runSignUpdate(
    sdkRoot,
    ['--ed-key-file', '-', '-p', '--disable-signing-warning', file],
    privateKey
  ).trim()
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
  const signedFeed = expected.sparkle?.signedFeed === true
  const date = expected.date ?? new Date().toUTCString()
  const length = statSync(archive).size
  // signedFeed 打开时，发布说明也签名：签名与文件大小写进 appcast 的 releaseNotesLink 属性，
  // 文件本身保持原样（Sparkle 应用端按 appcast 里的签名核对它）。
  const notesSignature = signedFeed
    ? signReleaseNotes(join(outDir, names.notes), sdkRoot, privateKey)
    : undefined
  const notesLength = signedFeed ? statSync(join(outDir, names.notes)).size : undefined
  const appcastPath = join(outDir, names.mac(expected.arch).appcast)
  writeFileSync(
    appcastPath,
    renderAppcast({ ...expected, length, signature, date, notesSignature, notesLength })
  )
  if (signedFeed) {
    // 就地签发更新源：--disable-signing-warning 让官方工具不重排 XML、不加警告注释，签名的就是
    // kit 渲染出的原始字节。签出来的文件必须与 kit 的规范格式逐字节一致（签名块里的 length
    // 字段与 Ed25519 验签由 validateAppcast 再核对一遍）。
    runSignUpdate(
      sdkRoot,
      ['--ed-key-file', '-', '--disable-signing-warning', appcastPath],
      privateKey
    )
    const signedText = readFileSync(appcastPath, 'utf8')
    // 签名从末尾的签名块里取（validateAppcastText 用的同一个解析器）：productName 来自消费方
    // 配置且未经格式校验，含形如 `edSignature: <86位Base64>==` 的巧合文本时，全文首个匹配会
    // 取到假签名，签发以误导性的「SDK 嵌入格式变了」失败。
    const feedSignature = parseFeedSignatureBlock(signedText)?.signature
    if (
      !feedSignature ||
      signedText !==
        renderAppcast({
          ...expected,
          length,
          signature,
          date,
          notesSignature,
          notesLength,
          feedSignature
        })
    ) {
      throw new Error(
        '签名后的 appcast 与 kit 的规范格式不一致：sign_update 的嵌入格式变了，请检查 Sparkle SDK 版本'
      )
    }
  }
  validateAppcast(outDir, expected)
  return names.mac(expected.arch).appcast
}
