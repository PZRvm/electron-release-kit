// erk version / collect / checksums / publish：发布阶段使用的命令。
// version 是版本门禁，只用 Node 内置模块，可在 npm ci 之前运行。
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadBuilderConfig } from './builder-config.mjs'
import { TARGETS, loadKitConfig, resolveTargets } from './config.mjs'
import { collectAssets, git, publishRelease, renderReleaseBody } from './github-release.mjs'
import { manifestPath } from './manifest.mjs'
import { readPackage, resolvePlan } from './plan.mjs'
import { readReleaseNotes } from './release-notes.mjs'
import { installerFolder, prepareUpdateAssets, validateUpdateAssets } from './update-assets.mjs'
import { checkVersion } from './version-gate.mjs'
import { kitVersion } from './sparkle-sdk.mjs'

const PLATFORM_LABELS = {
  'darwin-arm64': 'macOS Apple Silicon（arm64）',
  'darwin-x64': 'macOS Intel（x64）',
  'win32-x64': 'Windows x64',
  'win32-arm64': 'Windows ARM64（arm64）',
  'linux-x64': 'Linux x64（AppImage）',
  'linux-arm64': 'Linux arm64（AppImage）'
}

/** 版本门禁：输出 version、base_name、publish、kit_major 与各目标的开关，供后续任务使用。 */
export async function versionCommand({ dryRun = false } = {}) {
  const { config } = await loadKitConfig(process.cwd())
  const result = checkVersion({ config, dryRun })
  if (process.env.GITHUB_OUTPUT) {
    const kitMajor = kitVersion.split('.')[0]
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${result.version}\nbase_name=${result.baseName}\npublish=${result.publish}\nkit_major=${kitMajor}\nreason=${result.reason}\n`
    )
    // 工作流据此跳过未声明目标的构建任务。
    for (const { id } of TARGETS) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `build_${id.replaceAll('-', '_')}=${result.targets.includes(id)}\n`
      )
    }
  }
  console.log(result.reason)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.reason}\n`)
  return result
}

async function loadReleaseContext() {
  const projectDir = process.cwd()
  const { config: kitConfig } = await loadKitConfig(projectDir)
  const { config } = await loadBuilderConfig(projectDir)
  const plan = resolvePlan({
    builderConfig: config,
    pkg: readPackage(projectDir),
    kitConfig,
    projectDir
  })
  const { body } = readReleaseNotes(plan.version, kitConfig.releaseNotes, {
    root: projectDir,
    repository: plan.repository
  })
  return { projectDir, kitConfig, plan, body, targets: resolveTargets(kitConfig) }
}

// appcast 的最低系统版本以各构建写下的清单为准。
function appcastsFrom(artifactsDir, plan, targets) {
  const appcasts = {}
  for (const target of targets) {
    if (target.platform !== 'darwin') continue
    const folder = join(artifactsDir, installerFolder(target))
    const file = manifestPath(folder, target.platform, target.arch)
    if (!existsSync(file)) continue
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    appcasts[target.arch] = { minimumSystemVersion: manifest.minimumSystemVersion }
  }
  return appcasts
}

async function validateReleaseAssets(directory, artifactsDir) {
  const context = await loadReleaseContext()
  const { plan, body, targets } = context
  const files = validateUpdateAssets(directory, {
    plan,
    notes: body,
    targets,
    appcasts: artifactsDir ? appcastsFrom(resolve(artifactsDir), plan, targets) : {}
  })
  return { ...context, files }
}

/** 汇总各构建目标的产物：逐份验签后放进同一个目录，再做一次完整性校验。 */
export async function collectCommand(input, output) {
  const { plan, body, targets } = await loadReleaseContext()
  const { assets } = prepareUpdateAssets(resolve(input), resolve(output), plan, body, targets)
  console.log(`[erk] 已汇总并校验 ${assets.length} 个附件：${output}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### 更新附件校验通过\n\n${assets.map((file) => `- \`${file}\``).join('\n')}\n`
    )
  }
}

/**
 * 发布前的全部准备：校验附件、定位提交、生成 Release 正文。
 * 演练与正式发布共用这一段，发布路径上的错误才会在演练里提前暴露。
 */
async function preparePublish(directory, artifactsDir) {
  const { plan, body, files, kitConfig, targets } = await validateReleaseAssets(
    resolve(directory),
    artifactsDir
  )
  const commit = git(['rev-parse', 'HEAD'])
  const releaseBody = renderReleaseBody({
    notes: body,
    productName: plan.productName,
    version: plan.version,
    repository: plan.repository,
    commit,
    platforms: targets.map((target) => PLATFORM_LABELS[`${target.platform}-${target.arch}`]),
    footer: kitConfig.release.bodyFooter
  })
  return { plan, files, commit, releaseBody }
}

/** 只生成 SHA256SUMS.txt，不创建标签和 Release；用于发布流程演练。 */
export async function checksumsCommand(directory, artifactsDir) {
  const { files } = await preparePublish(resolve(directory), artifactsDir)
  const assets = collectAssets(resolve(directory), files)
  console.log(`[erk] 已生成 SHA256SUMS.txt，共 ${assets.length} 个附件（演练模式，未发布）`)
}

/** 原子发布：建标签、建草稿、上传并逐个对账，全部一致后才公开。publish 只在测试里替换。 */
export async function publishCommand(directory, artifactsDir, { publish = publishRelease } = {}) {
  const { plan, files, commit, releaseBody } = await preparePublish(
    resolve(directory),
    artifactsDir
  )
  return publish({
    directory: resolve(directory),
    files,
    repository: plan.repository,
    commit,
    version: plan.version,
    productName: plan.productName,
    body: releaseBody
  })
}
