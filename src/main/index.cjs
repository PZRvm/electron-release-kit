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
const dispatchers = new Set()
let shared = null

function createSparkle(options = {}) {
  const platform = options.platform || process.platform
  const bridgePath = options.bridgePath || defaultBridgePath
  const load = options.load || defaultLoad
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
    onEvent(event)
    if (initEvent && initEvent !== onEvent) initEvent(event)
    for (const listener of listeners.get(event.type) || []) listener(event)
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
          // 更新器已经由另一个包装实例启动：共用它，不再重复初始化原生桥。
          native = shared.native
        } else {
          const loaded = load(file)
          if (
            typeof loaded?.init !== 'function' ||
            typeof loaded.checkForUpdates !== 'function' ||
            typeof loaded.canCheckForUpdates !== 'function'
          ) {
            return unavailable('bridge-invalid')
          }
          loaded.init(
            (json) => {
              for (const dispatcher of dispatchers) dispatcher(json)
            },
            // 无界面模式：所有 Sparkle 询问自动应答“安装”，不发 UI（自动化升级演练用）。
            { interactive: options.interactive !== false }
          )
          native = loaded
          shared = { file, load, native }
        }
      } catch (error) {
        return unavailable('init-failed', error)
      }
      dispatchers.add(dispatch)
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
    /** 订阅事件：found、not-found、downloaded、will-install、cycle-finished。返回取消订阅的函数。 */
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
      return () => listeners.get(type)?.delete(listener)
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
