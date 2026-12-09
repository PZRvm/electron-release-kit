import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { json, tempDir, testCacheDir, write } from '../../helpers.mjs'
import {
  electronHeadersUrl,
  resolveElectronHeaders
} from '../../../src/lib/macos/electron-headers.mjs'
import { prepareSparkleSdk } from '../../../src/lib/macos/sparkle-sdk.mjs'
import { runAsNodeEnabled } from '../../../src/lib/macos/native-bridge.mjs'
import { sparklePin } from '../../../src/lib/macos/sparkle-pin.mjs'

const mac = process.platform === 'darwin' ? test : test.skip

function withElectron(version) {
  const dir = tempDir('erk-headers-')
  json(join(dir, 'node_modules', 'electron', 'package.json'), { version })
  return dir
}

test('锁值完整：Sparkle 与 Electron headers 各有一份 SHA-256', () => {
  assert.match(sparklePin.sparkle.sha256, /^[0-9a-f]{64}$/)
  assert.match(sparklePin.electronHeaders.sha256, /^[0-9a-f]{64}$/)
  assert.equal(sparklePin.napiVersion, 8)
  assert.match(sparklePin.deploymentTarget, /^\d+\.\d+$/)
  assert.match(sparklePin.sparkle.url, /^https:\/\/github\.com\/sparkle-project\/Sparkle\//)
})

test('不配置时使用 kit 钉死的 headers，与消费方的 Electron 版本无关', () => {
  const kit = resolveElectronHeaders(undefined, withElectron('33.4.11'))
  assert.equal(kit.source, 'kit')
  assert.equal(kit.version, sparklePin.electronHeaders.version)
  assert.equal(kit.sha256, sparklePin.electronHeaders.sha256)
  assert.deepEqual(resolveElectronHeaders('kit', tempDir()), kit)
})

test('只给 SHA-256 时版本取自 node_modules/electron', () => {
  const sha256 = 'a'.repeat(64)
  const headers = resolveElectronHeaders({ sha256 }, withElectron('33.4.11'))
  assert.deepEqual(headers, {
    version: '33.4.11',
    url: electronHeadersUrl('33.4.11'),
    sha256,
    source: 'project'
  })
  assert.equal(
    headers.url,
    'https://artifacts.electronjs.org/headers/dist/v33.4.11/node-v33.4.11-headers.tar.gz'
  )
})

test('消费方可以自己钉死版本、地址与 SHA-256', () => {
  const sha256 = 'b'.repeat(64)
  const headers = resolveElectronHeaders(
    { version: '36.0.0', sha256, url: 'https://mirror.example/node.tgz' },
    tempDir()
  )
  assert.equal(headers.version, '36.0.0')
  assert.equal(headers.url, 'https://mirror.example/node.tgz')
  assert.equal(headers.sha256, sha256)
})

test('没有合法的 SHA-256 就不会下载', () => {
  const dir = withElectron('33.4.11')
  assert.throws(() => resolveElectronHeaders({ version: '36.0.0' }, dir), /sha256 必填/)
  assert.throws(() => resolveElectronHeaders({ sha256: 'abc' }, dir), /sha256 必填/)
  assert.throws(() => resolveElectronHeaders('latest', dir), /配置无效/)
  assert.throws(
    () => resolveElectronHeaders({ sha256: 'a'.repeat(64) }, tempDir()),
    /未找到 node_modules\/electron/
  )
})

mac('测试共用的缓存目录固定：再次准备 Sparkle SDK 时命中缓存，不再下载', () => {
  const previous = process.env.ERK_CACHE_DIR
  process.env.ERK_CACHE_DIR = testCacheDir()
  try {
    const logs = []
    const log = (message) => logs.push(message)
    prepareSparkleSdk({ projectDir: tempDir(), log })
    prepareSparkleSdk({ projectDir: tempDir(), log })
    // 冷缓存时下载一次，之后再运行都是零次；绝不能每次都下载。
    assert.ok(logs.filter((message) => message.includes('下载并校验')).length <= 1, logs.join('\n'))
    assert.equal(testCacheDir(), testCacheDir())
  } finally {
    if (previous === undefined) delete process.env.ERK_CACHE_DIR
    else process.env.ERK_CACHE_DIR = previous
  }
})

mac('共用缓存目录的多个构建同时解包 Sparkle SDK 时互不删文件', async (t) => {
  const previous = process.env.ERK_CACHE_DIR
  process.env.ERK_CACHE_DIR = testCacheDir()
  // 每次都会在私有缓存里完整解包一次（约 100 MB）：用完即删，不留在系统临时目录里。
  const cache = tempDir('erk-race-')
  t.after(() => {
    if (previous === undefined) delete process.env.ERK_CACHE_DIR
    else process.env.ERK_CACHE_DIR = previous
    rmSync(cache, { recursive: true, force: true })
  })
  // 先让共用缓存里有压缩包；并发的子进程在私有的缓存目录里解包，不动共用缓存里已解好的目录。
  const shared = prepareSparkleSdk({ projectDir: tempDir(), log: () => {} })
  mkdirSync(join(cache, 'sparkle-sdk'))
  const archive = `sparkle-${sparklePin.sparkle.version}.tar.xz`
  copyFileSync(join(testCacheDir(), 'sparkle-sdk', archive), join(cache, 'sparkle-sdk', archive))
  assert.equal(existsSync(join(shared, '.erk-extracted')), true)
  const url = new URL('../../../src/lib/macos/sparkle-sdk.mjs', import.meta.url).href
  const script = `
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { prepareSparkleSdk } = await import(${JSON.stringify(url)})
    // 每个构建连续准备几次，模拟 arm64 与 x64 两个目标先后用到同一个 SDK。
    for (let attempt = 0; attempt < 3; attempt++) {
      const sdk = prepareSparkleSdk({ projectDir: process.env.ERK_CACHE_DIR, log: () => {} })
      if (!existsSync(join(sdk, 'bin', 'sign_update'))) throw new Error('sign_update 不见了')
    }
  `
  const runs = [0, 100, 250, 400].map(
    (delay) =>
      new Promise((resolve) =>
        setTimeout(() => {
          resolve(
            spawnSync(process.execPath, ['--input-type=module', '-e', script], {
              env: { ...process.env, ERK_CACHE_DIR: cache },
              encoding: 'utf8'
            })
          )
        }, delay)
      )
  )
  const results = await Promise.all(runs)
  for (const [index, result] of results.entries()) {
    assert.equal(result.status, 0, `第 ${index} 个构建失败：${result.stderr}`)
  }
  // 只留下一个解好的目录，带完成标记；临时目录都已清理。
  const root = join(cache, 'sparkle-sdk')
  assert.deepEqual(
    readdirSync(root)
      .filter((name) => !name.endsWith('.tar.xz'))
      .sort(),
    [sparklePin.sparkle.version]
  )
  assert.equal(existsSync(join(root, sparklePin.sparkle.version, '.erk-extracted')), true)
})

test('runAsNodeEnabled 读取可执行文件里的 fuse 线', () => {
  const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')
  const binary = (state) =>
    Buffer.concat([Buffer.alloc(64, 7), sentinel, Buffer.from([1, 8, state, 0x31, 0x30])])
  const file = (buffer) => write(join(tempDir(), 'Electron'), buffer)
  assert.equal(runAsNodeEnabled(file(binary(0x31))), true)
  assert.equal(runAsNodeEnabled(file(binary(0x30))), false)
  assert.equal(runAsNodeEnabled(file(binary(0x72))), false)
  // Electron 12 之前没有 fuse，视为允许。
  assert.equal(runAsNodeEnabled(file(Buffer.alloc(64, 7))), true)
})
