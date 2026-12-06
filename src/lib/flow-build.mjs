// erk build / mac-artifacts / artifact-list / workflow-check：构建阶段使用的命令。
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generateAppcast } from './appcast.mjs'
import { loadBuilderConfig } from './builder-config.mjs'
import { loadKitConfig } from './config.mjs'
import { manifestPath, readManifest } from './manifest.mjs'
import {
  artifactNames,
  artifactTemplates,
  installerOf,
  readPackage,
  resolvePlan,
  targetArtifacts
} from './plan.mjs'
import { readReleaseNotes } from './release-notes.mjs'
import { cacheDir, kitVersion, loadBridgeSmoke, runAsNodeEnabled } from './sparkle-sdk.mjs'

const requireFromKit = createRequire(import.meta.url)
const KIT_HOOK = realpathSync(requireFromKit.resolve('../hooks/after-pack.cjs'))
export const KIT_HOOK_SPECIFIER = 'electron-release-kit/after-pack'

async function loadContext() {
  const projectDir = process.cwd()
  const { config: kitConfig } = await loadKitConfig(projectDir)
  return { projectDir, kitConfig, pkg: readPackage(projectDir) }
}

// --config / -c 由 erk 消费，其余参数原样转给 electron-builder。
function splitArgs(args) {
  const forward = []
  let explicit
  for (let i = 0; i < args.length; i++) {
    const match = args[i].match(/^(?:--config|-c)(?:=(.*))?$/)
    if (!match) {
      forward.push(args[i])
      continue
    }
    explicit = match[1] ?? args[++i]
  }
  return { explicit, forward }
}

// electron-builder 的 target 可以写成字符串，也可以写成 { target, arch } 对象。
const targetNames = (target) =>
  target === undefined
    ? []
    : (Array.isArray(target) ? target : [target]).map((item) =>
        typeof item === 'string' ? item : item?.target
      )

function withTarget(target, required) {
  const list = target === undefined ? [] : Array.isArray(target) ? [...target] : [target]
  const names = targetNames(target)
  for (const name of required) {
    if (!names.includes(name)) list.push(name)
  }
  return list
}

// electron-builder 的平台级 releaseInfo 会整体取代顶层配置：消费方设了它时，更新日志要写进去。
const withNotes = (info, notes) => ({ ...info, releaseNotes: notes })

/**
 * 正式发布所需的配置补全：ad-hoc 签名、dmg + zip / nsis / AppImage 目标、安装包命名、更新日志与 afterPack 钩子。
 * macOS 的 zip 目标没有自己的配置段（electron-builder 的 schema 里没有顶层 zip），它的文件名取自 mac.artifactName。
 */
export function applyReleaseDefaults(config, plan, notes) {
  const mac = { ...(config.mac || {}) }
  const win = { ...(config.win || {}) }
  const nsis = { ...(config.nsis || {}) }
  const dmg = { ...(config.dmg || {}) }
  const linux = { ...(config.linux || {}) }
  const appImage = { ...(config.appImage || {}) }
  const releaseInfo = withNotes(config.releaseInfo || {}, notes)
  for (const platform of [mac, win, linux]) {
    if (platform.releaseInfo) platform.releaseInfo = withNotes(platform.releaseInfo, notes)
  }
  const templates = artifactTemplates(plan.baseName)
  // kit 只发布 DMG 本身，不发布它的 blockmap（Sparkle 读 appcast，用不到）：不算 blockmap，
  // 省掉打包里最耗时的一步（Intel runner 上约 70 秒）。DMG 文件本身不受影响。
  dmg.writeUpdateInfo = false
  // 没有证书材料时默认做 ad-hoc 签名；提供了证书则交给 electron-builder 自动发现。
  const signingMaterial = ['CSC_LINK', 'WIN_CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME'].some(
    (key) => process.env[key]
  )
  if ((mac.identity === undefined || mac.identity === null) && !signingMaterial) mac.identity = '-'
  if (mac.identity === '-' && mac.hardenedRuntime === undefined) mac.hardenedRuntime = false
  mac.target = withTarget(mac.target, ['dmg', 'zip'])
  win.target = withTarget(win.target, ['nsis'])
  // Linux 只发 AppImage：它是 electron-updater 在 Linux 上能自动更新的格式，也是唯一跨发行版的单文件。
  // 其它 Linux 目标进不了发布附件，还会一起写进更新清单，所以直接按约定覆盖，不留给后面的汇总去报错。
  const others = targetNames(linux.target).filter((name) => name !== 'AppImage')
  if (others.length) {
    console.warn(
      `[erk] Linux 只发布 AppImage，已忽略 electron-builder 配置里的其它目标：${others.join('、')}`
    )
  }
  linux.target = ['AppImage']
  // 消费方常用 ${name} 写模板，它与 kit 用具体包名写出的模板展开后完全相同，不算不一致。
  const sameNaming = (template, expected) =>
    template === expected || template.replaceAll('${name}', plan.baseName) === expected
  for (const [object, expected] of [
    [mac, templates.mac],
    [dmg, templates.mac],
    [nsis, templates.win],
    [linux, templates.linux],
    // 目标级配置的优先级高于平台级：不覆盖的话，消费方给 appImage 设的名字会盖过约定。
    [appImage, templates.linux]
  ]) {
    if (object.artifactName !== undefined && !sameNaming(object.artifactName, expected)) {
      console.warn(`[erk] artifactName 与 kit 的文件名约定不一致，已按约定覆盖：${expected}`)
    }
    object.artifactName = expected
  }
  return {
    config: {
      ...config,
      mac,
      win,
      nsis,
      dmg,
      linux,
      appImage,
      releaseInfo,
      afterPack: KIT_HOOK_SPECIFIER
    },
    chain: config.afterPack
  }
}

const overrideExpression = (base, release) =>
  [
    '{',
    `  ...${base},`,
    `  mac: ${JSON.stringify(release.mac)},`,
    `  win: ${JSON.stringify(release.win)},`,
    `  nsis: ${JSON.stringify(release.nsis)},`,
    `  dmg: ${JSON.stringify(release.dmg)},`,
    `  linux: ${JSON.stringify(release.linux)},`,
    `  appImage: ${JSON.stringify(release.appImage)},`,
    `  releaseInfo: ${JSON.stringify(release.releaseInfo)},`,
    `  afterPack: ${JSON.stringify(KIT_HOOK_SPECIFIER)}`,
    '}'
  ].join('\n')

// 消费方的 JS 配置通过 require / import 引入，保留其中的函数；
// YAML、JSON 与 package.json#build 配置直接内嵌为字面量。
// release 是补全后的 electron-builder 配置对象本身。
export function writeGeneratedConfig({ dir, loaded, release }) {
  const esm = loaded.format === 'js' && loaded.file.endsWith('.mjs')
  const file = join(dir, `electron-builder.release.config.${esm ? 'mjs' : 'cjs'}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (esm) {
    const imported = `consumerConfig`
    writeFileSync(
      file,
      `import ${imported} from ${JSON.stringify(pathToFileURL(loaded.file).href)}\n` +
        `export default ${overrideExpression(imported, release)}\n`
    )
  } else {
    const base =
      loaded.format === 'js'
        ? `require(${JSON.stringify(loaded.file)})`
        : JSON.stringify(loaded.config, null, 2)
    writeFileSync(
      file,
      `'use strict'\nconst consumerConfig = ${base}\nmodule.exports = ${overrideExpression('consumerConfig', release)}\n`
    )
  }
  return file
}

// 消费方原有的 afterPack 由 kit 的钩子代为调用，路径通过环境变量传给打包进程。
export function writeChain(dir, loaded, projectDir) {
  const original = loaded.config.afterPack
  if (!original) return null
  const esm = loaded.format === 'js' && loaded.file.endsWith('.mjs')
  const file = join(dir, `after-pack-chain.${esm ? 'mjs' : 'cjs'}`)
  if (typeof original === 'string') {
    const resolved = original.startsWith('.')
      ? resolve(projectDir, original)
      : createRequire(join(projectDir, 'package.json')).resolve(original)
    if (realpathSync(resolved) === KIT_HOOK) return null
    return resolved
  }
  if (loaded.format !== 'js')
    throw new Error('afterPack 为函数时，electron-builder 配置必须是 JS 模块')
  writeFileSync(
    file,
    esm
      ? `import consumerConfig from ${JSON.stringify(pathToFileURL(loaded.file).href)}\nexport default consumerConfig.afterPack\n`
      : `'use strict'\nconst consumerConfig = require(${JSON.stringify(loaded.file)})\nmodule.exports.default = consumerConfig.afterPack\n`
  )
  return file
}

// electron-builder 的平台参数。不给时它只打包当前系统。
const PLATFORM_FLAGS = {
  darwin: ['-m', '--mac', '--macos'],
  win32: ['-w', '--win', '--windows'],
  linux: ['-l', '--linux']
}

/** 这一次构建会打包哪些平台的安装包（Node 的平台名）。args 是转给 electron-builder 的参数。 */
export function buildPlatforms(args, host = process.platform) {
  const platforms = new Set()
  const has = (flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`))
  if (has('--mwl')) for (const platform of Object.keys(PLATFORM_FLAGS)) platforms.add(platform)
  for (const [platform, flags] of Object.entries(PLATFORM_FLAGS)) {
    if (flags.some(has)) platforms.add(platform)
  }
  return platforms.size ? [...platforms] : [host]
}

/**
 * 用生成的发布配置调用 electron-builder。
 * 只通过 --config 传配置，不传 -c. 点属性参数（Windows PowerShell 会剥掉 -c 前缀）。
 */
export async function buildCommand(args) {
  const { projectDir, kitConfig, pkg } = await loadContext()
  const { explicit, forward } = splitArgs(args)
  const loaded = await loadBuilderConfig(projectDir, explicit)
  const plan = resolvePlan({ builderConfig: loaded.config, pkg, kitConfig, projectDir })
  const { body } = readReleaseNotes(plan.version, kitConfig.releaseNotes, {
    root: projectDir,
    repository: plan.repository
  })
  // Sparkle 密钥只与 macOS 安装包有关：按要打包的平台判断，而不是按宿主系统，
  // 在 macOS 上只打 Windows / Linux 时同样不需要它。
  if (buildPlatforms(forward).includes('darwin')) {
    for (const key of ['SPARKLE_PUBLIC_ED_KEY', 'SPARKLE_PRIVATE_KEY']) {
      if (!process.env[key]) throw new Error(`正式 macOS 构建缺少 ${key}`)
    }
  }
  // Windows 的各架构共用一份 latest.yml，ARM 设备装哪个安装包由应用里的 electron-updater 决定。
  if (forward.includes('--arm64') && forward.some((arg) => /^--(win|windows)(=|$)/.test(arg))) {
    assertWindowsArm64Updater(plan, projectDir)
  }
  const release = applyReleaseDefaults(loaded.config, plan, body)
  const dir = join(cacheDir(projectDir), 'config')
  const generated = writeGeneratedConfig({ dir, loaded, release: release.config })
  const chain = writeChain(dir, loaded, projectDir)
  console.log(`[erk] 发布配置已生成：${generated}`)
  const cli = createRequire(join(projectDir, 'package.json')).resolve('electron-builder/cli.js')
  const hasPublish = forward.some((arg) => arg === '--publish' || arg.startsWith('--publish='))
  execFileSync(
    process.execPath,
    [cli, '--config', generated, ...forward, ...(hasPublish ? [] : ['--publish', 'never'])],
    {
      cwd: projectDir,
      stdio: 'inherit',
      env: chain ? { ...process.env, ERK_CHAINED_AFTER_PACK: chain } : process.env
    }
  )
}

/**
 * electron-updater 从 6.6.4 起才按设备架构在共用的 latest.yml 里选安装包；更早的版本总是取第一个，
 * ARM 设备会装成 x64。它挑的是“文件名里含当前架构的第一个”，所以 x64 必须排在最前，
 * 包名里也不能出现 arm64，否则 x64 的安装包同样会被 ARM 设备选中。
 * 应用没有安装 electron-updater 时不管：更新由应用自己负责。
 */
export function assertWindowsArm64Updater(plan, projectDir) {
  if (/arm64/i.test(plan.baseName)) {
    throw new Error(
      `包名 ${plan.baseName} 里含有 arm64：electron-updater 靠文件名里的架构名选安装包，x64 的安装包也会被 ARM 设备选中。请在 release-kit.config.json 里用 artifacts.baseName 换一个包名`
    )
  }
  let version
  try {
    const entry = createRequire(join(projectDir, 'package.json')).resolve('electron-updater')
    const marker = entry.match(/node_modules[\\/]electron-updater[\\/]/)
    if (!marker) return
    const pkg = join(
      entry.slice(0, marker.index),
      'node_modules',
      'electron-updater',
      'package.json'
    )
    version = JSON.parse(readFileSync(pkg, 'utf8')).version
  } catch {
    return
  }
  const current = String(version).split('.').map(Number)
  const minimum = [6, 6, 4]
  const firstDiff = current.findIndex((part, index) => part !== minimum[index])
  if (firstDiff !== -1 && current[firstDiff] < minimum[firstDiff]) {
    throw new Error(
      `Windows arm64 的自动更新需要 electron-updater 6.6.4 或更高版本，当前是 ${version}：更早的版本在 ARM 设备上会装成 x64 安装包`
    )
  }
}

function verifySignature(app) {
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  } catch {
    throw new Error(
      `应用签名校验失败：${app}。请确认 electron-builder 配置了 mac.identity（免费路线用 "-"）；由 PR 合并触发的工作流必须设置 CSC_FOR_PULL_REQUEST=true`
    )
  }
}

function runSmoke({ executable, bridge, mode, customBridge }) {
  if (mode === 'off') return
  if (!runAsNodeEnabled(executable)) {
    if (mode === 'required') throw new Error('应用关闭了 RunAsNode fuse，无法执行原生桥加载冒烟')
    console.warn('[erk] 应用关闭了 RunAsNode fuse，已跳过原生桥加载冒烟')
    return
  }
  // 自定义桥的接口由项目自己定义，只验证它能被应用里的 Electron 加载。
  const result = loadBridgeSmoke({
    executable,
    bridge,
    requiredExports: customBridge ? [] : undefined
  })
  console.log(
    `[erk] 原生桥加载冒烟通过：Electron ${result.electron}（Node ${result.node}，${result.arch}），${customBridge ? `自定义桥 ${customBridge}` : result.buildInfo}`
  )
}

/** generateAppcast 的目标逐项取自构建清单：被签名、被校验的就是写进应用的那份配置。 */
export function appcastTarget(plan, manifest, arch, notes) {
  return {
    baseName: manifest.baseName,
    productName: manifest.productName,
    version: manifest.version,
    arch,
    repository: manifest.repository,
    minimumSystemVersion: manifest.minimumSystemVersion,
    sparkle: manifest.sparkle,
    notes,
    projectDir: plan.projectDir
  }
}

/**
 * 读取构建清单，并给出与它一致的计划。
 * 试用构建允许应用版本与 package.json 不同，产物文件名以清单记录的实际版本为准。
 */
function loadBuiltPlan(plan, platform, arch) {
  const manifest = readManifest(plan.outDir, platform, arch)
  if (manifest.version === plan.version) return { manifest, plan }
  return {
    manifest,
    plan: {
      ...plan,
      version: manifest.version,
      artifacts: artifactNames(manifest.baseName, manifest.version)
    }
  }
}

/** macOS 构建收尾：校验签名、冒烟加载原生桥、生成 appcast、校验 DMG。 */
export async function macArtifactsCommand(arch) {
  if (process.platform !== 'darwin') throw new Error('erk mac-artifacts 只能在 macOS 上运行')
  const { projectDir, kitConfig, pkg } = await loadContext()
  const { config } = await loadBuilderConfig(projectDir)
  const plan = resolvePlan({ builderConfig: config, pkg, kitConfig, projectDir })
  const { manifest, plan: built } = loadBuiltPlan(plan, 'darwin', arch)
  const app = join(manifest.appOutDir, manifest.appName)
  verifySignature(app)
  runSmoke({
    executable: join(app, 'Contents', 'MacOS', manifest.executable),
    bridge: join(app, 'Contents', 'Resources', 'sparkle', 'bridge.node'),
    mode: kitConfig.sparkle.loadSmoke,
    customBridge: kitConfig.sparkle.bridge
  })
  const { body } = readReleaseNotes(plan.version, kitConfig.releaseNotes, {
    root: projectDir,
    repository: plan.repository
  })
  generateAppcast(plan.outDir, appcastTarget(plan, manifest, arch, body))
  // electron-builder 的通用 mac 更新清单与 blockmap 不发布，Sparkle 只读 appcast。
  rmSync(join(plan.outDir, 'latest-mac.yml'), { force: true })
  for (const file of readdirSync(plan.outDir)) {
    if (file.endsWith('.blockmap') && file.includes('-mac-')) rmSync(join(plan.outDir, file))
  }
  execFileSync('hdiutil', ['verify', join(plan.outDir, built.artifacts.mac(arch).dmg)], {
    stdio: 'inherit'
  })
  console.log(`[erk] macOS 产物校验完成：${manifest.sparkle.feedUrl}`)
}

/** 列出需要上传的构建产物，每行一个相对 GitHub 工作区根目录的路径。 */
export async function artifactListCommand(platform, arch) {
  const { projectDir, kitConfig, pkg } = await loadContext()
  const { config } = await loadBuilderConfig(projectDir)
  const plan = resolvePlan({ builderConfig: config, pkg, kitConfig, projectDir })
  const { plan: built } = loadBuiltPlan(plan, platform, arch)
  const artifacts = targetArtifacts(built.artifacts, { platform, arch })
  const installer = installerOf(artifacts)
  // 发布说明由 afterPack 钩子在每个平台的输出目录里写出，每个目标都要上传。
  const files = [
    ...(platform === 'darwin'
      ? [artifacts.zip, artifacts.dmg, artifacts.appcast]
      : [
          installer,
          artifacts.latest,
          ...(existsSync(join(plan.outDir, artifacts.blockmap)) ? [artifacts.blockmap] : [])
        ]),
    built.artifacts.notes
  ]
  files.push(relative(plan.outDir, manifestPath(plan.outDir, platform, arch)))
  for (const file of files) {
    if (!statSync(join(plan.outDir, file)).isFile()) throw new Error(`缺少构建产物：${file}`)
  }
  // 工作区可能位于符号链接路径下（如 macOS 的 /var），按真实路径求相对路径。
  const root = realpathSync(resolve(process.env.GITHUB_WORKSPACE || projectDir))
  const output = `${files.map((file) => relative(root, join(plan.outDir, file))).join('\n')}\n`
  // 工作流里通过 GITHUB_OUTPUT 取值；本地运行时直接打印。
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `files<<ERK_ARTIFACTS\n${output}ERK_ARTIFACTS\n`)
  }
  process.stdout.write(output)
}

/** 被调用工作流与自己检出的 kit 属于同一个 major，消费方安装的版本必须与之一致。 */
export function workflowCheckCommand() {
  const expected = process.env.ERK_WORKFLOW_MAJOR
  if (!expected) return
  const major = kitVersion.split('.')[0]
  if (major !== expected) {
    throw new Error(
      `工作流来自 electron-release-kit v${expected}.x，而项目安装的是 ${kitVersion}：请把依赖升到 ${expected}.x，或把工作流引用改为 @v${major}`
    )
  }
  console.log(`[erk] 工作流 v${expected} 与 electron-release-kit ${kitVersion} 匹配`)
}
