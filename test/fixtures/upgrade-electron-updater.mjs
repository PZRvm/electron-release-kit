#!/usr/bin/env node
// Kit self-test 的 Windows / Linux 真实升级测试，在对应架构的 runner 上运行。
// 旧版 1.0.0 与新版 1.0.1 都在本次运行现场构建，使用独立的测试版本号。
//   build-old  构建旧版
//   build-new  只构建当前架构的新版；Windows 的两个升级任务共享这两份新版产物。
//   build-pair 在 Linux 上并行构建旧版和新版。
//   test       用 kit 的汇总逻辑合并并校验新版的更新清单，起本地服务提供清单与安装包，然后：
//              反例：把新版的安装包改坏一个字节，electron-updater 必须拒绝（校验和不符），应用仍是旧版；
//              停发架构的过渡（仅 Windows arm64）：带进来的清单条目让 ARM 设备不被推 x64 的安装包，
//              并反证清单里没有过渡条目时会被回退下载 x64；
//              正例：换回完好的安装包，旧版发现 → 下载 → 校验 → 安装 → 重启，重启后的进程是新版本，
//                    且架构与本 runner 一致（Windows 上是在两个架构合并的清单里选到自己那一个安装包）。
// 环境变量：ERK_TARGET_PLATFORM=win|linux、ERK_TARGET_ARCH=x64|arm64、GITHUB_WORKSPACE、RUNNER_TEMP。
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  createReadStream,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBuilderConfig } from '../../src/lib/config/builder-config.mjs'
import { loadKitConfig, resolveTargets } from '../../src/lib/config/config.mjs'
import { manifestName } from '../../src/lib/plan/manifest.mjs'
import {
  artifactNames,
  buildArtifactFiles,
  installerOf,
  readPackage,
  resolvePlan,
  targetArtifacts
} from '../../src/lib/plan/plan.mjs'
import { readReleaseNotes } from '../../src/lib/update/release-notes.mjs'
import { installerFolder, prepareUpdateAssets } from '../../src/lib/update/update-assets.mjs'

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const APP = join(REPO, 'examples', 'plain')
const WORK = join(process.env.RUNNER_TEMP || '/tmp', 'upgrade-eu')
const TRIAL_CONFIG = join(WORK, 'release-kit.upgrade.json')
const OLD_VERSION = '1.0.0'
const NEW_VERSION = '1.0.1'
const NAME = 'erk-example-plain'
const PORT = 8787
const BASE_URL = `http://127.0.0.1:${PORT}`
const HOST_PLATFORM = { win: 'win32', linux: 'linux' }

const PLATFORM = process.env.ERK_TARGET_PLATFORM
const ARCH = process.env.ERK_TARGET_ARCH
// Windows 的两个架构共用一份 latest.yml：两个安装包都构建，汇总出来的清单才是真实发布的那一份。
const TARGETS = PLATFORM === 'win' ? ['win-x64', 'win-arm64'] : [`linux-${ARCH}`]
const OTHER_WINDOWS_ARCH = PLATFORM === 'win' ? (ARCH === 'x64' ? 'arm64' : 'x64') : null

const artifactsFor = (platform, arch, version) =>
  targetArtifacts(artifactNames(NAME, version), { platform: HOST_PLATFORM[platform], arch })
const installerName = (platform, arch, version) =>
  installerOf(artifactsFor(platform, arch, version))
const channelFile = () => artifactsFor(PLATFORM, ARCH, NEW_VERSION).latest
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

function fail(message) {
  console.error(`!!! ${message}`)
  process.exit(1)
}

function runAppScript(file, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(APP, file), ...args], {
      cwd: APP,
      stdio: 'inherit',
      env: { ...process.env, ERK_KIT_CONFIG: TRIAL_CONFIG }
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${basename(file)} ${args.join(' ')} 失败：${signal ?? code}`))
    })
  })
}

const targetOf = (arch) => ({ platform: PLATFORM === 'win' ? 'win32' : 'linux', arch })

/**
 * electron-builder 把产物直接写在输出目录的根下。发布流程靠下载 artifact 得到 installer-<平台>-<架构>/ 目录，
 * 这里照同样的布局归拢：安装包、更新清单、blockmap、发布说明与构建清单，与 erk artifact-list 列出的文件一致。
 * 必须紧跟在每一次构建之后做：Windows 两个架构的清单同名（latest.yml），后一次构建会覆盖前一次的。
 */
function assemble(output, arch, version) {
  const target = targetOf(arch)
  const names = artifactNames(NAME, version)
  const { required, optional } = buildArtifactFiles(names, target)
  required.push(names.notes, manifestName(target.platform, arch))
  for (const file of required) {
    if (!existsSync(join(output, file))) fail(`构建后没有找到 ${file}：${output}`)
  }
  const files = [...required, ...optional.filter((file) => existsSync(join(output, file)))]
  const folder = join(output, installerFolder(target))
  mkdirSync(folder, { recursive: true })
  for (const file of files) copyFileSync(join(output, file), join(folder, file))
  console.log(`已归拢 ${installerFolder(target)}/：${files.join('、')}`)
}

async function build(release) {
  const version = release === 'old' ? OLD_VERSION : NEW_VERSION
  const output = join(WORK, release)
  await runAppScript('node_modules/electron-release-kit/cli.mjs', [
    'build',
    `--${PLATFORM}`,
    `--${ARCH}`,
    // 两个版本的打包输出互相隔离，示例应用的编译输出在打包期间只读。
    `-c.directories.output=${output}`,
    `-c.extraMetadata.version=${version}`,
    '--publish',
    'never'
  ])
  assemble(output, ARCH, version)
}

function placeWindowsArtifacts() {
  const downloads = join(WORK, 'downloads')
  if (PLATFORM !== 'win' || !existsSync(downloads)) return
  for (const [release, arch] of [
    ['old', ARCH],
    ['new', 'x64'],
    ['new', 'arm64']
  ]) {
    const parent = join(WORK, release)
    mkdirSync(parent, { recursive: true })
    renameSync(
      join(downloads, `upgrade-win-${release}-${arch}`),
      join(parent, installerFolder(targetOf(arch)))
    )
  }
}

// ---- test 阶段 ----

/** 事件日志的每一行是一个 JSON 对象；最后一行可能只写了一半，解析不了的行跳过。 */
function readEvents(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        const event = JSON.parse(line)
        return event && typeof event === 'object' ? [event] : []
      } catch {
        return []
      }
    })
}

const describe = (events) =>
  events.map((event) => `${event.type}${event.version ? `(${event.version})` : ''}`).join(' → ')

async function waitForEvents(file, done, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (done(readEvents(file))) break
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000))
  }
  return readEvents(file)
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000))
  }
  return predicate()
}

/** Windows 上安装与查询交给 PowerShell 脚本（静默安装要用 Start-Process -Wait 等整个安装过程结束）。 */
function windows(action, installer, target) {
  const result = spawnSync(
    'pwsh',
    [
      '-NoProfile',
      '-File',
      join(REPO, 'test', 'fixtures', 'upgrade-windows.ps1'),
      '-Action',
      action,
      '-Installer',
      installer || '',
      '-Target',
      target
    ],
    { encoding: 'utf8' }
  )
  if (result.status !== 0) {
    fail(`PowerShell 脚本（${action}）失败：${result.stderr || result.status}`)
  }
  return JSON.parse(result.stdout.trim().split('\n').at(-1))
}

/**
 * 同步删除，Windows 上刚结束的进程释放文件句柄有延迟（EBUSY / EPERM）：稍等重试。
 * Atomics.wait 是 Node 里唯一的同步 sleep：升级测试的脚本是同步流程，用不了 await。
 */
function rmSyncRetry(path, options) {
  const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  let cause
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(path, options)
      return
    } catch (error) {
      cause = error
      if (!['EBUSY', 'EPERM'].includes(error.code)) throw error
      wait(500)
    }
  }
  throw cause
}

/** 装一份旧版：Windows 静默安装到临时目录，Linux 把 AppImage 拷到可写的临时目录。返回主程序路径。 */
function installOld() {
  const source = join(
    WORK,
    'old',
    installerFolder(targetOf(ARCH)),
    installerName(PLATFORM, ARCH, OLD_VERSION)
  )
  if (!existsSync(source)) fail(`没有找到旧版的安装包：${source}`)
  const installDir = join(WORK, 'install')
  rmSyncRetry(installDir, { recursive: true, force: true })
  if (PLATFORM === 'win') return { exe: windows('install', source, installDir).exe, installDir }
  mkdirSync(installDir, { recursive: true })
  const target = join(installDir, basename(source))
  copyFileSync(source, target)
  chmodSync(target, 0o755)
  return { exe: target, installDir }
}

/**
 * electron-updater 会把下载好的更新缓存在用户目录下，命中缓存时不再下载。
 * 这个测试要看的正是“从本地服务下载并校验”，所以每次启动前清掉示例应用自己的那份缓存。
 */
function clearUpdaterCache() {
  const base =
    PLATFORM === 'win'
      ? process.env.LOCALAPPDATA
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  rmSync(join(base, `${NAME}-updater`), { recursive: true, force: true })
}

/** 启动一个旧版：指向本地服务，自动检查、下载并安装更新；事件写进 file。返回主进程的 pid。 */
function launch(exe, file) {
  clearUpdaterCache()
  const output = openSync(`${file}.stdout.log`, 'w')
  const child = spawn(exe, PLATFORM === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [], {
    cwd: dirname(exe),
    env: { ...process.env, ERK_EXAMPLE_EU_FEED: BASE_URL, ERK_EXAMPLE_EVENT_LOG: file },
    // Linux 上让应用自成进程组：收尾时整组结束，包括 AppImage 运行时拉起的子进程。
    detached: PLATFORM === 'linux',
    stdio: ['ignore', output, output]
  })
  child.on('error', (error) => console.error(`启动应用失败：${error.message}`))
  closeSync(output)
  launched.add(child.pid)
  return child.pid
}

// 启动过的进程：收尾时结束。重启后的新进程由 electron-updater 拉起，拿不到句柄，
// 它的 pid 在事件日志的 app-start 里（应用启动时写下），一并结束。
const launched = new Set()

function stopApp(installDir) {
  const pids = new Set(launched)
  const logs = join(WORK, 'logs')
  for (const file of existsSync(logs) ? readdirSync(logs) : []) {
    if (!file.endsWith('.log')) continue
    for (const event of readEvents(join(logs, file))) {
      if (event.type === 'app-start' && Number.isInteger(event.pid)) pids.add(event.pid)
    }
  }
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // 已经退出。
    }
  }
  if (PLATFORM === 'win') {
    // 主进程结束后，GPU、渲染等子进程随之退出；按映像名再清一遍保险。
    spawnSync('taskkill', ['/F', '/T', '/IM', 'ERK Example.exe'], { stdio: 'ignore' })
  } else {
    spawnSync('pkill', ['-f', `${installDir}/`], { stdio: 'ignore' })
  }
}

/** 与 erk collect 相同的汇总与校验：Windows 的两个架构在这里合并成一份 latest.yml。 */
async function mergeRelease() {
  process.env.ERK_KIT_CONFIG = TRIAL_CONFIG
  const { config } = await loadKitConfig(APP)
  const { config: builderConfig } = await loadBuilderConfig(APP)
  const pkg = readPackage(APP)
  // 版本号取实际构建的版本：package.json 里的版本号被试用配置允许覆盖，这里按覆盖后的算。
  const plan = resolvePlan({
    builderConfig,
    pkg: { ...pkg, version: NEW_VERSION },
    kitConfig: config,
    projectDir: APP
  })
  // 发布说明与文件名同源：按实际构建的版本号取（kit 的 afterPack 钩子也按它写）。
  const { body } = readReleaseNotes(NEW_VERSION, config.releaseNotes, {
    root: APP,
    repository: plan.repository
  })
  const release = join(WORK, 'release')
  rmSync(release, { recursive: true, force: true })
  const { assets } = await prepareUpdateAssets(
    join(WORK, 'new'),
    release,
    plan,
    body,
    resolveTargets(config)
  )
  console.log(`[erk] 已汇总并校验 ${assets.length} 个附件：${release}`)
  return release
}

/** 清单必须是这次要测的那一份：Windows 是两个架构合并、x64 排最前。 */
function assertManifest(release) {
  const file = join(release, channelFile())
  const data = createRequire(import.meta.url)('js-yaml').load(readFileSync(file, 'utf8'))
  console.log(`更新清单 ${channelFile()}：${data.files.map((entry) => entry.url).join('、')}`)
  const urls = data.files.map((entry) => entry.url)
  const expected =
    PLATFORM === 'win'
      ? ['x64', 'arm64'].map((arch) => installerName('win', arch, NEW_VERSION))
      : [installerName('linux', ARCH, NEW_VERSION)]
  if (data.version !== NEW_VERSION || JSON.stringify(urls) !== JSON.stringify(expected)) {
    fail(`更新清单的内容与预期不一致：${file}`)
  }
}

function startServer(root, port = PORT) {
  const requests = []
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    const entry = { method: request.method, path: pathname, status: null, bytes: 0 }
    requests.push(entry)
    const file = resolve(join(root, pathname))
    const send = (status, headers = {}) => {
      entry.status = status
      console.log(`[server] ${request.method} ${pathname} -> ${status}`)
      response.writeHead(status, headers)
      if (status !== 200) response.end()
    }
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      send(404)
      return
    }
    send(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': statSync(file).size })
    createReadStream(file)
      .on('data', (chunk) => {
        entry.bytes += chunk.length
      })
      .pipe(response)
  })
  return new Promise((resolvePromise) =>
    server.listen(port, '127.0.0.1', () => resolvePromise({ server, requests }))
  )
}

/** 把文件中间的一个字节加 1（模 256）：只改这一个字节，且原值加 1 后一定不同。 */
function flipOneByte(file) {
  const before = sha256(file)
  const fd = openSync(file, 'r+')
  try {
    const offset = Math.floor(fstatSync(fd).size / 2)
    const byte = Buffer.alloc(1)
    readSync(fd, byte, 0, 1, offset)
    writeSync(fd, Buffer.from([(byte[0] + 1) % 256]), 0, 1, offset)
  } finally {
    closeSync(fd)
  }
  const after = sha256(file)
  if (before === after) fail(`安装包没有被改动：${file}`)
  console.log(`安装包已改坏一个字节：sha256 ${before} → ${after}`)
}

function printRequests(requests) {
  console.log('--- 本地服务收到的请求 ---')
  for (const { method, path, status, bytes } of requests) {
    console.log(`${method} ${path} -> ${status}${bytes ? `（${bytes} 字节）` : ''}`)
  }
}

function tail(file) {
  if (!existsSync(file)) return
  console.log(`--- ${basename(file)}（最后 20 行）---`)
  console.log(readFileSync(file, 'utf8').trimEnd().split('\n').slice(-20).join('\n'))
}

/** 失败时把能说明“卡在哪一步”的材料都打出来，再以非零退出。 */
function reject(message, { logFile, requests, extraFiles = [] }) {
  if (logFile) tail(logFile)
  for (const file of extraFiles) tail(file)
  if (requests) printRequests(requests)
  fail(message)
}

const downloaded = (requests, name) =>
  requests.some(
    (entry) => entry.method === 'GET' && entry.path === `/${name}` && entry.status === 200
  )

async function negativeCase({ exe, installer, requests }) {
  console.log('== 反例：改坏一个字节的安装包必须被拒绝，应用仍是旧版 ==')
  const logFile = join(WORK, 'logs', 'negative.log')
  rmSync(logFile, { force: true })
  flipOneByte(installer)
  const pid = launch(exe, logFile)
  console.log(`旧版已启动（pid ${pid}），等待 electron-updater 发现更新并拒绝被改坏的安装包…`)
  const events = await waitForEvents(
    logFile,
    (list) => list.some((event) => event.type === 'eu-error'),
    5 * 60 * 1000
  )
  console.log(`事件：${describe(events)}`)
  const errors = events.filter((event) => event.type === 'eu-error')
  const problems = []
  if (
    !events.some((event) => event.type === 'eu-update-available' && event.version === NEW_VERSION)
  ) {
    problems.push('没有发现新版本')
  }
  if (!errors.some((event) => /checksum mismatch/i.test(event.message || ''))) {
    problems.push('没有出现校验和不符的错误')
  }
  if (events.some((event) => event.type === 'eu-update-downloaded')) {
    problems.push('被改坏的安装包走到了“下载完成”')
  }
  if (events.some((event) => event.type === 'app-start' && event.version !== OLD_VERSION)) {
    problems.push('应用变成了别的版本')
  }
  if (!downloaded(requests, basename(installer))) problems.push('本地服务没有收到安装包的下载请求')
  if (problems.length) {
    reject(`篡改反例失败：${problems.join('；')}`, { logFile, requests })
  }
  for (const { message } of errors) console.log(`electron-updater 的报错：${message}`)
}

/** 已安装的应用：Windows 读主程序的文件版本；Linux 看安装目录里是哪个版本的 AppImage。 */
function installedState(installDir) {
  if (PLATFORM === 'win') return windows('query', null, installDir)
  const files = existsSync(installDir)
    ? readdirSync(installDir).filter((file) => file.endsWith('.AppImage'))
    : []
  return {
    productVersion: files.map((file) => (/\d+\.\d+\.\d+/.exec(file) || [])[0]).join(','),
    files
  }
}

/**
 * “升级完成”有两条依据，以先出现的为准：重启后的新进程自己写了 app-start（带 pid 与架构）；
 * 或者旧进程已退出、安装目录里是新版本（环境变量没有传给新进程时用这条）。
 * 两条都要等到有应用在运行才算完：安装程序替换文件时，安装目录会短暂没有主程序，装完新进程才起来。
 */
async function positiveCase({ exe, installer, installDir, requests }) {
  console.log('== 正例：旧版升级到新版并重启 ==')
  const logFile = join(WORK, 'logs', 'positive.log')
  rmSync(logFile, { force: true })
  const pid = launch(exe, logFile)
  console.log(`旧版已启动（pid ${pid}），等待发现 → 下载 → 校验 → 安装 → 重启…`)
  const isStart = (event) => event.type === 'app-start'
  const hasNewStart = (list) =>
    list.some((event) => isStart(event) && event.version === NEW_VERSION)
  const isInstalledNew = () =>
    String(installedState(installDir).productVersion).startsWith(NEW_VERSION)
  await waitForEvents(
    logFile,
    (list) => hasNewStart(list) || (!alive(pid) && isInstalledNew()),
    6 * 60 * 1000
  )
  const running = await waitFor(
    () => hasNewStart(readEvents(logFile)) || installedState(installDir).running === true,
    2 * 60 * 1000
  )
  // 重启后的新进程还会再检查一次更新：版本相同，应当报告“没有可用更新”。
  const events = await waitForEvents(
    logFile,
    (list) => list.some((event) => event.type === 'eu-update-not-available'),
    30 * 1000
  )
  console.log(`事件：${describe(events)}`)
  const problems = []
  if (
    !events.some((event) => event.type === 'eu-update-downloaded' && event.version === NEW_VERSION)
  ) {
    problems.push('没有走到“下载完成”')
  }
  if (!running) problems.push('升级后没有应用在运行')
  // 进程架构以新进程写的 app-start 为准：pid 不同、架构与本 runner 一致。
  const fresh = events.filter((event) => isStart(event) && event.version === NEW_VERSION)
  if (fresh.some((event) => event.pid === pid)) problems.push('“新版本”是原来的进程')
  const arches = [...new Set(fresh.map((event) => event.arch))]
  if (arches.length > 1 || (arches.length === 1 && arches[0] !== ARCH)) {
    problems.push(`重启后的进程架构是 ${arches.join('、')}，应为 ${ARCH}`)
  }
  if (!(await waitFor(() => !alive(pid), 60 * 1000))) problems.push('旧进程没有退出')
  // 下载到的必须是本架构的安装包，而且要完整；Windows 上不能是合并清单里另一个架构的那一个。
  // electron-updater 可能先发一个探测断点续传的请求再整包下载，所以看的是“有没有一次完整提供”。
  const size = statSync(installer).size
  const complete = requests.some(
    (entry) =>
      entry.method === 'GET' &&
      entry.path === `/${basename(installer)}` &&
      entry.status === 200 &&
      entry.bytes === size
  )
  if (!complete) problems.push('本地服务没有完整提供本架构的安装包')
  if (
    OTHER_WINDOWS_ARCH &&
    downloaded(requests, installerName('win', OTHER_WINDOWS_ARCH, NEW_VERSION))
  ) {
    problems.push(`下载了另一个架构（${OTHER_WINDOWS_ARCH}）的安装包`)
  }
  const state = installedState(installDir)
  console.log(`安装目录的状态：${JSON.stringify(state)}`)
  if (!String(state.productVersion).startsWith(NEW_VERSION)) problems.push('安装目录里不是新版本')
  if (!fresh.length) {
    console.log(
      '提醒：重启后的进程没有写事件日志（环境变量没有传过去），版本以安装目录和下载记录为准'
    )
  }
  if (
    !events.some(
      (event) => event.type === 'eu-update-not-available' && event.version === NEW_VERSION
    )
  ) {
    console.log('提醒：重启后的进程没有报告“没有可用更新”（不影响升级结论）')
  }
  if (problems.length) {
    reject(`升级正例失败：${problems.join('；')}`, {
      logFile,
      requests,
      extraFiles: [`${logFile}.stdout.log`]
    })
  }
}

async function linuxRuntime() {
  if (PLATFORM !== 'linux') return
  if (process.env.ERK_UPGRADE_LIBS_READY !== '1') {
    // Electron 运行需要的系统库与虚拟显示：与安装包冒烟用的是同一份清单。
    const { installLinuxPackages } = await import(
      new URL('../../examples/plain/scripts/smoke.mjs', import.meta.url).href
    )
    installLinuxPackages()
  }
  if (!process.env.DISPLAY) {
    // runner 没有显示服务器：在 xvfb 里再跑一遍自己，由那一次启动应用。
    const wrapped = spawnSync(
      'xvfb-run',
      ['-a', process.execPath, fileURLToPath(import.meta.url), 'test'],
      {
        stdio: 'inherit',
        env: { ...process.env, ERK_UPGRADE_LIBS_READY: '1' }
      }
    )
    process.exit(wrapped.status ?? 1)
  }
}

async function test() {
  if (process.platform !== HOST_PLATFORM[PLATFORM]) {
    fail(`这个阶段要在 ${HOST_PLATFORM[PLATFORM]} 上运行，当前是 ${process.platform}`)
  }
  await linuxRuntime()
  placeWindowsArtifacts()
  writeTrialConfig()
  mkdirSync(join(WORK, 'logs'), { recursive: true })
  const release = await mergeRelease()
  assertManifest(release)
  const installer = join(release, installerName(PLATFORM, ARCH, NEW_VERSION))
  const { exe, installDir } = installOld()
  console.log(`已安装的旧版：${exe}`)
  const { server, requests } = await startServer(release)
  try {
    await negativeCase({ exe, installer, requests })
    stopApp(installDir)
    // 换回完好的安装包：从构建目录重新拷一份到本地服务的目录。
    copyFileSync(join(WORK, 'new', installerFolder(targetOf(ARCH)), basename(installer)), installer)
    console.log('已换回完好的安装包')
    await positiveCase({ exe, installer, installDir, requests })
    // 停发架构的过渡演练（只在 Windows arm64 上跑）：会把上面的服务器换成本地的“停发发布”。
    await droppedArchCase({ server, exe, installDir })
  } finally {
    stopApp(installDir)
    server.close()
    printRequests(requests)
  }
  console.log(`Windows / Linux 真实升级测试全部通过（${PLATFORM}-${ARCH}）`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${PLATFORM}-${ARCH} 真实升级通过\n\n- 反例：改坏一个字节的安装包被 electron-updater 拒绝\n- 正例：1.0.0 → 1.0.1，重启后的进程架构为 ${ARCH}\n`
    )
  }
}

function writeTrialConfig() {
  mkdirSync(WORK, { recursive: true })
  writeFileSync(
    TRIAL_CONFIG,
    `${JSON.stringify({ targets: TARGETS, artifacts: { allowVersionOverride: true } }, null, 2)}\n`
  )
}

async function buildReleases(releases) {
  if (releases.includes('old')) rmSync(WORK, { recursive: true, force: true })
  if (!existsSync(TRIAL_CONFIG)) {
    writeTrialConfig()
    await runAppScript('scripts/build.mjs')
  }
  // 等两个打包进程都退出再报告失败，保留失败前的完整日志。
  const results = await Promise.allSettled(releases.map(build))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

const phase = process.argv[2]
if (!PLATFORM || !HOST_PLATFORM[PLATFORM] || !['x64', 'arm64'].includes(ARCH)) {
  fail('请用 ERK_TARGET_PLATFORM=win|linux 与 ERK_TARGET_ARCH=x64|arm64 指定要测试的目标')
}
process.env.ERK_CACHE_DIR ||= join(process.env.RUNNER_TEMP || '/tmp', 'erk-cache')

try {
  if (phase === 'test') await test()
  else if (phase === 'build-old') await buildReleases(['old'])
  else if (phase === 'build-new') await buildReleases(['new'])
  else if (phase === 'build-pair' && PLATFORM === 'linux') await buildReleases(['old', 'new'])
  else
    fail('用法：upgrade-electron-updater.mjs build-old | build-new | build-pair（仅 Linux） | test')
} catch (error) {
  fail(error.stack || error.message)
}

/**
 * 停发架构的过渡（只在 Windows arm64 上跑）：这次发布只发 x64、arm64 停发时，带进来的清单里
 * 保留 arm64 的条目。ARM 设备挑到自己的条目（版本与已安装相同），不会被回退装成 x64。
 * 反证：清单里没有过渡条目时，electron-updater 按 files[0] 回退，会去下载 x64 的安装包——
 * 这正是带进清单条目要挡住的事。
 */
async function droppedArchCase({ server, exe, installDir }) {
  if (PLATFORM !== 'win' || ARCH !== 'arm64') return
  console.log('== 停发架构的过渡：arm64 停发后，ARM 设备不被推 x64 的安装包 ==')
  server.close()
  await new Promise((resolvePromise) => server.close(resolvePromise))
  const carried = join(WORK, 'dropped-release')
  rmSync(carried, { recursive: true, force: true })
  mkdirSync(carried, { recursive: true })
  // 这次的 x64 安装包 + 上一版 arm64 的安装包，按 kit 的合并方式合成一份清单（x64 在前）。
  const newX64 = installerName('win', 'x64', NEW_VERSION)
  const oldArm64 = installerName('win', 'arm64', OLD_VERSION)
  copyFileSync(join(WORK, 'release', newX64), join(carried, newX64))
  copyFileSync(
    join(WORK, 'old', installerFolder(targetOf(ARCH)), oldArm64),
    join(carried, oldArm64)
  )
  const requireYaml = createRequire(import.meta.url)('js-yaml')
  const newManifest = requireYaml.load(readFileSync(join(WORK, 'release', 'latest.yml'), 'utf8'))
  const oldManifest = requireYaml.load(
    readFileSync(join(WORK, 'old', installerFolder(targetOf(ARCH)), 'latest.yml'), 'utf8')
  )
  const oldEntry = oldManifest.files.find((entry) => /arm64/.test(entry.url))
  if (!oldEntry) fail('旧版 arm64 的更新清单里没有自己的条目')
  const merged = {
    version: NEW_VERSION,
    path: newManifest.path,
    releaseNotes: newManifest.releaseNotes,
    files: [newManifest.files.find((entry) => /x64/.test(entry.url)), oldEntry]
  }
  writeFileSync(join(carried, 'latest.yml'), requireYaml.dump(merged, { lineWidth: -1 }))
  const assertNoInstallerFetch = (label) => {
    const bad = requests2
      .filter((entry) => entry.method === 'GET' && /\.exe$/.test(entry.path))
      .map((entry) => entry.path)
    if (bad.length) fail(`${label}：本地服务被下载了安装包（${bad.join('、')}）`)
  }
  // 正例（有过渡条目）：启动 ARM 旧版，它挑到自己的条目（1.0.0 = 已安装版本），不提供更新、不下载任何安装包。
  // 服务必须起在应用更新源指向的同一个端口（8787）：换端口应用根本连不上；requests 要从这个服务拿。
  const { server: server2, requests: requests2 } = await startServer(carried, PORT)
  try {
    stopApp(installDir)
    clearUpdaterCache()
    rmSync(join(WORK, 'logs', 'dropped.log'), { force: true })
    launch(exe, join(WORK, 'logs', 'dropped.log'))
    const events = await waitForEvents(
      join(WORK, 'logs', 'dropped.log'),
      (list) => list.some((event) => event.type === 'eu-update-not-available'),
      90 * 1000
    )
    console.log(`事件：${describe(events)}`)
    if (!events.some((event) => event.type === 'eu-update-not-available')) {
      reject('停发架构过渡正例失败：没有等到“没有可用更新”', {
        logFile: join(WORK, 'logs', 'dropped.log'),
        requests: requests2
      })
    }
    assertNoInstallerFetch('停发架构过渡正例')
    // 反证（没有过渡条目）：清单里只有 x64 的条目，electron-updater 会按 files[0] 回退去下载 x64。
    console.log('== 反证：没有过渡条目时，ARM 设备会被回退装成 x64 ==')
    const x64Only = {
      version: NEW_VERSION,
      path: merged.path,
      releaseNotes: merged.releaseNotes,
      files: [merged.files[0]]
    }
    writeFileSync(join(carried, 'latest.yml'), requireYaml.dump(x64Only, { lineWidth: -1 }))
    clearUpdaterCache()
    rmSync(join(WORK, 'logs', 'dropped-control.log'), { force: true })
    stopApp(installDir)
    // 正例的升级把安装目录变成了 1.0.1；反证要看的是“上一版设备被推 x64”，先装回旧版 1.0.0。
    installOld()
    launch(exe, join(WORK, 'logs', 'dropped-control.log'))
    const controlEvents = await waitForEvents(
      join(WORK, 'logs', 'dropped-control.log'),
      (list) =>
        requests2.some(
          (entry) => entry.method === 'GET' && entry.path === `/${newX64}` && entry.bytes > 0
        ),
      120 * 1000
    )
    console.log(`事件：${describe(controlEvents)}`)
    if (
      !requests2.some(
        (entry) => entry.method === 'GET' && entry.path === `/${newX64}` && entry.bytes > 0
      )
    ) {
      reject('停发架构过渡反证失败：没有过渡条目时 ARM 设备没有被推 x64 的安装包（与预期不符）', {
        logFile: join(WORK, 'logs', 'dropped-control.log'),
        requests: requests2
      })
    }
    console.log('反证确认：没有过渡条目时 ARM 设备会去下载 x64 的安装包（过渡正是挡住这件事）')
  } finally {
    stopApp(installDir)
    server2.close()
    printRequests(requests2)
  }
}
