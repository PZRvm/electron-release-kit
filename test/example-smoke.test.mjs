// 示例应用的 CI 冒烟：示例是发布演练的真实构建对象，冒烟本身的判定逻辑在这里单独验证。
//   examples/plain/src/ci-smoke.js   应用内的开关：核对进程架构、页面加载成功后才自动退出
//   examples/plain/scripts/smoke.mjs 构建机上的脚本：静默安装并启动，把结果翻译成通过或失败
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  checkLaunch,
  findFile,
  installLinuxPackages,
  smoke
} from '../examples/plain/scripts/smoke.mjs'

const require = createRequire(import.meta.url)
const { applySmokeChecks } = require('../examples/plain/src/ci-smoke.js')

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

test('自动退出从页面加载成功那一刻开始计时；页面加载失败时以 1 退出', async () => {
  // 加载成功：到点才退出，加载之前不会退出。
  const loaded = fakeApp()
  applySmokeChecks({
    app: loaded.app,
    window: loaded.window,
    env: { ERK_EXAMPLE_QUIT_AFTER_MS: '50' }
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(loaded.state.quits, 0)
  loaded.window.webContents.emit('did-finish-load')
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(loaded.state.quits, 1)

  // 加载失败：空白窗口不算启动成功。
  const failed = fakeApp()
  const logs = []
  applySmokeChecks({
    app: failed.app,
    window: failed.window,
    env: { ERK_EXAMPLE_QUIT_AFTER_MS: '50' },
    log: (line) => logs.push(line)
  })
  failed.window.webContents.emit(
    'did-fail-load',
    {},
    -6,
    'ERR_FILE_NOT_FOUND',
    'file:///nowhere/index.html'
  )
  assert.deepEqual(failed.state.exits, [1])
  assert.match(logs[0], /-6 ERR_FILE_NOT_FOUND/)
  assert.equal(failed.state.quits, 0)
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

test('smoke.mjs：在安装目录里找到应用文件；系统库先一次装完，失败时逐个装并只告警', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-smoke-'))
  mkdirSync(join(dir, 'a', 'b'), { recursive: true })
  writeFileSync(join(dir, 'a', 'other.txt'), 'x')
  writeFileSync(join(dir, 'a', 'b', 'ERK Example.exe'), 'x')
  assert.equal(findFile(dir, 'ERK Example.exe'), join(dir, 'a', 'b', 'ERK Example.exe'))
  assert.equal(findFile(dir, 'missing.exe'), null)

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
