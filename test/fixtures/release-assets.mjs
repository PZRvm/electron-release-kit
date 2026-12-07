// 测试共用的一次发布产物：各目标的构建目录、签过名的 appcast、更新清单与构建清单。
// 文件名与真实产物一致；collect、checksums、publish 相关的测试都从这里起步。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { releaseUrls, renderAppcast } from '../../src/lib/appcast.mjs'
import { TARGETS, defaultTargets, resolveTargets } from '../../src/lib/config.mjs'
import { manifestName } from '../../src/lib/manifest.mjs'
import { artifactNames, targetArtifacts } from '../../src/lib/plan.mjs'
import { installerFolder } from '../../src/lib/update-assets.mjs'
import { json, makeKeys, randomFile, signEd25519, tempDir, write } from '../helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

export const repository = { owner: 'octo', repo: 'app' }
export const NOTES = '## 改进\n- 修复若干问题'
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

export function signFile(keys, file) {
  return signEd25519(keys.privateKey, readFileSync(file))
}

/**
 * electron-builder 为每个 Windows / Linux 构建各写一份更新清单，files 只含自己的安装包。
 * Linux 的 AppImage 把 blockmap 内嵌在文件里，旁边没有 .blockmap；旧版 electron-builder 不写 size。
 */
function writeInstallerFolder(root, target, { notes = NOTES, size, blockmap }) {
  const dir = join(root, installerFolder(target))
  const artifacts = targetArtifacts(artifactNames(plan.baseName, plan.version), target)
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
  write(join(dir, 'release-notes-v1.2.3.md'), notes)
  json(join(dir, manifestName(target.platform, target.arch)), {
    baseName: plan.baseName,
    version: plan.version,
    repository
  })
}

/**
 * 按 targets 生成各目标的产物目录，缺省是不配置 targets 时发布的三个目标，返回 { root, keys }。
 * macNotes / winNotes / linuxNotes 用来制造各平台更新日志不一致的情况。
 */
export function buildFixture(options = {}) {
  const targets = options.targets || BASE_TARGETS
  const root = tempDir('erk-assets-')
  const keys = options.keys || makeKeys()
  for (const { arch } of targets.filter((target) => target.platform === 'darwin')) {
    const dir = join(root, `installer-mac-${arch}`)
    const zip = randomFile(join(dir, `demo-app-1.2.3-mac-${arch}.zip`), 1000)
    randomFile(join(dir, `demo-app-1.2.3-mac-${arch}.dmg`), 500)
    const feedUrl = options.feedUrl ? options.feedUrl(arch) : releaseUrls(repository).feed(arch)
    write(
      join(dir, `appcast-${arch}.xml`),
      renderAppcast({
        baseName: plan.baseName,
        productName: plan.productName,
        version: plan.version,
        arch,
        repository,
        minimumSystemVersion: '13.0',
        feedUrl,
        length: 1000,
        signature: signFile(keys, zip),
        date: 'Fri, 04 Dec 2026 00:00:00 GMT'
      })
    )
    write(join(dir, 'release-notes-v1.2.3.md'), options.macNotes || NOTES)
    // 真实产物的清单带 builtAt，appcast 的发布时间取自它；这里两处用同一个值。
    json(join(dir, `erk-manifest-darwin-${arch}.json`), {
      baseName: plan.baseName,
      version: plan.version,
      repository,
      minimumSystemVersion: '13.0',
      builtAt: 'Fri, 04 Dec 2026 00:00:00 GMT',
      sparkle: { feedUrl }
    })
  }
  for (const target of targets) {
    if (target.platform === 'darwin') continue
    const windows = target.platform === 'win32'
    writeInstallerFolder(root, target, {
      notes: (windows ? options.winNotes : options.linuxNotes) || NOTES,
      size: windows || options.linuxSize,
      blockmap: windows || options.linuxBlockmap
    })
  }
  return { root, keys }
}
