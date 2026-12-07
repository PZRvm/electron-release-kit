// CI 启动冒烟：对发布工作流刚构建出的安装包静默安装（Windows）或直接启动（Linux AppImage）一次。
// 由 release.yml 的“安装包冒烟”任务在对应架构的机器上执行。环境变量：
//   ERK_INSTALLER_PATH   安装包路径（*-setup.exe 或 *.AppImage）
//   ERK_EXPECT_ARCH      期望的进程架构，由应用启动后核对（Windows 上由同目录的 smoke-windows.ps1 完成安装与启动）
// 应用按 ERK_EXAMPLE_QUIT_AFTER_MS 在页面加载成功后自动退出：退出码为 0 才说明安装包能装、能启动、页面能显示。
import { spawnSync } from 'node:child_process'
import { chmodSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Electron 运行需要的系统库。某个包名在某个架构上不存在时只告警，是否缺库由后面的启动结果说话。
const LINUX_PACKAGES = [
  'xvfb',
  'libnss3',
  'libatk-bridge2.0-0t64',
  'libgtk-3-0t64',
  'libgbm1',
  'libasound2t64',
  'libxss1',
  'libcups2t64',
  'libxkbcommon0',
  'libxcomposite1',
  'libxdamage1',
  'libxfixes3',
  'libxrandr2',
  'libpango-1.0-0t64',
  'libcairo2',
  'libatk1.0-0t64',
  'libatspi2.0-0t64',
  'libglib2.0-0t64'
]
/** 把应用的启动结果翻译成通过，或者一个说明原因的错误。 */
export function checkLaunch(result) {
  if (result.error) {
    throw new Error(`应用无法启动，或没有在限定时间内退出：${result.error.message}`)
  }
  if (result.status !== 0) throw new Error(`应用退出码：${result.status}`)
}

// 一次装完最快；整条命令失败时退回逐个安装，装不上的包只告警。
export function installLinuxPackages(
  run = (args) => spawnSync('sudo', ['apt-get', ...args], { stdio: 'inherit' }),
  warn = console.log
) {
  run(['update'])
  if (run(['install', '-y', '--no-install-recommends', ...LINUX_PACKAGES]).status === 0) return
  for (const name of LINUX_PACKAGES) {
    if (run(['install', '-y', '--no-install-recommends', name]).status !== 0) {
      warn(`::warning::未能安装 ${name}`)
    }
  }
}

async function smokeLinux(installer, env, waitMs) {
  if (env.ERK_SMOKE_LIBS_READY !== '1') installLinuxPackages()
  // CI 的 runner 没有显示服务器：在 xvfb 里再跑一遍自己，由那一次来启动应用。
  if (!process.env.DISPLAY) {
    const wrapped = spawnSync(
      'xvfb-run',
      ['-a', process.execPath, fileURLToPath(import.meta.url)],
      {
        env: { ...env, ERK_SMOKE_LIBS_READY: '1' },
        stdio: 'inherit'
      }
    )
    process.exit(wrapped.status ?? 1)
  }
  chmodSync(installer, 0o755)
  // CI 上没有可用的沙箱，应用带 --no-sandbox 启动；用户日常使用不需要这个参数。
  return spawnSync(installer, ['--no-sandbox', '--disable-gpu'], {
    env,
    stdio: 'inherit',
    timeout: waitMs
  })
}

async function smokeWindows(installer, env, waitMs) {
  // 安装与启动交给同目录下的 PowerShell 脚本：Start-Process -Wait 会等整个安装过程结束
  // （包括安装程序拉起的子进程）。直接启动安装程序并只等它自己退出时，arm64 的安装包不会返回。
  const script = join(import.meta.dirname, 'smoke-windows.ps1')
  const result = spawnSync(
    'pwsh',
    [
      '-NoProfile',
      '-File',
      script,
      '-Installer',
      installer,
      '-QuitAfterMs',
      env.ERK_EXAMPLE_QUIT_AFTER_MS
    ],
    { stdio: 'inherit', env, timeout: waitMs + 120000 }
  )
  // PowerShell 脚本自己给出原因；这里只把“没能跑完”翻译成错误。
  if (result.error) {
    throw new Error(`Windows 冒烟脚本没有跑完：${result.error.message}`)
  }
  return { status: result.status, error: undefined }
}

/** 跑一次冒烟：安装（Windows）并启动应用，等待它自动退出。 */
export async function smoke({ installer, env = process.env, platform = process.platform, waitMs }) {
  if (!installer || !statSync(installer, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('ERK_INSTALLER_PATH 没有指向一个安装包文件')
  }
  const childEnv = {
    ...env,
    ERK_EXAMPLE_QUIT_AFTER_MS: String(env.ERK_EXAMPLE_QUIT_AFTER_MS || 8000)
  }
  const run = platform === 'win32' ? smokeWindows : smokeLinux
  return run(installer, childEnv, waitMs ?? Number(childEnv.ERK_EXAMPLE_QUIT_AFTER_MS) + 90000)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  checkLaunch(await smoke({ installer: process.env.ERK_INSTALLER_PATH }))
  console.log(
    `安装包启动冒烟通过：${process.env.ERK_INSTALLER_PATH}（${process.platform} ${process.arch}）`
  )
}
