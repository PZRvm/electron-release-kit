// 运行时包装层（src/main/index.cjs）的用例。从 test/suites/plan/plan.test.mjs 原样搬来（STACK 第 5 层 R1 事项 5）：
// 它测的是 main 包装层，与发布计划（plan.mjs）无关；名字对应文件后好找。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { tempDir } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
const { initSparkle, createSparkle } = require('../../../src/main/index.cjs')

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

// custom 模式的新桥形态：带 JS 应答命令面。
function customNative(state = {}) {
  const native = fakeNative(state)
  native.acceptUpdate = () => state.accept ?? false
  native.cancelUpdate = () => state.cancel ?? false
  return native
}

test('属性：initSparkle 立即委托更新检查，按顺序转发原生桥事件', () => {
  const event = fc.record({
    type: fc.constantFrom('found', 'no-update', 'downloaded', 'error'),
    version: fc.string()
  })
  fc.assert(
    fc.property(fc.boolean(), fc.array(event, { minLength: 1 }), (check, emitted) => {
      const state = { check }
      const received = []
      const sparkle = initSparkle({
        platform: 'darwin',
        bridgePath: () => '/app/Resources/sparkle/bridge.node',
        load: () => fakeNative(state),
        onEvent: (event) => received.push(event)
      })
      assert.equal(sparkle.available, true)
      assert.equal(sparkle.checkForUpdates(), check)
      for (const event of emitted) state.emit(JSON.stringify(event))
      assert.deepEqual(
        received,
        emitted.map((event) => ({ ...event }))
      )
    })
  )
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

test('initSparkle 把 ui 选项透传给原生桥：缺省 standard，interactive:false 等价 none，custom 原样透传', () => {
  const headless = {}
  initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(headless),
    interactive: false
  })
  assert.deepEqual(headless.initOptions, { ui: 'none', interactive: false })
  const interactive = {}
  initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(interactive)
  })
  assert.deepEqual(interactive.initOptions, { ui: 'standard', interactive: true })
  const custom = {}
  initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => customNative(custom),
    ui: 'custom'
  })
  assert.deepEqual(custom.initOptions, { ui: 'custom', interactive: true })
})

test('createSparkle 对非法 ui 选项立即抛错，不进入 init', () => {
  assert.throws(() => createSparkle({ platform: 'darwin', ui: 'sometimes' }), /ui 必须是/)
})

test('custom 模式要求原生桥支持 acceptUpdate/cancelUpdate，旧桥按 bridge-invalid 拒绝', (t) => {
  const original = console.error
  console.error = () => {}
  t.after(() => {
    console.error = original
  })
  const sparkle = createSparkle({
    platform: 'darwin',
    ui: 'custom',
    bridgePath: () => '/app/bridge.node',
    // 1.8.x 旧桥：没有 acceptUpdate/cancelUpdate。
    load: () => fakeNative({})
  })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.reason, 'bridge-invalid')
})

test('custom 模式的命令面：acceptUpdate/cancelUpdate 代理原生桥，不可用时安全返回 false', () => {
  const state = { accept: false, cancel: false }
  const native = fakeNative(state)
  native.acceptUpdate = () => state.accept
  native.cancelUpdate = () => state.cancel
  const sparkle = createSparkle({
    platform: 'darwin',
    ui: 'custom',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => native
  })
  assert.equal(sparkle.init(), true)
  assert.equal(sparkle.acceptUpdate(), false)
  assert.equal(sparkle.cancelUpdate(), false)
  state.accept = true
  state.cancel = true
  assert.equal(sparkle.acceptUpdate(), true)
  assert.equal(sparkle.cancelUpdate(), true)
})

test('不可用实例的 acceptUpdate/cancelUpdate 是安全空操作', () => {
  const sparkle = createSparkle({ platform: 'linux', ui: 'custom' })
  assert.equal(sparkle.init(), false)
  assert.equal(sparkle.acceptUpdate(), false)
  assert.equal(sparkle.cancelUpdate(), false)
})

test('custom 模式新增事件（进度与就绪）照常分发给 on 的订阅者', () => {
  const state = {}
  const received = []
  const sparkle = createSparkle({
    platform: 'darwin',
    ui: 'custom',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => customNative(state),
    onEvent: (event) => received.push(event.type)
  })
  assert.equal(sparkle.init(), true)
  state.emit('{"type":"download-progress","receivedBytes":10,"expectedBytes":100,"percent":10}')
  state.emit('{"type":"extraction-progress","percent":42.5}')
  state.emit('{"type":"ready-to-install","version":"9.9.9"}')
  state.emit('{"type":"found","version":"9.9.9","date":1,"stage":"not-downloaded"}')
  assert.deepEqual(received, [
    'download-progress',
    'extraction-progress',
    'ready-to-install',
    'found'
  ])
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

test('同一桥文件、不同 load 函数：require 缓存返回同一份模块时共用更新器', (t) => {
  const original = console.error
  const errors = []
  console.error = (...args) => errors.push(args.join(' '))
  t.after(() => {
    console.error = original
  })
  const state = {}
  const nativeModule = fakeNative(state)
  let initCalls = 0
  const originalInit = nativeModule.init
  nativeModule.init = (callback, options) => {
    initCalls += 1
    originalInit(callback, options)
  }
  const firstEvents = []
  const first = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => nativeModule,
    onEvent: (event) => firstEvents.push(event.type)
  })
  assert.equal(first.init(), true)
  const secondEvents = []
  const second = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => nativeModule,
    onEvent: (event) => secondEvents.push(event.type)
  })
  assert.equal(second.init(), true)
  assert.equal(second.available, true)
  assert.equal(second.reason, '')
  // 模块的 init 只被调用一次：第二个实例没有重复启动更新器。
  assert.equal(initCalls, 1)
  // 共用模块的第二个实例不是聋的：事件要分发给所有实例（04-B1）。
  state.emit('{"type":"found","version":"1.2.0"}')
  assert.deepEqual(firstEvents, ['found'])
  assert.deepEqual(secondEvents, ['found'])
  assert.deepEqual(errors, [])
})

test('一个监听器抛异常时其余监听器照常收到事件，异常被打印不冒泡（04-B3）', (t) => {
  const original = console.error
  const errors = []
  console.error = (...args) => errors.push(args.join(' '))
  t.after(() => {
    console.error = original
  })
  const state = {}
  const received = []
  const sparkle = createSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(state),
    onEvent: (event) => {
      received.push(`onEvent:${event.type}`)
      if (event.type === 'found') throw new Error('boom')
    }
  })
  assert.equal(sparkle.init(), true)
  const unsubscribe = sparkle.on('found', (event) => received.push(`on:${event.type}`))
  sparkle.on('not-found', () => received.push('on:not-found'))
  // 不向外抛：异常在分发处被隔离，不会冒泡回原生层把主进程打进 uncaughtException。
  state.emit('{"type":"found","version":"1.2.0"}')
  assert.deepEqual(received, ['onEvent:found', 'on:found'])
  assert.ok(
    errors.some((line) => line.includes('boom')),
    errors.join('\n')
  )
  // 后续事件的监听器照常执行。
  state.emit('{"type":"not-found"}')
  assert.deepEqual(received, ['onEvent:found', 'on:found', 'onEvent:not-found', 'on:not-found'])
  unsubscribe()
  state.emit('{"type":"found","version":"2.0.0"}')
  assert.deepEqual(received[received.length - 1], 'onEvent:found')
  // 撤掉本实例的分发：dispatchers 是模块级单例，带着会抛异常的监听器离场会污染后面的用例。
  sparkle.dispose()
})

test('init 的同步调用栈里发来的事件不丢', () => {
  const state = {}
  const events = []
  const sparkle = initSparkle({
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => ({
      init(callback) {
        state.emit = callback
        // 桥在初始化的同步调用栈里发事件：分发器必须已经登记。
        state.emit('{"type":"found","version":"0.0.1"}')
      },
      checkForUpdates: () => true,
      canCheckForUpdates: () => false
    }),
    onEvent: (event) => events.push(event.type)
  })
  assert.equal(sparkle.available, true)
  assert.deepEqual(events, ['found'])
})

test('dispose 之后本实例不再收事件，其他实例与更新器不受影响', () => {
  const state = {}
  const firstEvents = []
  const secondEvents = []
  const options = {
    platform: 'darwin',
    bridgePath: () => '/app/Resources/sparkle/bridge.node',
    load: () => fakeNative(state)
  }
  const first = createSparkle({ ...options, onEvent: (event) => firstEvents.push(event.type) })
  assert.equal(first.init(), true)
  const second = createSparkle({ ...options, onEvent: (event) => secondEvents.push(event.type) })
  assert.equal(second.init(), true)
  first.dispose()
  state.emit('{"type":"downloaded","version":"2.0.0"}')
  assert.deepEqual(firstEvents, [])
  assert.deepEqual(secondEvents, ['downloaded'])
  // 更新器还在：可用性不变，重复 dispose 无副作用。
  assert.equal(first.available, true)
  first.dispose()
  assert.equal(first.checkForUpdates(), true)
})
