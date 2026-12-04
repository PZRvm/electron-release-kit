'use strict'
// 主进程包装：macOS 上加载 Contents/Resources/sparkle/bridge.node 并启动官方 Sparkle。
// 只依赖 Node 内置模块，任何打包器或无打包器的项目都能直接引入。
const { createRequire } = require('node:module')
const { existsSync } = require('node:fs')
const path = require('node:path')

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

function createSparkle(options = {}) {
  const platform = options.platform || process.platform
  const bridgePath = options.bridgePath || defaultBridgePath
  const load = options.load || defaultLoad
  const listeners = new Map()
  let native
  let reason = ''
  let onEvent = () => {}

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
    for (const listener of listeners.get(event.type) || []) listener(event)
  }

  const sparkle = {
    /** 原生桥已就绪时为 true。 */
    get available() {
      return Boolean(native)
    },
    /** 不可用的原因：unsupported-platform（非 macOS）或 bridge-missing（未打包的开发模式）。 */
    get reason() {
      return reason
    },
    /** 启动 Sparkle。必须在 app.whenReady() 之后、主线程上调用；重复调用无副作用。返回是否可用。 */
    init(callback) {
      if (native) return true
      if (callback) onEvent = callback
      if (platform !== 'darwin') {
        reason = 'unsupported-platform'
        return false
      }
      const file = bridgePath()
      if (!options.load && !existsSync(file)) {
        reason = 'bridge-missing'
        return false
      }
      const loaded = load(file)
      if (
        typeof loaded?.init !== 'function' ||
        typeof loaded.checkForUpdates !== 'function' ||
        typeof loaded.canCheckForUpdates !== 'function'
      ) {
        throw new Error('Sparkle 原生模块接口不完整')
      }
      loaded.init(dispatch)
      native = loaded
      return true
    },
    /** 弹出标准更新窗口。上一个更新会话未结束时忽略本次请求并返回 false。 */
    checkForUpdates() {
      return native ? native.checkForUpdates() : false
    },
    /** 是否可以发起新的检查，用于决定「检查更新」菜单是否置灰。 */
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

function initSparkle(options = {}) {
  return createSparkle(options)
}

module.exports = { initSparkle, createSparkle }
