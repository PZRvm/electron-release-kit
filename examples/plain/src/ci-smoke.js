// CI 启动冒烟用的开关。发布工作流把安装包装到真实的 Windows / Linux 上启动一次，
// 用这两个环境变量确认“起得来、页面对、架构对”。它们与更新功能无关，真实项目用不到。
//   ERK_EXPECT_ARCH=x64|arm64          启动时核对 process.arch：ARM 设备上如果跑的是模拟的 x64 应用，判失败
//   ERK_EXAMPLE_QUIT_AFTER_MS=<毫秒>   页面加载成功后到点自动正常退出；页面加载失败则以非零码退出
function applySmokeChecks({
  app,
  window,
  env = process.env,
  arch = process.arch,
  log = console.error
}) {
  const expected = env.ERK_EXPECT_ARCH
  if (expected && arch !== expected) {
    log(`[smoke] 进程架构是 ${arch}，期望 ${expected}`)
    app.exit(2)
    return
  }
  const quitAfter = Number(env.ERK_EXAMPLE_QUIT_AFTER_MS)
  // 不是 CI 冒烟：什么都不做。
  if (!quitAfter) return
  // 计时从页面加载成功那一刻开始，而不是从应用启动开始。
  let quitAt = 0
  const timer = setInterval(() => {
    if (!quitAt || Date.now() < quitAt) return
    clearInterval(timer)
    app.quit()
  }, 200)
  window.webContents.on('did-finish-load', () => {
    quitAt = Date.now() + quitAfter
  })
  // 空白窗口不算启动成功：页面加载失败时以非零码退出。
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    clearInterval(timer)
    log(`[smoke] 页面加载失败：${code} ${description}（${url}）`)
    app.exit(1)
  })
}

module.exports = { applySmokeChecks }
