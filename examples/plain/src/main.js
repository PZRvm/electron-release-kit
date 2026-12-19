// 无打包器的 Electron 应用。真实项目直接 import { initSparkle } from 'electron-release-kit/main'；
// 这里为了不在打包时带上整个 kit 仓库，由构建脚本把同一个模块复制到 out/。
const { app, BrowserWindow, Menu, ipcMain } = require('electron')
const { appendFileSync } = require('node:fs')
const { initSparkle } = require('../out/release-kit-main.cjs')
// CI 启动冒烟用的两个环境变量开关，与更新功能无关。
const { applySmokeChecks } = require('./ci-smoke')
// Windows / Linux 的联调开关 ERK_EXAMPLE_EU_FEED；不开时不会加载 electron-updater。
const { applyUpdaterCheck } = require('./electron-updater-check')
// macOS 的联调开关 ERK_EXAMPLE_CUSTOM_UI：示例自己画更新窗口，不弹 Sparkle 原生窗口。
const { applyCustomUpdateUi } = require('./custom-update-ui')

function createWindow() {
  const window = new BrowserWindow({ width: 640, height: 420 })
  // loadFile 的路径相对于应用根目录（打包后是 app.asar 的根）：index.html 就在那里。
  // 写成 '../index.html' 会解析到 resources/index.html，窗口是一片空白。
  window.loadFile('index.html')
  return window
}

app.whenReady().then(() => {
  // 本地联调开关 ERK_EXAMPLE_EVENT_LOG=<文件>：把每个事件同步追加到文件。
  // 安装重启时进程会被 Sparkle 结束，终端输出可能丢失，文件更可靠。
  const eventLog = process.env.ERK_EXAMPLE_EVENT_LOG
  const logEvent = (event) => {
    console.log('[update]', JSON.stringify(event))
    if (eventLog) appendFileSync(eventLog, `${JSON.stringify(event)}\n`)
  }
  // pid、arch、execPath：升级演练靠它们判断重启后跑的是不是新版本、是不是本架构的包。
  logEvent({
    type: 'app-start',
    version: app.getVersion(),
    pid: process.pid,
    arch: process.arch,
    execPath: process.execPath
  })

  // 必须在 app.whenReady() 之后调用；非 macOS 和未打包的开发模式下返回 false，不做任何事。
  // ui 是更新界面的三档：
  // - ERK_EXAMPLE_CUSTOM_UI=1|auto：自绘更新界面（custom），不弹任何原生窗口，见 custom-update-ui.js；
  // - ERK_EXAMPLE_HEADLESS=1：无界面（none），所有询问自动应答“安装”，供脚本化的升级演练使用（本地与 CI 相同路径）；
  // - 都不加：官方标准更新窗口（standard）。
  const customUi = process.env.ERK_EXAMPLE_CUSTOM_UI || ''
  const ui = customUi ? 'custom' : process.env.ERK_EXAMPLE_HEADLESS === '1' ? 'none' : 'standard'
  const sparkle = initSparkle({ onEvent: logEvent, ui })
  console.log('[sparkle] available:', sparkle.available, 'reason:', sparkle.reason, 'ui:', ui)
  // Sparkle 即将安装并重启应用：只做同步收尾，不要在 before-quit 里阻止退出。
  sparkle.on('will-install', () => console.log('[sparkle] 即将安装更新'))
  // 自绘更新界面：原生桥不可用时返回 null，后面的调用都跟着变成什么都不做。
  const updateUi = applyCustomUpdateUi({
    sparkle,
    env: process.env,
    electron: { BrowserWindow, ipcMain },
    log: logEvent
  })
  // 不可用，或上一个更新会话尚未结束时忽略这次请求；能发起时才让自绘界面进入“正在检查”。
  const checkForUpdates = () => {
    if (!sparkle.checkForUpdates()) return false
    updateUi?.checking()
    return true
  }

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '帮助',
        submenu: [
          {
            label: '检查更新',
            click: () => checkForUpdates()
          }
        ]
      }
    ])
  )
  const window = createWindow()
  // CI 冒烟开关：ERK_EXPECT_ARCH 核对进程架构；ERK_EXAMPLE_QUIT_AFTER_MS 在页面加载成功后到点自动正常退出。
  applySmokeChecks({ app, window })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // 本地联调开关：ERK_EXAMPLE_CHECK=1 启动后自动检查一次更新；
  // ERK_EXAMPLE_QUIT_ON=<事件名> 在收到该事件后自动退出，例如 downloaded，用来演练安装与重启。
  if (process.env.ERK_EXAMPLE_QUIT_ON) {
    sparkle.on(process.env.ERK_EXAMPLE_QUIT_ON, () => app.quit())
  }
  if (process.env.ERK_EXAMPLE_CHECK === '1') {
    // Sparkle 启动后片刻才就绪，程序化触发检查前先等 canCheckForUpdates() 变为 true。
    const timer = setInterval(() => {
      if (!sparkle.canCheckForUpdates()) return
      clearInterval(timer)
      checkForUpdates()
    }, 200)
  }

  // Windows / Linux 的联调开关 ERK_EXAMPLE_EU_FEED=<url>：用 electron-updater 指向本地服务，
  // 自动检查、下载并安装更新。开关不开时什么都不做，electron-updater 也不会被加载。
  applyUpdaterCheck({
    load: () => require('electron-updater').autoUpdater,
    env: process.env,
    platform: process.platform,
    log: logEvent
  })
})

app.on('window-all-closed', () => app.quit())
