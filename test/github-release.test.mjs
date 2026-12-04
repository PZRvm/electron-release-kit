import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  collectAssets,
  getReleaseByTag,
  renderReleaseBody,
  retry
} from '../src/lib/github-release.mjs'
import { randomFile, tempDir, write } from './helpers.mjs'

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

test('collectAssets 生成 SHA256SUMS.txt 并把它自己也计入清单', () => {
  const dir = tempDir('erk-release-')
  randomFile(join(dir, 'a.zip'), 100)
  randomFile(join(dir, 'b.dmg'), 200)
  const assets = collectAssets(dir, ['a.zip', 'b.dmg'])
  assert.deepEqual(
    assets.map((asset) => asset.name),
    ['a.zip', 'b.dmg', 'SHA256SUMS.txt']
  )
  const lines = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
  assert.equal(
    lines[0],
    `${createHash('sha256')
      .update(readFileSync(join(dir, 'a.zip')))
      .digest('hex')}  a.zip`
  )
  assert.equal(assets[2].size, readFileSync(join(dir, 'SHA256SUMS.txt')).length)
})

test('空文件或缺失文件不能进入附件清单', () => {
  const dir = tempDir('erk-release-')
  write(join(dir, 'empty.zip'), '')
  assert.throws(() => collectAssets(dir, ['empty.zip']), /附件为空/)
  assert.throws(
    () => collectAssets(dir, ['missing.zip']),
    (error) => error.code === 'ENOENT'
  )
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

test('retry 在成功前按次数重试', async () => {
  let attempts = 0
  const result = await retry(
    async () => {
      attempts += 1
      if (attempts < 3) throw new Error('网络抖动')
      return 'ok'
    },
    { delay: () => 0 }
  )
  assert.equal(result, 'ok')
  assert.equal(attempts, 3)
  await assert.rejects(
    retry(
      async () => {
        throw new Error('一直失败')
      },
      { attempts: 2, delay: () => 0 }
    ),
    /一直失败/
  )
})
