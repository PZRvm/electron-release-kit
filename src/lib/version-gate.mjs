// 版本门禁：确认这次合并是否需要发版、版本号是否合法可用。
// 只使用 Node 内置模块，可在 npm ci 之前运行。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BASE_NAME, resolveTargets } from './config.mjs'
import { git } from './github-release.mjs'
import { readReleaseNotes } from './release-notes.mjs'
import { STABLE_VERSION } from './sparkle-sdk.mjs'

function compareVersions(a, b) {
  const left = a.split('.').map(BigInt)
  const right = b.split('.').map(BigInt)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1
  }
  return 0
}

/** 应用所在仓库的根目录；当前目录不在 git 仓库里时返回它本身。 */
function repoRoot(cwd) {
  try {
    return git(['rev-parse', '--show-toplevel'], { cwd })
  } catch {
    return cwd
  }
}

/**
 * dryRun 供发布流程演练使用：跳过与 tag 相关的判断，其余校验照常。
 * 返回 { version, baseName, publish, targets, reason }。
 */
export function checkVersion({ config, cwd = process.cwd(), dryRun = false }) {
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !STABLE_VERSION.test(pkg.version)) {
    throw new Error(`发布需要稳定版本号，例如 1.0.2（当前：${pkg.version}）`)
  }
  const baseName = config.artifacts.baseName || pkg.name
  if (!BASE_NAME.test(baseName)) {
    throw new Error(
      `包名 "${baseName}" 不能用于安装包文件名：请改用字母、数字、-、_、. 组成的无作用域包名，或在 release-kit.config.json 设置 artifacts.baseName`
    )
  }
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
      publish = false
      reason = `${tag} 已存在且应用与打包文件无变化，跳过安装包构建与 Release`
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
    targets: resolveTargets(config).map((target) => target.id),
    reason
  }
}
