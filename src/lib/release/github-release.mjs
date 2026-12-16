// 原子发布 GitHub Release：不覆盖已发布版本，草稿内全部附件远程对账一致后才公开。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fill } from '../config/config.mjs'
import { hashFile } from '../shared/file-hash.mjs'
import { CHECKSUMS_FILE } from '../plan/plan.mjs'
import { compareVersions } from '../shared/versions.mjs'

// gh 调用的超时：普通请求 30 秒；上传安装包可能要几分钟。
// 没有超时的话，网络一卡住整个发布任务会一直挂着，直到被平台终止。
export const GH_TIMEOUT_MS = { default: 30_000, upload: 10 * 60_000 }
const MAX_BUFFER = 64 * 1024 * 1024

export function git(args, { cwd } = {}) {
  return execFileSync('git', args, { encoding: 'utf8', cwd }).trim()
}

const isUpload = (args) => args[0] === 'release' && args[1] === 'upload'

// gh 失败时把标准错误、退出码和信号都带上，后面才能判断这次失败值不值得重试。
function ghError(args, result, timeoutMs) {
  const timedOut = result.error?.code === 'ETIMEDOUT'
  const detail =
    result.error?.message ||
    result.stderr?.trim() ||
    `退出码 ${result.status}${result.signal ? `（${result.signal}）` : ''}`
  const error = new Error(
    `gh ${args.slice(0, 3).join(' ')}${timedOut ? `（超过 ${(timeoutMs / 1000).toFixed(1).replace(/\.0$/, '')} 秒没有返回）` : ''}：${detail}`
  )
  error.stderr = result.stderr || ''
  error.signal = result.signal
  error.status = result.status
  error.code = result.error?.code
  return error
}

function runGh(args, { timeoutMs }) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_BUFFER
  })
  if (result.error || result.status !== 0) throw ghError(args, result, timeoutMs)
  return result
}

/** 调用 gh，带超时。上传安装包给的时间比普通请求长。 */
export function gh(...args) {
  return runGh(args, {
    timeoutMs: isUpload(args) ? GH_TIMEOUT_MS.upload : GH_TIMEOUT_MS.default
  }).stdout.trim()
}

/**
 * 一次失败是否值得重试：网络抖动、超时、限流、5xx 可以；参数错误与其它 4xx 重试也没有用。
 * 调用方可以用 error.transient 标记“远端状态还没同步过来”这类迟早会好的失败。
 */
export function isTransientGhError(error) {
  if (!error) return false
  if (error.transient) return true
  if (error.code === 'ETIMEDOUT') return true
  const text = `${error.stderr || ''} ${error.message || ''}`
  return /HTTP 5\d\d|\(HTTP (408|429)\)|timed out|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|unexpected EOF/i.test(
    text
  )
}

/** 用 gh api 读取 GitHub：404 返回 null，其余失败抛错。每次调用都有超时。 */
export function createApi({ timeoutMs = GH_TIMEOUT_MS.default } = {}) {
  const request = (args) => {
    const result = spawnSync('gh', ['api', ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: MAX_BUFFER
    })
    if (result.status === 0) return result.stdout
    if (result.stderr?.includes('(HTTP 404)')) return null
    throw ghError(['api', ...args], result, timeoutMs)
  }
  return {
    get(path) {
      const output = request([path])
      return output === null ? null : JSON.parse(output)
    },
    /** 读取一个 Release 附件的内容，例如上一版的 appcast。404 返回 null。 */
    asset(path) {
      return request(['-H', 'Accept: application/octet-stream', path])
    },
    /** 删除一个 Release 附件：只用于自己这次发布的草稿里的多余附件。 */
    removeAsset(path) {
      return request(['--method', 'DELETE', path])
    }
  }
}

/**
 * 按任意状态（草稿或已发布）查 Release。/releases/tags/{tag} 对草稿返回 404，
 * 所以必须走分页列表接口并按 tag_name 过滤。
 */
export function getReleaseByTag(api, base, tag) {
  const MAX_RELEASE_PAGES = 10
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    const list = api.get(`${base}/releases?per_page=100&page=${page}`)
    if (!Array.isArray(list) || !list.length) return null
    const hit = list.find((release) => release.tag_name === tag)
    if (hit) return hit
    if (list.length < 100) return null
  }
  // 翻满页数上限还没命中：列表可能还没扫完（草稿与预发布也占页，compatibility 的同类
  // 遍历同样受此约束并给出警告）。返回值行为不变，但要让操作者知道结果可能不准——
  // 门禁会把已发布误判成补发，publish 会看到误导性的防覆盖错误。
  console.warn(
    `[erk] 查找 ${tag} 翻完了 ${MAX_RELEASE_PAGES} 页 Release（每页 100 条）仍未命中：列表可能还没扫完，结果可能不准确`
  )
  return null
}

export async function retry(
  action,
  { attempts = 3, delay = (attempt) => attempt * 2000, shouldRetry = isTransientGhError } = {}
) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await action()
    } catch (error) {
      // 重试也解决不了的失败（参数错误、4xx）直接抛出，不白白等上几分钟。
      if (attempt === attempts || !shouldRetry(error)) throw error
      console.warn(`第 ${attempt} 次操作失败，将重试：${error.message}`)
      await setTimeout(delay(attempt))
    }
  }
  throw new Error('重试次数必须大于 0')
}

// 生成 SHA256SUMS.txt，返回包含它在内的附件清单。调用前应已完成 validateUpdateAssets。
// 每次都重新生成：上次运行留下的校验和文件不会被当成需要上传的附件。
export async function collectAssets(directory, files, verified) {
  const assets = []
  // 安装包可能有几百 MB：流式计算哈希，不整个读进内存。
  for (const file of files) {
    const path = join(directory, file)
    const planned = verified?.get(file)
    if (planned) {
      assets.push({ name: file, path, size: planned.size, digest: `sha256:${planned.sha256}` })
      continue
    }
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size === 0) throw new Error(`附件为空或不是普通文件：${file}`)
    assets.push({ name: file, path, size: stat.size, digest: `sha256:${await hashFile(path)}` })
  }
  const path = join(directory, CHECKSUMS_FILE)
  const buffer = Buffer.from(
    assets.map((asset) => `${asset.digest.slice(7)}  ${asset.name}\n`).join('')
  )
  writeFileSync(path, buffer)
  assets.push({
    name: CHECKSUMS_FILE,
    path,
    size: buffer.length,
    digest: `sha256:${createHash('sha256').update(buffer).digest('hex')}`
  })
  return assets
}

export function renderReleaseBody({
  notes,
  translations = [],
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
  let body
  if (translations.length) {
    const links = translations.map(({ label, path }) => {
      const encoded = path
        .split('/')
        .map((part) => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29'))
        .join('/')
      return `[${label}](${url}/blob/v${version}/${encoded})`
    })
    const tail = footer
      ? fill(footer, { version, commit, repository: `${repository.owner}/${repository.repo}` })
      : `Downloads: ${platforms.join(', ')}. See SHA256SUMS.txt for checksums.${macos ? ' Sparkle verifies macOS updates with EdDSA.' : ''}`
    body =
      [
        links.join(' · '),
        notes,
        '---',
        `${productName} v${version}`,
        `Source commit: [${commit.slice(0, 7)}](${url}/commit/${commit})`,
        tail
      ].join('\n\n') + '\n'
  } else {
    const tail = footer
      ? fill(footer, { version, commit, repository: `${repository.owner}/${repository.repo}` })
      : [
          `安装包：${platforms.join('、')}。`,
          'SHA256SUMS.txt 提供各附件的 SHA-256 校验和。',
          ...(macos ? ['macOS 更新包由 Sparkle 通过 EdDSA 验证来源。'] : [])
        ].join('\n')
    body =
      `${notes}\n\n---\n\n${productName} v${version}\n\n` +
      `源码提交：[${commit.slice(0, 7)}](${url}/commit/${commit})\n\n${tail}\n`
  }
  // 单语言与多语言共用同一个出口检查：GitHub 的 Release 正文上限是 125,000 字符，
  // 超限时 gh release create 会以 422 失败（非瞬态，不重试），在这里提前给出可读错误。
  if (body.length > 125000) {
    throw new Error(
      `发布正文过长（${body.length} 字符，上限 125000）：请缩短发布说明或调小 releaseNotes.maxLength`
    )
  }
  return body
}

/**
 * 这次发布该不该占据 Latest（/releases/latest，客户端固定读取的入口）。
 * 远端已经有更高的版本时不能把入口拉回去：两个版本并发发布时，晚完成的可能是旧版本。
 */
export function makeLatestFor(version, latestTag) {
  const latest = /^v(\d+\.\d+\.\d+)$/.exec(latestTag || '')?.[1]
  return !latest || compareVersions(version, latest) >= 0 ? 'true' : 'false'
}

const matchesAsset = (remote, asset) =>
  remote?.state === 'uploaded' && remote.size === asset.size && remote.digest === asset.digest

/** 发布 GitHub Release。api 与 run 只在测试里替换。 */
export async function publishRelease({
  directory,
  files,
  verifiedAssets,
  repository,
  commit,
  version,
  productName,
  body,
  api = createApi(),
  run = gh
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(`${repository.owner}/${repository.repo}`)) {
    throw new Error('缺少合法仓库标识')
  }
  const repo = `${repository.owner}/${repository.repo}`
  const tag = `v${version}`
  const base = `repos/${repo}`
  const refPath = `${base}/git/ref/tags/${tag}`
  const assets = await collectAssets(directory, files, verifiedAssets)
  let ref = api.get(refPath)
  if (!ref) {
    try {
      await retry(() =>
        run(
          'api',
          '--method',
          'POST',
          `${base}/git/refs`,
          '-f',
          `ref=refs/tags/${tag}`,
          '-f',
          `sha=${commit}`
        )
      )
    } catch (error) {
      // 请求可能超时但其实已经建成：先看一眼远端，确实没有才报错。
      if (!api.get(refPath)) throw error
    }
    ref = api.get(refPath)
    if (!ref) {
      // POST 已成功但回读仍查不到：GitHub 写后读短暂不一致。报带标签名的可读错误，
      // 重跑工作流会从这一步继续（标签已在，直接进草稿与附件环节）。
      throw new Error(
        `${tag} 标签已创建，但随后的读取请求查不到它（写入后读取不一致）：请稍后重跑发布任务`
      )
    }
  }
  let object = ref.object
  for (let depth = 0; object.type === 'tag' && depth < 5; depth++) {
    object = api.get(`${base}/git/tags/${object.sha}`).object
  }
  if (object.type !== 'commit' || object.sha !== commit) {
    throw new Error(`${tag} 指向其他提交，拒绝覆盖`)
  }
  let draft = getReleaseByTag(api, base, tag)
  if (draft && !draft.draft) {
    console.log(`${tag} 已发布，保留已有附件：${draft.html_url}`)
    return { published: false, url: draft.html_url }
  }
  // Release 正文写到系统临时目录里的一次性文件：并发发布共享附件目录的父目录时，
  // 固定文件名会互相覆盖。用完即删，finally 里保证不留下临时目录。
  const notesDir = mkdtempSync(join(tmpdir(), 'erk-release-notes-'))
  const notesPath = join(notesDir, 'release-notes.md')
  writeFileSync(notesPath, body)
  try {
    const findDraft = () => {
      const current = getReleaseByTag(api, base, tag)
      if (!current) {
        // 草稿不在 /releases/tags/{tag} 暴露；刚建好时列表接口也可能还没同步，按可重试错误处理。
        const error = new Error('Release 记录查询不到，保留草稿')
        error.transient = true
        throw error
      }
      return current
    }
    if (!draft) {
      try {
        await retry(() =>
          run(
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
        )
      } catch (error) {
        if (!getReleaseByTag(api, base, tag)) throw error
      }
      draft = await retry(findDraft)
    }
    // 草稿里不属于这次发布的附件（上次中断留下的、或人工加进去的）删掉，否则数量永远对不上。
    // 删除前点名：人工放进草稿的东西也会被删，不能一声不响。
    for (const remote of draft.assets) {
      if (assets.some((asset) => asset.name === remote.name)) continue
      console.warn(
        `[erk] 删除草稿里的附件 ${remote.name}：它不在这次发布的附件清单里（上次中断留下或人工放入）`
      )
      await retry(() => api.removeAsset(`${base}/releases/assets/${remote.id}`))
    }
    // 草稿内可重传同名附件；公开版本永不覆盖。远端已经有内容一致的附件就不再重传：
    // 中断后重跑只补缺的那几个。
    for (const asset of assets) {
      const remote = draft.assets.find((file) => file.name === asset.name)
      if (matchesAsset(remote, asset)) continue
      await retry(() => run('release', 'upload', tag, asset.path, '--repo', repo, '--clobber'))
    }
    const verified = await retry(() => {
      const current = findDraft()
      const uploaded = current.assets
      const mismatch = (message) => {
        const error = new Error(message)
        error.transient = true
        return error
      }
      if (uploaded.length !== assets.length) throw mismatch('远程附件数量不一致，保留草稿')
      for (const asset of assets) {
        const remote = uploaded.find((file) => file.name === asset.name)
        if (!matchesAsset(remote, asset)) {
          throw mismatch(`远程附件校验失败，保留草稿：${asset.name}`)
        }
      }
      return current
    })
    // 远端 Latest 已是更高的版本时，这次（晚完成的旧版本）不能把入口拉回去。
    const makeLatest = makeLatestFor(version, api.get(`${base}/releases/latest`)?.tag_name)
    if (makeLatest === 'false') {
      console.log(`远端 Latest 已是更高的版本，${tag} 照常发布但不占据 Latest`)
    }
    await retry(() =>
      run(
        'api',
        '--method',
        'PATCH',
        `${base}/releases/${verified.id}`,
        '-F',
        'draft=false',
        '-f',
        `make_latest=${makeLatest}`,
        '-F',
        `body=@${notesPath}`
      )
    )
    // 回读复核：绕过工作流串行组的直接并发调用，可能让晚完成的旧版本把 Latest 拉回去。
    // 不在这里失败：客户端按版本号比较不受影响，下一次发布会把 Latest 拉回；但要让操作者知道。
    if (makeLatest === 'true') {
      const latest = api.get(`${base}/releases/latest`)?.tag_name
      if (latest && latest !== tag) {
        console.warn(
          `[erk] ${tag} 已公开，但 Latest 现在是 ${latest} 而不是 ${tag}：可能被并发发布的版本拉了回去。` +
            '客户端按版本号比较不受影响，下一次发布会把 Latest 拉回'
        )
      }
    }
    const url = `https://github.com/${repo}/releases/tag/${tag}`
    console.log(`已发布：${url}`)
    return { published: true, url }
  } finally {
    rmSync(notesDir, { recursive: true, force: true })
  }
}
