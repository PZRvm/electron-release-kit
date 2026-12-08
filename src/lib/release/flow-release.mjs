// erk collect / checksums / publish：发布阶段使用的命令。
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { resolveTargets } from '../config/config.mjs'
import { checkCompatibility } from './compatibility.mjs'
import { carryoverForValidation, prepareCarryover } from './carryover.mjs'
import {
  collectAssets,
  createApi,
  git,
  publishRelease,
  renderReleaseBody
} from './github-release.mjs'
import { manifestPath } from '../plan/manifest.mjs'
import { loadPlan } from '../plan/plan.mjs'
import { readPlanReleaseNotes } from '../update/release-notes.mjs'
import { readReleasePlan, verifyPlannedAssets, writeReleasePlan } from './release-plan.mjs'
import { kitVersion } from '../sparkle/sparkle-sdk.mjs'
import { assertPublicRepository } from '../update/update-source.mjs'
import {
  installerDirectory,
  prepareUpdateAssets,
  validateUpdateAssets
} from '../update/update-assets.mjs'
export { versionCommand } from './version-gate.mjs'

const PLATFORM_LABELS = {
  'darwin-arm64': 'macOS Apple Silicon（arm64）',
  'darwin-x64': 'macOS Intel（x64）',
  'win32-x64': 'Windows x64',
  'win32-arm64': 'Windows ARM64（arm64）',
  'linux-x64': 'Linux x64（AppImage）',
  'linux-arm64': 'Linux arm64（AppImage）'
}

async function loadReleaseContext(artifactsDir, api, { collecting = false } = {}) {
  const context = await loadPlan()
  const targets = resolveTargets(context.kitConfig)
  const body = readPlanReleaseNotes(context).body
  // 私有仓库发不出自动更新；汇总在访问历史发布、写输出之前就拒绝。
  if (collecting) assertPublicRepository(api, context.plan.repository)
  const appcasts = {}
  if (artifactsDir) {
    const root = resolve(artifactsDir)
    for (const target of targets) {
      if (target.platform !== 'darwin') continue
      const folder = installerDirectory(root, target, targets.length)
      const file = manifestPath(folder, target.platform, target.arch)
      if (existsSync(file)) appcasts[target.arch] = JSON.parse(readFileSync(file, 'utf8'))
    }
  }
  const release = { ...context, body, targets, appcasts }
  return { ...release, compatibility: checkClientCompatibility(release, api) }
}

/** Release 正文：发布说明加页脚，安装包清单取自声明的目标。 */
function releaseBodyOf(context, commit) {
  const { plan, targets, kitConfig } = context
  return renderReleaseBody({
    notes: context.body,
    productName: plan.productName,
    version: plan.version,
    repository: plan.repository,
    commit,
    platforms: targets.map((target) => PLATFORM_LABELS[`${target.platform}-${target.arch}`]),
    footer: kitConfig.release.bodyFooter
  })
}

// 与上一个公开版本比较：停发某个架构、提高 macOS 的最低系统版本，都会让老客户端收不到更新，默认拒绝。
function checkClientCompatibility(context, api) {
  const { plan, targets, kitConfig, appcasts } = context
  const result = checkCompatibility({
    repository: plan.repository,
    version: plan.version,
    targets,
    appcasts,
    release: kitConfig.release,
    api
  })
  for (const id of result.dropped) {
    console.warn(
      `[erk] 已放行：这次发布不再包含上一版（v${result.previous}）发布过的目标 ${id}，它的老用户收不到更新`
    )
  }
  for (const item of result.raised) {
    console.warn(
      `[erk] 已放行：${item.target} 的最低系统版本从 ${item.from} 提高到 ${item.to}，旧系统上的用户收不到更新`
    )
  }
  return result
}

/** 把“发布什么、发到哪里”写成发布计划：带写权限的发布任务只认它，不检出项目、不运行项目代码。 */
async function writePlan(planFile, context, { directory, files, carried }) {
  const { appcasts, compatibility, plan, targets } = context
  // previousRelease 是整个 Release 对象：附件清单已经是它的内容，计划里只记结论。
  const recorded = compatibility && {
    previous: compatibility.previous,
    dropped: compatibility.dropped,
    raised: compatibility.raised
  }
  const commit = git(['rev-parse', 'HEAD'])
  // 带构建号的 macOS 目标：记下各架构的构建版本（应用的 CFBundleVersion）。不带构建号时没有这一项，
  // 发布计划与以前逐字节相同。
  const buildVersions = Object.fromEntries(
    targets.flatMap(({ id, platform, arch }) =>
      platform === 'darwin' && typeof appcasts[arch]?.buildVersion === 'string'
        ? [[id, appcasts[arch].buildVersion]]
        : []
    )
  )
  return writeReleasePlan(resolve(planFile), {
    directory,
    files,
    repository: { owner: plan.repository.owner, repo: plan.repository.repo },
    version: plan.version,
    baseName: plan.baseName,
    productName: plan.productName,
    commit,
    body: releaseBodyOf(context, commit),
    targets: targets.map((target) => target.id),
    compatibility: recorded,
    carried: carried?.carried,
    ...(Object.keys(buildVersions).length && { buildVersions })
  })
}

/**
 * 汇总各构建目标的产物：逐份验签后放进同一个目录，再做一次完整性校验，最后与上一个公开版本比较。
 * planFile 给出时再写一份发布计划，供带写权限的发布任务使用。
 */
export async function collectCommand(input, output, { planFile, api = createApi(), run } = {}) {
  const context = await loadReleaseContext(input, api, { collecting: true })
  const { plan, body, targets, compatibility } = context
  // signedFeed 与“提高最低系统版本”的组合不支持：插入上一版条目需要重签更新源，汇总步骤没有私钥。
  if (compatibility.raised.length && context.kitConfig.sparkle.signedFeed) {
    throw new Error(
      'sparkle.signedFeed 与 allowRaisedMinimumSystemVersion 不能同时使用：给 appcast 插入上一版条目需要重签更新源，而汇总步骤拿不到私钥'
    )
  }
  const outputDir = resolve(output)
  mkdirSync(dirname(outputDir), { recursive: true })
  const carriedDir = mkdtempSync(join(dirname(outputDir), '.erk-carryover-'))
  let carried
  let assets
  try {
    carried = await prepareCarryover({
      api,
      repository: plan.repository,
      compatibility,
      targets,
      plan,
      staging: carriedDir,
      run
    })
    assets = (await prepareUpdateAssets(resolve(input), outputDir, plan, body, targets, carried))
      .assets
    if (planFile) {
      await writePlan(planFile, context, { directory: outputDir, files: assets, carried })
    }
  } finally {
    rmSync(carriedDir, { recursive: true, force: true })
  }
  console.log(`[erk] 已汇总并校验 ${assets.length} 个附件：${output}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### 更新附件校验通过\n\n${assets.map((file) => `- \`${file}\``).join('\n')}\n`
    )
  }
}

/** 校验直接发布所用的附件，也支持在本地没有发布计划时演练。 */
async function preparePublish(directory, artifactsDir, api) {
  const context = await loadReleaseContext(artifactsDir, api)
  const { plan, body, targets, appcasts, compatibility } = context
  const carried = await carryoverForValidation({
    api,
    repository: plan.repository,
    compatibility,
    plan,
    targets
  })
  const files = await validateUpdateAssets(directory, {
    plan,
    notes: body,
    targets,
    appcasts,
    carried
  })
  return { ...context, files, carried }
}

/** 演练和正式发布共用同一份计划校验。 */
async function verifiedRelease(directory, planFile) {
  const plan = readReleasePlan(planFile)
  if (plan.kitVersion.split('.')[0] !== kitVersion.split('.')[0]) {
    throw new Error(
      `发布计划由 electron-release-kit ${plan.kitVersion} 生成，执行发布的是 ${kitVersion}：两者的大版本必须相同`
    )
  }
  const verified = await verifyPlannedAssets(directory, plan)
  return { plan, verified }
}

/**
 * 只生成 SHA256SUMS.txt，不创建标签和 Release；用于发布流程演练。
 * planFile 给出时，顺带演练发布任务要做的事：回读发布计划并核对附件与计划一致。
 */
export async function checksumsCommand(
  directory,
  artifactsDir,
  { planFile, api = createApi() } = {}
) {
  const output = resolve(directory)
  const planPath = planFile && resolve(planFile)
  const hasPlan = planPath && existsSync(planPath)
  // collect 已经核对渠道清单与签名。仅给出已有计划时，演练与正式发布一样只认计划和附件。
  const context = artifactsDir || !hasPlan ? await preparePublish(output, artifactsDir, api) : null
  let planned = null
  let assets
  if (hasPlan) {
    const { plan, verified } = await verifiedRelease(output, planPath)
    assets = await collectAssets(
      output,
      context?.files ?? plan.files.map((file) => file.name),
      verified
    )
    console.log(`[erk] 发布计划与附件核对一致：${planFile}`)
  } else {
    assets = await collectAssets(output, context.files)
    if (planPath) {
      planned = await writePlan(planPath, context, {
        directory: output,
        files: context.files,
        carried: context.carried
      })
      console.log(`[erk] 已写出发布计划：${planFile}`)
    }
  }
  console.log(`[erk] 已生成 SHA256SUMS.txt，共 ${assets.length} 个附件（演练模式，未发布）`)
  return planned
}

/** 原子发布：建标签、建草稿、上传并逐个对账，全部一致后才公开。publish 与 api 只在测试里替换。 */
export async function publishCommand(
  directory,
  artifactsDir,
  { publish = publishRelease, api = createApi(), planFile } = {}
) {
  const output = resolve(directory)
  if (planFile) {
    const { plan, verified } = await verifiedRelease(output, resolve(planFile))
    return publish({
      directory: output,
      files: plan.files.map((entry) => entry.name),
      verifiedAssets: verified,
      repository: plan.repository,
      commit: plan.commit,
      version: plan.version,
      productName: plan.productName,
      body: plan.body,
      api
    })
  }
  const context = await preparePublish(output, artifactsDir, api)
  const { plan, files } = context
  const commit = git(['rev-parse', 'HEAD'])
  return publish({
    directory: output,
    files,
    repository: plan.repository,
    commit,
    version: plan.version,
    productName: plan.productName,
    body: releaseBodyOf(context, commit),
    api
  })
}
