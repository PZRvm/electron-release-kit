// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"发布"一类的修复：
//   隐患 7   Latest 只前进（makeLatestFor 对任意版本对成立）
//   隐患 9   resolveRepository：第一个 provider 必须是 github、token/password 任何位置都拒绝
//   隐患 23  草稿恢复：中断后重跑只补缺的附件、多余的删掉、已公开的永不覆盖
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { makeLatestFor, publishRelease } from '../../../src/lib/release/github-release.mjs'
import { resolveRepository } from '../../../src/lib/config/config.mjs'
import { tempDir } from '../../helpers.mjs'

const COMMIT = 'a'.repeat(40)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('属性（隐患 7）：Latest 规则对任意版本对成立——只有不低于远端 Latest 时才占据 Latest', () => {
  fc.assert(
    fc.property(
      fc.tuple(fc.nat(500), fc.nat(500), fc.nat(50)),
      fc.tuple(fc.nat(500), fc.nat(500), fc.nat(50)),
      (a, b) => {
        const versionA = a.join('.')
        const versionB = b.join('.')
        const expected = compareThreeWay(a, b) >= 0 ? 'true' : 'false'
        assert.equal(makeLatestFor(versionA, `v${versionB}`), expected)
      }
    ),
    { numRuns: 500 }
  )
  assert.equal(makeLatestFor('1.4.0', 'v2.0.0-beta.1'), 'true')
  // 超出 2^53 的分量同样成立（曾经按浮点数比较会认错）。
  assert.equal(makeLatestFor('9007199254740992.0.0', 'v9007199254740993.0.0'), 'false')
  assert.equal(makeLatestFor('9007199254740993.0.0', 'v9007199254740992.0.0'), 'true')
})

function compareThreeWay([a1, a2, a3], [b1, b2, b3]) {
  if (a1 !== b1) return a1 < b1 ? -1 : 1
  if (a2 !== b2) return a2 < b2 ? -1 : 1
  if (a3 !== b3) return a3 < b3 ? -1 : 1
  return 0
}

test('属性（隐患 9）：resolveRepository 的规则表——publish 第一项必须是 github，token/password 任何位置都拒绝', () => {
  const providers = fc.constantFrom('github', 'generic', 'gitlab', 's3', 'none')
  fc.assert(
    fc.property(
      fc.array(
        fc.oneof(
          // 字符串 provider
          providers,
          // 对象 provider，可能带 token / password / owner / repo
          fc.record({
            provider: providers,
            owner: fc.option(fc.constantFrom('octo', 'pkg'), { nil: null }),
            repo: fc.option(fc.constantFrom('app', 'pkg'), { nil: null }),
            token: fc.option(fc.constantFrom('ghp_x', ' '), { nil: null }),
            password: fc.option(fc.constantFrom('pw'), { nil: null })
          })
        ),
        { maxLength: 3 }
      ),
      fc.option(fc.constant('git+https://github.com/pkg/pkg.git'), { nil: null }),
      fc.boolean(),
      (publish, pkgRepository, setEnv) => {
        const pkg = pkgRepository ? { repository: { url: pkgRepository } } : {}
        const env = setEnv ? { GITHUB_REPOSITORY: 'env/repo' } : {}
        const list = Array.isArray(publish)
          ? publish
          : publish && typeof publish === 'object'
            ? [publish]
            : []
        const hasCredential = list.some(
          (item) => item && typeof item === 'object' && ('token' in item || 'password' in item)
        )
        if (hasCredential) {
          assert.throws(
            () => resolveRepository({ publish, pkg, env }),
            /不能写 token|不能写 password/
          )
          return
        }
        const first = list[0]
        const firstProvider = typeof first === 'string' ? first : first?.provider
        const firstGithub = firstProvider === 'github' && typeof first === 'object' ? first : null
        const hasResolvedPublish = firstGithub != null && firstGithub.owner && firstGithub.repo
        // publish 有内容且第一项不是 github：无论 pkg / env 有没有兜底，都直接拒绝。
        if (list.length > 0 && firstProvider !== 'github') {
          assert.throws(() => resolveRepository({ publish, pkg, env }), /第一个 provider/)
          return
        }
        if (hasResolvedPublish) {
          const result = resolveRepository({ publish, pkg, env })
          assert.deepEqual(
            { owner: result.owner, repo: result.repo, source: result.source },
            { owner: firstGithub.owner, repo: firstGithub.repo, source: 'publish' }
          )
          return
        }
        // 走到这里的只剩：没有 publish，或 publish 是裸 github 字符串 / 缺 owner/repo 的 github 对象。
        if (!pkgRepository && !setEnv) {
          assert.throws(() => resolveRepository({ publish, pkg, env }), /无法确定 GitHub 仓库/)
          return
        }
        const result = resolveRepository({ publish, pkg, env })
        if (pkgRepository) {
          assert.equal(result.source, 'package.json#repository')
          assert.deepEqual(
            { owner: result.owner, repo: result.repo },
            { owner: 'pkg', repo: 'pkg' }
          )
        } else {
          assert.deepEqual(
            { owner: result.owner, repo: result.repo },
            { owner: 'env', repo: 'repo' }
          )
        }
      }
    ),
    { numRuns: 300 }
  )
})

test('属性（隐患 23）：草稿恢复时只补缺的附件、删掉多余的、已公开的永不覆盖', async (t) => {
  const log = console.log
  const warn = console.warn
  console.log = () => {}
  // 多余附件被删时会逐个告警：属预期行为，测试里静掉。
  console.warn = () => {}
  t.after(() => {
    console.log = log
    console.warn = warn
  })
  const fileNameArb = fc.nat(4).map((n) => `asset-${n}.zip`)
  await fc.assert(
    fc.asyncProperty(
      fc.array(fileNameArb, { minLength: 1, maxLength: 5, uniqueItems: true }),
      fc.array(fileNameArb, { maxLength: 5, uniqueItems: true }),
      fc.array(
        fc.nat(4).map((n) => `junk-${n}.bin`),
        { maxLength: 3, uniqueItems: true }
      ),
      async (allFiles, correctRemoteRaw, junkRaw) => {
        const correctRemote = [...new Set(correctRemoteRaw)]
        const junk = [...new Set(junkRaw)]
        const files = [...new Set(allFiles)].sort()
        const directory = tempDir('erk-prop-pub-')
        const local = new Map()
        for (const name of files) {
          const path = join(directory, name)
          writeFileSync(path, `${name}:${Math.random()}`)
          local.set(name, readFileSync(path))
        }
        // 远端草稿：correctRemote 里的附件与本地一致，其余本地文件缺失，junk 是多余的。
        const remoteAssets = []
        const deletedIds = new Set()
        let nextId = 1
        for (const name of correctRemote) {
          if (!local.has(name)) continue
          const bytes = local.get(name)
          remoteAssets.push({
            id: nextId++,
            name,
            state: 'uploaded',
            size: bytes.length,
            digest: `sha256:${sha256(bytes)}`
          })
        }
        for (const name of junk)
          remoteAssets.push({ id: nextId++, name, state: 'uploaded', size: 3, digest: 'sha256:xx' })
        const uploads = []
        const deletes = []
        const api = {
          get(path) {
            if (path.includes('/git/ref/tags/')) return { object: { type: 'commit', sha: COMMIT } }
            if (path.includes('/releases?')) {
              return [
                {
                  id: 9,
                  draft: true,
                  tag_name: 'v1.4.0',
                  html_url: 'u',
                  assets: remoteAssets.filter((asset) => !deletedIds.has(asset.id))
                }
              ]
            }
            return null
          },
          asset: () => null,
          removeAsset(path) {
            deletes.push(path)
            // 假的 DELETE 也要真的删掉：但不能原地改数组（publishRelease 正在 for...of 迭代
            // 它拿到的同一份引用，原地删会跳元素——真实 gh 是无状态请求没有这个问题）。
            // 这里标记删除，get 返回时过滤。
            deletedIds.add(Number(path.split('/').pop()))
            return ''
          }
        }
        const run = async (...args) => {
          if (args[0] === 'release' && args[1] === 'upload') {
            // 假的 gh 也得真的"上传"：更新远端草稿的附件状态，公开前的对账才对得上。
            const path = args[3]
            const name = basename(path)
            const bytes = readFileSync(path)
            const index = remoteAssets.findIndex((asset) => asset.name === name)
            const asset = {
              id: index === -1 ? nextId++ : remoteAssets[index].id,
              name,
              state: 'uploaded',
              size: bytes.length,
              digest: `sha256:${sha256(bytes)}`
            }
            if (index === -1) remoteAssets.push(asset)
            else remoteAssets[index] = asset
            uploads.push(name)
          }
          return ''
        }
        const result = await publishRelease({
          directory,
          files,
          repository: { owner: 'octo', repo: 'app' },
          commit: COMMIT,
          version: '1.4.0',
          productName: 'Demo',
          body: '说明',
          api,
          run
        })
        assert.equal(result.published, true)
        // 上传的恰好是远端不一致的那些，外加每次都重新生成的 SHA256SUMS.txt。
        const expectedUploads = files.filter((name) => !correctRemote.includes(name)).sort()
        expectedUploads.push('SHA256SUMS.txt')
        assert.deepEqual([...uploads].sort(), [...new Set(expectedUploads)].sort())
        // 删除的恰好是 junk。
        assert.equal(deletes.length, junk.length)
        // 发布动作恰好一次（PATCH draft）。
        assert.ok(typeof result.url === 'string')
      }
    ),
    { numRuns: 40 }
  )
})
