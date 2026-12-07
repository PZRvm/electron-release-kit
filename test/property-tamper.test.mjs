// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖：appcast 校验的逐字节严格性（T4 修的 pubDate 反例 + 隐患 31 的姊妹校验）。
// 不变量：validateAppcast 对"改过一个字节、插入或删除一个字节"的文本必须拒绝；
// 对逐字相同的文本必须接受。全称命题由 fast-check 收敛：失败时给出位置与字符，可用种子复现。
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { renderAppcast, validateAppcast } from '../src/lib/update/appcast.mjs'
import { makeKeys, signEd25519, tempDir, write } from './helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

function fixture() {
  const dir = tempDir('erk-prop-tamper-')
  const keys = makeKeys()
  const bytes = randomBytes(2048)
  write(join(dir, 'demo-app-1.2.3-mac-arm64.zip'), bytes)
  const expected = {
    baseName: 'demo-app',
    productName: 'Demo App',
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
  return { dir, keys, expected, text }
}

test('属性：对合法 appcast 的任意单字节改动（替换 / 插入 / 删除）都被拒绝', () => {
  const { dir, keys, expected, text } = fixture()
  const dated = { ...expected, date: DATE }
  const validate = (mutated) => {
    write(join(dir, 'appcast-arm64.xml'), mutated)
    const previousKey = process.env.SPARKLE_PUBLIC_ED_KEY
    process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
    try {
      return validateAppcast(dir, dated)
    } finally {
      if (previousKey === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
      else process.env.SPARKLE_PUBLIC_ED_KEY = previousKey
    }
  }
  // 先确认基线：原文通过。
  validate(text)
  const reject = (mutated) => assert.throws(() => validate(mutated), Error)
  // 任意位置 × 任意替换字符。
  fc.assert(
    fc.property(
      fc.nat(text.length - 1),
      fc.constantFrom(...['x', '0', '9', '<', '>', '&', '"', ' ', '\n', '\t', 'é']),
      (position, replacement) => {
        const chars = [...text]
        chars[position] = replacement
        const mutated = chars.join('')
        if (mutated === text) return
        reject(mutated)
      }
    ),
    { numRuns: 250 }
  )
  // 插入任意一个字节。
  fc.assert(
    fc.property(
      fc.nat(text.length),
      fc.constantFrom(...['x', '0', '<', ' ', '\n']),
      (position, extra) => {
        const chars = [...text]
        chars.splice(position, 0, extra)
        reject(chars.join(''))
      }
    ),
    { numRuns: 120 }
  )
  // 删除任意一个字节。
  fc.assert(
    fc.property(fc.nat(text.length - 1), (position) => {
      const chars = [...text]
      chars.splice(position, 1)
      reject(chars.join(''))
    }),
    { numRuns: 120 }
  )
  // 逐字相同的文本被接受（no-op 的"改动"）。
  assert.doesNotThrow(() => validate(text))
})
