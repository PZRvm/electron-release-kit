// macOS 打包钩子 embedSparkle 的端到端回归：真的编译原生桥、嵌入 Sparkle、改写 Info.plist、写出构建清单。
// 以前这一段只有读源码的断言；这里用一个最小的应用包实际跑一遍，清单里的每个字段、plist 里的每个键都有出处。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import { embedSparkle } from '../../../src/lib/build/mac-app.mjs'
import { readPlistDict, COMPOSITE } from '../../../src/lib/macos/plist.mjs'
import { cacheDir, kitVersion } from '../../../src/lib/shared/kit.mjs'
import { sparklePin } from '../../../src/lib/macos/sparkle-pin.mjs'
import { makeKeys, tempDir, testCacheDir, write } from '../../helpers.mjs'

const mac = process.platform === 'darwin' ? test : test.skip
if (process.platform === 'darwin') process.env.ERK_CACHE_DIR = testCacheDir()

const ARCH = process.arch === 'x64' ? 'x64' : 'arm64'
const FEED = 'http://127.0.0.1:8787/appcast-arm64.xml'
const DOWNLOAD = 'http://127.0.0.1:8787'

/** 用 clang 现场编译一个最小的可执行文件：带 LC_UUID 的真实 Mach-O（系统自带的可执行文件没有它）。 */
function compileMain(dir, name) {
  const source = join(dir, 'main.c')
  write(source, 'int main(void) { return 0; }\n')
  const file = join(dir, name)
  execFileSync('clang', ['-o', file, source], { stdio: ['ignore', 'pipe', 'pipe'] })
  return file
}

/**
 * 与 electron-builder 交给 afterPack 的上下文同构：一个只有主程序和 Info.plist 的应用包。
 * compiled 为 false 时主程序只是一个占位文件，用不着 clang：给在走到主程序之前就该拒绝的用例用。
 */
function packedApp(projectDir, { identity, cfBundleVersion = '1.2.3', compiled = true }) {
  const outDir = join(projectDir, 'dist')
  const appOutDir = join(outDir, `mac-${ARCH}`)
  const contents = join(appOutDir, 'Demo App.app', 'Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  const main = join(contents, 'MacOS', 'Demo App')
  if (compiled) copyFileSync(compileMain(projectDir, 'main'), main)
  else write(main, Buffer.alloc(8))
  write(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n  <key>CFBundleExecutable</key><string>Demo App</string>\n  <key>CFBundleIdentifier</key><string>com.octo.demo</string>\n  <key>CFBundleName</key><string>Demo App</string>\n  <key>CFBundlePackageType</key><string>APPL</string>\n  <key>CFBundleShortVersionString</key><string>1.2.3</string>\n  <key>CFBundleVersion</key><string>${cfBundleVersion}</string>\n</dict>\n</plist>\n`
  )
  return {
    outDir,
    appOutDir,
    app: join(appOutDir, 'Demo App.app'),
    context: {
      arch: ARCH === 'x64' ? 1 : 3,
      electronPlatformName: 'darwin',
      outDir,
      appOutDir,
      packager: {
        projectDir,
        config: { mac: { identity } },
        appInfo: {
          version: '1.2.3',
          productFilename: 'Demo App',
          productName: 'Demo App',
          id: 'com.octo.demo'
        }
      }
    }
  }
}

function project(t) {
  const dir = tempDir('erk-embed-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  write(join(dir, 'package.json'), {
    name: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    repository: { url: 'https://github.com/octo/app' }
  })
  // 只需要一个能读出版本号的 electron 包：桥按 kit 钉死的 headers 编译，不下载 Electron。
  write(join(dir, 'node_modules', 'electron', 'package.json'), { version: '45.3.0' })
  return dir
}

const POLICY = {
  SUEnableAutomaticChecks: false,
  SUAutomaticallyUpdate: false,
  SUAllowsAutomaticUpdates: false,
  SUShowReleaseNotes: true,
  SUEnableJavaScript: false
}

mac('embedSparkle 实际跑一遍：清单与 plist 逐项有出处，私钥不进任何产物', (t) => {
  // 编译原生桥要用 clang。Xcode 的许可协议没接受时它以 69 退出；这种情况下如实跳过并说明原因，不假装通过。
  const probe = spawnSync('clang', ['--version'], { encoding: 'utf8' })
  if (probe.status !== 0) {
    return t.skip(`clang 不可用，没法编译原生桥：${(probe.stderr || '').trim().split('\n')[0]}`)
  }
  const keys = makeKeys()
  const names = [
    'SPARKLE_PUBLIC_ED_KEY',
    'SPARKLE_PRIVATE_KEY',
    'SPARKLE_FEED_URL',
    'SPARKLE_DOWNLOAD_URL',
    'GITHUB_REPOSITORY'
  ]
  const saved = names.map((name) => process.env[name])
  t.after(() => {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
  })
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  // 打包钩子用不到私钥（它只在收尾那一步经标准输入交给 sign_update）。环境里有它，是为了确认它不会被写进任何地方。
  process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
  // 本地联调的覆盖值：更新源与下载基址都指向本地服务。
  process.env.SPARKLE_FEED_URL = FEED
  process.env.SPARKLE_DOWNLOAD_URL = DOWNLOAD
  delete process.env.GITHUB_REPOSITORY

  const projectDir = project(t)
  const { context, app, outDir, appOutDir } = packedApp(projectDir, {})
  const defaults = defaultConfig()
  const kitConfig = {
    ...defaults,
    sparkle: {
      ...defaults.sparkle,
      allowInsecureFeed: true,
      localizedDisplayNames: { en: 'Demo', 'zh-Hans': '演示' },
      infoPlist: { CustomLongText: '资料'.repeat(2048), CustomMultiline: 'first\nsecond' }
    }
  }
  const logs = []
  const manifest = embedSparkle(context, {
    kitConfig,
    arch: ARCH,
    log: (message) => logs.push(message)
  })
  const contents = join(app, 'Contents')

  // ---- 构建清单：之后生成 appcast、校验归档、汇总，用的都是它 ----
  assert.equal(manifest.kitVersion, kitVersion)
  assert.equal(manifest.platform, 'darwin')
  assert.equal(manifest.arch, ARCH)
  assert.equal(manifest.appId, 'com.octo.demo')
  assert.equal(manifest.version, '1.2.3')
  // 不带构建号：清单里没有 buildVersion 这一项，与以前完全一样。
  assert.equal('buildVersion' in manifest, false)
  assert.equal(manifest.baseName, 'demo-app')
  assert.equal(manifest.productName, 'Demo App')
  assert.deepEqual(manifest.repository, {
    owner: 'octo',
    repo: 'app',
    source: 'package.json#repository'
  })
  assert.equal(manifest.appName, 'Demo App.app')
  assert.equal(manifest.executable, 'Demo App')
  assert.equal(manifest.projectDir, projectDir)
  assert.equal(manifest.outDir, outDir)
  assert.equal(manifest.appOutDir, appOutDir)
  assert.equal(manifest.signIdentity, null)
  assert.equal(manifest.electronVersion, '45.3.0')
  assert.equal(manifest.bridge, 'kit')
  assert.equal(manifest.napiVersion, sparklePin.napiVersion)
  // 应用没有写最低系统版本：取 kit 钉死的下限，写进 plist、交给编译器、记进清单的是同一个值。
  assert.equal(manifest.deploymentTarget, sparklePin.deploymentTarget)
  assert.equal(manifest.minimumSystemVersion, sparklePin.deploymentTarget)
  // 发布时间在打包完成时定下，是 RFC 1123 格式；appcast 的 pubDate 取自它。
  assert.equal(new Date(manifest.builtAt).toUTCString(), manifest.builtAt)
  assert.equal(manifest.sparkle.feedUrl, FEED)
  assert.equal(manifest.sparkle.publicKey, keys.publicKey)
  assert.equal(manifest.sparkle.downloadBase, DOWNLOAD)
  assert.deepEqual(manifest.sparkle.policy, { ...POLICY, ...kitConfig.sparkle.infoPlist })
  assert.equal(manifest.headers.source, 'kit')
  assert.equal(manifest.headers.version, sparklePin.electronHeaders.version)
  const manifestFile = join(outDir, `erk-manifest-darwin-${ARCH}.json`)
  assert.deepEqual(JSON.parse(readFileSync(manifestFile, 'utf8')), manifest)

  // ---- 写进应用的是同一组值 ----
  const plist = readPlistDict(readFileSync(join(contents, 'Info.plist')))
  assert.deepEqual(plist.get('CFBundleIdentifier'), { type: 'string', value: 'com.octo.demo' })
  assert.deepEqual(plist.get('SUPublicEDKey'), { type: 'string', value: keys.publicKey })
  assert.deepEqual(plist.get('SUFeedURL'), { type: 'string', value: FEED })
  assert.deepEqual(plist.get('LSMinimumSystemVersion'), {
    type: 'string',
    value: sparklePin.deploymentTarget
  })
  // 更新策略默认全部是布尔值：只做用户主动检查，不自动检查、下载、安装。
  for (const [key, value] of Object.entries(POLICY)) {
    assert.deepEqual(plist.get(key), { type: 'boolean', value }, key)
  }
  // 非 HTTPS 的更新源：放开本地网络访问。
  assert.equal(plist.get('NSAppTransportSecurity'), COMPOSITE)
  assert.equal(plist.get('CFBundleLocalizations'), COMPOSITE)
  assert.deepEqual(plist.get('CustomLongText'), { type: 'string', value: '资料'.repeat(2048) })
  assert.deepEqual(plist.get('CustomMultiline'), { type: 'string', value: 'first\nsecond' })
  // PlistBuddy 写出来的，Apple 自己的解析器读到的也是这些值。
  for (const key of [
    'SUPublicEDKey',
    'SUFeedURL',
    'LSMinimumSystemVersion',
    'SUEnableAutomaticChecks'
  ]) {
    const expected = plist.get(key)
    const raw = execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', '-'], {
      input: readFileSync(join(contents, 'Info.plist')),
      encoding: 'utf8'
    })
    assert.equal(raw.trim(), String(expected.value), key)
  }
  assert.equal(
    readFileSync(join(contents, 'Resources', 'en.lproj', 'InfoPlist.strings'), 'utf8'),
    '"CFBundleDisplayName" = "Demo";\n'
  )
  assert.equal(
    readFileSync(join(contents, 'Resources', 'zh-Hans.lproj', 'InfoPlist.strings'), 'utf8'),
    '"CFBundleDisplayName" = "演示";\n'
  )

  // ---- 嵌入的 Sparkle 与原生桥 ----
  assert.equal(
    existsSync(join(contents, 'Frameworks', 'Sparkle.framework', 'Versions', 'B', 'Sparkle')),
    true
  )
  assert.equal(existsSync(join(contents, 'Resources', 'sparkle', 'LICENSE')), true)
  const bridge = readFileSync(join(contents, 'Resources', 'sparkle', 'bridge.node'))
  assert.ok(
    bridge.readUInt32LE(0) === 0xfeedfacf || bridge.readUInt32LE(0) === 0xcffaedfe,
    '桥不是 Mach-O'
  )
  // 编译的中间产物用完即删，缓存目录里不留。
  assert.deepEqual(
    readdirSync(cacheDir(projectDir)).filter((name) => name.startsWith('bridge-')),
    []
  )
  // 主程序的 UUID 被改写过：与编译出来的原件不同。
  assert.equal(
    readFileSync(join(contents, 'MacOS', 'Demo App')).equals(
      readFileSync(join(projectDir, 'main'))
    ),
    false
  )
  // 没有配置证书时补了 ad-hoc 签名，应用及其内嵌的所有代码签名完好。
  assert.ok(
    logs.some((message) => message.includes('ad-hoc 签名')),
    logs.join('\n')
  )
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'ignore' })

  // ---- 私钥不出现在任何写出的文件里 ----
  const written = [
    manifestFile,
    join(contents, 'Info.plist'),
    join(contents, 'Resources', 'en.lproj', 'InfoPlist.strings'),
    join(contents, 'Resources', 'sparkle', 'bridge.node')
  ]
  for (const file of written) {
    assert.equal(readFileSync(file).includes(Buffer.from(keys.privateKey)), false, file)
  }
  assert.equal(logs.join('\n').includes(keys.privateKey), false)
})

// T9a：应用实际的 CFBundleVersion 与发布版本分开记录。
mac('embedSparkle 带构建号：清单记下应用实际的 CFBundleVersion，plist 里的版本键不动', (t) => {
  const probe = spawnSync('clang', ['--version'], { encoding: 'utf8' })
  if (probe.status !== 0) {
    return t.skip(`clang 不可用，没法编译原生桥：${(probe.stderr || '').trim().split('\n')[0]}`)
  }
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  })
  process.env.SPARKLE_PUBLIC_ED_KEY = makeKeys().publicKey
  const projectDir = project(t)
  const { context, app } = packedApp(projectDir, { identity: '-', cfBundleVersion: '1.2.3.7' })
  const manifest = embedSparkle(context, { kitConfig: defaultConfig(), arch: ARCH, log: () => {} })
  assert.equal(manifest.version, '1.2.3')
  assert.equal(manifest.buildVersion, '1.2.3.7')
  const written = JSON.parse(
    readFileSync(join(context.outDir, `erk-manifest-darwin-${ARCH}.json`), 'utf8')
  )
  assert.equal(written.buildVersion, '1.2.3.7')
  assert.equal(written.version, '1.2.3')
  // kit 不改写应用里的版本键：收尾与汇总时归档校验读到的就是清单记的这个值。
  const plist = readPlistDict(readFileSync(join(app, 'Contents', 'Info.plist')))
  assert.deepEqual(plist.get('CFBundleVersion'), { type: 'string', value: '1.2.3.7' })
  assert.deepEqual(plist.get('CFBundleShortVersionString'), { type: 'string', value: '1.2.3' })
})

// 读 Info.plist 用的是 PlistBuddy，只有 macOS 有：这个文件里其余用例也都是 macOS 专属，这一条同样。
mac(
  'embedSparkle：CFBundleVersion 与发布版本不同但不是受控格式时，在编译原生桥、下载 SDK 之前拒绝',
  (t) => {
    const names = ['SPARKLE_PUBLIC_ED_KEY', 'ERK_CACHE_DIR']
    const saved = names.map((name) => process.env[name])
    t.after(() => {
      names.forEach((name, index) => {
        if (saved[index] === undefined) delete process.env[name]
        else process.env[name] = saved[index]
      })
    })
    process.env.SPARKLE_PUBLIC_ED_KEY = makeKeys().publicKey
    const projectDir = project(t)
    // 缓存目录指向一个还不存在的位置：被拒绝之后它仍然不存在，说明没有走到下载 SDK 那一步。
    const cache = join(projectDir, 'cache')
    process.env.ERK_CACHE_DIR = cache
    const { context } = packedApp(projectDir, { cfBundleVersion: '1.2.3-rc.7', compiled: false })
    assert.throws(
      () => embedSparkle(context, { kitConfig: defaultConfig(), arch: ARCH, log: () => {} }),
      /CFBundleVersion 是 "1\.2\.3-rc\.7"，与发布版本 1\.2\.3 不同，且不是受支持的构建版本/
    )
    // 没有写出构建清单，缓存目录也没有被创建。
    assert.deepEqual(readdirSync(context.outDir), [`mac-${ARCH}`])
    assert.equal(existsSync(cache), false)
  }
)

// 06-A2：编译成功之后、拷贝完成之前的任何一步失败，都不能把桥的中间产物留在缓存目录。
mac('embedSparkle：拷贝段失败时清掉编译出的桥中间产物', (t) => {
  const probe = spawnSync('clang', ['--version'], { encoding: 'utf8' })
  if (probe.status !== 0) {
    return t.skip(`clang 不可用，没法编译原生桥：${(probe.stderr || '').trim().split('\n')[0]}`)
  }
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  })
  process.env.SPARKLE_PUBLIC_ED_KEY = makeKeys().publicKey
  const projectDir = project(t)
  const { context, app } = packedApp(projectDir, {})
  // 缓存目录是各用例共享的：按增量断言，运行前记录已有的中间产物，失败后不许有新增。
  const cache = cacheDir(projectDir)
  const before = new Set(
    existsSync(cache) ? readdirSync(cache).filter((name) => name.startsWith('bridge-')) : []
  )
  // 让拷贝段在编译之后失败：Contents/Frameworks 应是目录，这里放一个同名文件，
  // 拷贝 Sparkle.framework 前的清理与复制都会失败。
  write(join(app, 'Contents', 'Frameworks'), '不是目录')
  assert.throws(() =>
    embedSparkle(context, { kitConfig: defaultConfig(), arch: ARCH, log: () => {} })
  )
  // 失败之后缓存目录里没有新增的桥中间产物（成功路径同样不留，见上面那个用例）。
  assert.deepEqual(
    readdirSync(cache).filter((name) => name.startsWith('bridge-') && !before.has(name)),
    []
  )
})
