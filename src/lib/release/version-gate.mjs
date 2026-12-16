// 版本门禁：确认这次合并是否需要发版、版本号是否合法可用。
// 只使用 Node 内置模块，可在 npm ci 之前运行。
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TARGETS, loadKitConfig, resolveBaseName, resolveTargets } from '../config/config.mjs'
import { createApi, git, getReleaseByTag } from './github-release.mjs'
import { readReleaseNotes } from '../update/release-notes.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { kitVersion } from '../shared/kit.mjs'
import { compareVersions } from '../shared/versions.mjs'

/** 应用所在仓库的根目录；当前目录不在 git 仓库里时返回它本身。 */
function repoRoot(cwd) {
  try {
    return git(['rev-parse', '--show-toplevel'], { cwd })
  } catch {
    return cwd
  }
}

/**
 * 门禁读 Release 状态的仓库。发布由工作流所在仓库的令牌完成，令牌也只对它有效，
 * 所以优先用 GITHUB_REPOSITORY（Actions 里始终存在）；本地运行时退回 origin 远程地址。
 */
export function resolveGateRepository({ env = process.env, cwd = process.cwd() } = {}) {
  const name = env.GITHUB_REPOSITORY
  if (typeof name === 'string' && /^[\w.-]+\/[\w.-]+$/.test(name)) {
    const [owner, repo] = name.split('/')
    return { owner, repo }
  }
  let url = ''
  try {
    url = git(['remote', 'get-url', 'origin'], { cwd })
  } catch {
    url = ''
  }
  const match = url.match(
    /^(?:https?:\/\/|ssh:\/\/)?(?:[\w.-]+@)?github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git|\/)?$/
  )
  if (match) return { owner: match[1], repo: match[2] }
  throw new Error(
    '无法确定发布到哪个 GitHub 仓库：请设置 GITHUB_REPOSITORY，或给仓库配置 origin 远程地址'
  )
}

function isAncestor(commit, cwd) {
  try {
    git(['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd })
    return true
  } catch {
    return false
  }
}

/**
 * 标签已在别的提交上、发布输入也没有变化：要不要发布取决于 GitHub 上这个版本的 Release 处在哪种状态。
 *   已公开    跳过。
 *   只有标签 / 还是草稿   上次发布建好标签后中断了。不跳过：从标签所在的提交补发，
 *            发布任务自己会续上已有的草稿、只补传缺的附件。
 * 注意：CI 里门禁的令牌只有 contents:read，GitHub 的 Release 列表接口对没有推送权限的调用者
 * 不返回草稿，所以 CI 里草稿会被认成“只有标签”。两种状态的处置相同（都从标签所在的提交补发），
 * 发布任务续上已有草稿、只补传缺的附件；文案的差异只在本地带推送权限令牌的运行里出现。
 * 补发构建的是标签所在的提交，所以它必须在当前分支的历史里，版本号也必须与标签一致。
 */
function decideAfterTag({ tag, version, cwd, api, repository }) {
  let release
  try {
    release = getReleaseByTag(api, `repos/${repository.owner}/${repository.repo}`, tag)
  } catch (error) {
    throw new Error(
      `无法确认 ${tag} 的 Release 是否已公开：${error.message}。确认它需要 GitHub 的读取权限，请提供只读的 GH_TOKEN；本地只看版本号可以用 --dry-run`,
      { cause: error }
    )
  }
  if (release && !release.draft) {
    return {
      publish: false,
      ref: '',
      reason: `${tag} 已发布，应用与打包文件无变化，跳过安装包构建与 Release`
    }
  }
  const ref = git(['rev-parse', `${tag}^{}`], { cwd })
  if (!isAncestor(ref, cwd)) {
    throw new Error(
      `${tag} 的标签所在的提交不在当前分支的历史里，拒绝补发：请删除这个标签后重新运行`
    )
  }
  // 应用目录相对仓库根目录的路径（monorepo 里是子目录），用它取标签所在提交里的 package.json。
  let prefix = ''
  try {
    prefix = git(['rev-parse', '--show-prefix'], { cwd })
  } catch {
    prefix = ''
  }
  const tagged = JSON.parse(git(['show', `${ref}:${prefix}package.json`], { cwd }))
  if (tagged.version !== version) {
    throw new Error(
      `${tag} 的标签所在的提交里版本号是 ${tagged.version}，与标签不符，拒绝补发：请删除这个标签后重新运行`
    )
  }
  const state = release ? 'Release 还是草稿、没有公开' : '只有标签、没有 Release'
  return {
    publish: true,
    ref,
    reason: `${tag} 的标签已存在，但${state}：应用与打包文件无变化，从标签所在的提交 ${ref.slice(0, 7)} 补发`
  }
}

/**
 * dryRun 供发布流程演练使用：跳过与 tag 相关的判断，其余校验照常。
 * 返回 { version, baseName, publish, ref, targets, reason }，ref 是补发时要构建的提交，其余情况为空。
 */
export function checkVersion({
  config,
  cwd = process.cwd(),
  dryRun = false,
  api = createApi(),
  repository,
  env = process.env
}) {
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !STABLE_VERSION.test(pkg.version)) {
    throw new Error(`发布需要稳定版本号，例如 1.0.2（当前：${pkg.version}）`)
  }
  const baseName = resolveBaseName(config, pkg)
  const lockFile = join(cwd, 'package-lock.json')
  if (existsSync(lockFile)) {
    const lock = JSON.parse(readFileSync(lockFile, 'utf8'))
    if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
      throw new Error('package.json 与 package-lock.json 版本不一致，请使用 npm version 更新')
    }
  }
  // 发布说明在这里就校验，缺文件不必等到构建结束才发现。
  readReleaseNotes(pkg.version, config.releaseNotes, {
    root: cwd,
    repository: { owner: 'owner', repo: 'repo' }
  })
  const { version } = pkg
  const tag = `v${version}`
  let publish = true
  let ref = ''
  const gitIn = (args) => git(args, { cwd })
  const head = gitIn(['rev-parse', 'HEAD'])
  let reason = `发布版本：${tag}，提交：${head}`
  if (!dryRun) {
    const tags = gitIn(['tag', '--list', 'v*']).split('\n').filter(Boolean)
    if (tags.includes(tag) && gitIn(['rev-parse', `${tag}^{}`]) !== head) {
      // CI、文档等改动不产生新安装包；应用或打包输入变化仍必须更新版本。
      const pathspec = config.releaseInputs.paths.length
        ? config.releaseInputs.paths
        : ['.', ...config.releaseInputs.ignore.map((item) => `:(exclude,glob)${item}`)]
      // 变更检测在仓库根目录执行、覆盖整个仓库，而不是只看当前目录（monorepo 里是应用的子目录）：
      // 应用依赖的共享包、根目录的 lockfile 变了，应用同样需要重新发布，不能被当成“纯文档改动”跳过。
      // 路径一律相对仓库根目录；仓库可能不存在（例如只用 git init 建了一半），那时退回当前目录。
      const changed = gitIn(['-C', repoRoot(cwd), 'diff', '--name-only', tag, '--', ...pathspec])
      if (changed) {
        const files = changed.split('\n')
        throw new Error(
          `${tag} 已被使用且应用或打包文件发生变化，请先更新版本号。变化的文件：${files.slice(0, 5).join('、')}${files.length > 5 ? ' 等' : ''}`
        )
      }
      // 标签在、发布输入没变：只有这个版本已经公开才跳过，否则是上次发布中断了，要补发。
      const decided = decideAfterTag({
        tag,
        version,
        cwd,
        api,
        repository: repository ?? resolveGateRepository({ env, cwd })
      })
      publish = decided.publish
      ref = decided.ref
      reason = decided.reason
    }
    for (const existing of tags) {
      const previous = existing.slice(1)
      if (STABLE_VERSION.test(previous) && compareVersions(version, previous) < 0) {
        throw new Error(`发布版本 ${version} 低于已有版本 ${previous}`)
      }
    }
  }
  return {
    version,
    baseName,
    publish,
    ref,
    targets: resolveTargets(config).map((target) => target.id),
    reason
  }
}

/**
 * 版本门禁：输出 version、base_name、publish、kit_major 与各目标的开关，供后续任务使用。
 * 补发时再输出 ref（标签所在的提交），工作流据此决定检出哪个提交。
 */
export async function versionCommand({ dryRun = false, api, repository } = {}) {
  const { config } = await loadKitConfig(process.cwd())
  const result = checkVersion({ config, dryRun, api, repository })
  if (process.env.GITHUB_OUTPUT) {
    const outputs = {
      version: result.version,
      base_name: result.baseName,
      publish: result.publish,
      kit_major: kitVersion.split('.')[0],
      reason: result.reason,
      ...(result.ref && { ref: result.ref })
    }
    for (const { id } of TARGETS)
      outputs[`build_${id.replaceAll('-', '_')}`] = result.targets.includes(id)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}\n`)
        .join('')
    )
  }
  console.log(result.reason)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const tag = `v${result.version}`
    const summary = !result.publish
      ? `${tag} is already published. No build or release is needed.`
      : result.ref
        ? `Resume ${tag} from commit ${result.ref}.`
        : `${dryRun ? 'Dry run for' : 'Release'} ${tag} from commit ${git(['rev-parse', 'HEAD'])}.`
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  }
  return result
}
