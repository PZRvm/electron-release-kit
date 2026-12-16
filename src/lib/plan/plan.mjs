// 把消费方的 package.json、electron-builder 配置和 release-kit.config 汇总为一份发布计划，
// 供打包钩子、appcast 生成、附件校验和发布共用，保证各环节使用同一组名称与地址。
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadBuilderConfig } from '../config/builder-config.mjs'
import { loadKitConfig, resolveBaseName, resolveRepository } from '../config/config.mjs'
import { resolveElectronHeaders } from '../macos/electron-headers.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { readManifest } from './manifest.mjs'

export const CHECKSUMS_FILE = 'SHA256SUMS.txt'
export const ARTIFACT_PLATFORM = { darwin: 'mac', win32: 'win', linux: 'linux' }

export function readPackage(projectDir = process.cwd()) {
  const file = resolve(projectDir, 'package.json')
  let pkg
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    // 读不到文件时让 ENOENT 照常带上 code 抛出；解析坏了才换成带路径的业务错误。
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`package.json 不是有效的 JSON（${file}）：${error.message}`)
  }
  if (typeof pkg.version !== 'string' || !STABLE_VERSION.test(pkg.version)) {
    throw new Error(`发布需要稳定版本号（例如 1.0.2），当前 package.json 为 ${pkg.version}`)
  }
  if (typeof pkg.name !== 'string' || !pkg.name) throw new Error('package.json 缺少 name')
  return pkg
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
      // baseName 一并跟随清单：版本覆盖时产物名来自 manifest.baseName，计划对象里留下的
      // 也必须是同一个值，否则 baseName 与 artifacts 各说各话。
      baseName: manifest.baseName,
      version: manifest.version,
      artifacts: artifactNames(manifest.baseName, manifest.version)
    }
  }
}

/**
 * 应用目录里的全部输入：kit 配置、package.json、electron-builder 配置（builder：{ config, file, format }），
 * 以及由它们汇总出的发布计划。erk build / mac-artifacts / artifact-list / collect 都从这里起步，
 * 各环节用的才是同一组名称与地址。configPath 是 erk build 用过的 --config，后续命令沿用同一份配置；
 * 不给时按 electron-builder 的规则查找。
 */
export async function loadPlan(configPath, projectDir = process.cwd()) {
  const { config: kitConfig } = await loadKitConfig(projectDir)
  // 只用 Sparkle 的项目有自己的发布流程：kit 只在 afterPack 里嵌入 Sparkle，
  // 下面这些命令都假定附件发到 GitHub，对它没有意义。
  if (kitConfig.sparkleOnly) {
    throw new Error(
      'sparkleOnly 模式下 kit 只负责在 afterPack 里嵌入 Sparkle，不提供 erk build 和发布命令。请直接运行 electron-builder，并在它的配置里设置 afterPack: electron-release-kit/after-pack'
    )
  }
  const pkg = readPackage(projectDir)
  const builder = await loadBuilderConfig(projectDir, configPath)
  return {
    projectDir,
    kitConfig,
    pkg,
    builder,
    plan: resolvePlan({ builderConfig: builder.config, pkg, kitConfig, projectDir })
  }
}

// electron-builder 的 ${arch} 在 Linux x64 上展开为 x86_64，arm64 不变；文件名沿用它的写法。
const LINUX_ARCH = { x64: 'x86_64', arm64: 'arm64' }

/** 安装包与更新清单的文件名约定。 */
export function artifactNames(baseName, version) {
  return {
    mac: (arch) => ({
      zip: `${baseName}-${version}-mac-${arch}.zip`,
      dmg: `${baseName}-${version}-mac-${arch}.dmg`,
      appcast: `appcast-${arch}.xml`
    }),
    win: (arch) => ({
      exe: `${baseName}-${version}-win-${arch}-setup.exe`,
      blockmap: `${baseName}-${version}-win-${arch}-setup.exe.blockmap`,
      latest: 'latest.yml'
    }),
    // electron-updater 在 Linux 上按架构读各自的清单，x64 的清单文件名不带架构。
    linux: (arch) => ({
      appImage: `${baseName}-${version}-linux-${LINUX_ARCH[arch]}.AppImage`,
      blockmap: `${baseName}-${version}-linux-${LINUX_ARCH[arch]}.AppImage.blockmap`,
      latest: arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`
    }),
    notes: `release-notes-v${version}.md`
  }
}

/** electron-builder 的 artifactName 模板，展开后与 artifactNames 一致。 */
export function artifactTemplates(baseName) {
  return {
    mac: `${baseName}-\${version}-mac-\${arch}.\${ext}`,
    win: `${baseName}-\${version}-win-\${arch}-setup.\${ext}`,
    linux: `${baseName}-\${version}-linux-\${arch}.\${ext}`
  }
}

/** 某个目标在 artifactNames 里对应的那一组文件：mac 是 zip / dmg / appcast，其余平台是安装包与更新清单。 */
export function targetArtifacts(names, target) {
  return names[ARTIFACT_PLATFORM[target.platform]](target.arch)
}

/** Windows 与 Linux 的安装包：更新清单指向的文件。macOS 没有这一项。 */
export function installerOf(artifacts) {
  return artifacts.exe ?? artifacts.appImage
}

export function buildArtifactFiles(names, target) {
  const artifacts = targetArtifacts(names, target)
  return {
    required: artifacts.zip
      ? [artifacts.zip, artifacts.dmg, artifacts.appcast]
      : [installerOf(artifacts), artifacts.latest],
    optional: artifacts.blockmap ? [artifacts.blockmap] : []
  }
}

export function resolvePlan({
  builderConfig = {},
  pkg,
  kitConfig,
  projectDir = process.cwd(),
  env = process.env,
  sparkleOnly = false
}) {
  // 只用 Sparkle（打包钩子的计划）：kit 不替这个项目发布附件，不拿包名去拼安装包文件名，
  // 也不要求 publish 是 GitHub 或能确定仓库地址——只要更新源和下载基址都显式给出了。
  const baseName = sparkleOnly
    ? kitConfig.artifacts.baseName || pkg.name
    : resolveBaseName(kitConfig, pkg)
  const repository = resolveRepository({
    publish: builderConfig.publish,
    pkg,
    env,
    optional: sparkleOnly
  })
  // electron-builder 的平台级 publish 会整体取代顶层配置：某个平台若指向别的仓库，
  // 那个平台的安装包就会去别处查更新。各平台解析出的仓库必须与这次发布的目标是同一个。
  for (const platform of ['mac', 'win', 'linux']) {
    const override = builderConfig[platform]?.publish
    if (override === undefined) continue
    const resolved = resolveRepository({ publish: override, pkg, env, optional: sparkleOnly })
    if (
      repository &&
      resolved &&
      (resolved.owner !== repository.owner || resolved.repo !== repository.repo)
    ) {
      throw new Error(
        `${platform}.publish 指向 ${resolved.owner}/${resolved.repo}，与这次发布的 ${repository.owner}/${repository.repo} 不一致：该平台的安装包会去前者查更新。请改成同一个仓库，或去掉 ${platform}.publish`
      )
    }
  }
  return {
    projectDir,
    name: pkg.name,
    baseName,
    version: pkg.version,
    productName: builderConfig.productName || pkg.productName || pkg.name,
    repository,
    outDir: resolve(projectDir, builderConfig.directories?.output || 'dist'),
    headers: resolveElectronHeaders(kitConfig.sparkle.headers, projectDir),
    deploymentTarget: kitConfig.sparkle.deploymentTarget,
    artifacts: artifactNames(baseName, pkg.version)
  }
}
