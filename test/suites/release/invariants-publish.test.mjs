// 不变量 2/3/22 的缺口回归：publishRelease 的防覆盖分支与计划模式的版本配套检查。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { join } from 'node:path'
import { test } from 'node:test'
import { publishRelease } from '../../../src/lib/release/github-release.mjs'
import { publishCommand } from '../../../src/lib/release/release-commands.mjs'
import { randomFile, tempDir, write } from '../../helpers.mjs'

const COMMIT = 'a'.repeat(40)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** 假 GitHub：ref 可以指向别的提交，release 可以已是公开状态（fakeGithub 的两个缺口补在这里）。 */
function fakeGithub({
  refSha = COMMIT,
  tagObjectType = 'commit',
  derefDepth = 0,
  published = false
} = {}) {
  const calls = []
  const releases = published
    ? [
        {
          id: 7,
          draft: false,
          tag_name: 'v1.4.0',
          html_url: 'https://github.com/octo/app/releases/tag/v1.4.0',
          assets: []
        }
      ]
    : []
  const api = {
    get(path) {
      calls.push(`GET ${path}`)
      if (path.includes('/git/ref/tags/')) {
        if (!refSha) return null
        return { object: { type: tagObjectType, sha: derefDepth ? 'b'.repeat(40) : refSha } }
      }
      if (path.endsWith('/releases/latest')) {
        return releases.find((item) => !item.draft) || null
      }
      if (path.includes('/releases?')) return releases
      if (path.includes('/git/tags/')) {
        // derefDepth 决定注释标签的解引用链有多长：depth 及以后都解析成 commit。
        const sha = path.split('/').pop()
        return derefDepth > 1 && sha === 'b'.repeat(40)
          ? { object: { type: 'tag', sha: 'b'.repeat(40) } }
          : { object: { type: 'commit', sha: refSha } }
      }
      throw new Error(`未预料的请求：${path}`)
    },
    asset: () => null,
    removeAsset(path) {
      calls.push(`DELETE ${path}`)
      return ''
    }
  }
  let nextId = 100
  const run = async (...args) => {
    calls.push(args.join(' '))
    if (args[0] === 'release' && args[1] === 'create') {
      releases.push({ id: 7, draft: true, tag_name: args[2], assets: [] })
      return ''
    }
    if (args[0] === 'release' && args[1] === 'upload') {
      const bytes = readFileSync(args[3])
      const draft = releases.find((item) => item.draft)
      draft.assets = draft.assets.filter((asset) => asset.name !== basename(args[3]))
      draft.assets.push({
        id: nextId++,
        name: basename(args[3]),
        state: 'uploaded',
        size: bytes.length,
        digest: `sha256:${sha256(bytes)}`
      })
      return ''
    }
    return ''
  }
  const uploads = () => calls.filter((call) => call.startsWith('release upload')).length
  return { api, run, calls, uploads }
}

function assets(count = 1) {
  const dir = tempDir('erk-inv-pub-')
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

const quietConsole = (t) => {
  const log = console.log
  console.log = () => {}
  t.after(() => {
    console.log = log
  })
}

test('标签指向其他提交时拒绝，并且一次附件上传都不发起', async (t) => {
  quietConsole(t)
  const github = fakeGithub({ refSha: 'c'.repeat(40) })
  await assert.rejects(
    publishRelease({ ...assets(), ...release, api: github.api, run: github.run }),
    /指向其他提交/
  )
  assert.equal(github.uploads(), 0)
  assert.ok(!github.calls.some((call) => call.startsWith('release create')))
})

test('同标签已公开的 Release 不会被覆盖：不重传附件、不再公开', async (t) => {
  quietConsole(t)
  const github = fakeGithub({ refSha: COMMIT, published: true })
  const result = await publishRelease({ ...assets(), ...release, api: github.api, run: github.run })
  assert.deepEqual(result, {
    published: false,
    url: 'https://github.com/octo/app/releases/tag/v1.4.0'
  })
  assert.equal(github.uploads(), 0)
  assert.ok(!github.calls.some((call) => call.includes('--method PATCH')))
})

test('注释标签能解引用到合并提交；解引用深度超限时拒绝', async (t) => {
  quietConsole(t)
  // 一层注释标签：正常解引用后继续发布。
  const ok = fakeGithub({ refSha: COMMIT, tagObjectType: 'tag', derefDepth: 1 })
  const result = await publishRelease({ ...assets(), ...release, api: ok.api, run: ok.run })
  assert.equal(result.published, true)

  // 六层注释标签链：解引用超过 5 层后仍是 tag，按“指向其他提交”拒绝。
  const deep = fakeGithub({ refSha: COMMIT, tagObjectType: 'tag', derefDepth: 6 })
  await assert.rejects(
    publishRelease({ ...assets(), ...release, api: deep.api, run: deep.run }),
    /指向其他提交/
  )
})

test('计划模式：执行发布的 kit 与生成计划的大版本不同时拒绝', async (t) => {
  quietConsole(t)
  const dir = tempDir('erk-inv-plan-')
  const files = [{ name: 'release-notes-v1.2.3.md', size: 10, sha256: 'd'.repeat(64) }]
  const plan = {
    planVersion: 1,
    kitVersion: '0.0.9',
    repository: { owner: 'octo', repo: 'app' },
    version: '1.2.3',
    baseName: 'demo-app',
    productName: 'Demo App',
    commit: 'e'.repeat(40),
    body: '说明',
    targets: ['win-x64'],
    files
  }
  write(join(dir, 'plan.json'), JSON.stringify(plan))
  let called = 0
  await assert.rejects(
    publishCommand(dir, dir, {
      planFile: join(dir, 'plan.json'),
      publish: async () => {
        called += 1
      }
    }),
    /大版本必须相同/
  )
  assert.equal(called, 0)
})
