// Sparkle SDK 与 Electron headers 的下载、SHA-256 校验和原生桥编译。
// 只使用 Node 内置模块，版本门禁阶段也能安全加载。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const kitRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
export const kitPkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
)
export const kitVersion = kitPkg.version
export const sparklePin = JSON.parse(
  readFileSync(new URL('../../sdk/sparkle.json', import.meta.url), 'utf8')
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

// 缓存命中也重新校验 SHA-256：缓存被写坏或篡改时重新下载，下载结果不符则拒绝。
function obtain(file, source, log) {
  if (existsSync(file) && sha256(file) === source.sha256) return
  log(`[sparkle] 下载并校验：${source.url}`)
  mkdirSync(dirname(file), { recursive: true })
  // 临时文件名带随机后缀：共用缓存目录的多个构建各下各的，谁也不会删掉或覆盖别人下了一半的内容。
  const pending = `${file}.${randomBytes(6).toString('hex')}.download`
  try {
    // curl 按 1s、2s、4s… 退避重试，5 次可扛住约 30 秒的网络抖动（如 runner 上短暂的 DNS 故障）。
    execFileSync(
      'curl',
      [
        '-fLsS',
        '--connect-timeout',
        '20',
        '--max-time',
        '180',
        '--speed-limit',
        '1024',
        '--speed-time',
        '30',
        '--retry',
        '5',
        '-o',
        pending,
        source.url
      ],
      { stdio: ['ignore', 'inherit', 'inherit'] }
    )
    if (sha256(pending) !== source.sha256) {
      throw new Error(`SHA-256 不匹配，已删除下载内容：${basename(file)}`)
    }
    renameSync(pending, file)
  } finally {
    rmSync(pending, { force: true })
  }
}

// 解包目录的完成标记。目录名只由版本决定，内容只取决于校验过 SHA-256 的压缩包：解好之后不再删除。
const EXTRACTED = '.erk-extracted'

/**
 * 把压缩包解到 dir。共用缓存目录的构建可能同时解同一个包：各自解到独占的临时目录，
 * 解完再原子改名；带完成标记的目录直接复用，不会在别的构建使用它时被删掉。
 */
function extract(archive, dir, flags) {
  if (existsSync(join(dir, EXTRACTED))) return
  mkdirSync(dirname(dir), { recursive: true })
  const pending = join(dirname(dir), `.${basename(dir)}.${randomBytes(6).toString('hex')}.extract`)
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
    // 目录已经存在：带完成标记说明是另一个构建刚解好的，直接用它；
    // 否则是旧版本 kit 留下的半成品，换掉它。
    if (existsSync(join(dir, EXTRACTED))) return
    rmSync(dir, { recursive: true, force: true })
    if (!publish() && !existsSync(join(dir, EXTRACTED))) {
      throw new Error(`缓存目录被其它进程占用，无法完成解包：${dir}`)
    }
  } finally {
    rmSync(pending, { recursive: true, force: true })
  }
}

/** 下载并解压官方 Sparkle SDK，返回含 Sparkle.framework 与 bin/sign_update 的目录。 */
export function prepareSparkleSdk({ projectDir = process.cwd(), log = console.log } = {}) {
  if (process.platform !== 'darwin') throw new Error('Sparkle SDK 只能在 macOS 上准备')
  const root = join(cacheDir(projectDir), 'sparkle-sdk')
  const archive = join(root, `sparkle-${sparklePin.sparkle.version}.tar.xz`)
  obtain(archive, sparklePin.sparkle, log)
  const sdkRoot = join(root, sparklePin.sparkle.version)
  extract(archive, sdkRoot, ['-xf'])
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
  extract(archive, dir, ['-xzf'])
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
