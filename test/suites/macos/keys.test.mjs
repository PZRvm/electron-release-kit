import assert from 'node:assert/strict'
import { verify } from 'node:crypto'
import { test } from 'node:test'
import {
  ED_KEY,
  generateSparkleKeys,
  publicKey,
  validateSigningKeys
} from '../../../src/lib/macos/keys.mjs'
import { signEd25519 } from '../../helpers.mjs'

test('生成的密钥符合 Sparkle 的 32 字节 Base64 格式且相互匹配', () => {
  const keys = generateSparkleKeys()
  assert.match(keys.publicKey, ED_KEY)
  assert.match(keys.privateKey, ED_KEY)
  assert.notEqual(keys.privateKey, generateSparkleKeys().privateKey)
  validateSigningKeys({ publicKey: keys.publicKey, privateKey: keys.privateKey })
  // 用这把私钥签名，能用同样的公钥通过校验。
  const bytes = Buffer.from('update')
  const signature = Buffer.from(signEd25519(keys.privateKey, bytes), 'base64')
  assert.equal(signature.length, 64)
  assert.ok(verify(null, bytes, publicKey(keys.publicKey), signature))
})

test('私钥与公钥不匹配时报错', () => {
  const first = generateSparkleKeys()
  const second = generateSparkleKeys()
  assert.throws(
    () => validateSigningKeys({ publicKey: first.publicKey, privateKey: second.privateKey }),
    /不匹配/
  )
})

test('格式非法时报错', () => {
  assert.throws(() => publicKey('not-base64'), /SPARKLE_PUBLIC_ED_KEY/)
  assert.throws(
    () => validateSigningKeys({ publicKey: 'x', privateKey: 'y' }),
    /SPARKLE_PUBLIC_ED_KEY/
  )
  const keys = generateSparkleKeys()
  assert.throws(
    () => validateSigningKeys({ publicKey: keys.publicKey, privateKey: 'short' }),
    /SPARKLE_PRIVATE_KEY/
  )
  assert.throws(() => validateSigningKeys({ publicKey: keys.publicKey }), /SPARKLE_PRIVATE_KEY/)
})
