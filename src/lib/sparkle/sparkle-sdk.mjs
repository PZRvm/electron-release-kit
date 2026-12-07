// Sparkle SDK 与 Electron headers 的下载、SHA-256 校验和原生桥编译。
// 只使用 Node 内置模块，版本门禁阶段也能安全加载。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const kitRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
export const kitPkg = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
)
export const kitVersion = kitPkg.version
export const sparklePin = JSON.parse(
  readFileSync(new URL('../../../sdk/sparkle.json', import.meta.url), 'utf8')
)
export const BRIDGE_SOURCE = join(kitRoot, 'native', 'sparkle', 'bridge.m')
export const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const ARCHS = ['arm64', 'x64']

export function cacheDir(projectDir = process.cwd()) {
  const override = process.env.ERK_CACHE_DIR
  return override
    ? resolve(override)
    : join(projectDir, 'node_modules', '.cache', 'electron-release-kit')
}

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** 文件的 SHA-256，流式读取：安装包可能有几百 MB，不整个读进内存。 */
export async function hashFile(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm)
  // 默认的 64 KB 一块太碎：读 98 MB 要一千五百多次小块读取与更新。改成 1 MB 后实测 SHA-256 与 SHA-512 各快约一成。
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk)
  return hash.digest(encoding)
}

// 同步等待：下载是同步 API，重试之间的退避不能靠事件循环。
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const DEFAULT_BUDGET_MS = 12 * 60 * 1000
const MAX_ATTEMPTS = 8

/**
 * 把一次失败的 curl 归类：
 *   complete           服务器回 416：本地已有的部分就是完整文件
 *   resume-unsupported 服务器不支持 Range，带续传参数的请求被拒：丢掉已下载部分，从头再来
 *   retry              网络抖动、超时、限流、5xx：保留已下载部分，从断点重试
 *   fatal              其它 4xx、证书问题等：重试也没有用
 */
export function classifyDownloadFailure({ status, httpCode, stderr }) {
  const text = String(stderr || '')
  if (httpCode === '416') return 'complete'
  if (status === 33 || /support byte ranges|Cannot resume/i.test(text)) {
    return 'resume-unsupported'
  }
  if (['408', '429'].includes(httpCode) || /^5\d\d$/.test(httpCode || '')) return 'retry'
  if (/^4\d\d$/.test(httpCode || '')) return 'fatal'
  // curl 的退出码：6 解析主机、7 连接失败、28 超时、35 TLS 握手、52 空响应、56 连接中断。
  // 18 是传输中断（已下载的部分可以保留）；0 是 curl 被信号终止。
  if ([0, 6, 7, 18, 28, 35, 52, 56].includes(status)) return 'retry'
  return 'fatal'
}

/**
 * 下载到 file，校验 SHA-256 后才原子改名。给 sha256 时校验，不给时只下载。
 * 失败不丢进度：保留已下载的部分，下一次从断点继续（HTTP Range）；服务器不支持续传时才从头再来。
 * 按错误类型决定是否重试，重试次数与总时长（budgetMs）都有上限。
 */
export function download(
  url,
  file,
  {
    sha256: expected,
    log = console.log,
    budgetMs = DEFAULT_BUDGET_MS,
    // 重试前的等待；测试里换成不等待。
    delay = (attempt) => Math.min(2000 * 2 ** (attempt - 2), 15000),
    spawn = spawnSync
  } = {}
) {
  mkdirSync(dirname(file), { recursive: true })
  // 临时文件名带随机后缀：共用缓存目录的多个构建各下各的，谁也不会覆盖别人下了一半的内容。
  const pending = `${file}.${randomBytes(6).toString('hex')}.download`
  const started = Date.now()
  let resumable = true
  try {
    for (let attempt = 1; ; attempt++) {
      const remaining = budgetMs - (Date.now() - started)
      if (remaining <= 0) {
        throw new Error(`下载超过总时长预算（${Math.round(budgetMs / 1000)} 秒）：${url}`)
      }
      if (attempt > 1) sleep(delay(attempt))
      const args = [
        '-fLsS',
        '--connect-timeout',
        '20',
        '--speed-limit',
        '1024',
        '--speed-time',
        '30',
        '--max-time',
        String(Math.max(1, Math.ceil(remaining / 1000))),
        '--write-out',
        '%{http_code}',
        '-o',
        pending,
        url
      ]
      const resume = resumable && existsSync(pending) && statSync(pending).size > 0
      if (resume) args.push('--continue-at', '-')
      const result = spawn('curl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      if (result.status === 0) break
      const kind = classifyDownloadFailure({
        status: result.status,
        httpCode: result.stdout?.trim(),
        stderr: result.stderr
      })
      if (kind === 'complete') break
      if (kind === 'resume-unsupported') {
        if (!resumable) throw new Error(`下载失败，且无法续传：${result.stderr}`)
        log(`[sparkle] 服务器不支持断点续传，从头下载：${basename(file)}`)
        resumable = false
        rmSync(pending, { force: true })
        continue
      }
      if (kind === 'fatal' || attempt >= MAX_ATTEMPTS) {
        throw new Error(
          `下载失败（curl 退出码 ${result.status}，HTTP ${result.stdout?.trim() || '-'}）：${result.stderr?.trim() || result.error?.message || url}`
        )
      }
      const done = existsSync(pending) ? statSync(pending).size : 0
      log(
        `[sparkle] 第 ${attempt} 次下载中断（curl 退出码 ${result.status}，HTTP ${result.stdout?.trim() || '-'}），已下载 ${(done / 1048576).toFixed(1)} MB，从断点重试：${basename(file)}`
      )
    }
    if (expected && sha256(pending) !== expected) {
      throw new Error(`SHA-256 不匹配，已删除下载内容：${basename(file)}`)
    }
    renameSync(pending, file)
  } finally {
    rmSync(pending, { force: true })
  }
}

// 缓存命中也重新校验 SHA-256：缓存被写坏或篡改时重新下载，下载结果不符则拒绝。
function obtain(file, source, log) {
  if (existsSync(file) && sha256(file) === source.sha256) return
  log(`[sparkle] 下载并校验：${source.url}`)
  download(source.url, file, { sha256: source.sha256, log })
}

// 解包目录的完成标记。目录名只由版本决定，内容只取决于校验过 SHA-256 的压缩包：解好之后不再删除。
const EXTRACTED = '.erk-extracted'

/**
 * 把压缩包解到 dir。共用缓存目录的构建可能同时解同一个包：各自解到独占的临时目录，
 * 解完再原子改名；带完成标记的目录直接复用，不会在别的构建使用它时被删掉。
 * 旧版本 kit 留下的无标记半成品要先换成新解的：递归删除会在共享路径上长时间逐个解开条目，
 * 可能误删其它进程刚发布完的目录，或因目录中途被替换而抛 ENOTEMPTY。
 * 所以先把半成品原子挪到独占名字（rename 失败即被其它进程挪走），发布自己的目录之后才删它。
 */
function extract(archive, dir, flags, log = console.log) {
  if (existsSync(join(dir, EXTRACTED))) return
  mkdirSync(dirname(dir), { recursive: true })
  const pending = join(dirname(dir), `.${basename(dir)}.${randomBytes(6).toString('hex')}.extract`)
  const stale = join(dirname(dir), `.${basename(dir)}.${randomBytes(6).toString('hex')}.stale`)
  let stolen = false
  const publish = () => {
    try {
      renameSync(pending, dir)
      return true
    } catch (error) {
      // 目录已被占用才走下面的分支，其它错误（如权限）照常抛出。
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error
      return false
    }
  }
  try {
    mkdirSync(pending)
    execFileSync('tar', [...flags, archive, '-C', pending], { stdio: 'inherit' })
    writeFileSync(join(pending, EXTRACTED), '')
    if (publish()) return
    // 目录已经存在：带完成标记说明是另一个构建刚解好的，直接用它。
    if (existsSync(join(dir, EXTRACTED))) return
    // 无标记的目录是旧版本 kit 留下的半成品。rmSync 在共享路径上逐个删除条目，
    // 会误删其它进程刚发布完的目录（协调式复现见交接报告），还会因目录中途被替换抛 ENOTEMPTY。
    // 先原子挪到独占名字：rename 失败（ENOENT）说明已被其它进程挪走，直接尝试发布。
    try {
      renameSync(dir, stale)
      stolen = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (!publish() && !existsSync(join(dir, EXTRACTED))) {
      throw new Error(`缓存目录被其它进程占用，无法完成解包：${dir}`)
    }
  } finally {
    rmSync(pending, { recursive: true, force: true })
    // 挪走的半成品在发布成功之后才删：删的始终是独占名字下的目录。
    // 删不掉也不影响使用：新目录已经就位，留下的只是一个独占名字的旧目录。提醒一句，不让构建因为清理失败而中断。
    if (stolen) {
      try {
        rmSync(stale, { recursive: true, force: true })
      } catch (error) {
        log(`[sparkle] 旧版本留下的缓存目录已挪走但删不掉，可以手动删除：${stale}（${error.code}）`)
      }
    }
  }
}

/** 下载并解压官方 Sparkle SDK，返回含 Sparkle.framework 与 bin/sign_update 的目录。 */
export function prepareSparkleSdk({ projectDir = process.cwd(), log = console.log } = {}) {
  if (process.platform !== 'darwin') throw new Error('Sparkle SDK 只能在 macOS 上准备')
  const root = join(cacheDir(projectDir), 'sparkle-sdk')
  const archive = join(root, `sparkle-${sparklePin.sparkle.version}.tar.xz`)
  obtain(archive, sparklePin.sparkle, log)
  const sdkRoot = join(root, sparklePin.sparkle.version)
  extract(archive, sdkRoot, ['-xf'], log)
  return sdkRoot
}

/** 下载并解压 Electron headers，返回可作为 -I 的 include 目录。 */
export function prepareElectronHeaders(
  headers,
  { projectDir = process.cwd(), log = console.log } = {}
) {
  const root = join(cacheDir(projectDir), 'electron-headers')
  const archive = join(root, `node-v${headers.version}-headers.tar.gz`)
  obtain(archive, headers, log)
  const dir = join(root, `v${headers.version}`)
  extract(archive, dir, ['-xzf'], log)
  return join(dir, 'node_headers', 'include', 'node')
}

export function readInstalledElectron(projectDir) {
  const file = join(projectDir, 'node_modules', 'electron', 'package.json')
  if (!existsSync(file)) throw new Error('未找到 node_modules/electron/package.json，请先安装依赖')
  return JSON.parse(readFileSync(file, 'utf8')).version
}

/**
 * headers 的三种配置：
 *   不填或 "kit"               用 kit 钉死的 headers，与消费方的 Electron 版本解耦
 *   { sha256 }                 版本自动取 node_modules/electron，SHA-256 必填
 *   { version, sha256, url? }  消费方自己钉死版本与 SHA-256
 * 任何模式都不允许没有 SHA-256 就下载。
 */
export function resolveElectronHeaders(option, projectDir = process.cwd()) {
  const kit = sparklePin.electronHeaders
  if (option === undefined || option === null || option === 'kit') {
    return { version: kit.version, url: kit.url, sha256: kit.sha256, source: 'kit' }
  }
  if (typeof option !== 'object' || Array.isArray(option)) {
    throw new Error('sparkle.headers 配置无效：应为 "kit" 或 { version?, sha256, url? }')
  }
  const { version, url, sha256 } = option
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('sparkle.headers.sha256 必填：没有 SHA-256 就不会下载 headers')
  }
  const resolved = version || readInstalledElectron(projectDir)
  if (typeof resolved !== 'string' || !STABLE_VERSION.test(resolved)) {
    throw new Error(`Electron headers 版本号无效：${resolved}`)
  }
  return {
    version: resolved,
    url: url || electronHeadersUrl(resolved),
    sha256,
    source: 'project'
  }
}

/** Electron 官方 headers 的下载地址。 */
export function electronHeadersUrl(version) {
  return `https://artifacts.electronjs.org/headers/dist/v${version}/node-v${version}-headers.tar.gz`
}

/** 用 clang 把 native/sparkle/bridge.m 编译成桥。extraRpath 只供独立的加载冒烟使用。 */
export function buildBridge({
  arch,
  sdkRoot,
  includeDir,
  output,
  deploymentTarget = sparklePin.deploymentTarget,
  headersVersion,
  source = BRIDGE_SOURCE,
  extraRpath
}) {
  if (process.platform !== 'darwin') throw new Error('Sparkle 原生桥只能在 macOS 上编译')
  if (!ARCHS.includes(arch)) throw new Error('Sparkle 原生桥只支持 arm64 / x64')
  mkdirSync(dirname(output), { recursive: true })
  const rpaths = ['-Wl,-rpath,@executable_path/../Frameworks']
  if (extraRpath) rpaths.push(`-Wl,-rpath,${extraRpath}`)
  execFileSync(
    'clang',
    [
      '-fobjc-arc',
      '-fblocks',
      '-Wall',
      '-O2',
      `-mmacosx-version-min=${deploymentTarget}`,
      '-arch',
      arch === 'x64' ? 'x86_64' : arch,
      '-shared',
      '-undefined',
      'dynamic_lookup',
      `-DNAPI_VERSION=${sparklePin.napiVersion}`,
      `-DERK_BUILD_HEADERS="${headersVersion}"`,
      `-DERK_BUILD_NAPI=${sparklePin.napiVersion}`,
      '-I',
      includeDir,
      '-F',
      sdkRoot,
      '-framework',
      'Cocoa',
      '-framework',
      'Sparkle',
      ...rpaths,
      source,
      '-o',
      output
    ],
    { stdio: 'inherit' }
  )
  return output
}

// Electron 的 fuse 线位于可执行文件内：哨兵之后依次是版本号、长度和各 fuse 的状态字节。
// RunAsNode 是第 0 个 fuse；'0' 表示关闭，'r' 表示移除。
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')

/** 判断 Electron 是否允许 ELECTRON_RUN_AS_NODE（Electron 12 之前没有 fuse，视为允许）。 */
export function runAsNodeEnabled(executable) {
  const binary = readFileSync(executable)
  const position = binary.indexOf(FUSE_SENTINEL)
  if (position === -1) return true
  const state = binary[position + FUSE_SENTINEL.length + 2]
  return state !== 0x30 && state !== 0x72
}

// kit 自带桥对 JavaScript 暴露的接口；自定义桥的接口由项目自己定义，不按这套检查。
export const KIT_BRIDGE_EXPORTS = ['init', 'checkForUpdates', 'canCheckForUpdates']

/**
 * 让 Electron 加载 bridge.node，证明用钉死 headers 编译出的桥能在目标的 Electron 上加载。
 * frameworkDir 仅在用裸 Electron 冒烟时需要，用来定位 Sparkle.framework。
 * requiredExports 传空数组时只验证能加载。
 */
export function loadBridgeSmoke({
  executable,
  bridge,
  frameworkDir,
  requiredExports = KIT_BRIDGE_EXPORTS,
  timeoutMs = 60000
}) {
  const kitApi = requiredExports.includes('canCheckForUpdates')
  const report = {
    electron: 'process.versions.electron',
    node: 'process.versions.node',
    arch: 'process.arch',
    ...(kitApi
      ? { buildInfo: 'bridge.buildInfo', canCheckForUpdates: 'bridge.canCheckForUpdates()' }
      : {})
  }
  const fields = Object.entries(report)
    .map(([key, expression]) => `${JSON.stringify(key)}: ${expression}`)
    .join(', ')
  const script = [
    "const { createRequire } = require('node:module')",
    `const bridge = createRequire(process.cwd() + '/')(${JSON.stringify(bridge)})`,
    `for (const name of ${JSON.stringify(requiredExports)}) {`,
    "  if (typeof bridge[name] !== 'function') throw new Error('原生桥缺少导出：' + name)",
    '}',
    `process.stdout.write('ERK_BRIDGE ' + JSON.stringify({ ${fields} }) + '\\n')`
  ].join('\n')
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  if (frameworkDir) env.DYLD_FRAMEWORK_PATH = frameworkDir
  const result = spawnSync(executable, ['-e', script], {
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024
  })
  if (result.error) throw new Error(`加载冒烟未能完成：${result.error.message}`)
  const line = result.stdout.split('\n').find((item) => item.startsWith('ERK_BRIDGE '))
  if (!line) {
    throw new Error(
      `原生桥加载失败（退出码 ${result.status}）：${(result.stderr || result.stdout).trim().slice(0, 2000)}`
    )
  }
  return JSON.parse(line.slice('ERK_BRIDGE '.length))
}
