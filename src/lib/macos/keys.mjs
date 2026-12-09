// Sparkle EdDSA 密钥的格式校验、配对校验与生成。只使用 Node 内置模块。
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'

// 32 字节的 Base64：公钥是原始公钥，私钥是 Sparkle 新格式的 Ed25519 seed。
export const ED_KEY = /^[A-Za-z0-9+/]{43}=$/
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

export function publicKey(value = process.env.SPARKLE_PUBLIC_ED_KEY) {
  if (typeof value !== 'string' || !ED_KEY.test(value)) {
    throw new Error('缺少有效的 SPARKLE_PUBLIC_ED_KEY（32 字节 Ed25519 公钥的 Base64）')
  }
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(value, 'base64')]),
    type: 'spki',
    format: 'der'
  })
}

export function privateKeyObject(value) {
  if (typeof value !== 'string' || !ED_KEY.test(value)) {
    throw new Error('SPARKLE_PRIVATE_KEY 必须为 Sparkle 的 32 字节 Ed25519 seed（Base64）')
  }
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(value, 'base64')]),
    type: 'pkcs8',
    format: 'der'
  })
}

/** 校验构建环境里的公钥、私钥格式正确且相互匹配。 */
export function validateSigningKeys({
  publicKey: publicValue = process.env.SPARKLE_PUBLIC_ED_KEY,
  privateKey = process.env.SPARKLE_PRIVATE_KEY
} = {}) {
  const publicDer = publicKey(publicValue).export({ type: 'spki', format: 'der' })
  const derived = createPublicKey(privateKeyObject(privateKey)).export({
    type: 'spki',
    format: 'der'
  })
  if (!derived.equals(publicDer)) throw new Error('Sparkle 私钥与构建公钥不匹配')
}

/** 生成一对 Sparkle 密钥，返回可直接填入仓库 Variable 与 Secret 的两个 Base64 字符串。 */
export function generateSparkleKeys() {
  const { privateKey, publicKey: publicValue } = generateKeyPairSync('ed25519')
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' })
  const spki = publicValue.export({ type: 'spki', format: 'der' })
  if (!pkcs8.subarray(0, PKCS8_PREFIX.length).equals(PKCS8_PREFIX)) {
    throw new Error('当前 Node 导出的 Ed25519 私钥不是 32 字节 seed 格式')
  }
  return {
    privateKey: pkcs8.subarray(PKCS8_PREFIX.length).toString('base64'),
    publicKey: spki.subarray(SPKI_PREFIX.length).toString('base64')
  }
}
