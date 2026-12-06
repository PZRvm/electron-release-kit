// 发布计划：汇总校验通过后，把“发布什么、发到哪里”固化成一份文件。
// 带写权限的发布任务只需要这份文件、校验过的附件和 kit 本身——不必检出项目、安装项目依赖，
// 也就不会在有写权限的环境里运行项目代码。
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STABLE_VERSION, hashFile, kitVersion } from './sparkle-sdk.mjs'
import { CHECKSUMS_FILE } from './update-assets.mjs'

export const PLAN_VERSION = 1

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** 计划文件的结构检查：缺字段、类型不对、格式版本不认识，都在这里拦下。 */
export function parseReleasePlan(text) {
  let plan
  try {
    plan = JSON.parse(text)
  } catch {
    throw new Error('发布计划不是合法的 JSON')
  }
  if (!isPlainObject(plan) || plan.planVersion !== PLAN_VERSION) {
    throw new Error(`发布计划的格式版本不受支持（kit 只认识第 ${PLAN_VERSION} 版）`)
  }
  for (const key of ['kitVersion', 'version', 'baseName', 'productName', 'commit', 'body']) {
    if (typeof plan[key] !== 'string' || !plan[key]) throw new Error(`发布计划缺少 ${key}`)
  }
  if (!STABLE_VERSION.test(plan.version)) throw new Error(`发布计划里的版本号无效：${plan.version}`)
  if (
    !isPlainObject(plan.repository) ||
    !/^[\w.-]+$/.test(plan.repository.owner || '') ||
    !/^[\w.-]+$/.test(plan.repository.repo || '')
  ) {
    throw new Error('发布计划缺少合法的目标仓库')
  }
  if (!/^[0-9a-f]{40}$/.test(plan.commit)) throw new Error('发布计划里的提交号无效')
  if (!Array.isArray(plan.files) || !plan.files.length) throw new Error('发布计划里没有附件')
  for (const entry of plan.files) {
    if (
      !isPlainObject(entry) ||
      typeof entry.name !== 'string' ||
      !entry.name ||
      /[\\/]|\.\./.test(entry.name) ||
      entry.name === CHECKSUMS_FILE ||
      !Number.isInteger(entry.size) ||
      entry.size <= 0 ||
      !/^[0-9a-f]{64}$/.test(entry.sha256 || '')
    ) {
      throw new Error(`发布计划里的附件记录无效：${JSON.stringify(entry)}`)
    }
  }
  return plan
}

/** 写出发布计划：逐个记录附件的大小与 SHA-256，发布时据此确认拿到的是校验过的那一份。 */
export async function writeReleasePlan(file, release) {
  const entryOf = async (name) => {
    const path = join(release.directory, name)
    return { name, size: lstatSync(path).size, sha256: await hashFile(path) }
  }
  const plan = {
    planVersion: PLAN_VERSION,
    kitVersion,
    repository: { owner: release.repository.owner, repo: release.repository.repo },
    version: release.version,
    baseName: release.baseName,
    productName: release.productName,
    commit: release.commit,
    body: release.body,
    targets: release.targets,
    compatibility: release.compatibility ?? null,
    files: await Promise.all(release.files.map(entryOf))
  }
  parseReleasePlan(JSON.stringify(plan))
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`)
  return plan
}

export function readReleasePlan(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`找不到发布计划 ${file}：erk collect 时请加 --plan 生成它`)
    }
    throw error
  }
  return parseReleasePlan(text)
}

/**
 * 确认目录里的附件就是计划里记录的那一份：逐个核对大小与 SHA-256，
 * 且除了它们与每次重新生成的 SHA256SUMS.txt 之外没有别的文件。
 */
export async function verifyPlannedAssets(directory, plan) {
  const expected = new Map(plan.files.map((entry) => [entry.name, entry]))
  // 计划里的版本必须与附件对得上：发布说明的文件名里带着版本号。
  if (!expected.has(`release-notes-v${plan.version}.md`)) {
    throw new Error(
      `发布计划与附件不一致：附件清单里没有 v${plan.version} 的发布说明，计划可能被改动过或与附件不是同一次汇总的`
    )
  }
  const extra = readdirSync(directory).filter(
    (name) => !expected.has(name) && name !== CHECKSUMS_FILE
  )
  if (extra.length) throw new Error(`附件目录里有发布计划之外的文件：${extra.join('、')}`)
  for (const [name, entry] of expected) {
    const path = join(directory, name)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat?.isFile()) throw new Error(`缺少发布计划里的附件：${name}`)
    if (stat.size !== entry.size || (await hashFile(path)) !== entry.sha256) {
      throw new Error(`附件与发布计划不一致（大小或 SHA-256 不同）：${name}`)
    }
  }
}
