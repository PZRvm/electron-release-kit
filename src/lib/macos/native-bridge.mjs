import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { kitRoot } from '../shared/kit.mjs'
import { ARCHS, sparklePin } from './sparkle-pin.mjs'

export const BRIDGE_SOURCE = join(kitRoot, 'native', 'sparkle', 'bridge.m')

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
