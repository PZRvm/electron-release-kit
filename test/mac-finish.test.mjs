// macOS 收尾路径的回归测试。generateAppcast 一段只能在 macOS 上运行：
// 它要用系统的 plutil，并下载官方 Sparkle SDK 调用其中的 sign_update。
import assert from 'node:assert/strict'
import { randomBytes, verify } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { generateAppcast, releaseUrls } from '../src/lib/appcast.mjs'
import { defaultConfig } from '../src/lib/config.mjs'
import { appcastTarget } from '../src/lib/flow-build.mjs'
import { publicKey } from '../src/lib/keys.mjs'
import { resolvePlan } from '../src/lib/plan.mjs'
import { makeKeys, tempDir, testCacheDir, write } from './helpers.mjs'

const require = createRequire(import.meta.url)
const repository = { owner: 'octo', repo: 'app' }
const notes = '## 改进\n- 第一个版本'
const mac = process.platform === 'darwin' ? test : test.skip
// 缓存目录固定且与本机其它测试共用：Sparkle SDK（约 16 MB）只在第一次运行时下载。
if (process.platform === 'darwin') process.env.ERK_CACHE_DIR = testCacheDir()

function plan(projectDir) {
  return resolvePlan({
    builderConfig: {},
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env: { GITHUB_REPOSITORY: `${repository.owner}/${repository.repo}` }
  })
}

/** 与 embedSparkle 写出的清单同构。 */
function manifest(keys) {
  return {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    repository,
    minimumSystemVersion: '13.0',
    sparkle: {
      feedUrl: releaseUrls(repository).feed('arm64'),
      publicKey: keys.publicKey,
      policy: { SUEnableAutomaticChecks: false, SUShowReleaseNotes: true }
    }
  }
}

function withKeys(t) {
  const keys = makeKeys()
  const previous = {
    SPARKLE_PUBLIC_ED_KEY: process.env.SPARKLE_PUBLIC_ED_KEY,
    SPARKLE_PRIVATE_KEY: process.env.SPARKLE_PRIVATE_KEY
  }
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  return keys
}

function plist(entries) {
  const body = Object.entries(entries)
    .map(([key, value]) =>
      typeof value === 'boolean'
        ? `  <key>${key}</key><${value}/>\n`
        : `  <key>${key}</key><string>${value}</string>\n`
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${body}</dict>\n</plist>\n`
}

function plistEntries(source, overrides = {}) {
  const { sparkle } = source
  return {
    CFBundleExecutable: 'Demo App',
    CFBundleVersion: source.version,
    CFBundleShortVersionString: source.version,
    LSMinimumSystemVersion: source.minimumSystemVersion,
    SUPublicEDKey: sparkle.publicKey,
    SUFeedURL: sparkle.feedUrl,
    ...sparkle.policy,
    ...overrides
  }
}

const CPUTYPE = { arm64: 0x0100000c, x64: 0x01000007 }

/** 构造只含 Info.plist 与主程序文件头的应用包，打成更新 ZIP。文件名按 arch，主程序按 binaryArch。 */
function fakeUpdateZip(outDir, { arch, binaryArch, entries }) {
  const contents = join(outDir, 'unpacked', 'Demo App.app', 'Contents')
  write(join(contents, 'Info.plist'), plist(entries))
  const header = Buffer.alloc(32)
  header.writeUInt32LE(0xfeedfacf, 0)
  header.writeUInt32LE(CPUTYPE[binaryArch], 4)
  write(join(contents, 'MacOS', 'Demo App'), Buffer.concat([header, randomBytes(64)]))
  const zip = new (require('adm-zip'))()
  zip.addLocalFolder(join(outDir, 'unpacked', 'Demo App.app'), 'Demo App.app')
  const file = join(outDir, `demo-app-1.2.3-mac-${arch}.zip`)
  zip.writeZip(file)
  return file
}

function dist() {
  const projectDir = tempDir()
  const outDir = join(projectDir, 'dist')
  mkdirSync(outDir, { recursive: true })
  return { projectDir, outDir }
}

test('appcast 的目标逐项取自构建清单，不另行推算', () => {
  const source = manifest(makeKeys())
  const { projectDir } = dist()
  assert.deepEqual(appcastTarget(plan(projectDir), source, 'arm64', notes), {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0',
    sparkle: source.sparkle,
    notes,
    projectDir
  })
})

mac('generateAppcast 用官方 sign_update 签名，再用同一份公钥反向校验', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, { arch: 'arm64', binaryArch: 'arm64', entries: plistEntries(source) })
  const appcast = generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes))
  assert.equal(appcast, 'appcast-arm64.xml')
  assert.equal(readFileSync(join(outDir, 'release-notes-v1.2.3.md'), 'utf8'), notes)
  const signature = readFileSync(join(outDir, appcast), 'utf8').match(
    /sparkle:edSignature="([^"]+)"/
  )[1]
  const archive = readFileSync(join(outDir, 'demo-app-1.2.3-mac-arm64.zip'))
  assert.equal(
    verify(null, archive, publicKey(keys.publicKey), Buffer.from(signature, 'base64')),
    true
  )
})

mac('归档内应用的 Info.plist 与清单不一致时拒绝签名', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source, { SUPublicEDKey: makeKeys().publicKey })
  })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /归档应用的 SUPublicEDKey/
  )
  assert.equal(readdirSync(outDir).includes('appcast-arm64.xml'), false)
})

mac('归档主程序的架构与目标不一致时拒绝', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, { arch: 'arm64', binaryArch: 'x64', entries: plistEntries(source) })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /归档主程序架构不匹配/
  )
})
