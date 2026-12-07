// macOS 收尾路径的回归测试。generateAppcast 一段只能在 macOS 上运行：
// 它要用系统的 plutil，并下载官方 Sparkle SDK 调用其中的 sign_update。
import assert from 'node:assert/strict'
import { randomBytes, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import {
  generateAppcast,
  releaseUrls,
  validateAppcast,
  validateArchive
} from '../src/lib/appcast.mjs'
import { defaultConfig } from '../src/lib/config.mjs'
import { appcastTarget, verifyArchivedApp, verifyDmgApp } from '../src/lib/flow-build.mjs'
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
const BUILT_AT = 'Fri, 04 Dec 2026 00:00:00 GMT'
function manifest(keys) {
  return {
    appId: 'com.octo.demo',
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    repository,
    minimumSystemVersion: '13.0',
    // 打包完成时定下的时间；appcast 的发布时间取自它。
    builtAt: BUILT_AT,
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

// 布尔写成 <true/>，整数写 <integer>，其它数字写 <real>，其余写 <string>——与 kit 写 Info.plist 的类型一一对应。
// 值写成 { raw } 时原样放进 XML，用来构造类型不对等的 plist。
function plist(entries) {
  const body = Object.entries(entries)
    .map(([key, value]) => {
      const element =
        typeof value === 'boolean'
          ? `<${value}/>`
          : Number.isInteger(value)
            ? `<integer>${value}</integer>`
            : typeof value === 'number'
              ? `<real>${value}</real>`
              : `<string>${value}</string>`
      return `  <key>${key}</key>${value?.raw ?? element}\n`
    })
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${body}</dict>\n</plist>\n`
}

function plistEntries(source, overrides = {}) {
  const { sparkle } = source
  return {
    CFBundleExecutable: 'Demo App',
    CFBundleIdentifier: source.appId,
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

/**
 * 构造只含 Info.plist 与主程序文件头的应用包，打成更新 ZIP。文件名按 arch，主程序按 binaryArch。
 * plistBytes 给出时用它当 Info.plist（例如 PlistBuddy 写出的）；extraApps 是顶层再加的别的应用包。
 */
function fakeUpdateZip(outDir, { arch, binaryArch, entries, plistBytes, extraApps = [] }) {
  const contents = join(outDir, 'unpacked', 'Demo App.app', 'Contents')
  write(join(contents, 'Info.plist'), plistBytes ?? plist(entries))
  const header = Buffer.alloc(32)
  header.writeUInt32LE(0xfeedfacf, 0)
  header.writeUInt32LE(CPUTYPE[binaryArch], 4)
  write(join(contents, 'MacOS', 'Demo App'), Buffer.concat([header, randomBytes(64)]))
  const zip = new (require('adm-zip'))()
  zip.addLocalFolder(join(outDir, 'unpacked', 'Demo App.app'), 'Demo App.app')
  for (const name of extraApps) {
    zip.addFile(`${name}/Contents/Info.plist`, Buffer.from(plist({ CFBundleExecutable: 'Other' })))
  }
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
    appId: 'com.octo.demo',
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0',
    date: BUILT_AT,
    downloadBase: undefined,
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

mac('归档应用的 CFBundleIdentifier 与计划里的 appId 不一致时拒绝', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source, { CFBundleIdentifier: 'com.octo.other' })
  })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /归档应用的 CFBundleIdentifier/
  )
  assert.equal(readdirSync(outDir).includes('appcast-arm64.xml'), false)
})

mac('appcast 的发布时间取自清单：同一份清单与归档两次签发逐字节相同，改动后被拒绝', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, { arch: 'arm64', binaryArch: 'arm64', entries: plistEntries(source) })
  const target = appcastTarget(plan(projectDir), source, 'arm64', notes)
  const file = join(outDir, 'appcast-arm64.xml')
  generateAppcast(outDir, target)
  const first = readFileSync(file, 'utf8')
  assert.ok(first.includes(`<pubDate>${BUILT_AT}</pubDate>`))
  // 日期不再取签发那一刻的时钟：重跑收尾得到的是同一份 appcast。
  generateAppcast(outDir, target)
  assert.equal(readFileSync(file, 'utf8'), first)
  // 只改发布时间：归档与签名都没动，按清单核对时仍然拒绝。
  write(file, first.replace(BUILT_AT, 'Sat, 05 Dec 2026 00:00:00 GMT'))
  assert.throws(() => validateAppcast(outDir, target), /appcast 格式、版本或 URL 不符/)
})

mac('validateArchive 不带 appId 时不比对 CFBundleIdentifier：已发布的对外接口保持兼容', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  // 换了包的 ZIP：Info.plist 里的 CFBundleIdentifier 与清单的 appId 不同。
  const zip = fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source, { CFBundleIdentifier: 'com.octo.other' })
  })
  const target = appcastTarget(plan(projectDir), source, 'arm64', notes)
  // 目标不带 appId（已发布的接口里没有这个字段）：不比对这一项，照常通过。
  validateArchive(zip, { ...target, appId: undefined })
  // kit 的发布流程总是带 appId：同一个 ZIP 被拒绝。
  assert.throws(() => validateArchive(zip, target), /归档应用的 CFBundleIdentifier/)
})

mac('sparkle.infoPlist 里的非整数数字照常通过归档校验', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  source.sparkle.policy = { ...source.sparkle.policy, SURatio: 1.5, SULimit: 3 }
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, { arch: 'arm64', binaryArch: 'arm64', entries: plistEntries(source) })
  // 以前拿 plutil 的输出与字符串比对：浮点数被印成 1.500000，永远对不上，配了非整数数字的构建在收尾时必然失败。
  assert.equal(
    generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    'appcast-arm64.xml'
  )
})

mac('plist 里的类型与清单不一致时拒绝：字符串 "false" 不是布尔 false', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source, {
      SUEnableAutomaticChecks: { raw: '<string>false</string>' }
    })
  })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /归档应用的 SUEnableAutomaticChecks 与签名目标不一致/
  )
})

mac('更新 ZIP 里有不止一个顶层应用包时拒绝', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source),
    extraApps: ['Other App.app']
  })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /更新 ZIP 必须包含唯一的顶层应用包/
  )
})

mac('Info.plist 里的主程序名带路径分隔符时拒绝', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source, { CFBundleExecutable: 'Demo/App' })
  })
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /无效的主程序路径/
  )
})

mac('Info.plist 由 PlistBuddy 写出时照常通过：带 DOCTYPE、实体与嵌套字典', (t) => {
  const keys = withKeys(t)
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  // 与 kit 写 Info.plist 的方式相同：值加引号，反斜杠与引号前面再加一个反斜杠。
  const argument = (value) =>
    typeof value === 'boolean'
      ? String(value)
      : `"${String(value).replace(/[\\"]/g, (character) => `\\${character}`)}"`
  const file = join(outDir, 'Info.plist')
  write(
    file,
    '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n</dict>\n</plist>\n'
  )
  const commands = Object.entries(plistEntries(source)).map(
    ([key, value]) =>
      `Add :${key} ${typeof value === 'boolean' ? 'bool' : 'string'} ${argument(value)}`
  )
  // 应用自己可能有的键：嵌套字典、非 ASCII、带 & 与引号的字符串。
  commands.push(
    'Add :NSAppTransportSecurity dict',
    'Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true',
    `Add :NSHumanReadableCopyright string ${argument('© 2026 中文 & "x" \\y')}`,
    'Add :CFBundleIconFile string icon'
  )
  execFileSync(
    '/usr/libexec/PlistBuddy',
    commands
      .map((command) => ['-c', command])
      .flat()
      .concat(file),
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  fakeUpdateZip(outDir, {
    arch: 'arm64',
    binaryArch: 'arm64',
    entries: plistEntries(source),
    plistBytes: readFileSync(file)
  })
  assert.equal(
    generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    'appcast-arm64.xml'
  )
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

// ---------------------------------------------------------------------------
// 私钥的传递与更新包的核对（隐患 1、31）
// ---------------------------------------------------------------------------

mac('generateAppcast 的私钥可以显式传入：环境里没有 SPARKLE_PRIVATE_KEY 也能签发', (t) => {
  const keys = makeKeys()
  const previous = process.env.SPARKLE_PRIVATE_KEY
  delete process.env.SPARKLE_PRIVATE_KEY
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  t.after(() => {
    if (previous === undefined) delete process.env.SPARKLE_PRIVATE_KEY
    else process.env.SPARKLE_PRIVATE_KEY = previous
    delete process.env.SPARKLE_PUBLIC_ED_KEY
  })
  const source = manifest(keys)
  const { projectDir, outDir } = dist()
  fakeUpdateZip(outDir, { arch: 'arm64', binaryArch: 'arm64', entries: plistEntries(source) })
  // 环境里没有私钥、也没有显式传入：给出明确的原因。
  assert.throws(
    () => generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes)),
    /SPARKLE_PRIVATE_KEY/
  )
  generateAppcast(outDir, appcastTarget(plan(projectDir), source, 'arm64', notes), {
    privateKey: keys.privateKey
  })
  const signature = readFileSync(join(outDir, 'appcast-arm64.xml'), 'utf8').match(
    /sparkle:edSignature="([^"]+)"/
  )[1]
  const archive = readFileSync(join(outDir, 'demo-app-1.2.3-mac-arm64.zip'))
  assert.equal(
    verify(null, archive, publicKey(keys.publicKey), Buffer.from(signature, 'base64')),
    true
  )
})

/** 用系统自带的可执行文件做一个真的 ad-hoc 签名的最小应用包，executable 决定主程序是哪一个。 */
function signedApp(dir, name, executable = '/usr/bin/true') {
  const contents = join(dir, name, 'Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  copyFileSync(executable, join(contents, 'MacOS', 'Demo'))
  write(
    join(contents, 'Info.plist'),
    plist({ CFBundleExecutable: 'Demo', CFBundlePackageType: 'APPL' })
  )
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', join(dir, name)], {
    stdio: 'ignore'
  })
  return join(dir, name)
}

const zipOf = (app) => {
  const file = `${app}.zip`
  execFileSync('ditto', ['-c', '-k', '--keepParent', app, file])
  return file
}

const dmgOf = (app) => {
  const folder = join(app, '..', 'dmg')
  mkdirSync(folder)
  cpSync(app, join(folder, basename(app)), { recursive: true })
  const file = join(app, '..', 'app.dmg')
  execFileSync('hdiutil', [
    'create',
    '-quiet',
    '-volname',
    'Demo',
    '-srcfolder',
    folder,
    '-ov',
    file
  ])
  return file
}

const appManifest = { appName: 'Demo App.app', executable: 'Demo' }

mac('更新 ZIP 里的应用签名完好，且主程序与输出目录里的应用逐字节相同', (t) => {
  const dir = tempDir()
  const app = signedApp(join(dir, 'mac'), 'Demo App.app')
  verifyArchivedApp(zipOf(app), app, appManifest)
})

mac('更新 ZIP 里是另一份应用（主程序不同）时拒绝：被签名的不该是别的应用', (t) => {
  const dir = tempDir()
  const app = signedApp(join(dir, 'mac'), 'Demo App.app')
  const other = signedApp(join(dir, 'elsewhere'), 'Demo App.app', '/usr/bin/false')
  assert.throws(
    () => verifyArchivedApp(zipOf(other), app, appManifest),
    /更新 ZIP 里的主程序与输出目录里的应用不一致/
  )
})

mac('更新 ZIP 里的应用签名被破坏时拒绝', (t) => {
  const dir = tempDir()
  const app = signedApp(join(dir, 'mac'), 'Demo App.app')
  const file = zipOf(app)
  // 解开、改掉主程序的一个字节、重新打包：签名不再完好。
  const unpacked = join(dir, 'unzipped')
  execFileSync('ditto', ['-x', '-k', file, unpacked])
  const binary = join(unpacked, 'Demo App.app', 'Contents', 'MacOS', 'Demo')
  const bytes = readFileSync(binary)
  write(binary, Buffer.from([bytes[0] ^ 0xff, ...bytes.subarray(1)]))
  const tampered = join(dir, 'tampered.zip')
  execFileSync('ditto', ['-c', '-k', '--keepParent', join(unpacked, 'Demo App.app'), tampered])
  assert.throws(() => verifyArchivedApp(tampered, app, appManifest), /签名校验失败/)
})

mac('DMG 里的应用必须是输出目录里的那一份', (t) => {
  const dir = tempDir()
  const app = signedApp(join(dir, 'mac'), 'Demo App.app')
  verifyDmgApp(dmgOf(app), app, appManifest)
  const other = signedApp(join(dir, 'elsewhere'), 'Demo App.app', '/usr/bin/false')
  assert.throws(
    () => verifyDmgApp(dmgOf(other), app, appManifest),
    /DMG 里的主程序与输出目录里的应用不一致/
  )
})
