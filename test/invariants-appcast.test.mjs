// 不变量 5/6 的缺口回归：appcast 是参数的纯函数，validateAppcast 拒绝任何改动，
// 且对 length / pubDate / 签名 / XML 转义有独立于逐字重建的硬校验。
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderAppcast, validateAppcast } from '../src/lib/appcast.mjs'
import { makeKeys, signEd25519, tempDir, write } from './helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

function fixture({ productName = 'Demo App', bytesLength = 2048 } = {}) {
  const dir = tempDir('erk-inv-appcast-')
  const keys = makeKeys()
  const bytes = randomBytes(bytesLength)
  write(join(dir, 'demo-app-1.2.3-mac-arm64.zip'), bytes)
  const expected = {
    baseName: 'demo-app',
    productName,
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0'
  }
  const text = renderAppcast({
    ...expected,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE
  })
  write(join(dir, 'appcast-arm64.xml'), text)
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

test('appcast 是参数的纯函数：同样参数两次渲染逐字节相同', () => {
  const args = {
    baseName: 'demo-app',
    productName: 'Demo <App> & "Test"',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0',
    length: 2048,
    signature: signEd25519(makeKeys().privateKey, randomBytes(16)),
    date: DATE
  }
  assert.equal(renderAppcast(args), renderAppcast(args))
})

test('XML 特殊字符被转义：含恶意 productName 的 appcast 仍能通过校验', () => {
  const { dir, keys, expected } = fixture({ productName: 'Demo"><script>alert(1)</script>' })
  withKey(keys.publicKey, () => validateAppcast(dir, expected))
})

test('改动任意属性、换行或追加条目都被拒绝', () => {
  const { dir, keys, expected, text } = fixture()
  // 期望值带上发布时间（取自构建清单）：appcast 里就没有只能由它自己说了算的内容。
  const dated = { ...expected, date: DATE }
  const mutations = [
    // length 只影响大小对账，不走逐字重建的格式分支。
    ['length 改动', /大小或 EdDSA 签名不符/, text.replace('length="2048"', 'length="2047"')],
    [
      'pubDate 改动',
      /appcast 格式、版本或 URL 不符/,
      text.replace(DATE, 'Sat, 05 Dec 2026 00:00:00 GMT')
    ],
    ['换行改为 CRLF', /appcast 格式、版本或 URL 不符/, text.replaceAll('\n', '\r\n')],
    ['尾部追加条目', /appcast 格式、版本或 URL 不符/, `${text}<item/>`],
    ['去掉一个换行', /appcast 格式、版本或 URL 不符/, text.replace('\n', '')],
    [
      '重排属性顺序',
      /appcast 格式、版本或 URL 不符/,
      text.replace(
        'length="2048" type="application/octet-stream" sparkle:edSignature',
        'type="application/octet-stream" length="2048" sparkle:edSignature'
      )
    ]
  ]
  for (const [name, message, mutated] of mutations) {
    write(join(dir, 'appcast-arm64.xml'), mutated)
    assert.throws(() => withKey(keys.publicKey, () => validateAppcast(dir, dated)), message, name)
  }
})

test('不给出期望日期时（没有构建清单的本地试用），只要求 pubDate 是合法日期', () => {
  const { dir, keys, expected, text } = fixture()
  write(join(dir, 'appcast-arm64.xml'), text.replace(DATE, 'Sat, 05 Dec 2026 00:00:00 GMT'))
  withKey(keys.publicKey, () => validateAppcast(dir, expected))
  // 日期本身不合法仍然拒绝。
  write(join(dir, 'appcast-arm64.xml'), text.replace(DATE, 'not a date'))
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /appcast 格式、版本或 URL 不符/
  )
})

test('length 与归档实际大小不符时拒绝', () => {
  const { dir, keys, expected, bytes } = fixture()
  // 归档没变（签名有效）、只把 appcast 里的 length 改大一位：签名是按归档算的，这里直接构造
  // “签名有效但声明的 length 与实际不符”的场景。
  write(
    join(dir, 'appcast-arm64.xml'),
    renderAppcast({
      ...expected,
      length: bytes.length + 1,
      signature: signEd25519(keys.privateKey, bytes),
      date: DATE
    })
  )
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /大小或 EdDSA 签名不符/
  )
})

test('appcast 超过 8192 字节时拒绝，签名或 length 格式非法时拒绝', () => {
  const { dir, keys, expected, bytes, text } = fixture()
  // 超长 productName 把渲染结果顶过 8192 上限。
  const huge = fixture({ productName: 'X'.repeat(9000) })
  write(join(huge.dir, 'appcast-arm64.xml'), huge.text)
  assert.throws(
    () => withKey(huge.keys.publicKey, () => validateAppcast(huge.dir, huge.expected)),
    /appcast 过大/
  )

  // 签名不是 86 字符 Base64：正则取不到，按格式不符拒绝。
  write(
    join(dir, 'appcast-arm64.xml'),
    renderAppcast({ ...expected, length: bytes.length, signature: 'short', date: DATE })
  )
  assert.throws(() => withKey(keys.publicKey, () => validateAppcast(dir, expected)), /appcast 格式/)

  // length 以 0 开头：正则取不到合法值，按格式不符拒绝。
  write(
    join(dir, 'appcast-arm64.xml'),
    renderAppcast({
      ...expected,
      length: bytes.length,
      signature: signEd25519(keys.privateKey, bytes),
      date: DATE
    }).replace('length="2048"', 'length="02048"')
  )
  assert.throws(() => withKey(keys.publicKey, () => validateAppcast(dir, expected)), /appcast 格式/)
  void text
})
