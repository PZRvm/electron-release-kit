// 联调开关 ERK_EXAMPLE_CUSTOM_UI：示例自己画更新窗口（initSparkle 的 ui: 'custom'），不弹任何 Sparkle 原生窗口。
// 演示宿主怎么用 found / download-progress / extraction-progress / ready-to-install 画自己的进度弹窗，
// 并用 acceptUpdate() / cancelUpdate() 应答。真实项目照这个思路接自己的界面即可。
//   ERK_EXAMPLE_CUSTOM_UI=1      弹出示例自绘的更新窗口，等用户点
//   ERK_EXAMPLE_CUSTOM_UI=auto   同上，但窗口画出来之后宿主自动应答“安装”，脚本化的升级演练用
// Electron 的 BrowserWindow 与 ipcMain 由 main.js 注入，这里可以用假对象测试。
const path = require('node:path')

// 要订阅的 Sparkle 事件。
const EVENTS = [
  'found',
  'not-found',
  'download-progress',
  'downloaded',
  'extraction-progress',
  'ready-to-install',
  'will-install',
  'cycle-finished'
]
// 收到询问后等这么久再自动应答：让窗口来得及把“发现更新 / 已准备好安装”画出来，
// 也避免在 Sparkle 回调的调用栈里直接调回原生层。
const AUTO_ANSWER_DELAY_MS = 300
// auto 模式下页面迟迟不就绪（加载失败或机器太慢）时，最多等这么久就照常应答，不让演练卡住。
const AUTO_ANSWER_PAGE_TIMEOUT_MS = 10000

// 还没开始检查时的状态。version 跟着最近一次 found / downloaded 事件走，下载、解压阶段的标题要用。
const idle = () => ({ phase: 'idle', version: '' })

/** 接好自绘更新界面，返回 { checking, dispose }；开关没开或原生桥不可用时返回 null。 */
function applyCustomUpdateUi({ sparkle, env, electron, log = () => {} }) {
  const mode = env.ERK_EXAMPLE_CUSTOM_UI || ''
  // 开发模式和其他平台上原生桥不可用，收不到任何事件：不订阅，也不建窗口。
  if (!mode || !sparkle.available) return null
  const auto = mode === 'auto'
  const { BrowserWindow, ipcMain } = electron

  let window = null
  let state = idle()
  let pageReady = false
  // Sparkle 正等着应答的询问（found / ready-to-install）、这一轮里宿主最后一次的选择。
  let pendingPrompt = null
  let choice = null
  let downloading = false
  let timer = null
  // auto 模式下页面还没画出来就到了的询问：页面就绪后再按正常延迟应答。
  let waitingForPage = null

  const clearTimer = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const push = () => {
    if (pageReady) window.webContents.send('erk-update:state', state)
  }
  const set = (next) => {
    state = { ...state, ...next }
    if (window) push()
  }
  // 中止进行中的下载。
  const cancelDownload = (byAuto) => {
    downloading = false
    choice = 'cancel'
    sparkle.cancelUpdate()
    log({ type: 'ui-answer', prompt: 'download', answer: 'cancel', auto: byAuto })
  }
  // 应答暂存的询问。不是这道询问（或已经没有询问）时什么都不做。
  const answer = (prompt, answerName, byAuto) => {
    clearTimer()
    if (pendingPrompt !== prompt) return false
    pendingPrompt = null
    choice = answerName
    const handled = answerName === 'accept' ? sparkle.acceptUpdate() : sparkle.cancelUpdate()
    log({ type: 'ui-answer', prompt, answer: answerName, auto: byAuto })
    return handled
  }
  const schedule = (prompt, delay) => {
    clearTimer()
    timer = setTimeout(() => answer(prompt, 'accept', true), delay)
  }
  // Sparkle 在等这道询问的应答。窗口已经不在了就替用户答“暂不”，auto 模式答“安装”。
  const ask = (prompt) => {
    pendingPrompt = prompt
    if (!window) {
      timer = setTimeout(() => answer(prompt, 'cancel', false), AUTO_ANSWER_DELAY_MS)
      return
    }
    if (!auto) return
    // auto 模式：等页面把这道询问画出来再答，事件日志里能看到界面确实显示过。
    if (pageReady) {
      schedule(prompt, AUTO_ANSWER_DELAY_MS)
    } else {
      waitingForPage = prompt
      schedule(prompt, AUTO_ANSWER_PAGE_TIMEOUT_MS)
    }
  }
  const close = () => {
    if (window) window.close()
  }
  const open = () => {
    if (window) return
    window = new BrowserWindow({
      width: 440,
      height: 220,
      useContentSize: true,
      resizable: false,
      minimizable: false,
      fullscreenable: false,
      show: false,
      title: '检查更新',
      webPreferences: { preload: path.join(__dirname, 'custom-update-preload.js') }
    })
    window.loadFile(path.join(__dirname, '..', 'custom-update.html'))
    window.once('ready-to-show', () => window.show())
    // 窗口被关掉：还有等着的询问或没下完的下载，就替用户答“暂不”，不让 Sparkle 一直等下去。
    window.on('closed', () => {
      window = null
      pageReady = false
      waitingForPage = null
      clearTimer()
      if (pendingPrompt) answer(pendingPrompt, 'cancel', false)
      if (downloading) cancelDownload(false)
      state = idle()
    })
  }

  const handlers = {
    found(event) {
      set({ phase: 'found', version: event.version, stage: event.stage })
      ask('found')
    },
    'not-found'() {
      set({ phase: 'not-found' })
    },
    'download-progress'(event) {
      downloading = true
      set({
        phase: 'downloading',
        receivedBytes: event.receivedBytes,
        expectedBytes: event.expectedBytes,
        percent: event.percent
      })
    },
    downloaded(event) {
      downloading = false
      set({ phase: 'downloaded', version: event.version })
    },
    'extraction-progress'(event) {
      set({ phase: 'extracting', percent: event.percent })
    },
    'ready-to-install'(event) {
      set({ phase: 'ready', version: event.version })
      ask('ready-to-install')
    },
    'will-install'(event) {
      set({ phase: 'installing', version: event.version })
    },
    'cycle-finished'(event) {
      // 会话结束：Sparkle 已经不等任何应答了。
      pendingPrompt = null
      waitingForPage = null
      downloading = false
      clearTimer()
      if (event.message && choice !== 'cancel') {
        // 宿主自己取消的那一轮不算失败，其余带 message 的结束都是更新没走完。
        set({ phase: 'error', message: event.message, signature: event.signature === true })
      } else if (state.phase !== 'not-found' && state.phase !== 'installing') {
        // “已是最新版本”留给用户看完再关；安装收尾时应用马上就要重启，窗口不用动。
        close()
      }
      choice = null
    }
  }

  const ipc = {
    'erk-update:ready': () => {
      // 页面可能比第一个事件开得晚：就绪后先补发当前状态。
      pageReady = true
      push()
      log({ type: 'ui-ready' })
      // 页面加载前就到了的询问：现在画出来了，按正常的延迟应答。
      const prompt = waitingForPage
      waitingForPage = null
      if (prompt && pendingPrompt === prompt) schedule(prompt, AUTO_ANSWER_DELAY_MS)
    },
    'erk-update:rendered': (_event, phase) => log({ type: 'ui-rendered', phase }),
    'erk-update:accept': () => {
      if (pendingPrompt) answer(pendingPrompt, 'accept', false)
    },
    'erk-update:cancel': () => {
      if (pendingPrompt) answer(pendingPrompt, 'cancel', false)
      else if (downloading) cancelDownload(false)
    },
    'erk-update:close': () => close()
  }

  const unsubscribe = EVENTS.map((type) => sparkle.on(type, handlers[type]))
  for (const [channel, handler] of Object.entries(ipc)) ipcMain.on(channel, handler)

  return {
    /** 发起了一次检查（checkForUpdates() 返回 true 之后调用）：打开窗口进入“正在检查”。 */
    checking() {
      // 新的一轮：上一轮的询问都已作废。
      pendingPrompt = null
      waitingForPage = null
      choice = null
      downloading = false
      clearTimer()
      open()
      set({ phase: 'checking' })
    },
    /** 解除订阅并关掉窗口。 */
    dispose() {
      clearTimer()
      for (const off of unsubscribe) off()
      for (const [channel, handler] of Object.entries(ipc)) {
        ipcMain.removeListener(channel, handler)
      }
      close()
    }
  }
}

module.exports = { applyCustomUpdateUi }
