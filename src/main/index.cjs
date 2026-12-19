'use strict'
// 主进程包装：macOS 上加载 Contents/Resources/sparkle/bridge.node 并启动官方 Sparkle。
// 只依赖 Node 内置模块，任何打包器或无打包器的项目都能直接引入。
const { createRequire } = require('node:module')
const { existsSync } = require('node:fs')
const path = require('path')

const BRIDGE = ['sparkle', 'bridge.node']

function defaultBridgePath() {
  return path.join(process.resourcesPath || '', ...BRIDGE)
}

// 桥在 asar 之外，必须用真正的文件系统加载，所以经过 createRequire 而不是 import。
function defaultLoad(bridgePath) {
  const requireFromApp = createRequire(
    path.join(process.resourcesPath || '', 'app.asar', 'package.json')
  )
  return requireFromApp(bridgePath)
}

// 原生桥是进程级单例：Sparkle 的更新器只能启动一次。先初始化成功的实例负责加载原生桥，
// 之后指向同一个桥的实例共用它；原生桥发来的每条事件分发给所有实例，各实例再交给自己的回调与订阅者。
// 分发时逐个监听器隔离：一个监听器抛出的异常被打印（见 dispatch），不影响其余监听器，也不冒泡回原生层。
const dispatchers = new Set()
let shared = null

// ui 档位合法值。invalid 抛错：选项错误是调用方 bug，应该在开发期炸出来。
const UI_MODES = new Set(['standard', 'custom', 'none'])

function resolveUiOption(options) {
  const ui = options.ui
  if (ui === undefined) {
    // 兼容旧选项：interactive:false = 无界面自动应答（ui:"none"）。
    return options.interactive === false ? 'none' : 'standard'
  }
  if (!UI_MODES.has(ui)) {
    throw new RangeError(
      'electron-release-kit: createSparkle 选项 ui 必须是 "standard" / "custom" / "none"'
    )
  }
  return ui
}

function createSparkle(options = {}) {
  const platform = options.platform || process.platform
  const bridgePath = options.bridgePath || defaultBridgePath
  const load = options.load || defaultLoad
  // 选项校验在创建时完成：传了非法 ui 立刻抛错，不等 init。
  const ui = resolveUiOption(options)
  const listeners = new Map()
  let native
  let reason = ''
  // 两个事件入口：创建时的 onEvent，以及最后一次 init 传入的回调。
  let onEvent = options.onEvent || (() => {})
  let initEvent = null

  const dispatch = (json) => {
    if (typeof json !== 'string' || json.length > 65536) return
    let event
    try {
      event = JSON.parse(json)
    } catch {
      return
    }
    if (!event || typeof event.type !== 'string') return
    // 逐个监听器隔离：一个有 bug 的监听器抛异常时打印错误与堆栈，其余监听器照常执行。
    // 不隔离的话，异常会沿调用栈冒泡回原生层（原生桥对回调异常按致命错误处理），同一轮
    // 排在后面的监听器与其他实例全部收不到这条事件。
    const deliver = (listener) => {
      try {
        listener(event)
      } catch (error) {
        console.error(
          '[electron-release-kit] Sparkle 事件监听器抛出了异常：',
          error?.stack || error
        )
      }
    }
    deliver(onEvent)
    if (initEvent && initEvent !== onEvent) deliver(initEvent)
    for (const listener of listeners.get(event.type) || []) deliver(listener)
  }

  // 记下不可用的原因并返回 false：更新框架出问题不应该拖垮应用启动。
  const unavailable = (value, error) => {
    reason = value
    if (error) {
      console.error('[electron-release-kit] Sparkle 初始化失败：', error?.message || error)
    }
    return false
  }

  const sparkle = {
    /** 原生桥已就绪时为 true。 */
    get available() {
      return Boolean(native)
    },
    /**
     * 不可用的原因：unsupported-platform（非 macOS）、bridge-missing（未打包的开发模式）、
     * bridge-invalid（桥的接口不完整）或 init-failed（桥加载或 Sparkle 启动失败，详见日志）。
     * 可用时为空字符串。
     */
    get reason() {
      return reason
    },
    /**
     * 启动 Sparkle。必须在 app.whenReady() 之后、主线程上调用；重复调用无副作用。
     * 返回是否可用；不可用时原因见 reason，不会抛错。
     */
    init(callback) {
      // 已经可用时只登记回调，不重复初始化。
      if (callback) initEvent = callback
      if (native) return true
      if (platform !== 'darwin') return unavailable('unsupported-platform')
      try {
        const file = bridgePath()
        if (!options.load && !existsSync(file)) return unavailable('bridge-missing')
        if (shared?.file === file && shared.load === load) {
          // 快路径：同一个桥文件、同一个 load：直接共用已启动的更新器。
          native = shared.native
          dispatchers.add(dispatch)
        } else {
          const loaded = load(file)
          if (shared && loaded === shared.native) {
            // 同一个桥文件、不同的 load：require 缓存返回的是同一份原生模块，共用已启动的更新器。
            // 事件分发同样要登记：共用模块的实例不是只读的旁观者，也必须收到每条事件。
            native = shared.native
            dispatchers.add(dispatch)
          } else if (
            typeof loaded?.init !== 'function' ||
            typeof loaded.checkForUpdates !== 'function' ||
            typeof loaded.canCheckForUpdates !== 'function' ||
            // custom 模式要求桥支持 JS 应答命令面：旧桥没有 acceptUpdate/cancelUpdate。
            (ui === 'custom' &&
              (typeof loaded.acceptUpdate !== 'function' ||
                typeof loaded.cancelUpdate !== 'function'))
          ) {
            return unavailable('bridge-invalid')
          } else {
            // 先登记分发再初始化：桥若在初始化的同步调用栈里发事件，第一条不能丢。
            dispatchers.add(dispatch)
            loaded.init(
              (json) => {
                for (const dispatcher of dispatchers) dispatcher(json)
              },
              // 同时传 ui 与 interactive：新桥优先读 ui；旧桥只认 interactive，语义保持一致。
              { ui, interactive: ui !== 'none' }
            )
            native = loaded
            shared = { file, load, native }
          }
        }
      } catch (error) {
        dispatchers.delete(dispatch)
        return unavailable('init-failed', error)
      }
      // 上一次失败的原因不能带到可用状态里。
      reason = ''
      return true
    },
    /** 弹出标准更新窗口。不可用，或上一个更新会话尚未结束时忽略本次请求并返回 false。 */
    checkForUpdates() {
      return native ? native.checkForUpdates() : false
    },
    /** 更新器已就绪且可以发起新的检查，用于决定「检查更新」菜单是否置灰。 */
    canCheckForUpdates() {
      return native ? native.canCheckForUpdates() : false
    },
    /**
     * custom 模式：应答暂存的 found / ready-to-install 询问，选择“安装”。
     * 没有待应答块（或不可用）时返回 false，不抛错。
     */
    acceptUpdate() {
      return native && typeof native.acceptUpdate === 'function' ? native.acceptUpdate() : false
    },
    /**
     * custom 模式：应答暂存询问选择“暂不”（Dismiss），或中止进行中的下载。
     * 没有可取消/待应答的操作（或不可用）时返回 false，不抛错。
     */
    cancelUpdate() {
      return native && typeof native.cancelUpdate === 'function' ? native.cancelUpdate() : false
    },
    /** 订阅事件：found、not-found、download-progress、extraction-progress、downloaded、
     * ready-to-install、will-install、cycle-finished。返回取消订阅的函数。 */
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
      return () => listeners.get(type)?.delete(listener)
    },
    /**
     * 解除本实例的事件接收：dispose 之后 on 的订阅与 onEvent 都不再收到事件。
     * 不影响已启动的更新器与其他实例；重复调用无副作用。
     */
    dispose() {
      dispatchers.delete(dispatch)
      listeners.clear()
    }
  }
  return sparkle
}

/** 创建并立即初始化。必须在 app.whenReady() 之后调用；不可用时不抛错，原因见 sparkle.reason。 */
function initSparkle(options = {}) {
  const sparkle = createSparkle(options)
  // options.onEvent 已经由 createSparkle 接收，这里不必再传一次。
  sparkle.init()
  return sparkle
}

module.exports = { initSparkle, createSparkle }
