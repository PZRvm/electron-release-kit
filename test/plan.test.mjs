import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import {
  artifactNames,
  artifactTemplates,
  readPackage,
  resolvePlan,
  targetArtifacts
} from '../src/lib/plan/plan.mjs'
import { defaultConfig } from '../src/lib/config/config.mjs'
import { json, tempDir } from './helpers.mjs'

const require = createRequire(import.meta.url)
const { initSparkle, createSparkle } = require('../src/main/index.cjs')

function fakeNative(state = {}) {
  return {
    init(callback, options) {
      state.emit = callback
      state.initOptions = options
    },
    checkForUpdates: () => state.check ?? true,
    canCheckForUpdates: () => state.can ?? false
  }
}

test('initSparkle 立即初始化：onEvent 生效，checkForUpdates 直接可用', () => {
  const state = {}
  const events = []
  const sparkle = initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(state),
    onEvent: (event) => events.push(event.type)
  })
  assert.equal(sparkle.available, true)
  assert.equal(sparkle.checkForUpdates(), true)
  state.emit('{"type":"found","version":"1.1.0"}')
  assert.deepEqual(events, ['found'])
})

test('initSparkle 不可用时返回 false，而不是抛错', () => {
  const sparkle = initSparkle({ platform: 'linux' })
  assert.equal(sparkle.available, false)
  assert.equal(sparkle.reason, 'unsupported-platform')
  assert.equal(sparkle.checkForUpdates(), false)
})

test('非 macOS 上 init 返回 false，其余调用都是安全的空操作', () => {
  const sparkle = createSparkle({ platform: 'linux' })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.reason, 'unsupported-platform')
  assert.equal(sparkle.available, false)
  assert.equal(sparkle.checkForUpdates(), false)
  assert.equal(sparkle.canCheckForUpdates(), false)
})

test('未打包的开发模式缺少桥文件时返回 false', () => {
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => join(tempDir(), 'missing.node')
  })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.reason, 'bridge-missing')
})

test('加载成功后事件分发给 init 的回调与 on 的订阅者', () => {
  const state = {}
  const loaded = []
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: (path) => {
      loaded.push(path)
      return fakeNative(state)
    }
  })
  const events = []
  assert.equal(
    sparkle.init((event) => events.push(`callback:${event.type}`)),
    true
  )
  assert.equal(sparkle.available, true)
  assert.deepEqual(loaded, ['/app/Resources/sparkle/bridge.node'])
  const off = sparkle.on('found', (event) => events.push(`on:${event.version}`))
  state.emit('{"type":"found","version":"1.1.0","date":1}')
  // 非法 JSON 与结构不对的事件被忽略。
  state.emit('not json')
  state.emit('{"type":42}')
  assert.deepEqual(events, ['callback:found', 'on:1.1.0'])
  off()
  state.emit('{"type":"found","version":"1.2.0"}')
  assert.deepEqual(events, ['callback:found', 'on:1.1.0', 'callback:found'])
  assert.equal(sparkle.checkForUpdates(), true)
  assert.equal(sparkle.canCheckForUpdates(), false)
  // 重复 init 不会再次加载。
  assert.equal(sparkle.init(), true)
  assert.deepEqual(loaded, ['/app/Resources/sparkle/bridge.node'])
})

test('initSparkle 把 interactive 选项透传给原生桥：缺省 true，false 交给无界面驱动', () => {
  const headless = {}
  initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(headless),
    interactive: false
  })
  assert.deepEqual(headless.initOptions, { interactive: false })
  const interactive = {}
  initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(interactive)
  })
  assert.deepEqual(interactive.initOptions, { interactive: true })
})

test('原生模块接口不完整或加载失败时标记原因，不抛错', (t) => {
  const original = console.error
  console.error = () => {}
  t.after(() => {
    console.error = original
  })
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/bridge.node',
    load: () => ({})
  })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.reason, 'bridge-invalid')
  const broken = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/bridge.node',
    load: () => {
      throw new Error('dlopen failed')
    }
  })
  assert.equal(broken.init(), false)
  assert.equal(broken.reason, 'init-failed')
  assert.equal(broken.available, false)
  assert.equal(broken.checkForUpdates(), false)
})

test('初始化失败后重试成功时 reason 被清空，available 与它保持一致', (t) => {
  const original = console.error
  console.error = () => {}
  t.after(() => {
    console.error = original
  })
  let fail = true
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/bridge.node',
    load: () => {
      if (fail) throw new Error('dlopen failed')
      return fakeNative({})
    }
  })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.reason, 'init-failed')
  fail = false
  assert.equal(sparkle.init(), true)
  assert.equal(sparkle.available, true)
  // 可用之后不能再带着上一次失败的原因，否则调用方会把它当成“虽然可用但有问题”。
  assert.equal(sparkle.reason, '')
})

test('传给 createSparkle 的 onEvent 与 init 传入的回调同样生效，两者可以同时存在', () => {
  const state = {}
  const events = []
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(state),
    onEvent: (event) => events.push(`options:${event.type}`)
  })
  // 不传 init 回调直接 init：选项里的监听器必须收到事件。
  assert.equal(sparkle.init(), true)
  state.emit('{"type":"found","version":"1.1.0"}')
  assert.deepEqual(events, ['options:found'])
  // init 再传一个回调时两个都收到。
  assert.equal(
    sparkle.init((event) => events.push(`init:${event.type}`)),
    true
  )
  state.emit('{"type":"downloaded","version":"1.1.0"}')
  assert.deepEqual(events, ['options:found', 'options:downloaded', 'init:downloaded'])
})

test('自定义 bridgePath() 抛错时 init 返回 false 并给出原因，不向外抛', (t) => {
  const original = console.error
  console.error = () => {}
  t.after(() => {
    console.error = original
  })
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => {
      throw new Error('app moved')
    }
  })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.available, false)
  assert.equal(sparkle.reason, 'init-failed')
  assert.equal(sparkle.checkForUpdates(), false)
})

test('原生桥是进程级单例：第二个包装实例共用第一个的更新器，也收得到事件', (t) => {
  const original = console.error
  const errors = []
  console.error = (...args) => errors.push(args.join(' '))
  t.after(() => {
    console.error = original
  })
  const state = {}
  const loads = []
  const options = {
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: (path) => {
      loads.push(path)
      return fakeNative(state)
    }
  }
  const firstEvents = []
  const first = createSparkle({ ...options, onEvent: (event) => firstEvents.push(event.type) })
  assert.equal(first.init(), true)
  const secondEvents = []
  const second = createSparkle({ ...options, onEvent: (event) => secondEvents.push(event.type) })
  // 原生桥只加载、启动一次；第二个实例不再重复调用 init，也就不会报“已经初始化”。
  assert.equal(second.init(), true)
  assert.equal(second.available, true)
  assert.equal(second.reason, '')
  assert.deepEqual(loads, ['/app/Resources/sparkle/bridge.node'])
  state.emit('{"type":"found","version":"1.2.0"}')
  assert.deepEqual(firstEvents, ['found'])
  assert.deepEqual(secondEvents, ['found'])
  // 两个实例操作的是同一个更新器。
  assert.equal(first.checkForUpdates(), true)
  assert.equal(second.canCheckForUpdates(), false)
  assert.deepEqual(errors, [])
})

test('artifactNames 与 artifactTemplates 展开后一致', () => {
  const names = artifactNames('demo-app', '1.2.3')
  const expand = (template, values) => template.replace(/\$\{(\w+)\}/g, (_, key) => values[key])
  const templates = artifactTemplates('demo-app')
  assert.equal(
    expand(templates.mac, { version: '1.2.3', arch: 'arm64', ext: 'zip' }),
    names.mac('arm64').zip
  )
  assert.equal(
    expand(templates.mac, { version: '1.2.3', arch: 'x64', ext: 'dmg' }),
    names.mac('x64').dmg
  )
  assert.equal(
    expand(templates.win, { version: '1.2.3', arch: 'x64', ext: 'exe' }),
    names.win('x64').exe
  )
  assert.equal(
    expand(templates.win, { version: '1.2.3', arch: 'arm64', ext: 'exe' }),
    names.win('arm64').exe
  )
  assert.equal(
    expand(templates.linux, { version: '1.2.3', arch: 'arm64', ext: 'AppImage' }),
    names.linux('arm64').appImage
  )
  // electron-builder 在 Linux x64 上把 ${arch} 展开为 x86_64。
  assert.equal(
    expand(templates.linux, { version: '1.2.3', arch: 'x86_64', ext: 'AppImage' }),
    names.linux('x64').appImage
  )
  assert.equal(names.notes, 'release-notes-v1.2.3.md')
})

test('更新清单的文件名：Windows 各架构共用一份，Linux 各架构各有一份', () => {
  const names = artifactNames('demo-app', '1.2.3')
  assert.equal(names.win('x64').latest, 'latest.yml')
  assert.equal(names.win('arm64').latest, 'latest.yml')
  // electron-updater 在 Linux 上按架构读清单，x64 的文件名不带架构。
  assert.equal(names.linux('x64').latest, 'latest-linux.yml')
  assert.equal(names.linux('arm64').latest, 'latest-linux-arm64.yml')
})

test('targetArtifacts 按目标给出对应平台的文件名', () => {
  const names = artifactNames('demo-app', '1.2.3')
  assert.equal(
    targetArtifacts(names, { platform: 'win32', arch: 'arm64' }).exe,
    names.win('arm64').exe
  )
  assert.equal(
    targetArtifacts(names, { platform: 'linux', arch: 'x64' }).appImage,
    names.linux('x64').appImage
  )
  assert.equal(
    targetArtifacts(names, { platform: 'darwin', arch: 'x64' }).zip,
    names.mac('x64').zip
  )
})

test('resolvePlan 汇总发布计划并拒绝不能用作文件名的包名', () => {
  const projectDir = tempDir()
  const plan = resolvePlan({
    builderConfig: {
      productName: 'Demo App',
      publish: { provider: 'github', owner: 'octo', repo: 'app' },
      directories: { output: 'out' }
    },
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env: {}
  })
  assert.equal(plan.productName, 'Demo App')
  assert.equal(plan.outDir, join(projectDir, 'out'))
  assert.equal(plan.repository.repo, 'app')
  assert.equal(plan.headers.source, 'kit')
  assert.equal(plan.deploymentTarget, defaultConfig().sparkle.deploymentTarget)
  assert.throws(
    () =>
      resolvePlan({
        builderConfig: {},
        pkg: { name: '@scope/app', version: '1.0.0' },
        kitConfig: defaultConfig(),
        projectDir,
        env: {}
      }),
    /baseName/
  )
})

test('某个平台的 publish 指向别的仓库时拒绝：那个平台的安装包会去别处查更新', () => {
  const projectDir = tempDir()
  const env = { GITHUB_REPOSITORY: 'octo/app' }
  const builderConfig = {
    publish: { provider: 'github', owner: 'octo', repo: 'app' },
    // electron-builder 的平台级 publish 会整体取代顶层配置。
    win: { publish: { provider: 'github', owner: 'someone', repo: 'else' } }
  }
  assert.throws(
    () =>
      resolvePlan({
        builderConfig,
        pkg: { name: 'demo-app', version: '1.2.3' },
        kitConfig: defaultConfig(),
        projectDir,
        env
      }),
    /win\.publish 指向 someone\/else，与这次发布的 octo\/app 不一致/
  )
  // 与发布目标是同一个仓库时没有问题。
  const same = resolvePlan({
    builderConfig: {
      ...builderConfig,
      win: { publish: { provider: 'github', owner: 'octo', repo: 'app' } }
    },
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env
  })
  assert.equal(same.repository.repo, 'app')
})

test('readPackage 要求稳定版本号与 name', () => {
  const dir = tempDir()
  assert.throws(
    () => readPackage(dir),
    (error) => error.code === 'ENOENT'
  )
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0-rc.1' })
  assert.throws(() => readPackage(dir), /稳定版本号/)
  json(join(dir, 'package.json'), { version: '1.0.0' })
  assert.throws(() => readPackage(dir), /缺少 name/)
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0' })
  assert.equal(readPackage(dir).version, '1.0.0')
})
