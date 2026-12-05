// 测试共用的一次发布产物：各目标的构建目录、签过名的 appcast、latest.yml 与构建清单。
// 文件名与真实产物一致；collect、checksums、publish 相关的测试都从这里起步。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { releaseUrls, renderAppcast } from '../../src/lib/appcast.mjs'
import { resolveTargets } from '../../src/lib/config.mjs'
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
// 只发 Apple Silicon 与 Windows 的项目，例如暂不支持 Intel Mac 的应用。
export const TWO_TARGETS = resolveTargets({ targets: ['mac-arm64', 'win-x64'] })

export function sha512(file) {
  return createHash('sha512').update(readFileSync(file)).digest('base64')
}

export function signFile(keys, file) {
  return signEd25519(keys.privateKey, readFileSync(file))
}

/** 构建各目标的产物目录；archs 缺省为全部 macOS 架构，返回 { root, keys }。 */
export function buildFixture(options = {}) {
  const root = tempDir('erk-assets-')
  const keys = options.keys || makeKeys()
  for (const arch of options.archs || ['arm64', 'x64']) {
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
    json(join(dir, `erk-manifest-darwin-${arch}.json`), {
      baseName: plan.baseName,
      version: plan.version,
      repository,
      minimumSystemVersion: '13.0',
      sparkle: { feedUrl }
    })
  }
  const win = join(root, 'installer-win-x64')
  const exe = randomFile(join(win, 'demo-app-1.2.3-win-x64-setup.exe'), 800)
  randomFile(join(win, 'demo-app-1.2.3-win-x64-setup.exe.blockmap'), 10)
  const digest = sha512(exe)
  write(
    join(win, 'latest.yml'),
    yaml.dump({
      version: plan.version,
      files: [{ url: 'demo-app-1.2.3-win-x64-setup.exe', sha512: digest, size: 800 }],
      path: 'demo-app-1.2.3-win-x64-setup.exe',
      sha512: digest,
      releaseDate: 'Fri, 04 Dec 2026 00:00:00 GMT',
      releaseNotes: options.winNotes || NOTES
    })
  )
  json(join(win, 'erk-manifest-win32-x64.json'), {
    baseName: plan.baseName,
    version: plan.version,
    repository
  })
  return { root, keys }
}
