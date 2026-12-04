import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { json, tempDir, write } from './helpers.mjs'
import {
  electronHeadersUrl,
  resolveElectronHeaders,
  runAsNodeEnabled,
  sparklePin
} from '../src/lib/sparkle-sdk.mjs'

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
