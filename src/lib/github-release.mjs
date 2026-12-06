// 原子发布 GitHub Release：不覆盖已发布版本，草稿内全部附件远程对账一致后才公开。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fill } from './config.mjs'

export function git(args, { cwd } = {}) {
  return execFileSync('git', args, { encoding: 'utf8', cwd }).trim()
}

export function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' }).trim()
}

/** 用 gh api 读取 GitHub：404 返回 null，其余失败抛错。 */
export function createApi() {
  return {
    get(path) {
      const result = spawnSync('gh', ['api', path], { encoding: 'utf8' })
      if (result.status === 0) return JSON.parse(result.stdout)
      if (result.stderr?.includes('(HTTP 404)')) return null
      throw new Error(`GitHub 请求失败：${result.error?.message || result.stderr}`)
    }
  }
}

/**
 * 按任意状态（草稿或已发布）查 Release。/releases/tags/{tag} 对草稿返回 404，
 * 所以必须走分页列表接口并按 tag_name 过滤。
 */
export function getReleaseByTag(api, base, tag) {
  for (let page = 1; page <= 10; page++) {
    const list = api.get(`${base}/releases?per_page=100&page=${page}`)
    if (!Array.isArray(list) || !list.length) return null
    const hit = list.find((release) => release.tag_name === tag)
    if (hit) return hit
    if (list.length < 100) return null
  }
  return null
}

export async function retry(action, { attempts = 3, delay = (attempt) => attempt * 2000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await action()
    } catch (error) {
      if (attempt === attempts) throw error
      console.warn(`第 ${attempt} 次操作失败，将重试：${error.message}`)
      await setTimeout(delay(attempt))
    }
  }
  throw new Error('重试次数必须大于 0')
}

// 生成 SHA256SUMS.txt，返回包含它在内的附件清单。调用前应已完成 validateUpdateAssets。
export function collectAssets(directory, files) {
  const assets = files.map((file) => {
    const path = join(directory, file)
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size === 0) throw new Error(`附件为空或不是普通文件：${file}`)
    const digest = `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`
    return { name: file, path, size: stat.size, digest }
  })
  const path = join(directory, 'SHA256SUMS.txt')
  writeFileSync(path, assets.map((asset) => `${asset.digest.slice(7)}  ${asset.name}\n`).join(''))
  const buffer = readFileSync(path)
  assets.push({
    name: 'SHA256SUMS.txt',
    path,
    size: buffer.length,
    digest: `sha256:${createHash('sha256').update(buffer).digest('hex')}`
  })
  return assets
}

export function renderReleaseBody({
  notes,
  productName,
  version,
  repository,
  commit,
  platforms,
  footer
}) {
  const url = `https://github.com/${repository.owner}/${repository.repo}`
  // 没有发布 macOS 安装包时不提 Sparkle：这次发布里没有它验证的更新包。
  const macos = platforms.some((label) => label.startsWith('macOS'))
  const tail = footer
    ? fill(footer, { version, commit, repository: `${repository.owner}/${repository.repo}` })
    : [
        `安装包：${platforms.join('、')}。`,
        'SHA256SUMS.txt 提供各附件的 SHA-256 校验和。',
        ...(macos ? ['macOS 更新包由 Sparkle 通过 EdDSA 验证来源。'] : [])
      ].join('\n')
  return (
    `${notes}\n\n---\n\n${productName} v${version}\n\n` +
    `源码提交：[${commit.slice(0, 7)}](${url}/commit/${commit})\n\n${tail}\n`
  )
}

export async function publishRelease({
  directory,
  files,
  repository,
  commit,
  version,
  productName,
  body
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(`${repository.owner}/${repository.repo}`)) {
    throw new Error('缺少合法仓库标识')
  }
  const repo = `${repository.owner}/${repository.repo}`
  const tag = `v${version}`
  const base = `repos/${repo}`
  const api = createApi()
  const assets = collectAssets(directory, files)
  let ref = api.get(`${base}/git/ref/tags/${tag}`)
  if (!ref) {
    gh(
      'api',
      '--method',
      'POST',
      `${base}/git/refs`,
      '-f',
      `ref=refs/tags/${tag}`,
      '-f',
      `sha=${commit}`
    )
    ref = api.get(`${base}/git/ref/tags/${tag}`)
  }
  let object = ref.object
  for (let depth = 0; object.type === 'tag' && depth < 5; depth++) {
    object = api.get(`${base}/git/tags/${object.sha}`).object
  }
  if (object.type !== 'commit' || object.sha !== commit) {
    throw new Error(`${tag} 指向其他提交，拒绝覆盖`)
  }
  const existing = getReleaseByTag(api, base, tag)
  if (existing && !existing.draft) {
    console.log(`${tag} 已发布，保留已有附件：${existing.html_url}`)
    return { published: false, url: existing.html_url }
  }
  const notesPath = join(directory, '..', 'release-notes.md')
  writeFileSync(notesPath, body)
  if (!existing) {
    gh(
      'release',
      'create',
      tag,
      '--repo',
      repo,
      '--verify-tag',
      '--draft',
      '--title',
      `${productName} ${tag}`,
      '--notes-file',
      notesPath
    )
  }
  // 草稿内可重传同名附件；公开版本永不覆盖。
  for (const asset of assets) {
    await retry(() => gh('release', 'upload', tag, asset.path, '--repo', repo, '--clobber'))
  }
  const draft = await retry(() => {
    // 草稿不在 /releases/tags/{tag} 暴露，查询不到按可重试错误处理。
    const current = getReleaseByTag(api, base, tag)
    if (!current) throw new Error('Release 记录查询不到，保留草稿')
    const uploaded = current.assets
    if (uploaded.length !== assets.length) throw new Error('远程附件数量不一致，保留草稿')
    for (const asset of assets) {
      const remote = uploaded.find((file) => file.name === asset.name)
      if (
        remote?.state !== 'uploaded' ||
        remote.size !== asset.size ||
        remote.digest !== asset.digest
      ) {
        throw new Error(`远程附件校验失败，保留草稿：${asset.name}`)
      }
    }
    return current
  })
  // checkVersion 已保证本版本不低于全部已有 tag，此处发布即取 Latest，
  // 避免较早版本后完成时把 Latest 倒退。
  gh(
    'api',
    '--method',
    'PATCH',
    `${base}/releases/${draft.id}`,
    '-F',
    'draft=false',
    '-f',
    'make_latest=true',
    '-F',
    `body=@${notesPath}`
  )
  const url = `https://github.com/${repo}/releases/tag/${tag}`
  console.log(`已发布：${url}`)
  return { published: true, url }
}
