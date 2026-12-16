// sparkle.signedFeed：可选的签名更新源。覆盖签名块格式、内容与签名块被改、配置校验。
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadKitConfig } from '../../../src/lib/config/config.mjs'
import {
  parseAppcast,
  renderAppcast,
  validateAppcast,
  validateAppcastText
} from '../../../src/lib/update/appcast.mjs'
import { makeKeys, signEd25519, tempDir, withKey, write } from '../../helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

// 按官方 sign_update 的嵌入格式拼出带签名块的 appcast：内容 + 签名块（与 renderAppcast 一致）。
function buildSignedFeed({ keys, bytes, notesBytes, expected, notesSignature }) {
  const content = renderAppcast({
    ...expected,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE,
    notesSignature,
    notesLength: notesBytes && Buffer.byteLength(notesBytes)
  })
  const signature = signEd25519(keys.privateKey, Buffer.from(content, 'utf8'))
  return `${content}<!-- sparkle-signatures:\nedSignature: ${signature}\nlength: ${Buffer.byteLength(content)}\n-->\n`
}

function signedFixture() {
  const dir = tempDir('erk-sfeed-')
  const keys = makeKeys()
  const bytes = randomBytes(2048)
  write(join(dir, 'demo-app-1.2.3-mac-arm64.zip'), bytes)
  const notes = '# 更新说明\n\n- 修复了问题\n'
  const notesSignature = signEd25519(keys.privateKey, Buffer.from(notes, 'utf8'))
  const expected = {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0',
    date: DATE,
    sparkle: { signedFeed: true }
  }
  const text = buildSignedFeed({ keys, bytes, expected, notesBytes: notes, notesSignature })
  write(join(dir, 'appcast-arm64.xml'), text)
  return { dir, keys, bytes, notes, notesSignature, expected, text }
}

test('带签名块的规范 appcast 通过校验（含发布说明的签名属性）', () => {
  const { dir, keys, expected } = signedFixture()
  const text = readFileSync(join(dir, 'appcast-arm64.xml'), 'utf8')
  assert.ok(text.includes('<!-- sparkle-signatures:\nedSignature: '))
  assert.ok(
    /<sparkle:releaseNotesLink sparkle:edSignature="[A-Za-z0-9+/]{86}==" length="\d+">/.test(text)
  )
  withKey(keys.publicKey, () => {
    validateAppcast(dir, expected)
    // 校验时带公钥参数也照样通过。
    validateAppcast(dir, expected, { key: keys.publicKey })
  })
})

test('更新源内容改一个字节：验签失败被拒', () => {
  // 签名块之外的字节被改动，签名不再覆盖改后的字节。
  const { dir, keys, expected, text } = signedFixture()
  write(
    join(dir, 'appcast-arm64.xml'),
    text.replace('<title>1.2.3</title>', '<title>1.2.4</title>')
  )
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /EdDSA 签名不符/
  )
})

test('缺少签名块：signedFeed 打开时拒绝', () => {
  const { dir, keys, expected, text } = signedFixture()
  write(join(dir, 'appcast-arm64.xml'), text.slice(0, text.indexOf('<!-- sparkle-signatures:')))
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /缺少 Sparkle 签名块/
  )
})

test('签名块里的 length 与内容不符：拒绝', () => {
  const { dir, keys, expected, text } = signedFixture()
  write(join(dir, 'appcast-arm64.xml'), text.replace(/length: \d+/, 'length: 999'))
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /EdDSA 签名不符/
  )
})

test('签名块里的签名不是规范 Base64：拒绝（#20 的规范写法检查同样适用于签名块）', () => {
  // == 前那个字符只有高 2 位参与解码；合法值是 A/Q/g/w，同组的其余写法解码相同但不是 kit 的写法。
  for (let attempt = 0; attempt < 200; attempt++) {
    const fixture = signedFixture()
    const text = readFileSync(join(fixture.dir, 'appcast-arm64.xml'), 'utf8')
    const match = /edSignature: ([A-Za-z0-9+/]{86})(==)/.exec(text)
    assert.ok(match)
    const char = match[1].at(-1)
    if ('AQgw'.includes(char)) {
      // 同组替换：w 与 x 解码出同一个签名，验签照常通过，但规范写法检查必须挡住它。
      const swap = { A: 'E', Q: 'U', g: 'k', w: 'x' }[char]
      const tampered = text.replace(
        /edSignature: ([A-Za-z0-9+/]{86}==)/,
        `edSignature: ${match[1].slice(0, -1) + swap}==`
      )
      write(join(fixture.dir, 'appcast-arm64.xml'), tampered)
      assert.throws(() => validateAppcast(fixture.dir, fixture.expected), /EdDSA 签名不符/)
      return
    }
  }
  assert.fail('200 份夹具里没找到能做同组替换的签名（概率极低，不应发生）')
})

test('signedFeed 打开时缺少发布说明的签名：拒绝（kit 打开它时总是给发布说明签名）', () => {
  const { dir, keys, bytes, expected } = signedFixture()
  // 更新源自己签得名副其实，只是 releaseNotesLink 上没有签名与大小。
  write(
    join(dir, 'appcast-arm64.xml'),
    buildSignedFeed({ keys, bytes, expected, notesBytes: null, notesSignature: undefined })
  )
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /缺少发布说明的签名/
  )
})

test('signedFeed 关闭时，多余的签名块被规范格式拒绝', () => {
  const { dir, expected } = signedFixture()
  const unsigned = { ...expected, sparkle: { signedFeed: false } }
  assert.throws(() => validateAppcast(dir, unsigned), /appcast 格式、版本或 URL 不符/)
})

test('sparkle.infoPlist 里的 SURequireSignedFeed 被拒绝，指向 sparkle.signedFeed', async () => {
  const dir = tempDir('erk-sfeed-cfg-')
  write(
    join(dir, 'release-kit.config.json'),
    JSON.stringify({
      sparkle: { signedFeed: true, infoPlist: { SURequireSignedFeed: true } }
    })
  )
  await assert.rejects(loadKitConfig(dir), /sparkle\.signedFeed/)
})

test('sparkle.signedFeed: true 通过配置校验', async () => {
  const dir = tempDir('erk-sfeed-cfg2-')
  write(join(dir, 'release-kit.config.json'), JSON.stringify({ sparkle: { signedFeed: true } }))
  const { config } = await loadKitConfig(dir)
  assert.equal(config.sparkle.signedFeed, true)
})

test('signedFeed 打开时，infoPlist 里的 SUVerifyUpdateBeforeExtraction 只能是 true', async () => {
  const load = (signedFeed, infoPlist) => {
    const dir = tempDir('erk-sfeed-pair-')
    write(
      join(dir, 'release-kit.config.json'),
      JSON.stringify({ sparkle: { signedFeed, infoPlist } })
    )
    return loadKitConfig(dir)
  }
  // kit 把它写成 true，Sparkle 要求它与 SURequireSignedFeed 成对启用；infoPlist 里的 false 会盖掉 kit 写的值。
  await assert.rejects(
    load(true, { SUVerifyUpdateBeforeExtraction: false }),
    /SUVerifyUpdateBeforeExtraction.*成对启用/
  )
  assert.equal(
    (await load(true, { SUVerifyUpdateBeforeExtraction: true })).config.sparkle.infoPlist
      .SUVerifyUpdateBeforeExtraction,
    true
  )
  // 没打开 signedFeed 时这个键随用户设置。
  assert.equal(
    (await load(false, { SUVerifyUpdateBeforeExtraction: false })).config.sparkle.infoPlist
      .SUVerifyUpdateBeforeExtraction,
    false
  )
})

// 05-B1：渲染规则与校验规则要对称。signedFeed 关闭时规范格式里没有发布说明的签名属性，
// 带着属性却能逐字重建通过的口子，会让被改过的属性原样流进下一次发布的 appcast。
test('signedFeed 关闭时，带发布说明的签名属性判为格式不符（文本校验与条目解析同步）', () => {
  const keys = makeKeys()
  const bytes = randomBytes(2048)
  const notesBytes = '# 说明\n- 一条\n'
  const notesSignature = signEd25519(keys.privateKey, Buffer.from(notesBytes, 'utf8'))
  const unsigned = {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0',
    sparkle: { signedFeed: false }
  }
  const withNotes = renderAppcast({
    ...unsigned,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE,
    notesSignature,
    notesLength: Buffer.byteLength(notesBytes)
  })
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcastText(withNotes, unsigned)),
    /appcast 格式、版本或 URL 不符/
  )
  // 上一版 appcast 的条目解析同样拒绝：没有签名块的文本里不该有发布说明的签名属性。
  assert.throws(() => parseAppcast(withNotes, 'arm64'), /不是 kit 的规范格式/)
  // 对照：不带签名属性的文本与条目照常通过。
  const plain = renderAppcast({
    ...unsigned,
    length: bytes.length,
    signature: signEd25519(keys.privateKey, bytes),
    date: DATE
  })
  withKey(keys.publicKey, () => validateAppcastText(plain, unsigned))
  assert.deepEqual(parseAppcast(plain, 'arm64').items, [
    plain.match(/^ {4}<item>[\s\S]*<\/item>$/m)[0]
  ])
})
