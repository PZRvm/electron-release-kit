// 停发架构与提高最低系统版本的过渡方案：release.allowDroppedTargets /
// release.allowRaisedMinimumSystemVersion 放行之后，给老客户端留一条路（erk collect 在汇总时准备）。
//
//   停发架构：上一版该架构的更新源（macOS 的 appcast + 更新 ZIP）或安装包与清单条目（Windows /
//   Linux 的安装包 + 清单条目），按摘要核对后原样带进这次 Release——那个架构的客户端照旧读到
//   自己的更新源，看到最后一个兼容版本，不会再拿到 404；Windows 的 ARM 设备也不会被回退装成 x64。
//
//   提高最低系统版本：appcast 里保留上一版兼容的条目。Sparkle 先按条目的最低系统版本过滤
//   （SUAppcastDriver.m 的 filterSupportedAppcast），再在剩下的条目里挑最高的——旧系统上的客户端
//   拿到的就是这条旧条目，不会被推一个装不上的新版本。
//
// 私钥不参与：核对靠公钥验上一版 appcast 的 EdDSA 签名（kit 的公钥各版本通用）、上一版更新清单里的
// SHA-512，以及（GitHub 提供时）附件的 sha256 digest；每份带进来的文件都记进发布计划。
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { TARGETS } from '../config/config.mjs'
import { artifactNames, installerOf, targetArtifacts } from '../plan/plan.mjs'
import { publicKey } from '../sparkle/keys.mjs'
import { hashFile } from '../sparkle/sparkle-sdk.mjs'

const yaml = () => createRequire(import.meta.url)('js-yaml')

/** 提取 appcast 里唯一的 <item> 元素（缩进 4 空格的 kit 规范格式）。 */
export function carriedItemOf(appcastText) {
  const match = appcastText.match(/    <item>[\s\S]*?    <\/item>/)
  if (!match || appcastText.match(/    <item>/g).length !== 1) {
    throw new Error('上一版 appcast 不是 kit 的单条目规范格式，无法带进这次发布')
  }
  return match[0]
}

/** 从上一版 appcast 提取出核对用的期望（validateAppcast 的输入），全部取自文件自身。 */
export function carriedExpectationOf(appcastText, { baseName, arch }) {
  // 条目标题缩进 6 空格；频道的 <title>（产品名）缩进 4 空格，不能拿错。
  const version = /\n      <title>([^<]+)<\/title>/.exec(appcastText)?.[1]
  const minimum = /<sparkle:minimumSystemVersion>([^<]+)</.exec(appcastText)?.[1]
  if (!version || !minimum) throw new Error('上一版 appcast 缺少版本或最低系统版本')
  const productName = /<channel>\n    <title>([^<]+)</.exec(appcastText)?.[1]
  const owner = /github\.com\/([^/"]+)\/([^/"]+)\/releases/.exec(appcastText)?.[1]
  const repo = /github\.com\/([^/"]+)\/([^/"]+)\/releases/.exec(appcastText)?.[2]
  if (!productName || !owner || !repo) throw new Error('上一版 appcast 缺少产品名或仓库')
  return {
    baseName,
    productName,
    version,
    arch,
    repository: { owner, repo },
    minimumSystemVersion: minimum,
    ...(appcastText.includes('sparkle-signatures') && { sparkle: { signedFeed: true } })
  }
}

/** 下载上一版附件：文本走 api.asset，二进制走 gh release download。run 可以在测试里替换。 */
function downloadAsset({ api, repository, tag, name, outDir, run = spawnSync }) {
  const path = join(outDir, name)
  if (/\.(xml|yml|md)$/.test(name)) {
    const text = api.asset(
      `repos/${repository.owner}/${repository.repo}/releases/download/v${tag}/${name}`
    )
    if (typeof text !== 'string' || !text) throw new Error(`上一版附件下载失败：${name}`)
    writeFileSync(path, text)
    return path
  }
  const result = run(
    'gh',
    [
      'release',
      'download',
      `v${tag}`,
      '--repo',
      `${repository.owner}/${repository.repo}`,
      '--pattern',
      name,
      '--dir',
      outDir
    ],
    { encoding: 'utf8' }
  )
  if (result.status !== 0)
    throw new Error(`上一版附件下载失败：${name}（${result.stderr || result.error}）`)
  return path
}

/** 上一版更新清单里某个安装包的条目：取不到或 sha512 对不上磁盘上的文件时拒绝。 */
async function carriedEntryOf(ymlText, name, installerPath) {
  const data = yaml().load(ymlText)
  const entry = (data?.files || []).find((item) => item?.url === name)
  if (!entry) throw new Error(`上一版更新清单里没有这个架构的条目：${name}`)
  if (entry.sha512 !== (await hashFile(installerPath, 'sha512', 'base64'))) {
    throw new Error(`带进来的安装包与上一版清单里的 SHA-512 不符：${name}`)
  }
  return entry
}

/**
 * 放行后的过渡：把上一版的东西带进这次发布。
 * compatibility 是 checkCompatibility 的结果（previous/previousRelease/dropped/raised）。
 * 返回 null 表示没有要带的东西；否则返回 { carried, items, entries }：
 *   carried  已复制进输出目录的上一版附件：{ name, from, sha256, size }
 *   items    提高最低系统版本的架构：appcast 要追加的上一版条目（原文），键是架构
 *   entries  停发架构的更新清单：键是清单文件名，值是 { file, raw, entries }
 */
export async function prepareCarryover({
  api,
  repository,
  compatibility,
  targets,
  plan,
  output,
  staging,
  run
}) {
  const { previous, dropped = [], raised = [] } = compatibility
  if (!previous || (!dropped.length && !raised.length)) return null
  const previousRelease = compatibility.previousRelease
  if (!previousRelease) throw new Error('上一版 Release 的附件不可见，无法准备过渡产物')
  const assets = previousRelease.assets || []
  const findAsset = (name) => assets.find((asset) => asset.name === name)
  mkdirSync(staging, { recursive: true })
  const result = { carried: [], items: {}, entries: {}, carriedDir: staging }
  const names = artifactNames(plan.baseName, previous)
  // 停发的 macOS 架构：带进上一版的 appcast 与更新 ZIP，并用公钥验 EdDSA 签名与逐字规范格式。
  for (const id of dropped.filter((target) => target.startsWith('mac-'))) {
    const arch = id.slice(4)
    const appcastAsset = findAsset(names.mac(arch).appcast)
    const zipAsset = findAsset(names.mac(arch).zip)
    if (!appcastAsset || !zipAsset) {
      throw new Error(
        `上一版缺少要带进来的附件：${names.mac(arch).appcast} / ${names.mac(arch).zip}`
      )
    }
    const text = String(
      api.asset(
        `repos/${repository.owner}/${repository.repo}/releases/download/v${previous}/${names.mac(arch).appcast}`
      ) || ''
    )
    if (!text.includes('enclosure'))
      throw new Error(`上一版 appcast 下载失败：${names.mac(arch).appcast}
`)
    const expectation = carriedExpectationOf(text, { baseName: plan.baseName, arch })
    writeFileSync(join(staging, names.mac(arch).appcast), text)
    downloadAsset({
      api,
      repository,
      tag: previous,
      name: names.mac(arch).zip,
      outDir: staging,
      run
    })
    if (statSync(join(staging, names.mac(arch).zip)).size !== zipAsset.size) {
      throw new Error(`带进来的更新 ZIP 与上一版附件大小不符：${names.mac(arch).zip}`)
    }
    const { validateAppcast } = await import('../update/appcast.mjs')
    validateAppcast(staging, expectation, { key: process.env.SPARKLE_PUBLIC_ED_KEY })
    const appcastName = names.mac(arch).appcast
    const zipName = names.mac(arch).zip
    result.carried.push(
      {
        name: appcastName,
        from: previous,
        size: statSync(join(staging, appcastName)).size,
        sha256: await hashFile(join(staging, appcastName))
      },
      {
        name: zipName,
        from: previous,
        size: statSync(join(staging, zipName)).size,
        sha256: await hashFile(join(staging, zipName))
      }
    )
  }
  // 停发的 Windows / Linux 架构：带进上一版的安装包，条目取自上一版的更新清单并核对 SHA-512。
  for (const id of dropped.filter((target) => !target.startsWith('mac-'))) {
    const target = TARGETS.find((item) => item.id === id)
    const artifact = targetArtifacts(names, target)
    const installer = installerOf(artifact)
    const ymlAsset = findAsset(artifact.latest)
    const installerAsset = findAsset(installer)
    if (!ymlAsset || !installerAsset) {
      throw new Error(`上一版缺少要带进来的附件：${artifact.latest} / ${installer}`)
    }
    const ymlText = String(
      api.asset(
        `repos/${repository.owner}/${repository.repo}/releases/download/v${previous}/${artifact.latest}`
      )
    )
    writeFileSync(join(staging, `carried-${artifact.latest}`), ymlText)
    downloadAsset({ api, repository, tag: previous, name: installer, outDir: staging, run })
    const entry = await carriedEntryOf(ymlText, installer, join(staging, installer))
    result.entries[artifact.latest] = result.entries[artifact.latest] || {
      file: artifact.latest,
      raw: ymlText,
      entries: []
    }
    result.entries[artifact.latest].entries.push(entry)
    result.carried.push({
      name: installer,
      from: previous,
      size: statSync(join(staging, installer)).size,
      sha256: await hashFile(join(staging, installer))
    })
  }
  // 提高最低系统版本的 macOS 架构：appcast 追加上一版兼容的条目（原文），供旧系统上的客户端挑到。
  for (const item of raised) {
    const arch = item.target.slice(4)
    const appcastAsset = findAsset(names.mac(arch).appcast)
    if (!appcastAsset) throw new Error(`上一版缺少要带进来的条目来源：${names.mac(arch).appcast}`)
    const text = String(
      api.asset(
        `repos/${repository.owner}/${repository.repo}/releases/download/v${previous}/${names.mac(arch).appcast}`
      ) || ''
    )
    result.items[arch] = carriedItemOf(text)
  }
  return result
}

/**
 * 校验路径用的最小过渡信息（erk checksums / publish 直接面对已汇总目录时）：
 * 只需要条目（提高最低系统版本时 appcast 要追加的上一版条目）与带进来的附件名单，不下载二进制。
 */
export async function carryoverForValidation({ api, repository, compatibility, plan }) {
  const { previous, dropped = [], raised = [] } = compatibility
  if (!previous || (!dropped.length && !raised.length)) return null
  const names = artifactNames(plan.baseName, previous)
  const carried = { carried: [], items: {}, entries: {} }
  for (const id of dropped.filter((target) => target.startsWith('mac-'))) {
    const arch = id.slice(4)
    carried.carried.push({ name: names.mac(arch).appcast }, { name: names.mac(arch).zip })
  }
  for (const id of dropped.filter((target) => !target.startsWith('mac-'))) {
    const target = TARGETS.find((item) => item.id === id)
    const artifact = targetArtifacts(names, target)
    carried.carried.push({ name: installerOf(artifact) }, { name: artifact.latest })
  }
  for (const item of raised) {
    const arch = item.target.slice(4)
    const text = String(
      api.asset(
        `repos/${repository.owner}/${repository.repo}/releases/download/v${previous}/${names.mac(arch).appcast}`
      ) || ''
    )
    carried.items[arch] = carriedItemOf(text)
  }
  return carried
}
