// 测试共用的小工具：临时目录、密钥、签名、临时 git 仓库。
import { execFileSync } from 'node:child_process'
import { createPrivateKey, randomBytes, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { generateSparkleKeys } from '../src/lib/sparkle/keys.mjs'

const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

// tempDir() 建的目录统一在本进程退出时删除：用例不必各自收尾，系统临时目录里也不会越积越多。
// 需要在本进程退出之后继续保留的目录不要用它建；用例把目录里的东西改成删不掉（权限）时，必须在自己的 t.after 里恢复权限。
const temporaryDirs = []
let cleanupRegistered = false

export function tempDir(prefix = 'erk-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  if (!cleanupRegistered) {
    cleanupRegistered = true
    process.on('exit', () => {
      // 倒着删：后建的目录可能建在先建的目录里。
      for (const path of temporaryDirs.splice(0).reverse()) {
        try {
          rmSync(path, { recursive: true, force: true })
        } catch {
          // 删不掉的留着：清理失败不能掩盖测试本身的结果。
        }
      }
    })
  }
  temporaryDirs.push(dir)
  return dir
}

/**
 * 需要下载 Sparkle SDK 的测试共用的缓存目录：路径固定，本机反复跑测试时不必每次重新下载。
 * 缓存命中时 kit 仍然校验 SHA-256，复用目录不会放宽校验。
 */
export function testCacheDir() {
  return join(tmpdir(), 'electron-release-kit-test-cache')
}

export function write(file, content) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    typeof content === 'string' || Buffer.isBuffer(content)
      ? content
      : JSON.stringify(content, null, 2)
  )
  return file
}

export function json(file, value) {
  return write(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function makeKeys() {
  return generateSparkleKeys()
}

/** 等价于官方 sign_update 的输出：Ed25519 签名的 Base64。 */
export function signEd25519(seed, bytes) {
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed, 'base64')]),
    type: 'pkcs8',
    format: 'der'
  })
  return sign(null, bytes, key).toString('base64')
}

export function randomFile(file, size) {
  return write(file, randomBytes(size))
}

/** 临时设置 SPARKLE_PUBLIC_ED_KEY 跑一段代码：校验函数从环境里取公钥，跑完恢复原值。 */
export function withKey(key, run) {
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  process.env.SPARKLE_PUBLIC_ED_KEY = key
  try {
    return run()
  } finally {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  }
}

export function gitIn(dir, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.email=test@example.com',
      '-c',
      'user.name=test',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
}

/** 建一个带一次初始提交的临时 git 仓库。 */
export function initRepo(dir) {
  gitIn(dir, 'init', '-q', '-b', 'main')
  write(join(dir, 'README.md'), '# test\n')
  gitIn(dir, 'add', '.')
  gitIn(dir, 'commit', '-q', '-m', 'init')
  return dir
}

export function commitAll(dir, message) {
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-q', '-m', message)
  return gitIn(dir, 'rev-parse', 'HEAD')
}
