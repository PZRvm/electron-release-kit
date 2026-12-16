// erk appcast：自托管项目打包完以后，一条命令完成「验证安装包与发布说明 → 签名 → 生成 appcast →
// 自校验」，最后列出要上传的文件。它把 erk mac-artifacts 里「签名并生成 appcast」这一段拿出来，
// 不依赖 GitHub、也不依赖 ERK 的构建清单就能单独用：全部身份信息直接读自更新包本身。
// 只使用 Node 内置模块与 kit 自己的模块。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { loadKitConfig, resolveDownloadBase } from '../config/config.mjs'
import { validateSigningKeys } from '../macos/keys.mjs'
import { prepareSparkleSdk } from '../macos/sparkle-sdk.mjs'
import { renderAppcast, signArchive, validateAppcastText } from '../update/appcast.mjs'
import { validateReleaseNotesBody } from '../update/release-notes.mjs'
import { takePrivateKey } from './mac-artifacts.mjs'
import { verifyUpdateArchive } from './mac-artifact-validation.mjs'

// 与 resolveFeedUrl / resolveDownloadBase 同一道字符白名单：空白与引号一定会写坏 XML。
const HTTP_URL = /^https?:\/\/[^\s<>"']+$/

/**
 * 下载基址：--base 优先，缺省读环境变量 SPARKLE_DOWNLOAD_URL，都没有就报错。
 * 校验规则与 resolveDownloadBase 相同（非 HTTPS 需要 sparkle.allowInsecureFeed）。
 */
function resolveBase(cliValue, kitConfig) {
  if (cliValue !== undefined) {
    if (!HTTP_URL.test(cliValue)) {
      throw new Error(`--base 必须是 http(s) 地址，且不含空白、引号或尖括号：${cliValue}`)
    }
    if (!/^https:\/\//.test(cliValue) && !kitConfig.sparkle.allowInsecureFeed) {
      throw new Error(
        '--base 不是 HTTPS：本地联调请在 release-kit.config.json 设置 sparkle.allowInsecureFeed: true'
      )
    }
    return cliValue.replace(/\/+$/, '')
  }
  const fromEnv = resolveDownloadBase({ config: kitConfig })
  if (!fromEnv) {
    throw new Error(
      '缺少下载基址：请用 --base 指定更新包与发布说明的下载根地址，或设置环境变量 SPARKLE_DOWNLOAD_URL'
    )
  }
  return fromEnv
}

/**
 * 发布说明的版本必须对得上：文件名或正文第一个标题里出现更新包的版本号。
 * 两处都没有说明拿错了版本的说明，防止把旧版本的说明发出去。v1 不提供跳过开关。
 */
function assertNotesVersionMatches(file, body, version) {
  const heading = body.match(/^#{1,6}\s.+$/m)?.[0] ?? ''
  if (!file.includes(version) && !heading.includes(version)) {
    throw new Error(
      `发布说明与更新包的版本对不上：文件名与正文第一个标题里都没有出现 ${version}（文件：${file}）。请确认这是这个版本的发布说明`
    )
  }
}

/**
 * 校验更新包与发布说明、用官方 sign_update 签名更新包、渲染 appcast 并用包里嵌的公钥自校验，
 * 全部通过才写出 appcast-<arch>.xml（放在更新包旁边，或 --out 指的目录）。
 * 任何一步失败都不签名、不产出文件。私钥从环境变量 SPARKLE_PRIVATE_KEY 取走（同 erk mac-artifacts）。
 */
export async function appcastCommand(zipPath, { notes, base, releases, out } = {}) {
  if (process.platform !== 'darwin') throw new Error('erk appcast 只能在 macOS 上运行')
  // 私钥只用于签名：先从环境里摘掉，下面启动的子进程（codesign、ditto、sign_update）都拿不到它。
  const privateKey = takePrivateKey()
  // kit 配置只用于两件事：signedFeed 的门禁与发布说明的长度上限；没有配置文件时全部用默认值。
  const { config: kitConfig } = await loadKitConfig(process.cwd())
  if (kitConfig.sparkle.signedFeed) {
    throw new Error(
      'erk appcast 暂不支持 sparkle.signedFeed：签名更新源目前只支持 GitHub 发布流程。自托管项目请在 release-kit.config.json 保持它关闭'
    )
  }
  if (!notes) {
    throw new Error(
      '用法：erk appcast <更新包.zip> --notes <发布说明.md> [--base <下载基址>] [--releases <发布页地址>] [--out <目录>]。发布说明必须提供：它和更新包一起放在下载基址下，应用在更新时展示它'
    )
  }
  if (releases !== undefined && !HTTP_URL.test(releases)) {
    throw new Error(`--releases 必须是 http(s) 地址，且不含空白、引号或尖括号：${releases}`)
  }

  // 第一步：验证安装包。不是 ZIP、顶层不是恰好一个 .app、Info.plist 不全、版本号非法、
  // 没嵌 Sparkle、主程序架构不认识、签名损坏，都在这里拦下；解包用的临时目录在 verifyUpdateArchive 里删。
  const archive = verifyUpdateArchive(zipPath)

  // 第二步：验证发布说明。文件存在、正文非空且不超过 releaseNotes.maxLength、版本对得上。
  if (!existsSync(notes)) throw new Error(`发布说明文件不存在：${notes}`)
  const body = validateReleaseNotesBody(
    readFileSync(notes, 'utf8'),
    archive.version,
    kitConfig.releaseNotes,
    notes
  )
  assertNotesVersionMatches(notes, body, archive.version)

  // 第三步：核对钥匙与下载基址。私钥必须与更新包里嵌的公钥配对（应用装得上这个更新）；
  // 环境里的 SPARKLE_PUBLIC_ED_KEY 也给了时，必须和包里的一致。
  const envKey = process.env.SPARKLE_PUBLIC_ED_KEY
  if (envKey !== undefined && envKey !== archive.publicKey) {
    throw new Error(
      '环境变量 SPARKLE_PUBLIC_ED_KEY 与更新包里嵌的公钥不一致：应用只认打包时写进去的那把公钥，请用与它配对的私钥签名'
    )
  }
  validateSigningKeys({ privateKey, publicKey: archive.publicKey })
  const downloadBase = resolveBase(base, kitConfig)

  // 第四步：签名、渲染 appcast 并自校验。SDK 下载与解包走共享缓存；
  // 私钥只经标准输入交给官方 sign_update。appcast 通过自校验后才落盘。
  const sdkRoot = prepareSparkleSdk({ projectDir: process.cwd() })
  const signature = signArchive(zipPath, sdkRoot, { privateKey })
  const expected = {
    productName: archive.productName,
    version: archive.version,
    buildVersion: archive.buildVersion,
    arch: archive.arch,
    minimumSystemVersion: archive.minimumSystemVersion,
    downloadBase,
    notesName: basename(notes),
    archiveName: basename(zipPath),
    ...(releases !== undefined && { releasesUrl: releases })
  }
  const text = renderAppcast({
    ...expected,
    length: statSync(zipPath).size,
    signature,
    date: new Date().toUTCString()
  })
  validateAppcastText(text, expected, { key: archive.publicKey })
  const outDir = out ?? dirname(zipPath)
  mkdirSync(outDir, { recursive: true })
  const appcastPath = join(outDir, `appcast-${archive.arch}.xml`)
  writeFileSync(appcastPath, text)

  // 最后：列出要上传的文件。更新包与发布说明放 <基址>/v<版本>/，appcast 放更新源
  // （SPARKLE_FEED_URL）指向的根路径；顺序是先传前两个，最后替换 appcast。
  const feedUrl = process.env.SPARKLE_FEED_URL
  console.log(`[erk] appcast 已生成并通过自校验：${appcastPath}`)
  console.log('[erk] 需要上传 3 个文件（先传附件，最后替换更新源）：')
  console.log(`[erk]   1. ${zipPath} → ${downloadBase}/v${archive.version}/${basename(zipPath)}`)
  console.log(`[erk]   2. ${notes} → ${downloadBase}/v${archive.version}/${basename(notes)}`)
  console.log(
    feedUrl
      ? `[erk]   3. ${appcastPath} → ${feedUrl} 指向的根目录`
      : '[erk]   3. appcast 放更新源指向的根目录；当前未设置 SPARKLE_FEED_URL，请先把它设为应用读取的更新源地址'
  )
  return appcastPath
}
