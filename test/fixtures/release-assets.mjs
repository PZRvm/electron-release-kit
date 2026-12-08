// 测试共用的一次发布产物：各目标的构建目录、签过名的 appcast、更新清单与构建清单。
// 文件名与真实产物一致；collect、checksums、publish 相关的测试都从这里起步。
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { releaseUrls, renderAppcast } from '../../src/lib/update/appcast.mjs'
import { TARGETS, defaultTargets, resolveTargets } from '../../src/lib/config/config.mjs'
import { manifestName } from '../../src/lib/plan/manifest.mjs'
import { artifactNames, targetArtifacts } from '../../src/lib/plan/plan.mjs'
import { installerFolder } from '../../src/lib/update/update-assets.mjs'
import { json, makeKeys, randomFile, signEd25519, tempDir, write } from '../helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

export const repository = { owner: 'octo', repo: 'app' }
export const NOTES = '## 改进\n- 修复若干问题'
// 打包完成时写进清单的时间；appcast 的发布时间与它相同。
export const BUILT_AT = 'Fri, 04 Dec 2026 00:00:00 GMT'
// 与产物对应的发布计划；模拟发布命令的项目配置也按这份值写。
export const plan = {
  baseName: 'demo-app',
  productName: 'Demo App',
  version: '1.2.3',
  repository,
  deploymentTarget: '13.0'
}
// 不配置 targets 时发布的三个目标。
export const BASE_TARGETS = defaultTargets()
// 只发 Apple Silicon 与 Windows 的项目，例如暂不支持 Intel Mac 的应用。
export const TWO_TARGETS = resolveTargets({ targets: ['mac-arm64', 'win-x64'] })
// 只发一个平台的项目：发布流程不能依赖其中一定有 macOS 或 Windows。
export const MAC_ONLY = resolveTargets({ targets: ['mac-arm64', 'mac-x64'] })
export const WIN_ONLY = resolveTargets({ targets: ['win-x64', 'win-arm64'] })
export const LINUX_ONLY = resolveTargets({ targets: ['linux-x64', 'linux-arm64'] })
export const WIN_LINUX = resolveTargets({ targets: ['win-arm64', 'linux-x64'] })
// 声明了全部目标的项目。
export const ALL_TARGETS = resolveTargets({ targets: TARGETS.map((target) => target.id) })

export function sha512(file) {
  return createHash('sha512').update(readFileSync(file)).digest('base64')
}

const CPUTYPE = { arm64: 0x0100000c, x64: 0x01000007 }

/** 与真实产物同构的更新 ZIP：唯一的应用包里有 Info.plist（与清单逐项一致）和主程序的文件头。 */
function appZip(arch, manifest) {
  const { sparkle } = manifest
  const row = ([key, value]) =>
    `  <key>${key}</key>${typeof value === 'boolean' ? `<${value}/>` : `<string>${value}</string>`}`
  const plist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0">',
    '<dict>',
    ...[
      ['CFBundleExecutable', 'Demo App'],
      ['CFBundleIdentifier', manifest.appId],
      // 带构建号时 CFBundleVersion 与发布版本不同（T9a）。
      ['CFBundleVersion', manifest.buildVersion ?? manifest.version],
      ['CFBundleShortVersionString', manifest.version],
      ['LSMinimumSystemVersion', manifest.minimumSystemVersion],
      ['SUPublicEDKey', sparkle.publicKey],
      ['SUFeedURL', sparkle.feedUrl],
      ...Object.entries(sparkle.policy)
    ].map(row),
    '</dict>',
    '</plist>',
    ''
  ].join('\n')
  const header = Buffer.alloc(8)
  header.writeUInt32LE(0xfeedfacf, 0)
  header.writeUInt32LE(CPUTYPE[arch], 4)
  const zip = new (require('adm-zip'))()
  zip.addFile(`${manifest.appName}/Contents/Info.plist`, Buffer.from(plist))
  zip.addFile(
    `${manifest.appName}/Contents/MacOS/Demo App`,
    Buffer.concat([header, randomBytes(992)])
  )
  return zip.toBuffer()
}

export function signFile(keys, file) {
  return signEd25519(keys.privateKey, readFileSync(file))
}

/**
 * electron-builder 为每个 Windows / Linux 构建各写一份更新清单，files 只含自己的安装包。
 * Linux 的 AppImage 把 blockmap 内嵌在文件里，旁边没有 .blockmap；旧版 electron-builder 不写 size。
 */
function writeInstallerFolder(root, target, { names, baseName, notes = NOTES, size, blockmap }) {
  const dir = join(root, installerFolder(target))
  const artifacts = targetArtifacts(names, target)
  const installer = artifacts.exe ?? artifacts.appImage
  const digest = sha512(randomFile(join(dir, installer), 800))
  const entry = { url: installer, sha512: digest }
  if (size) entry.size = 800
  write(
    join(dir, artifacts.latest),
    yaml.dump({
      version: plan.version,
      files: [entry],
      path: installer,
      sha512: digest,
      releaseDate: 'Fri, 04 Dec 2026 00:00:00 GMT',
      releaseNotes: notes
    })
  )
  if (blockmap) randomFile(join(dir, artifacts.blockmap), 10)
  // afterPack 钩子在每个平台的输出目录里都写一份发布说明，汇总时作为发布附件。
  write(join(dir, names.notes), notes)
  json(join(dir, manifestName(target.platform, target.arch)), {
    baseName,
    version: plan.version,
    repository
  })
}

/**
 * 按 targets 生成各目标的产物目录，缺省是不配置 targets 时发布的三个目标，返回 { root, keys }。
 * macNotes / winNotes / linuxNotes 用来制造各平台更新日志不一致的情况。
 * buildVersion 给出时 macOS 产物带构建号：清单记着它，归档的 CFBundleVersion 与 appcast 的 sparkle:version 都是它。
 */
export function buildFixture(options = {}) {
  const targets = options.targets || BASE_TARGETS
  const root = tempDir('erk-assets-')
  const keys = options.keys || makeKeys()
  const baseName = options.baseName ?? plan.baseName
  const names = artifactNames(baseName, plan.version)
  for (const { arch } of targets.filter((target) => target.platform === 'darwin')) {
    const dir = join(root, `installer-mac-${arch}`)
    const { zip: zipName, dmg, appcast } = names.mac(arch)
    const manifest = {
      baseName,
      version: plan.version,
      repository,
      appId: 'com.octo.demo',
      appName: 'Demo App.app',
      minimumSystemVersion: '13.0',
      // 真实产物的清单带 builtAt，appcast 的发布时间取自它。
      builtAt: BUILT_AT,
      ...(options.buildVersion && { buildVersion: options.buildVersion }),
      sparkle: {
        feedUrl: releaseUrls(repository).feed(arch),
        publicKey: keys.publicKey,
        policy: { SUEnableAutomaticChecks: false, SUShowReleaseNotes: true }
      }
    }
    const archive = appZip(arch, manifest)
    const zip = write(join(dir, zipName), archive)
    randomFile(join(dir, dmg), 500)
    write(
      join(dir, appcast),
      renderAppcast({
        baseName,
        productName: plan.productName,
        version: plan.version,
        buildVersion: manifest.buildVersion,
        arch,
        repository,
        minimumSystemVersion: manifest.minimumSystemVersion,
        length: archive.length,
        signature: signFile(keys, zip),
        date: BUILT_AT
      })
    )
    write(join(dir, names.notes), options.macNotes || NOTES)
    json(join(dir, `erk-manifest-darwin-${arch}.json`), manifest)
  }
  for (const target of targets) {
    if (target.platform === 'darwin') continue
    const windows = target.platform === 'win32'
    writeInstallerFolder(root, target, {
      names,
      baseName,
      notes: (windows ? options.winNotes : options.linuxNotes) || NOTES,
      size: windows || options.linuxSize,
      blockmap: windows || options.linuxBlockmap
    })
  }
  return { root, keys }
}
