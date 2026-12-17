import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { indexNow } from '../../../scripts/site/indexnow.mjs'

const read = (file) => readFileSync(file, 'utf8')
const { homepage } = JSON.parse(read('package.json'))
const paths = ['./', 'zh-CN/electron-auto-update/']
const expected = [homepage, homepage + paths[1]]

test('IndexNow 预览只列出指定的规范页面，使用项目子目录的公开密钥', async () => {
  const payload = await indexNow([...paths, homepage], assert.fail)
  assert.equal(payload.mode, 'preview')
  assert.equal(payload.host, new URL(homepage).host)
  assert.deepEqual(payload.urlList, expected)
  assert.equal(payload.keyLocation, homepage + payload.key + '.txt')
  assert.equal(read('docs/' + payload.key + '.txt').trim(), payload.key)
})

test('IndexNow 拒绝空列表、错误选项、站外地址、其它项目和非规范页面', async () => {
  for (const args of [
    [],
    ['--check', './'],
    ['--send', './'],
    ['https://example.com/'],
    ['../'],
    ['zh-CN/?a'],
    ['index.html'],
    ['guide.md']
  ]) {
    let calls = 0
    await assert.rejects(
      indexNow(['--submit', ...args], () => {
        calls++
      })
    )
    assert.equal(calls, 0)
  }
})

test('在线验证拒绝错误密钥、旧页面和 HTTP 错误，不发送通知', async () => {
  const { key } = await indexNow(paths)
  for (const [response, message] of [
    [() => new Response('wrong'), /key mismatch/],
    [(url) => new Response(url.endsWith('.txt') ? key : 'old'), /differs/],
    [() => new Response('', { status: 404 }), /404/]
  ]) {
    await assert.rejects(
      indexNow(['--submit', ...paths], (url, opts) => {
        assert.equal(opts.method, undefined)
        return response(url)
      }),
      message
    )
  }
})

test('全部页面与线上一致后才允许显式提交，区分已收到、待验证和限流', async () => {
  for (const status of [0, 200, 202, 429]) {
    const calls = []
    const request = async (url, opts) => {
      calls.push(url)
      assert.equal(opts.redirect, 'error')
      if (opts.method === 'POST') {
        const body = JSON.parse(opts.body)
        assert.deepEqual(body.urlList, expected)
        assert.equal(body.keyLocation, calls[0])
        return new Response('', { status })
      }
      return new Response(
        read('docs/' + url.slice(homepage.length) + (url.endsWith('/') ? 'index.html' : ''))
      )
    }
    const result = indexNow([status ? '--submit' : '--check', ...paths], request)
    if (status === 429) await assert.rejects(result, /429/)
    else if (status === 0) assert.equal((await result).mode, 'checked')
    else assert.equal((await result).status, status)
    const { keyLocation } = await indexNow(paths)
    assert.deepEqual(calls, [
      keyLocation,
      ...expected,
      ...(status ? ['https://api.indexnow.org/indexnow'] : [])
    ])
  }
})

test('通过目录链接运行 IndexNow 命令仍输出预览', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-indexnow-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'repo')
  symlinkSync(process.cwd(), repo, process.platform === 'win32' ? 'junction' : 'dir')
  const output = execFileSync(process.execPath, [join(repo, 'scripts/site/indexnow.mjs'), './'], {
    encoding: 'utf8'
  })
  assert.equal(JSON.parse(output).mode, 'preview')
})
