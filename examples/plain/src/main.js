// 无打包器的 Electron 应用。真实项目直接 import { initSparkle } from 'electron-release-kit/main'；
// 这里为了不在打包时带上整个 kit 仓库，由构建脚本把同一个模块复制到 out/。
const { app, BrowserWindow, Menu } = require('electron')
const { initSparkle } = require('../out/release-kit-main.cjs')

function createWindow() {
  const window = new BrowserWindow({ width: 640, height: 420 })
  window.loadFile('../index.html')
}

app.whenReady().then(() => {
  // 必须在 app.whenReady() 之后调用；非 macOS 和未打包的开发模式下返回 false，不做任何事。
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type, event.version || '')
  })
  console.log('[sparkle] available:', sparkle.available, 'reason:', sparkle.reason)
  // Sparkle 即将安装并重启应用：只做同步收尾，不要在 before-quit 里阻止退出。
  sparkle.on('will-install', () => console.log('[sparkle] 即将安装更新'))

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '帮助',
        submenu: [
          {
            label: '检查更新',
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => app.quit())
