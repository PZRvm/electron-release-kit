// erk build / mac-artifacts / artifact-list / workflow-check：构建阶段使用的命令。
import { execFile, execFileSync, spawn } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  appcastExpectation,
  envWithoutPrivateKey,
  generateAppcast,
  validateArchive
} from '../update/appcast.mjs'
import { assertSupportedBuildNumber } from '../plan/build-version.mjs'
import { assertSerializableConfig } from '../config/builder-config.mjs'
import { ED_KEY } from '../sparkle/keys.mjs'
import { manifestPath, readManifest } from '../plan/manifest.mjs'
import { assertUpdateSource } from '../update/update-source.mjs'
import {
  artifactNames,
  artifactTemplates,
  installerOf,
  loadPlan,
  targetArtifacts
} from '../plan/plan.mjs'
import { readPlanReleaseNotes, readReleaseNotes } from '../update/release-notes.mjs'
import { compareVersions } from '../plan/version-compare.mjs'
import {
  cacheDir,
  kitVersion,
  loadBridgeSmoke,
  readInstalledElectron,
  runAsNodeEnabled,
  sha256
} from '../sparkle/sparkle-sdk.mjs'

// 同一个检出里并发构建用的独占输出目录标识：必须是安全的文件名成分。
// Windows 落盘会丢掉结尾的点号，con / nul / com1 这类保留设备名会占用设备路径：
// 这两类名字在 macOS / Linux 上合法，产物目录搬到 Windows（或被 Windows 工具消费）后就找不到了，一并拒绝。
const BUILD_ID =
  /^(?!con$|prn$|aux$|nul$|com[1-9]$|lpt[1-9]$)(?!.*\.$)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/i

// 面向用户的文案在 src/lib/cli/i18n.mjs 的 MESSAGES.build 里维护（三语）。
// 依赖方向不允许 build 引用 cli（test/architecture.test.mjs 守着这条规则）：cli.mjs 会把
// 当前语言的 messages.build 注入下来，这里的表只是没注入时（直接调用、测试）的 zh-CN 兜底。
const DEFAULT_BUILD_MESSAGES = {
  configMissing: () =>
    '--config（或 -c）后面要跟一个 electron-builder 配置文件，例如 --config electron-builder.yml',
  buildIdMissing: () => '--build-id 后面要跟一个标识（字母或数字开头），例如 --build-id build-1',
  buildIdInvalid: (buildId) =>
    `--build-id 只能用字母、数字、-、_、.（字母或数字开头，64 字符以内，不能是 Windows 保留设备名或以点结尾）：${buildId}`
}

// --build-id 的值校验：先分清“漏值”与“格式不对”，两者的提示不一样。
function assertBuildId(value, messages) {
  // 值是另一个选项（或干脆没有）时按“漏值”报错：当成没给的话，构建会写进默认的输出目录，
  // 后续命令就去那里找产物。
  if (!value || !/^[A-Za-z0-9]/.test(value)) throw new Error(messages.buildIdMissing())
  if (!BUILD_ID.test(value)) throw new Error(messages.buildIdInvalid(value))
  return value
}

/**
 * 给了 --build-id 时，这次构建的产物进 outDir 下的子目录（例如 dist/build-1/）：
 * 同一个检出里并发的两次构建互不覆盖。不给时与以前完全一样。
 * parseBuildId 已完整校验过 --build-id；这里再查一遍，兜住绕过参数解析的直接调用。
 */
function withBuildId(plan, buildId, messages = DEFAULT_BUILD_MESSAGES) {
  if (!buildId) return plan
  if (!BUILD_ID.test(buildId)) throw new Error(messages.buildIdInvalid(buildId))
  return { ...plan, outDir: join(plan.outDir, buildId) }
}

/**
 * 提取并校验 --build-id：erk build 与 mac-artifacts / artifact-list 共用这一个实现，
 * 两种写法（--build-id <值> / --build-id=<值>）都认。返回 { buildId, rest }：
 * buildId 是第一个 --build-id 的值（没写时为 undefined），rest 是去掉全部 --build-id
 * 及其值之后的剩余参数。出现过的每个 --build-id 都会校验。
 */
export function parseBuildId(args, messages = DEFAULT_BUILD_MESSAGES) {
  let buildId
  const rest = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--build-id') {
      const raw = args[index + 1]
      buildId ??= assertBuildId(typeof raw === 'string' ? raw.trim() : '', messages)
      index += 1 // 值是单独一个参数：从 rest 里一并去掉。
      continue
    }
    if (arg.startsWith('--build-id=')) {
      buildId ??= assertBuildId(arg.slice('--build-id='.length).trim(), messages)
      continue
    }
    rest.push(arg)
  }
  return { buildId, rest }
}

/** erk mac-artifacts / artifact-list 的 --build-id：与 erk build 用的是同一个标识，产物才找得到。 */
export function buildIdOption(args, messages = DEFAULT_BUILD_MESSAGES) {
  return parseBuildId(args, messages).buildId
}

const requireFromKit = createRequire(import.meta.url)
const KIT_HOOK = realpathSync(requireFromKit.resolve('../../hooks/after-pack.cjs'))
export const KIT_HOOK_SPECIFIER = 'electron-release-kit/after-pack'

// --config / -c 与 --build-id 由 erk 消费，其余参数原样转给 electron-builder。
function splitArgs(args, messages = DEFAULT_BUILD_MESSAGES) {
  // --build-id 的提取与校验收敛在 parseBuildId。
  const { buildId, rest } = parseBuildId(args, messages)
  const forward = []
  let explicit
  for (let i = 0; i < rest.length; i++) {
    const configMatch = rest[i].match(/^(?:--config|-c)(?:=(.*))?$/)
    if (configMatch) {
      // --config 写了就必须有合法值：漏值（是最后一个参数、空值、或跟着另一个选项）时明确报错，
      // 当成没写的话会悄悄走默认配置发现，与调用方的意图不符。
      const inline = configMatch[1]
      const value = inline !== undefined ? inline : rest[i + 1]
      if (!value || /^-{1,2}[A-Za-z]/.test(value)) throw new Error(messages.configMissing())
      explicit = value
      if (inline === undefined) i += 1
      continue
    }
    forward.push(rest[i])
  }
  return { explicit, forward, buildId }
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
  // 只看 macOS 自己的证书材料：Windows 的证书（WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD）与 macOS 无关，
  // 把它算进来会让只签 Windows 的项目丢掉 macOS 的 ad-hoc 签名。
  const macSigningMaterial = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME'].some(
    (key) => process.env[key]
  )
  if ((mac.identity === undefined || mac.identity === null) && !macSigningMaterial) {
    mac.identity = '-'
  }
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

const overrideExpression = (base, release, output) =>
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
    // 对象字面量允许尾逗号：output 行插在这一行后面，这一行的逗号不能省。
    `  afterPack: ${JSON.stringify(KIT_HOOK_SPECIFIER)},`,
    ...(output
      ? [
          `  directories: { ...(consumerConfig.directories || {}), output: ${JSON.stringify(output)} }`
        ]
      : []),
    '}'
  ].join('\n')

// 消费方的 JS 配置通过 require / import 引入，保留其中的函数；
// 其它格式（YAML、JSON、JSON5、TOML、TypeScript、package.json#build）内嵌委托加载器
// 合并后的有效配置字面量——含 extends 合并结果。release 是补全后的 electron-builder 配置对象本身。
export function writeGeneratedConfig({ dir, loaded, release, output }) {
  // 字面量内嵌保不住函数值（比如 extends 的 JS 父配置里的钩子）：先明确报错。
  assertSerializableConfig(loaded.config, loaded)
  const esm = loaded.format === 'js' && loaded.file.endsWith('.mjs')
  const file = join(dir, `electron-builder.release.config.${esm ? 'mjs' : 'cjs'}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (esm) {
    const imported = `consumerConfig`
    writeFileSync(
      file,
      `import ${imported} from ${JSON.stringify(pathToFileURL(loaded.file).href)}\n` +
        `export default ${overrideExpression(imported, release, output)}\n`
    )
  } else {
    // 数据格式（YAML / JSON / JSON5 / TOML / package.json#build）内嵌委托加载器合并后的有效配置。
    // extends 要去掉：父配置的值已经在合并结果里，保留它会让 electron-builder 再合并一遍，
    // files 这类按集合合并的键会被翻倍。
    const base =
      loaded.format === 'js'
        ? `require(${JSON.stringify(loaded.file)})`
        : JSON.stringify({ ...loaded.config, extends: undefined }, null, 2)
    writeFileSync(
      file,
      `'use strict'\nconst consumerConfig = ${base}\nmodule.exports = ${overrideExpression('consumerConfig', release, output)}\n`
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
    throw new Error(
      'afterPack 为函数时，electron-builder 配置必须是 JS 模块（.js/.cjs/.mjs）：' +
        'TypeScript、JSON5、TOML 等格式经 kit 生成的发布配置无法保留函数，请把钩子写成模块路径字符串'
    )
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

// 已在 kit 里跑过完整发布流程的版本。其它版本不阻断，只提醒。
const VERIFIED = { builderMajor: 26, electronMin: 33, electronMax: 45, updaterMin: 6 }

/**
 * 项目依赖里某个包的版本；没装（或解析不出）时为 null。
 * 优先直接解析它的 package.json；包用 exports 限制导出时这条路会被拒，改从包的入口文件反推。
 */
function installedVersion(projectDir, name) {
  try {
    const require = createRequire(join(projectDir, 'package.json'))
    let file
    try {
      file = require.resolve(`${name}/package.json`)
    } catch {
      const entry = require.resolve(name)
      const marker = entry.match(
        new RegExp(`node_modules[\\\\/]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]`)
      )
      if (!marker) return null
      file = join(entry.slice(0, marker.index), 'node_modules', name, 'package.json')
    }
    const version = JSON.parse(readFileSync(file, 'utf8')).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/**
 * 依赖版本与已验证范围的差距。只提醒不阻断：范围内的组合在 kit 里跑过全流程，
 * 范围外的大多数也能用，但出问题时先看这里。
 */
export function toolchainWarnings(projectDir) {
  const warnings = []
  const majorOf = (version) => Number(String(version).split('.')[0])
  const builder = installedVersion(projectDir, 'app-builder-lib')
  if (builder && majorOf(builder) !== VERIFIED.builderMajor) {
    warnings.push(
      `electron-builder ${builder} 未在 kit 里验证过（已验证的是 ${VERIFIED.builderMajor}.x）：打包配置、更新清单的格式可能与约定不一致`
    )
  }
  try {
    const electron = readInstalledElectron(projectDir)
    const major = majorOf(electron)
    if (major < VERIFIED.electronMin || major > VERIFIED.electronMax) {
      warnings.push(
        `Electron ${electron} 未在 kit 里验证过（已验证的是 ${VERIFIED.electronMin}–${VERIFIED.electronMax}）：原生桥只在这两个大版本上做过加载冒烟`
      )
    }
  } catch {
    // 依赖还没装时不提醒：electron-builder 自己会报错。
  }
  const updater = installedVersion(projectDir, 'electron-updater')
  if (updater && majorOf(updater) < VERIFIED.updaterMin) {
    warnings.push(
      `electron-updater ${updater} 早于已验证的 ${VERIFIED.updaterMin}.x：Windows 与 Linux 的自动更新行为可能与约定不一致`
    )
  }
  return warnings
}

// 启动 electron-builder 的方式：测试里替换它，避免真的去打包。
const defaultRun = execFileSync

// 代码签名证书相关变量：工作流里对应的 Secret 留空时是空字符串。
const CERTIFICATE_ENVS = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']

/**
 * 打包过程的环境：不带私钥（打包只需要公钥）；为空的证书变量整个去掉，不留“空字符串算不算提供了证书”的歧义。
 */
export function packagingEnv(env = process.env, extra = {}) {
  const result = envWithoutPrivateKey(env)
  for (const key of CERTIFICATE_ENVS) {
    if (!result[key]) delete result[key]
  }
  return { ...result, ...extra }
}

/**
 * 用生成的发布配置调用 electron-builder。
 * 只通过 --config 传配置，不传 -c. 点属性参数（Windows PowerShell 会剥掉 -c 前缀）。
 */
export async function buildCommand(
  args,
  { run = defaultRun, messages = DEFAULT_BUILD_MESSAGES } = {}
) {
  const { explicit, forward, buildId } = splitArgs(args, messages)
  const { projectDir, kitConfig, builder: loaded, plan } = await loadPlan(explicit)
  const outDir = withBuildId(plan, buildId, messages).outDir
  // extraMetadata.version 覆盖实际打包的版本号（试用构建）：写进构建配置的 releaseInfo
  // 必须与 afterPack 写出的说明文件一致（文件名与正文都按实际版本），否则汇总校验会
  // 报"更新日志与发布说明不一致"。
  // electron-builder 的点属性参数有两种写法：-c.extraMetadata.version=… 与 --config.extraMetadata.version=…。
  const overridden = forward
    .map((arg) => /^(?:-c|--config)\.extraMetadata\.version=(.+)$/.exec(arg)?.[1])
    .find(Boolean)
  const { body } = overridden
    ? readReleaseNotes(overridden, kitConfig.releaseNotes, {
        root: projectDir,
        repository: plan.repository
      })
    : readPlanReleaseNotes({ projectDir, kitConfig, plan })
  const platforms = buildPlatforms(forward)
  // Sparkle 公钥只与 macOS 安装包有关：按要打包的平台判断，而不是按宿主系统，
  // 在 macOS 上只打 Windows / Linux 时同样不需要它。
  if (platforms.includes('darwin')) {
    // 打包只需要公钥（写进应用）。给更新包签名用的私钥在收尾步骤（erk mac-artifacts）才需要，不交给打包过程。
    if (!ED_KEY.test(process.env.SPARKLE_PUBLIC_ED_KEY || '')) {
      throw new Error(
        '正式 macOS 构建缺少有效的 SPARKLE_PUBLIC_ED_KEY（32 字节 Ed25519 公钥的 Base64）'
      )
    }
    // 配置了构建号时，写出来的 CFBundleVersion 必须是受控的格式：打包一开始就说清楚，
    // 而不是等 macOS 构建机跑完、签发 appcast 时才发现。
    const buildNumber = assertSupportedBuildNumber(loaded.config)
    if (buildNumber) {
      console.warn(
        `[erk] 已启用 macOS 构建号（${buildNumber.source}）：CFBundleVersion 将是 ${
          buildNumber.suffix ? `<发布版本>.${buildNumber.value}` : buildNumber.value
        }，写进 appcast 的 sparkle:version 供 Sparkle 比较新旧；sparkle:shortVersionString 仍是发布版本 ${plan.version}`
      )
    }
  }
  for (const warning of toolchainWarnings(projectDir)) console.warn(`[erk] 提醒：${warning}`)
  // Windows 的各架构共用一份 latest.yml，ARM 设备装哪个安装包由应用里的 electron-updater 决定。
  if (forward.includes('--arm64') && forward.some((arg) => /^--(win|windows)(=|$)/.test(arg))) {
    assertWindowsArm64Updater(plan, projectDir)
  }
  const release = applyReleaseDefaults(loaded.config, plan, body)
  // 生成的配置放进这一次构建独占的临时目录：同一个项目里并行的两次构建不会互相覆盖。
  // 构建结束后整个目录删掉。
  const cache = cacheDir(projectDir)
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'config-'))
  try {
    const generated = writeGeneratedConfig({
      dir,
      loaded,
      release: release.config,
      output: buildId ? outDir : undefined
    })
    const chain = writeChain(dir, loaded, projectDir)
    console.log(`[erk] 发布配置已生成：${generated}`)
    if (buildId) {
      console.log(`[erk] 这次构建的输出目录：${outDir}（--build-id ${buildId}）`)
      console.warn(
        `[erk] 后续的 erk mac-artifacts / artifact-list 请同样带上 --build-id ${buildId}`
      )
    }
    if (explicit) {
      console.warn(
        `[erk] 后续的 erk mac-artifacts / artifact-list 请同样加上 --config ${explicit}，或设置 ERK_BUILDER_CONFIG=${explicit}，否则它们会读取默认配置`
      )
    }
    const cli = createRequire(join(projectDir, 'package.json')).resolve('electron-builder/cli.js')
    const hasPublish = forward.some((arg) => arg === '--publish' || arg.startsWith('--publish='))
    run(
      process.execPath,
      [cli, '--config', generated, ...forward, ...(hasPublish ? [] : ['--publish', 'never'])],
      {
        cwd: projectDir,
        stdio: 'inherit',
        // 私钥不传给打包过程：electron-builder、项目配置、afterPack 等钩子及其子进程都拿不到它。
        env: packagingEnv(process.env, chain ? { ERK_CHAINED_AFTER_PACK: chain } : {})
      }
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
  // 应用没有安装 electron-updater：更新由应用自己负责，kit 不介入。
  const version = installedVersion(projectDir, 'electron-updater')
  if (!version) return
  const current = String(version).split('.').map(Number)
  const minimum = [6, 6, 4]
  const firstDiff = current.findIndex((part, index) => part !== minimum[index])
  if (firstDiff !== -1 && current[firstDiff] < minimum[firstDiff]) {
    throw new Error(
      `Windows arm64 的自动更新需要 electron-updater 6.6.4 或更高版本，当前是 ${version}：更早的版本在 ARM 设备上会装成 x64 安装包`
    )
  }
}

/** codesign --verify --deep --strict：应用及其内嵌的所有代码签名完好。 */
export function verifySignature(app) {
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  } catch {
    throw new Error(
      `应用签名校验失败：${app}。请确认 electron-builder 配置了 mac.identity（免费路线用 "-"）；由 PR 合并触发的工作流必须设置 CSC_FOR_PULL_REQUEST=true`
    )
  }
}

/** 在目录树里找到名为 name 的目录，不跟随符号链接。 */
function findDirectory(root, name) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = join(root, entry.name)
    if (entry.name === name) return path
    const found = findDirectory(path, name)
    if (found) return found
  }
  return null
}

/** 两份应用的主程序必须逐字节相同。 */
function assertSameExecutable(other, app, manifest, label) {
  const executable = join('Contents', 'MacOS', manifest.executable)
  if (sha256(join(other, executable)) !== sha256(join(app, executable))) {
    throw new Error(
      `${label}主程序与输出目录里的应用不一致：被签名、被打包的不是同一份应用，拒绝继续`
    )
  }
}

/**
 * 被签名、被 Sparkle 安装的是更新 ZIP，而输出目录里的应用是用来打 DMG 的，两者此前没有互相核对。
 * 把 ZIP 解到临时目录：验证其中应用的签名，并确认它的主程序与输出目录里的应用逐字节相同——
 * EdDSA 签的就是将被安装的那份应用。
 */
export function verifyArchivedApp(zip, app, manifest) {
  const dir = mkdtempSync(join(tmpdir(), 'erk-archive-'))
  try {
    execFileSync('ditto', ['-x', '-k', zip, dir], { stdio: 'inherit' })
    const archived = join(dir, manifest.appName)
    if (!existsSync(archived)) throw new Error(`更新 ZIP 的顶层没有找到应用：${manifest.appName}`)
    verifySignature(archived)
    assertSameExecutable(archived, app, manifest, '更新 ZIP 里的')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// 在后台执行的子进程（输出不透传的那种）：挂载与卸载 DMG 与 ZIP 那一路并行，靠的是它不阻塞事件循环。
const execFileAsync = promisify(execFile)

/**
 * hdiutil verify 只证明镜像文件完好。挂载镜像，确认里面的应用与输出目录里、被打进 ZIP 的是同一份。
 * 挂载与卸载在后台进行：这道校验与收尾里的其它步骤并行（见 verifyDmg）。
 */
export async function verifyDmgApp(dmg, app, manifest) {
  const mount = mkdtempSync(join(tmpdir(), 'erk-dmg-'))
  let attached = false
  try {
    // attach 也在 try 里：镜像损坏或不存在时它非零退出，finally 才有机会清掉挂载点目录，
    // 不然 /tmp 里会留下一个空壳。没挂上时不需要 detach（hdiutil 只会再报一次错）。
    await execFileAsync(
      'hdiutil',
      ['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount],
      { stdio: 'ignore' }
    )
    attached = true
    const inside = findDirectory(mount, manifest.appName)
    if (!inside) throw new Error(`DMG 里没有找到应用：${manifest.appName}`)
    assertSameExecutable(inside, app, manifest, 'DMG 里的')
  } finally {
    if (attached) await execFileAsync('hdiutil', ['detach', mount, '-force'], { stdio: 'ignore' })
    rmSync(mount, { recursive: true, force: true })
  }
}

/**
 * DMG 的两道校验。它只读镜像，不读更新 ZIP、不碰私钥，所以放在后台与 ZIP 那一路并行：
 * 收尾的耗时由两路中较慢的决定，而不是相加（Intel runner 上 hdiutil verify 约 3 秒）。
 * verify 的输出照原样实时打印（和直接运行时一样），它没通过时不去挂载一个可能已损坏的镜像。
 */
async function verifyDmg(dmg, app, manifest) {
  try {
    await runInBackground('hdiutil', ['verify', dmg])
  } catch (error) {
    throw new Error(`DMG 镜像校验失败（hdiutil verify 没有通过，退出码 ${error.code}）：${dmg}`, {
      cause: error
    })
  }
  await verifyDmgApp(dmg, app, manifest)
}

/** 起一个子进程并等它结束，输出照原样透传。promisify 的 execFile 会把输出收走，这里要的是直接写到终端上。 */
function runInBackground(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else {
        const error = new Error(`退出码 ${code ?? `信号 ${signal}`}`)
        error.code = code ?? signal
        reject(error)
      }
    })
  })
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

/**
 * generateAppcast 的目标：被签名、被校验的就是写进应用的那份配置，所以逐项取自刚写出的构建清单。
 * notes 是发布说明正文。
 */
export function appcastTarget(plan, manifest, arch, notes) {
  return {
    ...appcastExpectation(manifest, arch, manifest),
    appId: manifest.appId,
    // 本地联调时 appcast 里的附件地址跟着指向本地服务（构建时由 SPARKLE_DOWNLOAD_URL 记进清单）。
    downloadBase: manifest.sparkle.downloadBase,
    sparkle: manifest.sparkle,
    notes,
    projectDir: plan.projectDir
  }
}

/**
 * 把签名用的私钥从环境里取出来并删掉。
 * 收尾步骤里只有 sign_update 需要它（经标准输入传入）；验签、解包、冒烟用的 Electron
 * 以及项目的构建配置都不应该在自己的环境里看到私钥。
 */
export function takePrivateKey(env = process.env) {
  const privateKey = env.SPARKLE_PRIVATE_KEY
  delete env.SPARKLE_PRIVATE_KEY
  return privateKey
}

/** electron-builder 的通用 mac 更新清单与 blockmap 不发布，Sparkle 只读 appcast。收尾时删掉。 */
export function deleteMacGenericFiles(outDir) {
  rmSync(join(outDir, 'latest-mac.yml'), { force: true })
  for (const file of readdirSync(outDir)) {
    if (file.endsWith('.blockmap') && file.includes('-mac-')) rmSync(join(outDir, file))
  }
}

/**
 * 读取构建清单，并给出与它一致的计划。
 * 试用构建允许应用版本与 package.json 不同，产物文件名以清单记录的实际版本为准。
 */
export function loadBuiltPlan(plan, platform, arch) {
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

/**
 * macOS 构建收尾：核对更新 ZIP 里的应用并验签、冒烟加载原生桥、生成 appcast、校验 DMG。
 * DMG 的校验与更新 ZIP 的那一路并行（见 verifyDmg）；两路都通过才算完成。
 * configPath 是 erk build 用过的 --config，后续命令要沿用同一份配置。
 */
export async function macArtifactsCommand(
  arch,
  configPath,
  buildId,
  messages = DEFAULT_BUILD_MESSAGES
) {
  if (process.platform !== 'darwin') throw new Error('erk mac-artifacts 只能在 macOS 上运行')
  // 私钥只用于这一步里的签名：先从环境里摘掉，下面启动的子进程（codesign、ditto、Electron、hdiutil）都拿不到它。
  const privateKey = takePrivateKey()
  const context = await loadPlan(configPath)
  const { kitConfig } = context
  // --build-id 与 erk build 用的是同一个：产物在输出目录下的独占子目录里。
  const { manifest, plan: built } = loadBuiltPlan(
    withBuildId(context.plan, buildId, messages),
    'darwin',
    arch
  )
  const app = join(manifest.appOutDir, manifest.appName)
  // 发布说明与 afterPack 钩子同源：都按应用实际写入的版本号取，文件名与正文才是同一个版本的。
  const { body } = readReleaseNotes(built.version, kitConfig.releaseNotes, {
    root: built.projectDir,
    repository: built.repository
  })
  const target = appcastTarget(built, manifest, arch, body)
  const zip = join(built.outDir, built.artifacts.mac(arch).zip)
  const dmg = join(built.outDir, built.artifacts.mac(arch).dmg)
  // DMG 那一路在后台开始（只读镜像，不读 ZIP、不碰私钥），与下面更新 ZIP 的核对、冒烟、签发并行。
  // 先挂一个空的错误处理：ZIP 这一路中途失败时，它之后的失败不会变成没人处理的拒绝。
  const dmgCheck = verifyDmg(dmg, app, manifest)
  dmgCheck.catch(() => {})
  try {
    // 被签名、被 Sparkle 安装的是 ZIP：先核对 ZIP 里的应用，再对输出目录里的应用做加载冒烟。
    validateArchive(zip, target)
    verifyArchivedApp(zip, app, manifest)
    runSmoke({
      executable: join(app, 'Contents', 'MacOS', manifest.executable),
      bridge: join(app, 'Contents', 'Resources', 'sparkle', 'bridge.node'),
      mode: kitConfig.sparkle.loadSmoke,
      customBridge: kitConfig.sparkle.bridge
    })
    generateAppcast(built.outDir, target, { privateKey })
    deleteMacGenericFiles(built.outDir)
  } catch (error) {
    // ZIP 这一路失败：等 DMG 那一路收尾（子进程要结束、挂上的卷要卸载），再报这一路的错。
    await dmgCheck.catch(() => {})
    throw error
  }
  await dmgCheck
  console.log(`[erk] macOS 产物校验完成：${manifest.sparkle.feedUrl}`)
}

/** 列出需要上传的构建产物，每行一个相对 GitHub 工作区根目录的路径。 */
export async function artifactListCommand(
  platform,
  arch,
  configPath,
  buildId,
  messages = DEFAULT_BUILD_MESSAGES
) {
  const { projectDir, builder, plan } = await loadPlan(configPath)
  // --build-id 与 erk build 用的是同一个：产物在输出目录下的独占子目录里。
  const scoped = withBuildId(plan, buildId, messages)
  // Windows / Linux 的成品里带着实际写进应用的更新源（app-update.yml）：与发布计划比对，不一致就失败。
  if (platform !== 'darwin') {
    assertUpdateSource({
      outDir: scoped.outDir,
      platform,
      arch,
      repository: plan.repository,
      config: builder.config
    })
  }
  const { plan: built } = loadBuiltPlan(scoped, platform, arch)
  const artifacts = targetArtifacts(built.artifacts, { platform, arch })
  const installer = installerOf(artifacts)
  // 发布说明由 afterPack 钩子在每个平台的输出目录里写出，每个目标都要上传。
  const files = [
    ...(platform === 'darwin'
      ? [artifacts.zip, artifacts.dmg, artifacts.appcast]
      : [
          installer,
          artifacts.latest,
          ...(existsSync(join(built.outDir, artifacts.blockmap)) ? [artifacts.blockmap] : [])
        ]),
    built.artifacts.notes
  ]
  files.push(relative(built.outDir, manifestPath(built.outDir, platform, arch)))
  for (const file of files) {
    if (!statSync(join(built.outDir, file)).isFile()) throw new Error(`缺少构建产物：${file}`)
  }
  // 工作区可能位于符号链接路径下（如 macOS 的 /var），按真实路径求相对路径。
  const root = realpathSync(resolve(process.env.GITHUB_WORKSPACE || projectDir))
  const output = `${files.map((file) => relative(root, join(built.outDir, file))).join('\n')}\n`
  // 工作流里通过 GITHUB_OUTPUT 取值；本地运行时直接打印。
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `files<<ERK_ARTIFACTS\n${output}ERK_ARTIFACTS\n`)
  }
  process.stdout.write(output)
}

// 这份 CLI 认识的工作流能力。可复用工作流声明它用到了哪些（以及各自从哪个版本开始有），
// 项目安装的版本不认识其中任何一项，就说明它比工作流旧。
//   release-plan    erk collect --plan 写出发布计划，erk publish --plan 只认计划与核对过的附件。
//   resume-release  版本门禁区分 Release 的三种状态，没公开时补发，并给出要构建的提交（erk version 的 ref 输出）。
export const WORKFLOW_CAPABILITIES = new Set(['release-plan', 'resume-release'])

// 逐一确认过工作流声明的能力后打印的确认行，工作流以它为准。能力检查本身是后来才加的：更早的 CLI 不认识
// ERK_WORKFLOW_REQUIRES，不报错、也不打印这一行——工作流不能把“没有报错”当成“配套”。
export const WORKFLOW_CAPABILITIES_OK = 'erk-workflow-capabilities: ok'

/**
 * 核对调用方工作流与项目安装的 kit 是否配套。
 *   ERK_WORKFLOW_MAJOR     工作流来自哪个大版本：项目安装的必须与它相同。
 *   ERK_WORKFLOW_REQUIRES  工作流用到的能力，形如 “名字@最低版本”，逗号分隔：
 *                          只比较主版本号挡不住协议上的不兼容（工作流更新了，项目还装着旧版 CLI），
 *                          所以让工作流明说自己需要什么，由 CLI 判断认不认识。
 */
export function workflowCheckCommand() {
  const expected = process.env.ERK_WORKFLOW_MAJOR
  if (!expected) return
  const major = kitVersion.split('.')[0]
  if (major !== expected) {
    throw new Error(
      `工作流来自 electron-release-kit v${expected}.x，而项目安装的是 ${kitVersion}：请把依赖升到 ${expected}.x，或把工作流引用改为 @v${major}`
    )
  }
  const required = (process.env.ERK_WORKFLOW_REQUIRES || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const unknown = required.filter((item) => !WORKFLOW_CAPABILITIES.has(item.split('@')[0]))
  if (unknown.length) {
    const atLeast = unknown
      .map((item) => item.split('@')[1])
      .filter(Boolean)
      .sort(compareVersions)
      .at(-1)
    throw new Error(
      `调用它的发布工作流需要 electron-release-kit ${atLeast} 起才有的能力（${unknown.map((item) => item.split('@')[0]).join('、')}），而项目安装的是 ${kitVersion}：请把依赖升到 ${atLeast} 或更高版本`
    )
  }
  console.log(`[erk] 工作流 v${expected} 与 electron-release-kit ${kitVersion} 匹配`)
  if (required.length) console.log(WORKFLOW_CAPABILITIES_OK)
}
