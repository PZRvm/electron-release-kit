// 示例应用的 CI 冒烟：示例是发布演练的真实构建对象，冒烟本身的判定逻辑在这里单独验证。
//   examples/plain/src/ci-smoke.js   应用内的开关：核对进程架构、页面加载成功后才自动退出
//   examples/plain/scripts/smoke.mjs 构建机上的脚本：静默安装并启动，把结果翻译成通过或失败
//   examples/plain/src/electron-updater-check.js  应用内的开关：让 electron-updater 指向本地服务做升级演练
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Script } from 'node:vm'
import fc from 'fast-check'
import { checkLaunch, installLinuxPackages, smoke } from '../../../examples/plain/scripts/smoke.mjs'

const require = createRequire(import.meta.url)
const { applySmokeChecks } = require('../../../examples/plain/src/ci-smoke.js')
const { applyUpdaterCheck } = require('../../../examples/plain/src/electron-updater-check.js')

/** 假的 Electron app 与窗口：记下 exit / quit，窗口只提供事件。 */
function fakeApp() {
  const state = { exits: [], quits: 0 }
  return {
    state,
    app: {
      exit: (code) => state.exits.push(code),
      quit: () => {
        state.quits += 1
      }
    },
    window: { webContents: new EventEmitter() }
  }
}

test('ERK_EXPECT_ARCH 与进程架构不一致时以 2 退出：ARM 设备上跑模拟的 x64 应用会被发现', () => {
  for (const [arch, expected, exits] of [
    ['x64', 'arm64', [2]],
    ['arm64', 'arm64', []],
    ['x64', 'x64', []],
    ['arm64', undefined, []]
  ]) {
    const { app, window, state } = fakeApp()
    const logs = []
    applySmokeChecks({
      app,
      window,
      env: { ERK_EXPECT_ARCH: expected },
      arch,
      log: (line) => logs.push(line)
    })
    assert.deepEqual(state.exits, exits, `${arch} / ${expected}`)
    if (exits.length) assert.match(logs[0], new RegExp(`进程架构是 ${arch}，期望 ${expected}`))
    // 架构不对时不再安排自动退出：应用应当直接退出，而不是看起来“启动成功”。
    assert.equal(window.webContents.listenerCount('did-fail-load'), 0)
  }
})

test('没有 CI 开关时什么都不做：应用照常运行，不会自己退出', () => {
  const { app, window, state } = fakeApp()
  applySmokeChecks({ app, window, env: {} })
  window.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///index.html')
  window.webContents.emit('did-finish-load')
  assert.deepEqual(state.exits, [])
  assert.equal(state.quits, 0)
})

test('属性：冒烟对任意页面加载耗时与超时设置只在成功后正常退出', () => {
  const script = new Script(
    readFileSync(new URL('../../../examples/plain/src/ci-smoke.js', import.meta.url), 'utf8')
  )
  fc.assert(
    fc.property(
      fc.nat(60000),
      fc.integer({ min: 1, max: 30000 }),
      fc.boolean(),
      (loadTime, delay, success) => {
        const module = { exports: {} }
        const timers = new Set()
        let now = 1
        script.runInNewContext({
          module,
          Date: { now: () => now },
          setInterval(fn) {
            timers.add(fn)
            return fn
          },
          clearInterval(fn) {
            timers.delete(fn)
          }
        })
        const { app, window, state } = fakeApp()
        const advance = (ms) => {
          now += ms
          for (const tick of timers) tick()
        }
        module.exports.applySmokeChecks({
          app,
          window,
          arch: 'x64',
          log: () => {},
          env: { ERK_EXAMPLE_QUIT_AFTER_MS: String(delay) }
        })
        advance(loadTime)
        assert.equal(state.quits, 0)
        window.webContents.emit(
          success ? 'did-finish-load' : 'did-fail-load',
          {},
          -6,
          'ERR_FILE_NOT_FOUND'
        )
        advance(delay - 1)
        assert.equal(state.quits, 0)
        advance(1)
        assert.equal(state.quits, Number(success))
        assert.deepEqual(state.exits, success ? [] : [1])
      }
    )
  )
})

test('smoke.mjs：启动结果被翻译成通过，或者说明原因的错误', () => {
  assert.doesNotThrow(() => checkLaunch({ status: 0, error: undefined }))
  assert.throws(
    () => checkLaunch({ status: null, error: new Error('spawnSync app ETIMEDOUT') }),
    /没有在限定时间内退出.*ETIMEDOUT/
  )
  // 应用自己报的失败要带上退出码：2 是架构不符，1 是页面加载失败。
  assert.throws(() => checkLaunch({ status: 2, error: undefined }), /退出码：2/)
  assert.throws(() => checkLaunch({ status: 'ENOENT' }), /退出码：ENOENT/)
})

test('smoke.mjs：安装包路径不是一个文件时直接报错，不会去启动别的东西', async () => {
  await assert.rejects(smoke({ installer: undefined }), /ERK_INSTALLER_PATH/)
  await assert.rejects(
    smoke({ installer: join(tmpdir(), 'no-such-installer.exe') }),
    /ERK_INSTALLER_PATH/
  )
})

test('smoke.mjs：Windows 的安装与启动交给同目录的 PowerShell 脚本（Start-Process -Wait）', () => {
  const script = readFileSync(
    join(import.meta.dirname, '../../..', 'examples', 'plain', 'scripts', 'smoke-windows.ps1'),
    'utf8'
  )
  // 等整个安装过程结束，包括安装程序拉起的子进程；只等安装程序自己退出时 arm64 的安装包不会返回。
  assert.match(script, /Start-Process -Wait -FilePath \$Installer/)
  // 退出码不是 0 就失败：架构不符（2）与页面加载失败（1）都由应用自己报出来。
  assert.match(
    script,
    /if \(\$process\.ExitCode -ne 0\) \{ throw "应用退出码：\$\(\$process\.ExitCode\)" \}/
  )
  // 静默安装：/D 必须是最后一个参数且不能加引号。
  assert.match(script, /-ArgumentList "\/S \/D=\$target"/)
  // 交给 PowerShell 的脚本不走 prettier，也不进安装包（示例的 files 不包含 scripts/）。
  const example = readFileSync(
    join(import.meta.dirname, '../../..', 'examples', 'plain', 'electron-builder.yml'),
    'utf8'
  )
  assert.doesNotMatch(example, /scripts/)
})

test('smoke.mjs：Linux 系统库先一次装完，失败时逐个装并只告警', () => {
  // 一次装完就成功：只调用 update 与一次 install。
  const fast = []
  installLinuxPackages((args) => (fast.push(args), { status: 0 }))
  assert.equal(fast.length, 2)
  assert.equal(fast[1][0], 'install')
  assert.ok(fast[1].length > 10)

  // 整条命令失败：退回逐个安装，装不上的只告警，不抛错。
  const slow = []
  const warnings = []
  installLinuxPackages(
    (args) => (slow.push(args), { status: args.length > 5 || args.at(-1) === 'libgbm1' ? 100 : 0 }),
    (message) => warnings.push(message)
  )
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /libgbm1/)
})

/** 假的 autoUpdater：一个事件源，记下 setFeedURL、checkForUpdates、quitAndInstall 的调用。 */
function fakeUpdater() {
  const updater = new EventEmitter()
  updater.calls = { feeds: [], checks: 0, installs: [] }
  updater.setFeedURL = (options) => updater.calls.feeds.push(options)
  updater.checkForUpdates = () => {
    updater.calls.checks += 1
    return Promise.resolve({ updateInfo: null })
  }
  updater.quitAndInstall = (...args) => updater.calls.installs.push(args)
  return updater
}

test('ERK_EXAMPLE_EU_FEED 没有设置，或是 macOS：不加载 electron-updater，也不碰 autoUpdater', () => {
  for (const [env, platform] of [
    [{}, 'win32'],
    [{ ERK_EXAMPLE_EU_FEED: '' }, 'linux'],
    [{ ERK_EXAMPLE_EU_FEED: 'http://127.0.0.1:8787' }, 'darwin']
  ]) {
    let loads = 0
    const updater = fakeUpdater()
    assert.equal(
      applyUpdaterCheck({ load: () => (loads++, updater), env, platform, log: () => {} }),
      false,
      `${platform} / ${JSON.stringify(env)}`
    )
    assert.equal(loads, 0, '开关不开时不应加载 electron-updater')
    assert.equal(updater.listenerCount('error'), 0)
    assert.equal(updater.calls.checks, 0)
  }
})

test('ERK_EXAMPLE_EU_FEED 打开：指向本地服务，事件进日志，下载完成后静默安装并重启', () => {
  const updater = fakeUpdater()
  const events = []
  assert.equal(
    applyUpdaterCheck({
      load: () => updater,
      env: { ERK_EXAMPLE_EU_FEED: 'http://127.0.0.1:8787/' },
      platform: 'win32',
      log: (event) => events.push(event)
    }),
    true
  )
  assert.deepEqual(updater.calls.feeds, [{ provider: 'generic', url: 'http://127.0.0.1:8787/' }])
  assert.equal(updater.calls.checks, 1)

  updater.emit('update-available', { version: '1.0.1' })
  // 进度事件很密：每过 25% 才记一次。
  for (const percent of [0, 3, 24, 25, 26, 50, 99, 100]) {
    updater.emit('download-progress', { percent })
  }
  updater.emit('update-downloaded', {
    version: '1.0.1',
    downloadedFile: '/cache/pending/setup.exe'
  })
  updater.emit('update-not-available', { version: '1.0.1' })

  assert.deepEqual(
    events.map((event) => event.type),
    [
      'eu-update-available',
      'eu-download-progress',
      'eu-download-progress',
      'eu-download-progress',
      'eu-download-progress',
      'eu-download-progress',
      'eu-update-downloaded',
      'eu-update-not-available'
    ]
  )
  assert.deepEqual(
    events.filter((event) => event.type === 'eu-download-progress').map((event) => event.percent),
    [0, 25, 50, 99, 100]
  )
  assert.equal(events.at(-2).file, '/cache/pending/setup.exe')
  // 静默安装，并在安装后重新启动。
  assert.deepEqual(updater.calls.installs, [[true, true]])
})

test('更新出错时记成事件，不抛出来：被改坏的安装包会以校验失败结束', () => {
  const updater = fakeUpdater()
  const events = []
  applyUpdaterCheck({
    load: () => updater,
    env: { ERK_EXAMPLE_EU_FEED: 'http://127.0.0.1:8787' },
    platform: 'linux',
    log: (event) => events.push(event)
  })
  assert.doesNotThrow(() =>
    updater.emit('error', new Error('sha512 checksum mismatch, expected AAA, got BBB'))
  )
  assert.deepEqual(events, [
    { type: 'eu-error', message: 'sha512 checksum mismatch, expected AAA, got BBB' }
  ])
  // 没有下载完成，就不会安装。
  assert.deepEqual(updater.calls.installs, [])
})
