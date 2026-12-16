// erk mac-artifacts 的回归测试：用最小的真实产物（ad-hoc 签名的应用包、ditto 打出的更新 ZIP、
// 官方 sign_update）把收尾命令实际跑一遍。hdiutil 换成假的，ditto 换成包了一层的：
// 它们把每次调用按发生的先后追加到同一份日志里，并记下当时环境里有没有私钥——
// “DMG 那一路与更新 ZIP 那一路并行”“私钥不进任何子进程”都靠这份日志来断言。
// 以前这条命令只有 CI 的演练与升级测试在跑，单元测试里没有覆盖。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { verify } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { releaseUrls } from '../../../src/lib/update/appcast.mjs'
import { macArtifactsCommand } from '../../../src/lib/build/mac-artifacts.mjs'
import { publicKey } from '../../../src/lib/macos/keys.mjs'
import { kitVersion } from '../../../src/lib/shared/kit.mjs'
import { sparklePin } from '../../../src/lib/macos/sparkle-pin.mjs'
import { makeKeys, tempDir, testCacheDir, write } from '../../helpers.mjs'

const mac = process.platform === 'darwin' ? test : test.skip
if (process.platform === 'darwin') process.env.ERK_CACHE_DIR = testCacheDir()

const ARCH = process.arch === 'x64' ? 'x64' : 'arm64'
const repository = { owner: 'octo', repo: 'app' }
const NOTES = '## 改进\n- 第一个版本'
const BUILT_AT = 'Fri, 04 Dec 2026 00:00:00 GMT'
const POLICY = {
  SUEnableAutomaticChecks: false,
  SUAutomaticallyUpdate: false,
  SUAllowsAutomaticUpdates: false,
  SUShowReleaseNotes: true,
  SUEnableJavaScript: false
}
const SAVED = { cwd: process.cwd(), env: { ...process.env } }

// 记日志的公共部分：一行是“事件 privateKey=true/false”，按发生的先后追加。
const RECORD = `
record() {
  if [ -n "\${SPARKLE_PRIVATE_KEY:-}" ]; then leak=true; else leak=false; fi
  echo "$1 privateKey=$leak" >> "$FAKE_HDIUTIL_LOG"
}
`
/**
 * 假的 hdiutil：verify 按环境变量 FAKE_HDIUTIL_FAIL 指向的文件是否存在决定成不成功；
 * attach 把 FAKE_HDIUTIL_CONTENT 指向的目录放进挂载点（相当于镜像里的内容）；detach 什么也不做。
 */
const FAKE_HDIUTIL = `#!/bin/sh
${RECORD}
case "$1" in
  verify)
    record verify-start
    if [ -e "$FAKE_HDIUTIL_FAIL" ]; then record verify-fail; exit 1; fi
    record verify-end
    ;;
  attach)
    record attach
    mount=""
    shift
    while [ $# -gt 0 ]; do
      if [ "$1" = "-mountpoint" ]; then mount="$2"; fi
      shift
    done
    cp -R "$FAKE_HDIUTIL_CONTENT" "$mount/"
    ;;
  detach) record detach ;;
esac
`
// 包了一层的 ditto：调用前后各记一行，其余照旧交给系统的 ditto。
const DITTO_WRAPPER = `#!/bin/sh
${RECORD}
record ditto-start
/usr/bin/ditto "$@"
status=$?
record ditto-done
exit $status
`

/** 与 electron-builder 交给 afterPack 的产物同构：一个只有主程序和 Info.plist 的应用包，ad-hoc 签名。 */
function signedApp(dir, name, main, keys, payloadBytes) {
  const contents = join(dir, name, 'Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  copyFileSync(main, join(contents, 'MacOS', 'Demo App'))
  if (payloadBytes) write(join(contents, 'Resources', 'payload'), Buffer.alloc(payloadBytes))
  const strings = [
    ['CFBundleExecutable', 'Demo App'],
    ['CFBundleIdentifier', 'com.octo.demo'],
    ['CFBundleName', 'Demo App'],
    ['CFBundlePackageType', 'APPL'],
    ['CFBundleShortVersionString', '1.2.3'],
    ['CFBundleVersion', '1.2.3'],
    ['LSMinimumSystemVersion', sparklePin.deploymentTarget],
    ['SUPublicEDKey', keys.publicKey],
    ['SUFeedURL', releaseUrls(repository).feed(ARCH)]
  ]
  write(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n` +
      strings.map(([key, value]) => `  <key>${key}</key><string>${value}</string>\n`).join('') +
      Object.entries(POLICY)
        .map(([key, value]) => `  <key>${key}</key><${value}/>\n`)
        .join('') +
      '</dict>\n</plist>\n'
  )
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', join(dir, name)], {
    stdio: 'ignore'
  })
  return join(dir, name)
}

/**
 * 一个能执行 erk mac-artifacts 的项目：产物目录里有应用包、更新 ZIP、构建清单、占位的 DMG。
 * payloadBytes 给出时往应用里放一个这么大的全零文件：它在 ZIP 里几乎不占地方，
 * 解开却要照着大小写盘，用来让更新 ZIP 那一路确定性地比一个子进程的启动慢得多。
 */
function project(t, keys, { payloadBytes = 0 } = {}) {
  const dir = tempDir('erk-mac-artifacts-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const outDir = join(dir, 'dist')
  const appOutDir = join(outDir, `mac-${ARCH}`)
  const source = join(dir, 'main.c')
  write(source, 'int main(void) { return 0; }\n')
  const main = join(dir, 'main')
  execFileSync('clang', ['-o', main, source], { stdio: ['ignore', 'pipe', 'pipe'] })
  write(join(dir, 'package.json'), {
    name: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    main: 'index.js',
    repository: { url: 'https://github.com/octo/app' },
    build: {}
  })
  // 没有真正的 Electron 可跑：关掉原生桥加载冒烟，其余校验照常。
  write(join(dir, 'release-kit.config.json'), { sparkle: { loadSmoke: 'off' } })
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), NOTES)
  const app = signedApp(appOutDir, 'Demo App.app', main, keys, payloadBytes)
  const zip = join(outDir, `demo-app-1.2.3-mac-${ARCH}.zip`)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip], { stdio: 'ignore' })
  // electron-builder 留下的、不发布的通用更新清单与 blockmap：收尾时要删掉。
  write(join(outDir, 'latest-mac.yml'), 'version: 1.2.3\n')
  write(join(outDir, `demo-app-1.2.3-mac-${ARCH}.zip.blockmap`), 'blockmap')
  // DMG 只是个占位：hdiutil 是假的，不读它的内容。
  write(join(outDir, `demo-app-1.2.3-mac-${ARCH}.dmg`), 'not a real dmg')
  // 与 embedSparkle 写出的清单同构。
  write(join(outDir, `erk-manifest-darwin-${ARCH}.json`), {
    kitVersion,
    platform: 'darwin',
    arch: ARCH,
    projectDir: dir,
    outDir,
    appOutDir,
    appName: 'Demo App.app',
    executable: 'Demo App',
    name: 'demo-app',
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    appId: 'com.octo.demo',
    repository,
    signIdentity: '-',
    electronVersion: '45.3.0',
    headers: { version: '45.3.0', source: 'kit' },
    bridge: 'kit',
    napiVersion: sparklePin.napiVersion,
    deploymentTarget: sparklePin.deploymentTarget,
    minimumSystemVersion: sparklePin.deploymentTarget,
    builtAt: BUILT_AT,
    sparkle: {
      feedUrl: releaseUrls(repository).feed(ARCH),
      publicKey: keys.publicKey,
      policy: POLICY
    }
  })
  return { dir, outDir, app, zip }
}

/** 日志里的每一行：{ event, privateKey }，顺序就是发生的先后。 */
const events = (log) =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [event, env] = line.split(' ')
      return { event, privateKey: env === 'privateKey=true' }
    })
const hdiutilEvents = (recorded) =>
  recorded.filter(({ event }) => !event.startsWith('ditto')).map(({ event }) => event)

/** 准备项目、假的 hdiutil 与包了一层的 ditto；run() 执行收尾命令。 */
function setup(t, { failVerify = false, payloadBytes = 0 } = {}) {
  const keys = makeKeys()
  const built = project(t, keys, { payloadBytes })
  const bin = tempDir('erk-mac-artifacts-bin-')
  t.after(() => rmSync(bin, { recursive: true, force: true }))
  write(join(bin, 'hdiutil'), FAKE_HDIUTIL)
  write(join(bin, 'ditto'), DITTO_WRAPPER)
  chmodSync(join(bin, 'hdiutil'), 0o755)
  chmodSync(join(bin, 'ditto'), 0o755)
  const log = join(bin, 'calls.log')
  const failFlag = join(bin, 'fail')
  if (failVerify) write(failFlag, '')
  t.after(() => {
    process.chdir(SAVED.cwd)
    process.env.PATH = SAVED.env.PATH
    for (const name of [
      'SPARKLE_PRIVATE_KEY',
      'SPARKLE_PUBLIC_ED_KEY',
      'FAKE_HDIUTIL_LOG',
      'FAKE_HDIUTIL_FAIL',
      'FAKE_HDIUTIL_CONTENT'
    ]) {
      if (SAVED.env[name] === undefined) delete process.env[name]
      else process.env[name] = SAVED.env[name]
    }
  })
  process.env.PATH = `${bin}:${SAVED.env.PATH}`
  process.env.FAKE_HDIUTIL_LOG = log
  process.env.FAKE_HDIUTIL_FAIL = failFlag
  process.env.FAKE_HDIUTIL_CONTENT = built.app
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
  process.chdir(built.dir)
  return { ...built, keys, log, run: () => macArtifactsCommand(ARCH) }
}

// 这几个用例的主程序要现场用 clang 编译（系统自带的可执行文件是通用二进制，过不了单个架构的核对）。
const clangAvailable = () => spawnSync('clang', ['--version']).status === 0
const skipWithoutClang = (t) => t.skip('clang 不可用，没法编译出单个架构的主程序')

mac(
  'erk mac-artifacts：两路校验都通过，DMG 那一路与更新 ZIP 那一路并行，私钥不进任何子进程',
  async (t) => {
    if (!clangAvailable()) return skipWithoutClang(t)
    const { outDir, zip, keys, log, run } = setup(t, { payloadBytes: 96 * 1024 * 1024 })
    await run()
    assert.equal(process.env.SPARKLE_PRIVATE_KEY, undefined)

    // 更新 ZIP 那一路的产物：官方 sign_update 签过的 appcast 与发布说明；不发布的通用清单与 blockmap 已删掉。
    const appcastFile = join(outDir, `appcast-${ARCH}.xml`)
    const signature = /sparkle:edSignature="([^"]+)"/.exec(readFileSync(appcastFile, 'utf8'))[1]
    assert.equal(
      verify(null, readFileSync(zip), publicKey(keys.publicKey), Buffer.from(signature, 'base64')),
      true
    )
    assert.equal(readFileSync(join(outDir, 'release-notes-v1.2.3.md'), 'utf8'), NOTES)
    assert.deepEqual(
      readdirSync(outDir).filter((name) => name.endsWith('.yml') || name.endsWith('.blockmap')),
      []
    )

    // DMG 那一路：verify → attach → detach 依次发生；两路的子进程环境里都没有私钥。
    const recorded = events(log)
    assert.deepEqual(hdiutilEvents(recorded), ['verify-start', 'verify-end', 'attach', 'detach'])
    assert.equal(
      recorded.some(({ privateKey }) => privateKey),
      false
    )
    // 并行的依据是同一份日志里的先后：hdiutil verify 开始的时候，更新 ZIP 那一路连 ZIP 都还没解完。
    // 如果 DMG 的校验排在更新 ZIP 那一路之后，日志里 verify-start 会出现在 ditto-done 之后。
    const at = (event) => recorded.findIndex((entry) => entry.event === event)
    assert.ok(at('verify-start') !== -1 && at('ditto-done') !== -1)
    assert.ok(
      at('verify-start') < at('ditto-done'),
      `DMG 的校验排在更新 ZIP 那一路之后：${recorded.map(({ event }) => event).join(' → ')}`
    )
  }
)

mac('erk mac-artifacts：hdiutil verify 没通过时拒绝，不去挂载可能已损坏的镜像', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const { log, run } = setup(t, { failVerify: true })
  await assert.rejects(run(), /DMG 镜像校验失败（hdiutil verify 没有通过，退出码 1）：.*\.dmg/)
  assert.deepEqual(hdiutilEvents(events(log)), ['verify-start', 'verify-fail'])
})

mac(
  'erk mac-artifacts：更新 ZIP 那一路失败时，等 DMG 那一路收尾再报错，不留还在后台的 hdiutil',
  async (t) => {
    if (!clangAvailable()) return skipWithoutClang(t)
    const { outDir, app, log, run } = setup(t)
    // 输出目录里的应用被换掉：更新 ZIP 里的主程序与它不再相同。
    write(join(app, 'Contents', 'MacOS', 'Demo App'), Buffer.alloc(8))
    await assert.rejects(run(), /更新 ZIP 里的主程序与输出目录里的应用不一致/)
    assert.equal(existsSync(join(outDir, `appcast-${ARCH}.xml`)), false)
    // DMG 那一路已经走完（包括卸载），不是被丢在后台。
    assert.deepEqual(hdiutilEvents(events(log)), ['verify-start', 'verify-end', 'attach', 'detach'])
  }
)

// 06-A1：两路都坏时把两条原因一起报出来，不能只见 ZIP 的错、把 DMG 损坏的真实原因吞掉。
mac('erk mac-artifacts：两路同时失败时两条原因都出现', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const { app, log, run } = setup(t, { failVerify: true })
  // 更新 ZIP 那一路也失败：输出目录里的应用被换掉。
  write(join(app, 'Contents', 'MacOS', 'Demo App'), Buffer.alloc(8))
  await assert.rejects(run(), (error) => {
    assert.match(error.message, /更新 ZIP 里的主程序与输出目录里的应用不一致/)
    assert.match(error.message, /DMG 镜像校验失败/, 'DMG 失败的原因不能被吞掉')
    return true
  })
  // DMG 那一路已经收尾（verify 失败就停），没有还在后台的 hdiutil。
  assert.deepEqual(hdiutilEvents(events(log)), ['verify-start', 'verify-fail'])
})

// 密钥不全或不配对时，以前要到签发 appcast 时才报错：归档核对、原生桥冒烟和 DMG 校验都白跑一遍。
mac('erk mac-artifacts：密钥缺失或不配对时一开始就拒绝，不去做后面的校验', async (t) => {
  if (!clangAvailable()) return skipWithoutClang(t)
  const { outDir, log, keys, run } = setup(t)
  // 每次运行都会把环境里的私钥取走，所以每种情况都重新给出这两把钥匙。
  const attempt = async (env, expected) => {
    delete process.env.SPARKLE_PUBLIC_ED_KEY
    delete process.env.SPARKLE_PRIVATE_KEY
    Object.assign(process.env, env)
    await assert.rejects(run(), expected)
    // hdiutil 与 ditto 一次都没被调用：日志文件根本没被创建。
    assert.equal(
      existsSync(log),
      false,
      `${JSON.stringify(Object.keys(env))}：不应启动任何校验子进程`
    )
    assert.equal(existsSync(join(outDir, `appcast-${ARCH}.xml`)), false)
  }
  await attempt({ SPARKLE_PRIVATE_KEY: keys.privateKey }, /缺少有效的 SPARKLE_PUBLIC_ED_KEY/)
  await attempt(
    { SPARKLE_PUBLIC_ED_KEY: keys.publicKey },
    /SPARKLE_PRIVATE_KEY 必须为 Sparkle 的 32 字节 Ed25519 seed/
  )
  // 两把钥匙都在但不配对：签出来的更新包应用不认，同样在开始前拒绝。
  await attempt(
    { SPARKLE_PUBLIC_ED_KEY: keys.publicKey, SPARKLE_PRIVATE_KEY: makeKeys().privateKey },
    /Sparkle 私钥与构建公钥不匹配/
  )
})
