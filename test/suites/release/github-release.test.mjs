import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import {
  collectAssets,
  createApi,
  getReleaseByTag,
  isTransientGhError,
  makeLatestFor,
  publishRelease,
  renderReleaseBody,
  retry
} from '../../../src/lib/release/github-release.mjs'
import { randomFile, tempDir, write } from '../../helpers.mjs'

const COMMIT = 'a'.repeat(40)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('分页列表接口按 tag_name 查找，草稿与 404 都能正确处理', () => {
  const calls = []
  const pages = [
    Array.from({ length: 100 }, (_, index) => ({ tag_name: `v0.${index}.0` })),
    [{ tag_name: 'v1.0.0', draft: true }]
  ]
  const api = {
    get(path) {
      calls.push(path)
      return pages[Number(path.match(/[?&]page=(\d+)/)[1]) - 1]
    }
  }
  assert.equal(getReleaseByTag(api, 'repos/octo/app', 'v1.0.0').draft, true)
  assert.deepEqual(calls, [
    'repos/octo/app/releases?per_page=100&page=1',
    'repos/octo/app/releases?per_page=100&page=2'
  ])
  assert.equal(getReleaseByTag({ get: () => null }, 'repos/octo/app', 'v9.9.9'), null)
  assert.equal(
    getReleaseByTag({ get: () => [{ tag_name: 'v0.0.1' }] }, 'repos/octo/app', 'v9'),
    null
  )
})

// 07-B2：翻完 10 页上限还没命中时，此前静默返回 null——超大仓库里门禁会把已发布
// 误判成补发。与 compatibility 的同类遍历对齐：返回值行为不变，但要警告一句。
test('getReleaseByTag 翻到页数上限仍未命中时警告，列表在一页内结束时保持安静', () => {
  const pages = Array.from({ length: 10 }, (_, page) =>
    Array.from({ length: 100 }, (_, index) => ({ tag_name: `v0.${page}.${index}` }))
  )
  const api = { get: (path) => pages[Number(path.match(/[?&]page=(\d+)/)[1]) - 1] }
  const quiet = console.warn
  const warned = []
  console.warn = (message) => warned.push(message)
  try {
    assert.equal(getReleaseByTag(api, 'repos/octo/app', 'v9.9.9'), null)
    assert.equal(warned.length, 1, '翻满 10 页仍未命中应当警告')
    assert.match(warned[0], /v9\.9\.9/)
    // 列表没翻满就结束（空页或不满一页）不算截断，不该告警。
    assert.equal(getReleaseByTag({ get: () => [] }, 'repos/octo/app', 'v9.9.9'), null)
    assert.equal(
      getReleaseByTag({ get: () => [{ tag_name: 'v0.0.1' }] }, 'repos/octo/app', 'v9'),
      null
    )
    assert.equal(warned.length, 1)
  } finally {
    console.warn = quiet
  }
})

test('collectAssets 生成 SHA256SUMS.txt 并把它自己也计入清单', async () => {
  const dir = tempDir('erk-release-')
  randomFile(join(dir, 'a.zip'), 100)
  randomFile(join(dir, 'b.dmg'), 200)
  const assets = await collectAssets(dir, ['a.zip', 'b.dmg'])
  assert.deepEqual(
    assets.map((asset) => asset.name),
    ['a.zip', 'b.dmg', 'SHA256SUMS.txt']
  )
  const lines = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
  assert.equal(lines[0], `${sha256(readFileSync(join(dir, 'a.zip')))}  a.zip`)
  assert.equal(assets[2].size, readFileSync(join(dir, 'SHA256SUMS.txt')).length)
  // 上一次运行留下的校验和文件不会被当成附件：每次都只按传入的清单重新生成。
  const again = await collectAssets(dir, ['a.zip'])
  assert.deepEqual(
    again.map((asset) => asset.name),
    ['a.zip', 'SHA256SUMS.txt']
  )
})

test('空文件或缺失文件不能进入附件清单', async () => {
  const dir = tempDir('erk-release-')
  write(join(dir, 'empty.zip'), '')
  await assert.rejects(collectAssets(dir, ['empty.zip']), /附件为空/)
  await assert.rejects(collectAssets(dir, ['missing.zip']), (error) => error.code === 'ENOENT')
})

test('Release 正文由发布说明加默认页脚组成，页脚可自定义', () => {
  const base = {
    notes: '## 改进\n- 说明',
    productName: 'Demo App',
    version: '1.2.3',
    repository: { owner: 'octo', repo: 'app' },
    commit: 'abcdef1234567890',
    platforms: ['macOS Apple Silicon（arm64）', 'Windows x64']
  }
  const body = renderReleaseBody(base)
  assert.ok(body.startsWith('## 改进\n- 说明\n\n---\n\nDemo App v1.2.3\n'))
  assert.match(
    body,
    /源码提交：\[abcdef1\]\(https:\/\/github\.com\/octo\/app\/commit\/abcdef1234567890\)/
  )
  assert.match(body, /安装包：macOS Apple Silicon（arm64）、Windows x64。/)
  const custom = renderReleaseBody({ ...base, footer: '<version> / <commit> / <repository>' })
  assert.match(custom, /1\.2\.3 \/ abcdef1234567890 \/ octo\/app/)
})

// 07-B5：125,000 字符上限此前只查多语言分支，单语言正文超限会让 gh release create
// 以 422 失败（非瞬态，不重试）。上限检查挪到单/多语言共用的出口。
test('单语言发布正文超过 125000 字符时同样拒绝，多语言走同一条上限', () => {
  const input = {
    productName: 'Demo App',
    version: '1.2.3',
    repository: { owner: 'octo', repo: 'app' },
    commit: COMMIT,
    platforms: ['Windows x64']
  }
  assert.throws(
    () => renderReleaseBody({ ...input, notes: 'x'.repeat(125001) }),
    (error) => error instanceof Error && /发布正文过长/.test(error.message),
    '单语言超长应当报错'
  )
  // 多语言分支报同一条错误（不再是只提“多语言”的措辞）。
  assert.throws(
    () =>
      renderReleaseBody({
        ...input,
        notes: 'x'.repeat(125000),
        translations: [{ locale: 'en', label: 'English', path: 'docs/en/release-notes.md' }]
      }),
    /发布正文过长/
  )
})

// ---------------------------------------------------------------------------
// 重试与超时
// ---------------------------------------------------------------------------

test('按错误类型决定是否重试：网络抖动、超时、限流、5xx 重试，4xx 与参数错误不重试', () => {
  const cases = [
    [Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), true],
    [Object.assign(new Error('x'), { stderr: 'gh: Server Error (HTTP 502)' }), true],
    [Object.assign(new Error('x'), { stderr: 'gh: rate limit (HTTP 429)' }), true],
    [Object.assign(new Error('x'), { message: '…：spawnSync gh ETIMEDOUT' }), true],
    [Object.assign(new Error('x'), { transient: true }), true],
    [Object.assign(new Error('x'), { stderr: 'gh: Validation Failed (HTTP 422)' }), false],
    [Object.assign(new Error('x'), { stderr: 'gh: Not Found (HTTP 404)' }), false],
    [new Error('remote: Invalid username or password'), false],
    [null, false]
  ]
  for (const [error, expected] of cases) {
    assert.equal(isTransientGhError(error), expected, JSON.stringify(error?.message))
  }
})

test('retry 只重试值得重试的失败', async () => {
  const warn = console.warn
  const warned = []
  console.warn = (message) => warned.push(message)
  try {
    let attempts = 0
    const result = await retry(
      async () => {
        attempts += 1
        if (attempts < 3) throw Object.assign(new Error('HTTP 503'), { transient: true })
        return 'ok'
      },
      { delay: () => 0 }
    )
    assert.equal(result, 'ok')
    assert.equal(attempts, 3)
    assert.equal(warned.length, 2)

    // 4xx 重试也没有用：第一次失败就抛出，不再等待。
    attempts = 0
    await assert.rejects(
      retry(
        async () => {
          attempts += 1
          throw Object.assign(new Error('gh: Not Found (HTTP 404)'), { status: 1 })
        },
        { attempts: 5, delay: () => 0 }
      ),
      /404/
    )
    assert.equal(attempts, 1)
  } finally {
    console.warn = warn
  }
})

test(
  'GitHub 请求有超时：卡住的 gh 会在限定时间内被终止，并按可重试的失败处理',
  async (t) => {
    const bin = tempDir('erk-slow-gh-')
    // 一个永远不返回的假 gh。exec 之后这个进程就是 sleep 本身，被终止时不会留下孤儿进程。
    write(join(bin, 'gh'), '#!/bin/sh\nexec /bin/sleep 30\n')
    const { spawnSync } = await import('node:child_process')
    spawnSync('chmod', ['+x', join(bin, 'gh')])
    // 查找 gh 的目录里只放这个假 gh，测的才是超时本身：机器上如果装着真的 gh，
    // 它可能立刻报错，也可能因为网络慢而恰好超过时限。找不到 gh 时错误码是 ENOENT，
    // 所以“错误码是 ETIMEDOUT”同时说明被启动并被终止的就是它。
    const path = process.env.PATH
    process.env.PATH = bin
    t.after(() => {
      process.env.PATH = path
    })
    const api = createApi({ timeoutMs: 500 })
    const began = Date.now()
    let error
    try {
      api.get('repos/octo/app/releases/latest')
    } catch (caught) {
      error = caught
    }
    assert.ok(error, '应当超时失败')
    assert.equal(error.code, 'ETIMEDOUT')
    assert.ok(Date.now() - began < 5000, '不应等到 gh 自己结束')
    // 超时时间原样写进错误里（半秒也照实说）。
    assert.match(error.message, /超过 0\.5 秒没有返回/)
    assert.equal(isTransientGhError(error), true)
  },
  { skip: process.platform === 'win32' }
)

// ---------------------------------------------------------------------------
// publishRelease：用假的 GitHub 接口观察调用序列
// ---------------------------------------------------------------------------

/** 假的 GitHub：记录每次调用，按脚本制造失败，并维护远端状态。fail 的键是调用前三个参数。 */
function fakeGithub({ tagExists = false, releases = [], latest = null } = {}) {
  const calls = []
  const state = { tagExists, releases, latest }
  let nextId = 100
  const api = {
    get(path) {
      calls.push(`GET ${path}`)
      if (path.includes('/git/ref/tags/')) {
        return state.tagExists ? { object: { type: 'commit', sha: COMMIT } } : null
      }
      if (path.endsWith('/releases/latest')) return state.latest
      if (path.includes('/releases?')) return state.releases
      if (path.includes('/git/tags/')) return { object: { type: 'commit', sha: COMMIT } }
      throw new Error(`未预料的请求：${path}`)
    },
    asset: () => null,
    removeAsset(path) {
      calls.push(`DELETE ${path}`)
      const id = Number(path.match(/assets\/(\d+)$/)[1])
      for (const release of state.releases) {
        release.assets = release.assets.filter((asset) => asset.id !== id)
      }
      return ''
    }
  }
  const fail = {}
  const run = async (...args) => {
    const key = args.slice(0, 3).join(' ')
    calls.push(args.join(' '))
    const scripted = fail[key]?.shift()
    if (scripted) throw scripted.error
    if (args[0] === 'api' && args[1] === '--method' && args[2] === 'POST') {
      state.tagExists = true
      return ''
    }
    if (args[0] === 'release' && args[1] === 'create') {
      state.releases.push({ id: 7, draft: true, tag_name: args[2], assets: [] })
      return ''
    }
    if (args[0] === 'release' && args[1] === 'upload') {
      const file = args[3]
      const bytes = readFileSync(file)
      const draft = state.releases.find((release) => release.draft)
      draft.assets = draft.assets.filter((asset) => asset.name !== basename(file))
      draft.assets.push({
        id: nextId++,
        name: basename(file),
        state: 'uploaded',
        size: bytes.length,
        digest: `sha256:${sha256(bytes)}`
      })
      return ''
    }
    if (args[0] === 'api' && args[1] === '--method' && args[2] === 'PATCH') {
      const draft = state.releases.find((release) => release.draft)
      draft.draft = false
      state.latest = { ...draft }
      return ''
    }
    return ''
  }
  const uploads = () => calls.filter((call) => call.startsWith('release upload')).length
  return { api, run, calls, state, fail, uploads }
}

function assets(count = 2) {
  const dir = tempDir('erk-release-')
  const files = []
  for (let index = 0; index < count; index++) {
    files.push(`asset-${index}.zip`)
    randomFile(join(dir, files.at(-1)), 64)
  }
  return { directory: dir, files }
}

const release = {
  repository: { owner: 'octo', repo: 'app' },
  commit: COMMIT,
  version: '1.4.0',
  productName: 'Demo App',
  body: '说明'
}

test('全新发布：建标签、建草稿、上传全部附件、对账后以 Latest 公开', async () => {
  const github = fakeGithub()
  const quiet = console.log
  const quietWarn = console.warn
  const warned = []
  console.log = () => {}
  console.warn = (message) => warned.push(message)
  try {
    const result = await publishRelease({
      ...assets(),
      ...release,
      api: github.api,
      run: github.run
    })
    assert.equal(result.published, true)
    assert.equal(github.uploads(), 3)
    const patch = github.calls.find((call) => call.includes('--method PATCH'))
    assert.match(patch, /-f make_latest=true -F body=@/)
    // Release 正文用系统临时目录里的一次性文件（不再写到附件目录旁边：并发发布共享父目录
    // 时固定文件名会互相覆盖），PATCH 用完即删。
    const notesPath = patch.split('-F body=@')[1]
    assert.ok(notesPath.startsWith(join(tmpdir(), 'erk-release-notes-')))
    assert.equal(existsSync(notesPath), false, '临时正文文件应当用完即删')
    // Latest 复核一致时不告警。
    assert.equal(warned.length, 0)
  } finally {
    console.log = quiet
    console.warn = quietWarn
  }
})

test('远端 Latest 已是更高的版本时，晚完成的旧版本不占据 Latest', async () => {
  const github = fakeGithub({ latest: { tag_name: 'v1.5.0' } })
  const quiet = console.log
  console.log = () => {}
  try {
    await publishRelease({ ...assets(1), ...release, api: github.api, run: github.run })
  } finally {
    console.log = quiet
  }
  const patch = github.calls.find((call) => call.includes('--method PATCH'))
  assert.match(patch, /-f make_latest=false/)
})

test('公开后回读复核 Latest：被并发发布拉回时告警，但不失败', async () => {
  const github = fakeGithub()
  // 模拟绕过工作流串行组的并发调用：PATCH 之后，晚完成的旧版本把 Latest 拉了回去。
  const run = async (...args) => {
    const result = await github.run(...args)
    if (args[2] === 'PATCH') github.state.latest = { tag_name: 'v1.3.9' }
    return result
  }
  const quietLog = console.log
  const quietWarn = console.warn
  const warned = []
  console.log = () => {}
  console.warn = (message) => warned.push(message)
  try {
    const result = await publishRelease({ ...assets(1), ...release, api: github.api, run })
    // 不失败：客户端按版本号比较不受影响，下一次发布自愈。
    assert.equal(result.published, true)
  } finally {
    console.log = quietLog
    console.warn = quietWarn
  }
  assert.equal(warned.length, 1)
  assert.match(warned[0], /Latest 现在是 v1\.3\.9 而不是 v1\.4\.0/)
})

test('草稿恢复：多余的旧附件被删掉，内容一致的附件不再重传', async () => {
  const { directory, files } = assets(2)
  const digest = (name) => `sha256:${sha256(readFileSync(join(directory, name)))}`
  const size = (name) => readFileSync(join(directory, name)).length
  const github = fakeGithub({
    tagExists: true,
    releases: [
      {
        id: 7,
        draft: true,
        tag_name: 'v1.4.0',
        assets: [
          {
            id: 50,
            name: 'stale-asset.zip',
            state: 'uploaded',
            size: 1,
            digest: 'sha256:' + '0'.repeat(64)
          },
          {
            id: 51,
            name: files[0],
            state: 'uploaded',
            size: size(files[0]),
            digest: digest(files[0])
          },
          { id: 52, name: files[1], state: 'uploaded', size: 3, digest: 'sha256:' + 'f'.repeat(64) }
        ]
      }
    ]
  })
  const quiet = console.log
  const quietWarn = console.warn
  const warned = []
  console.log = () => {}
  console.warn = (message) => warned.push(message)
  try {
    const result = await publishRelease({
      directory,
      files,
      ...release,
      api: github.api,
      run: github.run
    })
    assert.equal(result.published, true)
  } finally {
    console.log = quiet
    console.warn = quietWarn
  }
  // 上次中断留下的多余附件被删掉，否则数量永远对不上；删除不能一声不响。
  assert.ok(github.calls.includes('DELETE repos/octo/app/releases/assets/50'))
  assert.equal(
    warned.filter((message) => message.includes('stale-asset.zip')).length,
    1,
    warned.join('\n')
  )
  // 只有内容不一致的那一个与校验和文件需要重传。
  assert.equal(github.uploads(), 2)
  assert.ok(
    !github.calls.some((call) => call.includes(`upload v1.4.0 ${join(directory, files[0])}`))
  )
  assert.equal(github.state.releases[0].assets.length, 3)
})

test('上传遇到超时会重试，遇到 4xx 立即失败', async () => {
  const timeout = Object.assign(
    new Error('gh release upload（超过 600 秒没有返回）：spawnSync gh ETIMEDOUT'),
    {
      code: 'ETIMEDOUT'
    }
  )
  const retried = fakeGithub()
  const quiet = console.warn
  const warned = []
  console.warn = (message) => warned.push(message)
  const log = console.log
  console.log = () => {}
  try {
    // 第一次上传超时，重试后成功。
    retried.fail['release upload v1.4.0'] = [{ error: timeout }]
    await publishRelease({ ...assets(1), ...release, api: retried.api, run: retried.run })
    assert.equal(retried.uploads(), 3)
    assert.equal(warned.length, 1)

    // 4xx 重试也没有用：直接失败，不多等。
    warned.length = 0
    const fatal = fakeGithub()
    fatal.fail['release create v1.4.0'] = [
      {
        error: Object.assign(new Error('HTTP 422'), {
          status: 1,
          stderr: 'Validation Failed (HTTP 422)'
        })
      },
      { error: new Error('不应到达') }
    ]
    await assert.rejects(
      publishRelease({ ...assets(1), ...release, api: fatal.api, run: fatal.run }),
      /422/
    )
    assert.equal(warned.length, 0)
  } finally {
    console.warn = quiet
    console.log = log
  }
})

test('建标签的请求超时但其实已经建成时，先看一眼远端再决定是否报错', async () => {
  const github = fakeGithub()
  // 模拟“响应丢了，但服务端已经处理”：失败的同时把远端状态改成已建成。
  github.fail['api --method POST'] = [
    {
      // 失败发生的那一刻远端其实已经建好了。
      get error() {
        github.state.tagExists = true
        return Object.assign(new Error('超时'), { code: 'ETIMEDOUT' })
      }
    }
  ]
  const quiet = console.log
  console.log = () => {}
  try {
    const result = await publishRelease({
      ...assets(1),
      ...release,
      api: github.api,
      run: github.run
    })
    assert.equal(result.published, true)
    // 没有重复发起建标签的请求（重试一次后仍失败，回读发现已建成，继续往下走）。
    assert.equal(github.calls.filter((call) => call.includes('--method POST')).length, 2)
  } finally {
    console.log = quiet
  }
})

// 07-B1：POST refs 成功后紧接的 ref 回读若返回 null（GitHub 写后读短暂不一致），
// 此前会裸抛 TypeError: Cannot read properties of null (reading 'object')，丢失全部上下文。
test('建标签成功后回读 ref 为 null 时，报带标签名的可读错误而不是裸 TypeError', async () => {
  // POST refs 成功，但这次回读仍然查不到标签。
  const api = {
    get(path) {
      if (path.includes('/git/ref/tags/')) return null
      if (path.endsWith('/releases/latest')) return null
      if (path.includes('/releases?')) return []
      throw new Error(`未预料的请求：${path}`)
    },
    asset: () => null,
    removeAsset: () => ''
  }
  const run = async () => ''
  await assert.rejects(
    publishRelease({ ...assets(1), ...release, api, run }),
    (error) =>
      error instanceof Error &&
      !(error instanceof TypeError) &&
      /v1\.4\.0/.test(error.message) &&
      /读取/.test(error.message)
  )
})

test('makeLatestFor：没有 Release 或远端不更高时占据 Latest', () => {
  assert.equal(makeLatestFor('1.4.0', undefined), 'true')
  assert.equal(makeLatestFor('1.4.0', 'v1.4.0'), 'true')
  assert.equal(makeLatestFor('1.4.0', 'v1.5.0'), 'false')
  assert.equal(makeLatestFor('1.4.1', 'v1.4.0'), 'true')
  assert.equal(makeLatestFor('2.0.0', 'v1.9.9'), 'true')
  assert.equal(makeLatestFor('1.4.0', 'v2.0.0-beta.1'), 'true')
})
