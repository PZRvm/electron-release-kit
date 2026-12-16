// erk appcast 的回归测试：用与 mac-artifacts.test.mjs 相同的手法现场造出真实签名的应用包
// （clang 编主程序、写 Info.plist、codesign ad-hoc、ditto 打 zip），把自托管的签名命令实际跑一遍。
// 与 mac-artifacts 的夹具有两处不同：应用包里嵌着 Sparkle 框架与原生桥（命令要核对它们），
// 更新包与发布说明的文件名故意不用 kit 的约定命名（命令必须按真实文件名渲染 appcast）。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { appcastCommand } from '../../../src/lib/build/appcast-command.mjs'
import { validateAppcastText } from '../../../src/lib/update/appcast.mjs'
import { makeKeys, tempDir, testCacheDir, write } from '../../helpers.mjs'

const mac = process.platform === 'darwin' ? test : test.skip
if (process.platform === 'darwin') process.env.ERK_CACHE_DIR = testCacheDir()

const ARCH = process.arch === 'x64' ? 'x64' : 'arm64'
const VERSION = '0.1.0'
const BASE = 'https://downloads.example.com'
const RELEASES = 'https://example.com/releases'
const NOTES_NAME = `notes-${VERSION}.md`
const NOTES_BODY = `## ${VERSION}\n- 第一个版本`
const SAVED = { cwd: process.cwd(), env: { ...process.env } }

// 这几个用例的主程序要现场用 clang 编译（系统自带的可执行文件是通用二进制，过不了单个架构的核对）。
const clangAvailable = () => spawnSync('clang', ['--version']).status === 0
const skipWithoutClang = (t) => t.skip('clang 不可用，没法编译出单个架构的主程序')

// 编译一次、整个测试进程共用：各用例复制它当主程序、原生桥与框架里的二进制。
let compiledMain
function compiledBinary() {
  if (!compiledMain) {
    const dir = tempDir('erk-appcast-main-')
    const source = join(dir, 'main.c')
    write(source, 'int main(void) { return 0; }\n')
    compiledMain = join(dir, 'main')
    execFileSync('clang', ['-o', compiledMain, source], { stdio: ['ignore', 'pipe', 'pipe'] })
  }
  return compiledMain
}

/** 一个能被 codesign --deep 接受的最小 Sparkle 框架：Versions/A 结构 + Info.plist + 一个 Mach-O。 */
function embedFramework(app) {
  const framework = join(app, 'Contents', 'Frameworks', 'Sparkle.framework')
  mkdirSync(join(framework, 'Versions', 'A', 'Resources'), { recursive: true })
  copyFileSync(compiledBinary(), join(framework, 'Versions', 'A', 'Sparkle'))
  write(
    join(framework, 'Versions', 'A', 'Resources', 'Info.plist'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n' +
      '  <key>CFBundleIdentifier</key><string>org.sparkle-project.Sparkle</string>\n' +
      '  <key>CFBundleName</key><string>Sparkle</string>\n' +
      '</dict>\n</plist>\n'
  )
  symlinkSync('A', join(framework, 'Versions', 'Current'))
  symlinkSync('Versions/Current/Sparkle', join(framework, 'Sparkle'))
  symlinkSync('Versions/Current/Resources', join(framework, 'Resources'))
}

/**
 * 与自托管项目打包产物同构的应用包：嵌了公钥、更新源、Sparkle 框架与原生桥，ad-hoc 签名。
 * options 可缺掉其中的部件（SUFeedURL、框架、原生桥）或放一个非法的版本号，用来测各个拒绝路径。
 */
function signedApp(
  dir,
  keys,
  { feedUrl = true, framework = true, bridge = true, version = VERSION } = {}
) {
  const app = join(dir, 'Demo App.app')
  const contents = join(app, 'Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources', 'sparkle'), { recursive: true })
  const main = compiledBinary()
  copyFileSync(main, join(contents, 'MacOS', 'Demo App'))
  if (bridge) copyFileSync(main, join(contents, 'Resources', 'sparkle', 'bridge.node'))
  if (framework) embedFramework(app)
  const strings = [
    ['CFBundleExecutable', 'Demo App'],
    ['CFBundleIdentifier', 'com.octo.demo'],
    ['CFBundleName', 'Demo App'],
    ['CFBundlePackageType', 'APPL'],
    ['CFBundleShortVersionString', version],
    ['CFBundleVersion', version],
    ['LSMinimumSystemVersion', '13.0'],
    ['SUPublicEDKey', keys.publicKey],
    ...(feedUrl ? [['SUFeedURL', `https://updates.example.com/appcast-${ARCH}.xml`]] : [])
  ]
  write(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n` +
      strings.map(([key, value]) => `  <key>${key}</key><string>${value}</string>\n`).join('') +
      '</dict>\n</plist>\n'
  )
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' })
  return app
}

/** 一个自托管项目打包完的现场：应用包、更新 ZIP（文件名不是 kit 约定命名）与发布说明。 */
function project(t, keys, options = {}) {
  const dir = tempDir('erk-appcast-cmd-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const app = signedApp(dir, keys, options)
  const zipName = `Demo-${options.version ?? VERSION}-mac-${ARCH}.zip`
  const zip = join(dir, zipName)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip], { stdio: 'ignore' })
  const notesFile = write(join(dir, NOTES_NAME), NOTES_BODY)
  return { dir, app, zip, notesFile }
}

/** 设置环境、切到项目目录；用例结束时恢复现场。默认不给 SPARKLE_PUBLIC_ED_KEY：包里的公钥是唯一真源。 */
function setup(t, keys, options = {}) {
  const built = project(t, keys, options)
  t.after(() => {
    process.chdir(SAVED.cwd)
    for (const name of [
      'SPARKLE_PRIVATE_KEY',
      'SPARKLE_PUBLIC_ED_KEY',
      'SPARKLE_DOWNLOAD_URL',
      'SPARKLE_FEED_URL',
      'ERK_KIT_CONFIG'
    ]) {
      if (SAVED.env[name] === undefined) delete process.env[name]
      else process.env[name] = SAVED.env[name]
    }
  })
  process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
  for (const name of [
    'SPARKLE_PUBLIC_ED_KEY',
    'SPARKLE_DOWNLOAD_URL',
    'SPARKLE_FEED_URL',
    'ERK_KIT_CONFIG'
  ]) {
    delete process.env[name]
  }
  process.chdir(built.dir)
  return built
}

const run = (built, overrides = {}) =>
  appcastCommand(built.zip, {
    notes: built.notesFile,
    base: BASE,
    releases: RELEASES,
    ...overrides
  })

// 正常路径里 appcast 应有的内容，与 appcastCommand 内部自校验用的是同一个期望。
const expectation = (keys, { withReleases = true } = {}) => ({
  productName: 'Demo App',
  version: VERSION,
  buildVersion: VERSION,
  arch: ARCH,
  minimumSystemVersion: '13.0',
  downloadBase: BASE,
  notesName: NOTES_NAME,
  archiveName: `Demo-${VERSION}-mac-${ARCH}.zip`,
  ...(withReleases && { releasesUrl: RELEASES })
})

mac('erk appcast：正常包签名并生成 appcast，附件地址用 --base 与真实文件名', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const keys = makeKeys()
  const built = setup(t, keys)
  const appcastFile = await run(built)
  assert.equal(appcastFile, join(built.dir, `appcast-${ARCH}.xml`))
  // 私钥在签名后从环境里取走了，不再残留。
  assert.equal(process.env.SPARKLE_PRIVATE_KEY, undefined)
  const text = readFileSync(appcastFile, 'utf8')
  assert.ok(
    text.includes(`url="${BASE}/v${VERSION}/Demo-${VERSION}-mac-${ARCH}.zip"`),
    `enclosure 应指向 --base 与更新包的真实文件名：${text}`
  )
  assert.ok(
    text.includes(
      `<sparkle:releaseNotesLink>${BASE}/v${VERSION}/${NOTES_NAME}</sparkle:releaseNotesLink>`
    ),
    `发布说明地址应指向 --base 与说明的真实文件名：${text}`
  )
  assert.ok(
    text.includes(`<sparkle:fullReleaseNotesLink>${RELEASES}</sparkle:fullReleaseNotesLink>`),
    `--releases 应作为完整更新说明链接：${text}`
  )
  // 写出的 appcast 用包里嵌的公钥能通过自校验。
  validateAppcastText(text, expectation(keys), { key: keys.publicKey })
})

mac('erk appcast：不给 --releases 时不写发布页链接，--out 决定 appcast 落在哪', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const keys = makeKeys()
  const built = setup(t, keys)
  const out = join(built.dir, 'feed')
  const appcastFile = await run(built, { releases: undefined, out })
  assert.equal(appcastFile, join(out, `appcast-${ARCH}.xml`))
  const text = readFileSync(appcastFile, 'utf8')
  assert.ok(!text.includes('fullReleaseNotesLink'), `没有 --releases 时不应有发布页链接：${text}`)
  validateAppcastText(text, expectation(keys, { withReleases: false }), { key: keys.publicKey })
})

mac('erk appcast：更新包不是合法 ZIP 时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  write(built.zip, 'not a zip')
  await assert.rejects(run(built), /不是 ZIP 文件|ZIP 中央目录损坏/)
})

mac('erk appcast：更新包顶层不是恰好一个 .app 时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const keys = makeKeys()
  const built = setup(t, keys)
  // 另造一个应用包，把整个目录打成一个顶层有两个 .app 的 ZIP（ZIP 放在项目目录外，别边读边写）。
  write(
    join(built.dir, 'Other.app', 'Contents', 'Info.plist'),
    '<plist version="1.0"><dict/></plist>'
  )
  const twoZip = join(tempDir('erk-appcast-two-'), 'two.zip')
  execFileSync('/usr/bin/ditto', ['-c', '-k', built.dir, twoZip], { stdio: 'ignore' })
  await assert.rejects(
    appcastCommand(twoZip, { notes: built.notesFile, base: BASE, releases: RELEASES }),
    /顶层必须是恰好一个 \.app/
  )
})

mac('erk appcast：应用缺 SUFeedURL 时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys(), { feedUrl: false })
  await assert.rejects(run(built), /SUFeedURL 必须是 http\(s\) 地址/)
})

mac('erk appcast：缺 Sparkle 框架或原生桥时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const withoutFramework = setup(t, makeKeys(), { framework: false })
  await assert.rejects(run(withoutFramework), /缺少 Sparkle 运行时.*Sparkle\.framework/)
  const withoutBridge = setup(t, makeKeys(), { bridge: false })
  await assert.rejects(run(withoutBridge), /缺少 Sparkle 运行时.*bridge\.node/)
})

mac('erk appcast：版本号非法时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys(), { version: '1.2' })
  await assert.rejects(run(built), /CFBundleShortVersionString 不是稳定版本号/)
})

mac('erk appcast：签名损坏时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  // 解包改主程序一个字节再重打，不重签：装上去也起不来的包必须在这里拦下。
  const extracted = tempDir('erk-appcast-broken-')
  execFileSync('/usr/bin/ditto', ['-x', '-k', built.zip, extracted], { stdio: 'ignore' })
  const binary = join(extracted, 'Demo App.app', 'Contents', 'MacOS', 'Demo App')
  const bytes = readFileSync(binary)
  bytes[200] ^= 0xff
  write(binary, bytes)
  rmSync(built.zip)
  execFileSync(
    '/usr/bin/ditto',
    ['-c', '-k', '--keepParent', join(extracted, 'Demo App.app'), built.zip],
    {
      stdio: 'ignore'
    }
  )
  await assert.rejects(run(built), /应用签名校验失败/)
})

mac('erk appcast：发布说明文件不存在时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  await assert.rejects(
    run(built, { notes: join(built.dir, 'no-such-notes.md') }),
    /发布说明文件不存在/
  )
})

mac('erk appcast：发布说明内容为空时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  write(built.notesFile, '---\ndescription: 只有 front matter\n---\n')
  await assert.rejects(run(built), /发布说明必须为 1—/)
})

mac('erk appcast：发布说明超过长度上限时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  write(built.notesFile, `## ${VERSION}\n${'x'.repeat(12001)}`)
  await assert.rejects(run(built), /发布说明必须为 1—/)
})

mac('erk appcast：发布说明的版本对不上时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  // 文件名与正文第一个标题里都没有本版版本号：防的是拿错版本的说明。
  const other = write(join(built.dir, 'older.md'), '## 0.0.9\n- 旧版本的说明')
  await assert.rejects(run(built, { notes: other }), /版本对不上/)
})

mac('erk appcast：私钥与包里嵌的公钥不配对时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  process.env.SPARKLE_PRIVATE_KEY = makeKeys().privateKey
  await assert.rejects(run(built), /Sparkle 私钥与构建公钥不匹配/)
})

mac('erk appcast：环境里的 SPARKLE_PUBLIC_ED_KEY 与包里不一致时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  process.env.SPARKLE_PUBLIC_ED_KEY = makeKeys().publicKey
  await assert.rejects(run(built), /SPARKLE_PUBLIC_ED_KEY 与更新包里嵌的公钥不一致/)
})

mac('erk appcast：没有下载基址时拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  await assert.rejects(
    run(built, { base: undefined }),
    /缺少下载基址.*--base.*SPARKLE_DOWNLOAD_URL/s
  )
})

mac('erk appcast：不给 --notes 时按用法错误拒绝', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  await assert.rejects(appcastCommand(built.zip, { base: BASE }), /--notes/)
})

mac('erk appcast：sparkle.signedFeed 打开时明确报暂不支持', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  write(join(built.dir, 'release-kit.config.json'), { sparkle: { signedFeed: true } })
  await assert.rejects(run(built), /暂不支持 signedFeed|signedFeed/)
})

mac('erk appcast：验证不过时目标目录里不新增任何文件', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const built = setup(t, makeKeys())
  // 版本对不上的发布说明（测试自己的夹具，先写好再对照目录快照）。
  const other = write(join(built.dir, 'older.md'), '## 0.0.9\n- 旧版本的说明')
  const before = readdirSync(built.dir).sort()
  // 坏签名包：解包改一个字节再重打成另一份 ZIP（原更新包保持完好，给下一个用例用），不重签。
  const extracted = tempDir('erk-appcast-broken2-')
  execFileSync('/usr/bin/ditto', ['-x', '-k', built.zip, extracted], { stdio: 'ignore' })
  const binary = join(extracted, 'Demo App.app', 'Contents', 'MacOS', 'Demo App')
  const bytes = readFileSync(binary)
  bytes[200] ^= 0xff
  write(binary, bytes)
  const brokenZip = join(extracted, 'broken.zip')
  execFileSync(
    '/usr/bin/ditto',
    ['-c', '-k', '--keepParent', join(extracted, 'Demo App.app'), brokenZip],
    {
      stdio: 'ignore'
    }
  )
  const attempt = (zip, overrides) =>
    appcastCommand(zip, { notes: built.notesFile, base: BASE, releases: RELEASES, ...overrides })
  await assert.rejects(attempt(brokenZip), /应用签名校验失败/)
  await assert.rejects(attempt(built.zip, { notes: other }), /版本对不上/)
  assert.deepEqual(readdirSync(built.dir).sort(), before)
})
