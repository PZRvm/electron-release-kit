import assert from 'node:assert/strict'
import { createPublicKey, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import {
  envWithoutPrivateKey,
  releaseUrls,
  renderAppcast,
  signArchive,
  validateAppcast,
  verifyArchiveSignature
} from '../../../src/lib/update/appcast.mjs'
import { privateKeyObject } from '../../../src/lib/macos/keys.mjs'
import { takePrivateKey } from '../../../src/lib/build/mac-artifacts.mjs'
import { makeKeys, signEd25519, tempDir, withKey, write } from '../../helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

function fixture(arch = 'arm64', feedUrl, bytes = randomBytes(2048), keys = makeKeys()) {
  const dir = tempDir('erk-appcast-')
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

test('属性：签名只接受规范 Base64，即使另一种拼写解码为相同字节', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  fc.assert(
    fc.property(
      fc.uint8Array({ minLength: 32, maxLength: 32 }),
      fc.uint8Array({ minLength: 1 }),
      fc.integer({ min: 1, max: 15 }),
      (raw, bytes, offset) => {
        const privateKey = Buffer.from(raw).toString('base64')
        const publicKey = createPublicKey(privateKeyObject(privateKey))
          .export({ type: 'spki', format: 'der' })
          .subarray(-32)
          .toString('base64')
        const { dir, expected, text } = fixture('arm64', undefined, Buffer.from(bytes), {
          privateKey,
          publicKey
        })
        const signature = /sparkle:edSignature="([^"]+)"/.exec(text)[1]
        // 64 字节签名的最后一个 Base64 字符仅使用高 2 位，低 4 位必须为 0。
        const swapped = `${signature.slice(0, -3)}${alphabet[alphabet.indexOf(signature.at(-3)) + offset]}==`
        assert.deepEqual(Buffer.from(swapped, 'base64'), Buffer.from(signature, 'base64'))
        validateAppcast(dir, expected, { key: publicKey })
        write(join(dir, 'appcast-arm64.xml'), text.replace(signature, swapped))
        assert.throws(() => validateAppcast(dir, expected, { key: publicKey }), /appcast 格式/)
      }
    )
  )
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

// 大归档（超过 VERIFY_INLINE_LIMIT 的 16 MiB）走子进程验签：签名不符时子进程退出非零，
// execFileSync 会抛「Command failed: node -e <整段脚本>」。verifyArchiveSignature 必须把它
// 收敛成验签失败，让 validateAppcast 报既定的「EdDSA 签名不符」，而不是把子进程脚本泄进错误。
test('大归档（>16 MiB）走子进程验签：签名不符时报既定消息，不泄子进程脚本', () => {
  const dir = tempDir('erk-appcast-big-')
  const keys = makeKeys()
  const bytes = randomBytes(17 * 1024 * 1024)
  const zipPath = join(dir, 'demo-app-1.2.3-mac-arm64.zip')
  const expected = {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '13.0'
  }
  write(
    join(dir, 'appcast-arm64.xml'),
    renderAppcast({
      ...expected,
      length: bytes.length,
      signature: signEd25519(keys.privateKey, bytes),
      date: DATE
    })
  )
  write(zipPath, bytes)
  // 有效的签名：子进程验签通过，照常放行。
  withKey(keys.publicKey, () => validateAppcast(dir, expected))
  // 归档改一个字节：子进程退出非零，也要按验签失败拒绝。
  bytes[0] ^= 0xff
  write(zipPath, bytes)
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    (error) => {
      assert.ok(/EdDSA 签名不符/.test(error.message))
      assert.ok(!error.message.includes('createPublicKey'))
      return true
    }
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

// 05-B4：公钥缺失/非法是配置错误，两个大小分支都要报同一条错。此前大文件（>16 MiB）走子进程，
// 求值公钥的错被吞掉后返回 false，调用方把「少配了公钥」误报成「归档被改」。
test('公钥缺失时大文件与小文件报同一条缺钥错误，不再报成签名不符', () => {
  const dir = tempDir('erk-appcast-key-')
  const small = join(dir, 'small.bin')
  const big = join(dir, 'big.bin')
  write(small, randomBytes(16))
  write(big, randomBytes(17 * 1024 * 1024))
  const signature = `${'A'.repeat(86)}==`
  for (const file of [small, big]) {
    assert.throws(
      () => withKey(undefined, () => verifyArchiveSignature(file, signature, undefined)),
      /缺少有效的 SPARKLE_PUBLIC_ED_KEY/,
      file
    )
  }
})

// 隐患 19：只改 SPARKLE_FEED_URL 时，应用从本地拿到 appcast，却按里面的地址去 GitHub 下载一个并不存在的版本。
test('downloadBase 让 appcast 里的附件地址与更新源指向同一个地方', () => {
  const { dir, keys, expected, text } = fixture('arm64')
  const local = { ...expected, downloadBase: 'http://127.0.0.1:8787' }
  const rendered = renderAppcast({
    ...local,
    length: 2048,
    signature: 'A'.repeat(86) + '==',
    date: DATE
  })
  assert.match(
    rendered,
    /url="http:\/\/127\.0\.0\.1:8787\/v1\.2\.3\/demo-app-1\.2\.3-mac-arm64\.zip"/
  )
  assert.ok(
    rendered.includes(
      '<sparkle:releaseNotesLink>http://127.0.0.1:8787/v1.2.3/release-notes-v1.2.3.md</sparkle:releaseNotesLink>'
    )
  )
  // 默认仍是 GitHub Release。
  assert.match(text, /https:\/\/github\.com\/octo\/app\/releases\/download\/v1\.2\.3\//)
  // 用别的下载基址渲染出来的 appcast，不能通过按 GitHub 校验的检查。
  write(join(dir, 'appcast-arm64.xml'), rendered)
  assert.throws(
    () => withKey(keys.publicKey, () => validateAppcast(dir, expected)),
    /appcast 格式、版本或 URL 不符/
  )
})

// 隐患 1：私钥只经标准输入传给签名工具，不出现在任何子进程的环境变量里。
test('签名工具的子进程环境里没有私钥；私钥从环境里取走后不再残留', async (t) => {
  if (process.platform === 'win32') return t.skip('用 shell 脚本模拟 sign_update')
  const saved = process.env.SPARKLE_PRIVATE_KEY
  t.after(() => {
    if (saved === undefined) delete process.env.SPARKLE_PRIVATE_KEY
    else process.env.SPARKLE_PRIVATE_KEY = saved
  })
  const sdkRoot = tempDir('erk-fake-sdk-')
  const report = join(sdkRoot, 'report.json')
  write(
    join(sdkRoot, 'bin', 'sign_update'),
    [
      '#!/bin/sh',
      '# 记录：环境里有没有私钥、标准输入里有没有收到内容。',
      `printf '{"envHasKey":%s,"stdinLength":%s}' "$([ -n "$SPARKLE_PRIVATE_KEY" ] && echo true || echo false)" "$(wc -c | tr -d ' ')" > "${report}"`,
      'echo SIGNATURE'
    ].join('\n')
  )
  const { chmodSync } = await import('node:fs')
  chmodSync(join(sdkRoot, 'bin', 'sign_update'), 0o755)
  const zip = join(sdkRoot, 'app.zip')
  write(zip, 'zip')
  process.env.SPARKLE_PRIVATE_KEY = 'B'.repeat(43) + '='
  assert.equal(signArchive(zip, sdkRoot), 'SIGNATURE')
  assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), { envHasKey: false, stdinLength: 45 })
  // 显式传入私钥时，环境里有没有私钥都一样。
  assert.equal(signArchive(zip, sdkRoot, { privateKey: 'C'.repeat(43) + '=' }), 'SIGNATURE')
  assert.deepEqual(envWithoutPrivateKey({ A: '1', SPARKLE_PRIVATE_KEY: 'secret' }), { A: '1' })
  // 收尾命令用这个把私钥从自己的环境里取走，之后启动的所有子进程都拿不到它。
  const env = { SPARKLE_PUBLIC_ED_KEY: 'pub', SPARKLE_PRIVATE_KEY: 'priv' }
  assert.equal(takePrivateKey(env), 'priv')
  assert.deepEqual(env, { SPARKLE_PUBLIC_ED_KEY: 'pub' })
})

test('名称、版本或架构不合法时报错', () => {
  assert.throws(() => renderAppcast({ baseName: 'a', version: '1.0', arch: 'arm64' }), /无效/)
  assert.throws(() => renderAppcast({ baseName: 'a', version: '1.0.0', arch: 'ia64' }), /无效/)
})
