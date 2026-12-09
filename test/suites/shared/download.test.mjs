// 下载的断点续传、错误分类与总时长预算。
// 用本地 HTTP 服务器模拟：中途中断、不支持 Range、限流、不存在。
// 下载是同步 API，所以服务器跑在单独的进程里。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { classifyDownloadFailure, download } from '../../../src/lib/shared/download.mjs'
import { hashFile } from '../../../src/lib/shared/file-hash.mjs'
import { tempDir } from '../../helpers.mjs'

const CHUNK = 64 * 1024
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
// 测试里重试不等待。
const quick = { delay: () => 0 }

test('属性：任意 HTTP 4xx/5xx 的续传与重试分类符合规则', () => {
  fc.assert(
    fc.property(fc.integer({ min: 400, max: 599 }), (code) => {
      const expected =
        code === 416 ? 'complete' : code === 408 || code === 429 || code >= 500 ? 'retry' : 'fatal'
      assert.equal(classifyDownloadFailure({ status: 22, httpCode: String(code) }), expected)
    }),
    { examples: [[408], [416], [429], [500], [599]] }
  )
})

/** 起一个独立的下载服务器进程。返回 { url, requests }。 */
async function serve(t, body, { drop = 0, ignoreRange = false, fail = {} } = {}) {
  const dir = tempDir('erk-dl-server-')
  const scenario = join(dir, 'scenario.json')
  const log = join(dir, 'requests.log')
  writeFileSync(
    scenario,
    JSON.stringify({ content: body.toString('base64'), drop, ignoreRange, fail })
  )
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, '../../fixtures', 'download-server.cjs'), scenario, log],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  )
  t.after(() => child.kill())
  const port = await new Promise((resolve, reject) => {
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('\n')) resolve(Number(output.trim()))
    })
    child.on('exit', (code) => reject(new Error(`服务器进程退出：${code}`)))
  })
  return {
    url: `http://127.0.0.1:${port}/file.bin`,
    get requests() {
      return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []
    }
  }
}

test('中断后从断点继续下载，而不是每次都从头再来', async (t) => {
  const body = randomBytes(CHUNK * 5)
  const server = await serve(t, body, { drop: 2 })
  const dir = tempDir('erk-dl-')
  const file = join(dir, 'file.bin')
  const logs = []
  download(server.url, file, { sha256: sha256(body), log: (line) => logs.push(line), ...quick })
  assert.deepEqual(readFileSync(file), body)
  // 第一次从头开始，断线后的两次都带着 Range 从 64 KB、128 KB 处继续。
  assert.deepEqual(server.requests, ['-', 'bytes=65536-', 'bytes=131072-'])
  assert.equal(logs.filter((line) => line.includes('从断点重试')).length, 2)
  // 临时文件已清理。
  assert.deepEqual(readdirSync(dir), ['file.bin'])
})

test('服务器不支持续传时丢掉已下载部分，从头再来', async (t) => {
  const body = randomBytes(CHUNK * 3)
  const server = await serve(t, body, { drop: 1, ignoreRange: true })
  const file = join(tempDir('erk-dl-'), 'file.bin')
  const logs = []
  download(server.url, file, { sha256: sha256(body), log: (line) => logs.push(line), ...quick })
  assert.deepEqual(readFileSync(file), body)
  // 断线后先尝试带 Range 续传（被拒），然后不带 Range 从头下载。
  assert.deepEqual(server.requests, ['-', 'bytes=65536-', '-'])
  assert.ok(logs.some((line) => line.includes('不支持断点续传')))
})

test('限流与服务端错误会重试，不存在的地址立即失败', async (t) => {
  const body = randomBytes(1024)
  const flaky = await serve(t, body, { fail: { 1: 429, 2: 503 } })
  const file = join(tempDir('erk-dl-'), 'file.bin')
  download(flaky.url, file, { sha256: sha256(body), ...quick })
  assert.deepEqual(readFileSync(file), body)
  assert.equal(flaky.requests.length, 3)

  const missing = await serve(t, body, { fail: { 1: 404, 2: 404, 3: 404 } })
  const dir = tempDir('erk-dl-')
  const target = join(dir, 'missing.bin')
  assert.throws(
    () => download(missing.url, target, { ...quick }),
    /下载失败（curl 退出码 22，HTTP 404）/
  )
  // 4xx 不重试：只请求了一次，也没有留下任何文件。
  assert.equal(missing.requests.length, 1)
  assert.deepEqual(readdirSync(dir), [])
})

test('网速很慢、连着断线时进度会累积，而不是每次从 0 开始', async (t) => {
  // 每个请求只能收到 64 KB 就断线：续传让它每试一次前进一段，几次就下完。
  const body = randomBytes(CHUNK * 6)
  const server = await serve(t, body, { drop: 5 })
  const file = join(tempDir('erk-dl-'), 'file.bin')
  download(server.url, file, { sha256: sha256(body), ...quick })
  assert.deepEqual(readFileSync(file), body)
  assert.deepEqual(server.requests, [
    '-',
    'bytes=65536-',
    'bytes=131072-',
    'bytes=196608-',
    'bytes=262144-',
    'bytes=327680-'
  ])
})

test('内容与 SHA-256 不符时拒绝落盘', async (t) => {
  const server = await serve(t, Buffer.from('content'))
  const dir = tempDir('erk-dl-')
  const file = join(dir, 'file.bin')
  assert.throws(
    () => download(server.url, file, { sha256: '0'.repeat(64), ...quick }),
    /SHA-256 不匹配/
  )
  assert.deepEqual(readdirSync(dir), [])
})

test('总时长有预算，重试次数也有上限', async (t) => {
  // 服务器一直回 503：没有任何进展，重试到上限后失败。
  const always = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [index + 1, 503]))
  const server = await serve(t, randomBytes(CHUNK), { fail: always })
  const file = join(tempDir('erk-dl-'), 'file.bin')
  // 预算为零：一次都不下载。
  assert.throws(() => download(server.url, file, { budgetMs: 0, ...quick }), /总时长预算/)
  assert.equal(server.requests.length, 0)
  // 一直断线：最多尝试 8 次，不会无限重试。
  assert.throws(() => download(server.url, file, { ...quick }), /下载失败/)
  assert.equal(server.requests.length, 8)
})

test('classifyDownloadFailure 按错误类型决定重试与否', () => {
  const cases = [
    [{ status: 22, httpCode: '416' }, 'complete'],
    [
      { status: 33, stderr: "HTTP server doesn't seem to support byte ranges" },
      'resume-unsupported'
    ],
    [{ status: 22, httpCode: '429' }, 'retry'],
    [{ status: 22, httpCode: '503' }, 'retry'],
    [{ status: 28, httpCode: '200' }, 'retry'],
    [{ status: 18, httpCode: '206' }, 'retry'],
    [{ status: 56, httpCode: '200' }, 'retry'],
    [{ status: 6, httpCode: '000' }, 'retry'],
    [{ status: 22, httpCode: '404' }, 'fatal'],
    [{ status: 22, httpCode: '403' }, 'fatal'],
    [{ status: 60, httpCode: '000' }, 'fatal']
  ]
  for (const [input, expected] of cases) {
    assert.equal(classifyDownloadFailure(input), expected, JSON.stringify(input))
  }
})

test('hashFile 流式计算，结果与一次读入内存相同', async () => {
  const bytes = randomBytes(3 * 1024 * 1024 + 17)
  const file = join(tempDir('erk-dl-'), 'big.bin')
  writeFileSync(file, bytes)
  assert.equal(await hashFile(file), createHash('sha256').update(bytes).digest('hex'))
  assert.equal(
    await hashFile(file, 'sha512', 'base64'),
    createHash('sha512').update(bytes).digest('base64')
  )
})
