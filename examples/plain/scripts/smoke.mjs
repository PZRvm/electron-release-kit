// CI 启动冒烟：对发布工作流刚构建出的安装包静默安装（Windows）或直接启动（Linux AppImage）一次。
// 由 release.yml 的“安装包冒烟”任务在对应架构的机器上执行。环境变量：
//   ERK_INSTALLER_PATH   安装包路径（*-setup.exe 或 *.AppImage）
//   ERK_EXPECT_ARCH      期望的进程架构，由应用启动后核对
// 应用按 ERK_EXAMPLE_QUIT_AFTER_MS 在页面加载成功后自动退出：退出码为 0 才说明安装包能装、能启动、页面能显示。
import { spawnSync } from 'node:child_process'
import { chmodSync, readdirSync, statSync } from 'node:fs'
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
const APP_EXECUTABLE = 'ERK Example.exe'

/** 在目录树里找到第一个叫 name 的普通文件，找不到返回 null。 */
export function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = findFile(path, name)
      if (found) return found
    } else if (entry.name === name && entry.isFile()) {
      return path
    }
  }
  return null
}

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
  installLinuxPackages()
  // CI 的 runner 没有显示服务器：在 xvfb 里再跑一遍自己，由那一次来启动应用。
  if (!process.env.DISPLAY) {
    const wrapped = spawnSync(
      'xvfb-run',
      ['-a', process.execPath, fileURLToPath(import.meta.url)],
      {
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
  const target = join(process.env.RUNNER_TEMP, 'erk-smoke')
  // electron-builder 的 NSIS 安装包支持静默安装；/D 指定安装目录，必须是最后一个参数且不能加引号，
  // 所以目录由这里指定，不含空格。
  const install = spawnSync(installer, ['/S', `/D=${target}`], {
    stdio: 'inherit',
    timeout: waitMs
  })
  if (install.error || install.status !== 0) {
    throw new Error(`静默安装失败：${install.error?.message || `退出码 ${install.status}`}`)
  }
  // 安装程序可能先于文件全部落盘就返回：等应用文件出现。
  const deadline = Date.now() + 60000
  let executable
  while (!(executable = findFile(target, APP_EXECUTABLE))) {
    if (Date.now() > deadline) throw new Error(`安装目录里没有找到应用：${target}`)
    await delay(1000)
  }
  return spawnSync(executable, [], { env, stdio: 'inherit', timeout: waitMs })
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
