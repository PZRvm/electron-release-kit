// Windows / Linux 的联调开关 ERK_EXAMPLE_EU_FEED=<url>：让 electron-updater 指向本地的更新服务，
// 自动检查、下载，下载完成后静默安装并重启。事件写进与 Sparkle 相同的事件日志。
// 只在开关打开时才由 main.js 调用；正常构建不设置这个开关，这里什么都不做，electron-updater 也不会被加载。
// autoUpdater 由调用方通过 load 延迟提供，platform 也由调用方传入：这里可以用假对象测试。

/** 把一次带更新功能的启动接好。返回是否启用了更新检查。 */
function applyUpdaterCheck({ load, env, platform, log }) {
  const url = env.ERK_EXAMPLE_EU_FEED
  // macOS 的自动更新走 Sparkle；开关为空时什么都不做。
  if (!url || platform === 'darwin') return false
  const autoUpdater = load()
  autoUpdater.setFeedURL({ provider: 'generic', url })
  autoUpdater.on('checking-for-update', () => log({ type: 'eu-checking' }))
  autoUpdater.on('update-available', (info) =>
    log({ type: 'eu-update-available', version: info.version })
  )
  autoUpdater.on('update-not-available', (info) =>
    log({ type: 'eu-update-not-available', version: info.version })
  )
  let lastStep = -1
  autoUpdater.on('download-progress', (progress) => {
    // 进度事件很密，每过 25% 记一次。
    const step = Math.floor(progress.percent / 25)
    if (step === lastStep) return
    lastStep = step
    log({ type: 'eu-download-progress', percent: progress.percent })
  })
  autoUpdater.on('update-downloaded', (info) => {
    log({ type: 'eu-update-downloaded', version: info.version, file: info.downloadedFile })
    // 静默安装，装完重新启动应用。
    autoUpdater.quitAndInstall(true, true)
  })
  autoUpdater.on('error', (error) => log({ type: 'eu-error', message: error && error.message }))
  autoUpdater
    .checkForUpdates()
    .catch((error) => log({ type: 'eu-error', message: error && error.message }))
  return true
}

module.exports = { applyUpdaterCheck }
