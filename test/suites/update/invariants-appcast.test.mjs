// 不变量 5/6 的缺口回归：appcast 是参数的纯函数，validateAppcast 拒绝任何改动，
// 且对 length / pubDate / 签名 / XML 转义有独立于逐字重建的硬校验。
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderAppcast, validateAppcast } from '../../../src/lib/update/appcast.mjs'
import { defaultConfig, resolveFeedUrl } from '../../../src/lib/config/config.mjs'
import { appcastTarget } from '../../../src/lib/build/mac-artifacts.mjs'
import { makeKeys, signEd25519, tempDir, withKey, write } from '../../helpers.mjs'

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

test('appcast 超过 65536 字符时拒绝，签名或 length 格式非法时拒绝', () => {
  const { dir, keys, expected, bytes, text } = fixture()
  // 超长 productName 把渲染结果顶过 65536 上限。
  const huge = fixture({ productName: 'X'.repeat(70000) })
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

// 上限只是提前退出，不许挡住合法路径：连续提高最低系统版本时，每次都把上一版全部条目原样
// 追进 appcast（每条约 800 字符），几十次之后文本逼近 64 KiB，仍必须照常通过校验。
test('appcast 上限的边界：65537 字符拒绝，逼近上限的合法多条目 appcast 通过', () => {
  const { dir, keys, expected, bytes, text } = fixture()
  // 65537 个字符：长度检查最先拦，报「appcast 过大」。
  write(join(dir, 'appcast-arm64.xml'), `${text}${' '.repeat(65537 - text.length)}`)
  assert.throws(() => withKey(keys.publicKey, () => validateAppcast(dir, expected)), /appcast 过大/)

  // 按真实带进流程构造携带条目：每个都是上一版自己的规范条目，版本一条比一条低，直到再放
  // 一条就要越过 65536 上限为止。
  const itemOf = (version) =>
    renderAppcast({
      baseName: expected.baseName,
      productName: expected.productName,
      version,
      arch: expected.arch,
      repository,
      minimumSystemVersion: expected.minimumSystemVersion,
      length: 1000,
      signature: 'A'.repeat(86) + '==',
      date: DATE
    }).match(/^ {4}<item>\n[\s\S]*?^ {4}<\/item>$/m)[0]
  const carried = []
  let joined = ''
  for (let version = 84; version >= 4; version--) {
    const block = itemOf(`1.2.${version}`)
    const next = joined ? `${joined}\n${block}` : block
    if (text.length + 1 + next.length > 65536) break
    carried.push(block)
    joined = next
  }
  const carriedItem = joined
  const full = renderAppcast({
    ...expected,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE,
    carriedItem
  })
  assert.ok(full.length > 60000, `多条目 appcast 应逼近上限，实际只有 ${full.length} 字符`)
  assert.ok(full.length <= 65536, '逼近上限的合法 appcast 不应越过 65536')
  write(join(dir, 'appcast-arm64.xml'), full)
  withKey(keys.publicKey, () => validateAppcast(dir, { ...expected, carriedItem }))
})

// 不变量 14：应用里的更新源、appcast 里的附件地址、实际的发布位置，三者指向同一个仓库。
// 从清单到 appcast 走一遍真实的路径：appcastTarget 取自清单，SUFeedURL 取自 resolveFeedUrl（写进 Info.plist 的那个）。
test('更新源、附件地址与发布仓库三者一致（任意仓库、两个架构、本地联调的下载基址）', () => {
  const random = prng(14)
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_'
  const word = () =>
    Array.from(
      { length: 1 + Math.floor(random() * 12) },
      () => alphabet[Math.floor(random() * alphabet.length)]
    ).join('')
  const keys = makeKeys()
  for (let round = 0; round < 60; round++) {
    const arch = round % 2 ? 'arm64' : 'x64'
    const repository = { owner: word(), repo: word() }
    const base = `https://github.com/${repository.owner}/${repository.repo}/releases`
    const feed = resolveFeedUrl({ arch, repository, config: defaultConfig(), env: {} })
    assert.equal(feed.url, `${base}/latest/download/appcast-${arch}.xml`)
    const target = appcastTarget(
      { projectDir: '/' },
      {
        appId: 'com.octo.demo',
        baseName: 'demo-app',
        productName: 'Demo App',
        version: '1.2.3',
        repository,
        minimumSystemVersion: '13.0',
        builtAt: DATE,
        sparkle: {
          feedUrl: feed.url,
          publicKey: keys.publicKey,
          policy: {},
          downloadBase: undefined
        }
      },
      arch,
      'notes'
    )
    const render = (overrides) =>
      renderAppcast({
        ...target,
        ...overrides,
        length: 10,
        signature: 'A'.repeat(86) + '==',
        date: DATE
      })
    const urls = (text) => ({
      enclosure: /<enclosure url="([^"]+)"/.exec(text)[1],
      notes: /<sparkle:releaseNotesLink>([^<]+)</.exec(text)[1]
    })
    assert.deepEqual(urls(render({})), {
      enclosure: `${base}/download/v1.2.3/demo-app-1.2.3-mac-${arch}.zip`,
      notes: `${base}/download/v1.2.3/release-notes-v1.2.3.md`
    })
    // 本地联调：附件地址改指向本地服务，版本号与文件名不变。
    assert.equal(
      urls(render({ downloadBase: 'http://127.0.0.1:8787' })).enclosure,
      `http://127.0.0.1:8787/v1.2.3/demo-app-1.2.3-mac-${arch}.zip`
    )
  }
})

/** 确定性随机数（mulberry32）。 */
function prng(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
