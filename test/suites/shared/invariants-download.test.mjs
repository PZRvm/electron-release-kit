// 缓存与下载的回归（不变量 17、21 与"缓存命中也重新校验"）。各平台都跑。
// 用 Electron headers 的自定义下载地址指向本地服务器，不依赖网络，也不需要 Sparkle SDK。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { tempDir, write } from '../../helpers.mjs'
import { download } from '../../../src/lib/shared/download.mjs'
import { prepareElectronHeaders } from '../../../src/lib/macos/electron-headers.mjs'

const VERSION = '33.4.11'
const ARCHIVE = `node-v${VERSION}-headers.tar.gz`
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const skipOnWindows = process.platform === 'win32' ? '需要 tar 与 curl' : false

/** 起一个独立的下载服务器进程（下载是同步 API，服务器不能和它跑在同一个事件循环里）。返回 { url, requests }。 */
async function serve(t, body) {
  const dir = tempDir('erk-dl-server-')
  const log = join(dir, 'requests.log')
  write(
    join(dir, 'scenario.json'),
    JSON.stringify({ content: Buffer.from(body).toString('base64') })
  )
  const child = spawn(
    process.execPath,
    [
      join(import.meta.dirname, '../../fixtures', 'download-server.cjs'),
      join(dir, 'scenario.json'),
      log
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] }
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
    url: `http://127.0.0.1:${port}/headers.tar.gz`,
    get requests() {
      return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []
    }
  }
}

/** 一个只有几个文件的 headers 压缩包，解开后是 node_headers/include/node/…。 */
function headersArchive(t) {
  const dir = tempDir('erk-headers-src-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  write(join(dir, 'node_headers', 'include', 'node', 'node_api.h'), '#ifndef NODE_API_H\n')
  write(
    join(dir, 'node_headers', 'include', 'node', 'node_version.h'),
    '#define NODE_VERSION "v1"\n'
  )
  const file = join(dir, ARCHIVE)
  execFileSync('tar', ['-czf', file, '-C', dir, 'node_headers'])
  return readFileSync(file)
}

/** 这一组测试各自用一个私有的缓存目录，不碰共用的那份。 */
function privateCache(t) {
  const cache = tempDir('erk-cache-')
  const previous = process.env.ERK_CACHE_DIR
  process.env.ERK_CACHE_DIR = cache
  t.after(() => {
    if (previous === undefined) delete process.env.ERK_CACHE_DIR
    else process.env.ERK_CACHE_DIR = previous
  })
  return { cache, projectDir: tempDir('erk-project-'), headersDir: join(cache, 'electron-headers') }
}

test(
  '缓存里的压缩包被写坏时重新下载并校验；缓存完好时不重复下载',
  { skip: skipOnWindows },
  async (t) => {
    const archive = headersArchive(t)
    const server = await serve(t, archive)
    const { projectDir, headersDir } = privateCache(t)
    write(join(headersDir, ARCHIVE), '这不是一个压缩包')
    const headers = { version: VERSION, sha256: sha256(archive), url: server.url }
    const logs = []
    const log = (message) => logs.push(message)
    const include = prepareElectronHeaders(headers, { projectDir, log })
    assert.equal(existsSync(join(include, 'node_api.h')), true)
    assert.equal(sha256(readFileSync(join(headersDir, ARCHIVE))), headers.sha256)
    assert.ok(
      logs.some((message) => message.includes('下载并校验')),
      logs.join('\n')
    )
    assert.ok(server.requests.length >= 1)
    // 缓存命中时重新校验，不重复下载。
    const served = server.requests.length
    assert.equal(prepareElectronHeaders(headers, { projectDir, log }), include)
    assert.equal(server.requests.length, served)
  }
)

// 旧代码替换半成品的方式是在共享路径上递归删除：会删掉别的进程刚解好的目录（确定性复现见交接报告）。
// 这里的半成品删不掉但挪得动：靠递归删除的实现必然失败，靠原子挪走的实现照常成功。
// 所以这一条在旧代码上必然失败，不需要往 kit 里加只给测试用的钩子。
test('旧版本留下的半成品里有删不掉的内容时，仍能换上新的目录', (t) => {
  if (process.getuid?.() === 0) return t.skip('根用户不受权限限制，这个办法不成立')
  if (skipOnWindows) return t.skip(skipOnWindows)
  const archive = headersArchive(t)
  const { projectDir, headersDir } = privateCache(t)
  write(join(headersDir, ARCHIVE), archive)
  const stale = join(headersDir, `v${VERSION}`)
  // 没有完成标记的半成品（旧版本 kit 留下的），里面有一个不能增删条目的目录。
  mkdirSync(join(stale, 'locked'), { recursive: true })
  write(join(stale, 'locked', 'old.h'), 'old')
  chmodSync(join(stale, 'locked'), 0o555)
  t.after(() => {
    // 半成品会被挪到别的名字下，按内容找到它再恢复权限，留给统一清理。
    for (const name of readdirSync(headersDir)) {
      try {
        chmodSync(join(headersDir, name, 'locked'), 0o755)
      } catch {
        // 不是那个目录。
      }
    }
  })
  const warnings = []
  const include = prepareElectronHeaders(
    { version: VERSION, sha256: sha256(archive) },
    { projectDir, log: (message) => warnings.push(message) }
  )
  assert.equal(existsSync(join(include, 'node_api.h')), true)
  assert.equal(existsSync(join(headersDir, `v${VERSION}`, '.erk-extracted')), true)
  // 旧的半成品挪到了独占的名字下；删不掉就留着，不占正式位置，只提醒一句。
  const leftovers = readdirSync(headersDir).filter((name) => name.endsWith('.stale'))
  assert.equal(leftovers.length, 1)
  assert.ok(
    warnings.some((message) => message.includes('删不掉')),
    warnings.join('\n')
  )
})

test(
  '多个进程同时下载同一个文件：各自用独占的临时名，结果正确，不留临时文件',
  { skip: skipOnWindows },
  async (t) => {
    const body = Buffer.alloc(300 * 1024, 7)
    const { url } = await serve(t, body)
    const dir = tempDir('erk-dl-race-')
    const file = join(dir, 'headers.tar.gz')
    const module = new URL('../../../src/lib/shared/download.mjs', import.meta.url).href
    const script = `
    const { download } = await import(${JSON.stringify(module)})
    download(process.argv[1], process.argv[2], { sha256: process.argv[3], delay: () => 0 })
  `
    const run = () =>
      new Promise((resolve) => {
        const child = spawn(
          process.execPath,
          ['--input-type=module', '-e', script, '--', url, file, sha256(body)],
          { stdio: ['ignore', 'pipe', 'pipe'] }
        )
        let output = ''
        child.stdout.on('data', (chunk) => (output += chunk))
        child.stderr.on('data', (chunk) => (output += chunk))
        child.on('close', (code) => resolve({ code, output }))
      })
    const results = await Promise.all(Array.from({ length: 5 }, run))
    for (const [index, result] of results.entries()) {
      assert.equal(result.code, 0, `第 ${index} 个进程失败：${result.output}`)
    }
    assert.equal(sha256(readFileSync(file)), sha256(body))
    assert.deepEqual(readdirSync(dir), ['headers.tar.gz'])
  }
)
