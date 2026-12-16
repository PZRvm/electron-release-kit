// 发布计划：汇总校验通过后，把“发布什么、发到哪里”固化成一份文件。
// 带写权限的发布任务只需要这份文件、校验过的附件和 kit 本身——不必检出项目、安装项目依赖，
// 也就不会在有写权限的环境里运行项目代码。
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isBuildVersion } from '../plan/build-version.mjs'
import { TARGETS, isPlainObject, validateTranslations } from '../config/config.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { hashFile } from '../shared/file-hash.mjs'
import { kitVersion } from '../shared/kit.mjs'
import { CHECKSUMS_FILE } from '../plan/plan.mjs'

const PLAN_VERSION = 1

const MAC_TARGETS = TARGETS.filter((target) => target.platform === 'darwin').map(
  (target) => target.id
)

const TARGET_IDS = TARGETS.map((target) => target.id)

const isAttachmentName = (name) =>
  typeof name === 'string' && name && name !== '.' && name !== '..' && !/[\\/]/.test(name)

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
  // targets：这次发布包含的目标 id。writePlan 从 resolveTargets 写出，总是非空数组；
  // 缺省或损坏的计划会在正文对账处以裸 TypeError 炸开，未知 id 会渲染出 undefined 的平台标签，
  // 都在这里拦下。
  if (
    !Array.isArray(plan.targets) ||
    !plan.targets.length ||
    plan.targets.some((id) => !TARGET_IDS.includes(id))
  ) {
    throw new Error(`发布计划里的发布目标无效：应为非空数组，每项是 ${TARGET_IDS.join('、')} 之一`)
  }
  // compatibility：与上一版比较的结论（previous/dropped/raised）。writePlan 总是写出对象或 null；
  // 其它类型说明计划被损坏或手工改坏。旧版计划缺省没有这一项，放行。
  if (plan.compatibility != null && !isPlainObject(plan.compatibility)) {
    throw new Error('发布计划里的兼容性结论无效：应为对象或 null')
  }
  // bodyFooter：自定义的 Release 正文页脚（计划模式按同一规则重算正文时要用）。缺省页脚没有这一项。
  if (plan.bodyFooter !== undefined && typeof plan.bodyFooter !== 'string') {
    throw new Error('发布计划里的正文页脚无效：应为字符串')
  }
  if (plan.translations !== undefined) validateTranslations(plan.translations)
  if (!Array.isArray(plan.files) || !plan.files.length) throw new Error('发布计划里没有附件')
  const names = new Set()
  for (const entry of plan.files) {
    if (
      !isPlainObject(entry) ||
      !isAttachmentName(entry.name) ||
      entry.name === CHECKSUMS_FILE ||
      !Number.isInteger(entry.size) ||
      entry.size <= 0 ||
      !/^[0-9a-f]{64}$/.test(entry.sha256 || '')
    ) {
      throw new Error(`发布计划里的附件记录无效：${JSON.stringify(entry)}`)
    }
    if (names.has(entry.name)) throw new Error(`发布计划里的附件名重复：${entry.name}`)
    names.add(entry.name)
  }
  // buildVersions：带构建号的 macOS 目标各自的构建版本（应用的 CFBundleVersion）。不带构建号时没有这一项。
  if (plan.buildVersions !== undefined && !isPlainObject(plan.buildVersions)) {
    throw new Error('发布计划里的 macOS 构建版本记录无效：应为目标到构建版本的对象')
  }
  for (const [id, buildVersion] of Object.entries(plan.buildVersions ?? {})) {
    if (!MAC_TARGETS.includes(id) || !isBuildVersion(buildVersion)) {
      throw new Error(
        `发布计划里的 macOS 构建版本记录无效：${id} → ${JSON.stringify(buildVersion)}`
      )
    }
  }
  // carried：放行停发/提高后带进来的上一版产物记录。没有带进来时没有这一项。
  if (plan.carried !== undefined) {
    if (!Array.isArray(plan.carried)) throw new Error('发布计划里的过渡记录无效：应为数组')
    for (const entry of plan.carried) {
      assertCarriedRecord(entry)
      if (
        !Number.isInteger(entry.size) ||
        entry.size <= 0 ||
        !/^[0-9a-f]{64}$/.test(entry.sha256 || '')
      ) {
        throw new Error(`发布计划里的过渡记录无效：${JSON.stringify(entry)}`)
      }
    }
  }
  return plan
}

/** 一条过渡记录：name 是附件名（不能带路径），from 是它来自哪一版。 */
function assertCarriedRecord(entry) {
  if (
    !isPlainObject(entry) ||
    !isAttachmentName(entry.name) ||
    typeof entry.from !== 'string' ||
    !STABLE_VERSION.test(entry.from)
  ) {
    throw new Error(`发布计划里的过渡记录无效：${JSON.stringify(entry)}`)
  }
}

/** 写出发布计划：逐个记录附件的大小与 SHA-256，发布时据此确认拿到的是校验过的那一份。 */
export async function writeReleasePlan(file, release) {
  const entryOf = async (name) => {
    const path = join(release.directory, name)
    return { name, size: lstatSync(path).size, sha256: await hashFile(path) }
  }
  const files = await Promise.all(release.files.map(entryOf))
  const recorded = new Map(files.map((entry) => [entry.name, entry]))
  // 带进来的上一版产物：from 来自过渡准备，大小与 SHA-256 取自发布目录里的那一份（与附件记录同一次计算）。
  const carried = []
  for (const { name, from } of release.carried ?? []) {
    assertCarriedRecord({ name, from })
    const entry = recorded.get(name) ?? (await entryOf(name))
    carried.push({ name, from, size: entry.size, sha256: entry.sha256 })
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
    // 自定义页脚随计划走：发布任务不读项目配置，核对正文时按同一规则重算（release-commands 的
    // assertPlannedBody）。缺省页脚（空字符串）不写这一项，计划与以前逐字节相同。
    ...(release.translations && { translations: release.translations }),
    ...(release.bodyFooter && { bodyFooter: release.bodyFooter }),
    ...(release.buildVersions && { buildVersions: release.buildVersions }),
    ...(carried.length && { carried }),
    files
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
  // 带构建号时计划里记着各 macOS 架构的构建版本：附件里的 appcast 必须写着同一个 sparkle:version，
  // 两个记录出自同一次汇总，对不上说明计划被改动过。
  for (const [id, buildVersion] of Object.entries(plan.buildVersions ?? {})) {
    const file = `appcast-${id.slice('mac-'.length)}.xml`
    const path = join(directory, file)
    if (!expected.has(file)) {
      throw new Error(`发布计划与附件不一致：${id} 记录了构建版本，但附件清单里没有 ${file}`)
    }
    // 文件缺失或不是普通文件由下面的逐个核对去报。
    const present = lstatSync(path, { throwIfNoEntry: false })?.isFile()
    const actual = present
      ? /<sparkle:version>([^<]*)<\/sparkle:version>/.exec(readFileSync(path, 'utf8'))?.[1]
      : undefined
    if (present && actual !== buildVersion) {
      throw new Error(
        `发布计划与附件不一致：${file} 的 sparkle:version 是 ${actual}，计划里记录的构建版本是 ${buildVersion}`
      )
    }
  }
  for (const [name, entry] of expected) {
    const path = join(directory, name)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat?.isFile()) throw new Error(`缺少发布计划里的附件：${name}`)
    if (stat.size !== entry.size || (await hashFile(path)) !== entry.sha256) {
      throw new Error(`附件与发布计划不一致（大小或 SHA-256 不同）：${name}`)
    }
  }
  return expected
}
