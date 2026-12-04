import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { test } from 'node:test'
import { releaseUrls, renderAppcast, validateAppcast } from '../src/lib/appcast.mjs'
import { makeKeys, signEd25519, tempDir, write } from './helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

function fixture(arch = 'arm64', feedUrl) {
  const dir = tempDir('erk-appcast-')
  const keys = makeKeys()
  const bytes = randomBytes(2048)
  write(join(dir, `demo-app-1.2.3-mac-${arch}.zip`), bytes)
  const expected = {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch,
    repository,
    minimumSystemVersion: '13.0',
    feedUrl
  }
  const text = renderAppcast({
    ...expected,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE
  })
  write(join(dir, `appcast-${arch}.xml`), text)
  return { dir, keys, bytes, expected, text }
}

function withKey(key, run) {
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  process.env.SPARKLE_PUBLIC_ED_KEY = key
  try {
    return run()
  } finally {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  }
}

test('appcast 的 URL 全部由仓库推导', () => {
  const urls = releaseUrls(repository)
  assert.equal(
    urls.feed('x64'),
    'https://github.com/octo/app/releases/latest/download/appcast-x64.xml'
  )
  assert.equal(urls.download('1.2.3'), 'https://github.com/octo/app/releases/download/v1.2.3')
  assert.equal(urls.releases, 'https://github.com/octo/app/releases')
})

test('规范格式的 appcast 通过校验', () => {
  for (const arch of ['arm64', 'x64']) {
    const { dir, keys, expected } = fixture(arch)
    withKey(keys.publicKey, () => validateAppcast(dir, expected))
  }
})

test('appcast 文本被改动时拒绝', () => {
  const { dir, keys, expected, text } = fixture()
  write(join(dir, 'appcast-arm64.xml'), `${text} `)
  assert.throws(() => withKey(keys.publicKey, () => validateAppcast(dir, expected)), /appcast 格式/)
})

test('归档被改动或长度不符时拒绝', () => {
  const { dir, keys, expected, bytes } = fixture()
  bytes[0] ^= 0xff
  write(join(dir, 'demo-app-1.2.3-mac-arm64.zip'), bytes)
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /EdDSA 签名不符/
  )
})

test('公钥不匹配时拒绝', () => {
  const { dir, expected } = fixture()
  assert.throws(
    () => withKey(makeKeys().publicKey, () => validateAppcast(dir, expected)),
    /EdDSA 签名不符/
  )
})

test('缺少公钥或归档时报错', () => {
  const { dir, expected } = fixture()
  assert.throws(
    () => withKey(undefined, () => validateAppcast(dir, expected)),
    /SPARKLE_PUBLIC_ED_KEY/
  )
  assert.throws(
    () => withKey(makeKeys().publicKey, () => validateAppcast(tempDir(), expected)),
    (error) => error.code === 'ENOENT'
  )
})

test('名称、版本或架构不合法时报错', () => {
  assert.throws(() => renderAppcast({ baseName: 'a', version: '1.0', arch: 'arm64' }), /无效/)
  assert.throws(() => renderAppcast({ baseName: 'a', version: '1.0.0', arch: 'ia64' }), /无效/)
})
