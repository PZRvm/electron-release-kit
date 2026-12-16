// 在 electron-builder 的 afterPack 阶段把官方 Sparkle 和原生桥嵌入 .app，并写出构建清单。
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { recordedBuildVersion } from '../plan/build-version.mjs'
import { resolveDownloadBase, resolveFeedUrl } from '../config/config.mjs'
import { patchExecutableUuid } from './mac-uuid.mjs'
import { writeManifest } from '../plan/manifest.mjs'
import { artifactNames, resolvePlan } from '../plan/plan.mjs'
import { readReleaseNotes } from '../update/release-notes.mjs'
import { buildBridge } from '../macos/native-bridge.mjs'
import { cacheDir, kitVersion } from '../shared/kit.mjs'
import { prepareElectronHeaders, readInstalledElectron } from '../macos/electron-headers.mjs'
import { prepareSparkleSdk } from '../macos/sparkle-sdk.mjs'
import { sparklePin } from '../macos/sparkle-pin.mjs'
import { ED_KEY } from '../macos/keys.mjs'
import { compareVersions } from '../shared/versions.mjs'

export const ARCH_BY_NUMBER = { 1: 'x64', 3: 'arm64' }
// 更新策略默认值：只做用户主动检查，不自动检查、下载或安装。可用 sparkle.infoPlist 覆盖。
const POLICY_KEYS = {
  SUEnableAutomaticChecks: false,
  SUAutomaticallyUpdate: false,
  SUAllowsAutomaticUpdates: false,
  SUShowReleaseNotes: true,
  SUEnableJavaScript: false
}

/** 以消费方的 package.json 和 electron-builder 配置为准确认版本，再汇总成发布计划。 */
export function buildPlan(context, kitConfig) {
  const projectDir = context.packager.projectDir || process.cwd()
  const pkg = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8'))
  const appVersion = context.packager.appInfo.version
  if (appVersion !== pkg.version && !kitConfig.artifacts.allowVersionOverride) {
    throw new Error(
      `应用版本 ${appVersion} 与 package.json 的 ${pkg.version} 不一致：kit 不支持用 buildVersion 覆盖版本号` +
        '（本地试用构建可在 release-kit.config.json 设置 artifacts.allowVersionOverride: true）'
    )
  }
  // 允许覆盖时以 electron-builder 实际写进应用的版本号为准，清单与 appcast 才能和产物对上。
  return resolvePlan({
    builderConfig: context.packager.config,
    pkg: appVersion === pkg.version ? pkg : { ...pkg, version: appVersion },
    kitConfig,
    projectDir,
    sparkleOnly: kitConfig.sparkleOnly === true
  })
}

/**
 * 打包阶段写进应用的 Sparkle 策略键。sparkle.signedFeed 托管 SURequireSignedFeed，
 * 同时必须启用 SUVerifyUpdateBeforeExtraction：Sparkle 2.10 的启动校验要求两者成对
 * （SPUUpdater.m），缺了后者更新器起不来（表现为主进程 init-failed）。
 */
export function infoPlistPolicy(kitConfig) {
  return {
    ...POLICY_KEYS,
    ...(kitConfig.sparkle.signedFeed && {
      SURequireSignedFeed: true,
      SUVerifyUpdateBeforeExtraction: true
    }),
    ...kitConfig.sparkle.infoPlist
  }
}

function plistType(value) {
  if (typeof value === 'boolean') return 'bool'
  if (Number.isInteger(value)) return 'integer'
  if (typeof value === 'number') return 'real'
  return 'string'
}

function escapePlist(value) {
  return String(value).replace(/[\\"]/g, (character) => `\\${character}`)
}

function getPlist(info, name) {
  try {
    return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${name}`, info], {
      stdio: 'pipe',
      encoding: 'utf8'
    }).trim()
  } catch {
    return null
  }
}

/** 用标准输入批量执行短命令。过长或含控制字符的命令仍作为独立参数传入。 */
function updatePlist(info, commands) {
  // 交互读取可能静默截断长行；对正常的策略键、签名公钥与地址留出余量。
  const needsArgs = commands.some(
    (command) => Buffer.byteLength(command) > 256 || /\p{Cc}/u.test(command)
  )
  const calls = needsArgs
    ? commands.map((command) => ({ args: ['-c', command, info] }))
    : [{ args: [info], input: [...commands, 'Save', 'Exit', ''].join('\n') }]
  for (const { args, input } of calls) {
    const { error, status, signal, stderr } = spawnSync('/usr/libexec/PlistBuddy', args, {
      input,
      stdio: ['pipe', 'ignore', 'pipe'],
      encoding: 'utf8'
    })
    if (error) throw error
    if (status === 0) continue
    const lines = stderr.trim().split(/\r?\n/)
    if (signal || lines.some((line) => !/^Delete: Entry, ":[\w:]+", Does Not Exist$/.test(line))) {
      throw new Error(`写入 Info.plist 失败：${stderr.trim() || signal || status}`)
    }
  }
}

function replacePlistValue(name, value) {
  return [`Delete :${name}`, `Add :${name} ${plistType(value)} ${escapePlist(value)}`]
}

/**
 * 桥的部署目标：应用已有的最低系统版本、用户配置、kit 钉死的下限，三者取最高。
 * 写进 Info.plist、交给编译器、记进清单的必须是同一个值，否则可能出现
 * “应用声称支持更旧的系统，桥却加载不了”的情况。
 */
export function resolveDeploymentTarget({
  appMinimum,
  configured = sparklePin.deploymentTarget,
  floor = sparklePin.deploymentTarget
}) {
  // 相等时取后出现的那个（写法可能不同，如 13.0 与 13.0.0）。
  return [appMinimum, configured, floor]
    .filter(Boolean)
    .reduce((highest, next) => (compareVersions(highest, next) <= 0 ? next : highest))
}

function baseManifest(context, plan, platform, arch) {
  const { appInfo, config } = context.packager
  return {
    kitVersion,
    platform,
    arch,
    projectDir: plan.projectDir,
    outDir: context.outDir,
    appOutDir: context.appOutDir,
    appName: `${appInfo.productFilename}.app`,
    executable: appInfo.productFilename,
    name: plan.name,
    baseName: plan.baseName,
    productName: plan.productName,
    version: plan.version,
    appId: appInfo.id,
    repository: plan.repository,
    signIdentity: config.mac?.identity ?? null
  }
}

/**
 * 把发布说明写进输出目录。每个平台写出的都是同一份，汇总时作为发布附件逐字比对；
 * 它不再由 macOS 收尾步骤独占，只发 Windows / Linux 的发布同样带着它。
 * 版本号一律用实际打包的版本号（plan.version）：文件名和正文来自同一处，
 * 与 macOS 收尾步骤（appcast 的 releaseNotesLink）保持一致；
 * artifacts.allowVersionOverride 打开时 package.json 的版本号不再参与。
 */
export function writeReleaseNotes(context, kitConfig) {
  const projectDir = context.packager.projectDir || process.cwd()
  const plan = buildPlan(context, kitConfig)
  const { body } = readReleaseNotes(plan.version, kitConfig.releaseNotes, {
    root: projectDir,
    repository: plan.repository
  })
  writeFileSync(join(context.outDir, artifactNames(plan.baseName, plan.version).notes), body)
}

/** 非 macOS 平台只记录构建信息，供后续的附件汇总和发布说明使用。 */
export function writePlainManifest(context, kitConfig, platform, arch) {
  const plan = buildPlan(context, kitConfig)
  return writeManifest(context.outDir, platform, arch, baseManifest(context, plan, platform, arch))
}

/**
 * 写入 Sparkle.framework、原生桥与 Info.plist 键，最后写出构建清单。
 * 框架和桥都在 electron-builder 的签名步骤之前写入；若 builder 不会签名，这里补一次 ad-hoc 签名。
 * manifestFile 为 false 时只嵌入、不写构建清单：只用 Sparkle 的项目有自己的发布流程，
 * 输出目录里不该多出 kit 的文件。
 */
export function embedSparkle(context, { kitConfig, arch, log = console.log, manifestFile = true }) {
  const plan = buildPlan(context, kitConfig)
  const key = process.env.SPARKLE_PUBLIC_ED_KEY
  if (!ED_KEY.test(key || '')) {
    throw new Error('缺少有效的 SPARKLE_PUBLIC_ED_KEY（32 字节 Ed25519 公钥的 Base64）')
  }
  const feed = resolveFeedUrl({ arch, repository: plan.repository, config: kitConfig })
  const appName = `${context.packager.appInfo.productFilename}.app`
  const contents = join(context.appOutDir, appName, 'Contents')
  const info = join(contents, 'Info.plist')
  // electron-builder 已经把版本写进 Info.plist。带构建号时 CFBundleVersion 与发布版本不同：
  // 以应用里实际写着的为准记进清单，appcast 的 sparkle:version、归档校验与回退检查都用它。
  // 格式不受支持的在这里就拒绝，不必等到编译完原生桥、签发 appcast 时才发现。
  const buildVersion = recordedBuildVersion(getPlist(info, 'CFBundleVersion'), plan.version)

  const sdkRoot = prepareSparkleSdk({ projectDir: plan.projectDir, log })
  const includeDir = prepareElectronHeaders(plan.headers, { projectDir: plan.projectDir, log })
  const electronVersion = readInstalledElectron(plan.projectDir)
  // sparkle.bridge 指向项目自己的桥源码；不配置时用 kit 的最小桥。
  const customBridge = kitConfig.sparkle.bridge
    ? resolve(plan.projectDir, kitConfig.sparkle.bridge)
    : null
  // 桥按应用真正的最低系统版本编译：与下面写进 Info.plist 的值是同一个。
  const deploymentTarget = resolveDeploymentTarget({
    appMinimum: getPlist(info, 'LSMinimumSystemVersion'),
    configured: kitConfig.sparkle.deploymentTarget
  })
  // 编译中间产物放在 kit 的缓存目录，不混进输出目录；文件名带随机后缀，并行的构建互不覆盖，用完即删。
  const bridgeFile = join(
    cacheDir(plan.projectDir),
    `bridge-${arch}-${randomBytes(6).toString('hex')}.node`
  )
  const resources = join(contents, 'Resources', 'sparkle')
  try {
    buildBridge({
      arch,
      sdkRoot,
      includeDir,
      headersVersion: plan.headers.version,
      deploymentTarget,
      output: bridgeFile,
      source: customBridge || undefined
    })
    log(
      `[erk] 原生桥已编译：Electron ${electronVersion}，headers ${plan.headers.version}（${plan.headers.source === 'kit' ? 'kit 钉死' : '项目指定'}），Node-API ${sparklePin.napiVersion}，最低系统版本 ${deploymentTarget}${customBridge ? `，桥源码来自 ${kitConfig.sparkle.bridge}` : ''}`
    )

    rmSync(join(contents, 'Frameworks', 'Sparkle.framework'), { recursive: true, force: true })
    cpSync(join(sdkRoot, 'Sparkle.framework'), join(contents, 'Frameworks', 'Sparkle.framework'), {
      recursive: true,
      verbatimSymlinks: true
    })
    mkdirSync(resources, { recursive: true })
    copyFileSync(bridgeFile, join(resources, 'bridge.node'))
  } finally {
    // 编译成功之后、拷贝完成之前的任何一步失败，都不该把中间产物留在缓存目录。
    rmSync(bridgeFile, { force: true })
  }
  copyFileSync(join(sdkRoot, 'LICENSE'), join(resources, 'LICENSE'))

  // 桥的最低系统版本高于 Electron 默认值时抬高 LSMinimumSystemVersion，否则旧系统上无法加载桥。
  const minimumSystemVersion = deploymentTarget
  const policy = infoPlistPolicy(kitConfig)
  updatePlist(
    info,
    Object.entries({
      LSMinimumSystemVersion: minimumSystemVersion,
      SUPublicEDKey: key,
      SUFeedURL: feed.url,
      ...policy
    }).flatMap(([name, value]) => replacePlistValue(name, value))
  )
  if (feed.insecure) {
    const parent = getPlist(info, 'NSAppTransportSecurity')
    updatePlist(info, [
      ...(!parent ? ['Add :NSAppTransportSecurity dict'] : []),
      ...replacePlistValue('NSAppTransportSecurity:NSAllowsLocalNetworking', true)
    ])
  }

  if (kitConfig.sparkle.patchExecutableUUID) {
    const slices = patchExecutableUuid(
      join(contents, 'MacOS', context.packager.appInfo.productFilename),
      context.packager.appInfo.id
    )
    log(`[erk] 已为 ${appName} 的 ${slices} 个架构写入独立稳定 UUID`)
  }
  const languages = Object.keys(kitConfig.sparkle.localizedDisplayNames)
  for (const [language, name] of Object.entries(kitConfig.sparkle.localizedDisplayNames)) {
    const dir = join(contents, 'Resources', `${language}.lproj`)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'InfoPlist.strings'), `"CFBundleDisplayName" = "${name}";\n`)
  }
  if (languages.length) {
    updatePlist(info, [
      'Delete :CFBundleLocalizations',
      'Add :CFBundleLocalizations array',
      ...languages.map(
        (language, index) => `Add :CFBundleLocalizations:${index} string ${language}`
      )
    ])
    log(`[erk] 已注入 ${languages.length} 组本地化展示名`)
  }

  if (typeof context.packager.config.mac?.identity !== 'string') {
    // 改写了主程序并加入了新的原生文件，builder 又不会签名：补一次 ad-hoc 签名保证应用可启动。
    execFileSync(
      '/usr/bin/codesign',
      ['--force', '--deep', '--sign', '-', join(context.appOutDir, appName)],
      {
        stdio: 'inherit'
      }
    )
    log(
      '[erk] mac.identity 未显式配置：已写入 ad-hoc 签名，建议在 electron-builder 配置里设置 mac.identity: "-"'
    )
  }

  const manifest = {
    ...baseManifest(context, plan, 'darwin', arch),
    electronVersion,
    headers: plan.headers,
    // 桥的来源：'kit' 或项目提供的桥源码路径。
    bridge: customBridge ? kitConfig.sparkle.bridge : 'kit',
    napiVersion: sparklePin.napiVersion,
    deploymentTarget,
    minimumSystemVersion,
    // appcast 的发布时间在打包完成时定下，收尾与汇总都照它渲染和核对：
    // 日期有了清单这个出处，appcast 里就没有只能由它自己说了算的内容。
    builtAt: new Date().toUTCString(),
    // 仅带构建号时记下：不带构建号的清单与以前完全一样。
    ...(buildVersion !== undefined && { buildVersion }),
    sparkle: {
      feedUrl: feed.url,
      publicKey: key,
      policy,
      // sparkle.signedFeed 打开时，收尾步骤签发更新源与发布说明，校验逻辑据此要求签名块存在。
      signedFeed: kitConfig.sparkle.signedFeed === true,
      // appcast 里的附件地址默认指向 GitHub；本地联调时记下覆盖值，收尾步骤照它渲染。
      downloadBase: resolveDownloadBase({ config: kitConfig })
    }
  }
  if (manifestFile) writeManifest(context.outDir, 'darwin', arch, manifest)
  return manifest
}
