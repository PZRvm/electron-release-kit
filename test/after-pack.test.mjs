import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { json, tempDir, write } from './helpers.mjs'

const require = createRequire(import.meta.url)
const afterPack = require('../src/hooks/after-pack.cjs')

function context(projectDir, overrides = {}) {
  return {
    outDir: join(projectDir, 'dist'),
    appOutDir: join(projectDir, 'dist', 'win-unpacked'),
    arch: 1,
    electronPlatformName: 'win32',
    packager: {
      projectDir,
      config: {
        productName: 'Demo App',
        publish: { provider: 'github', owner: 'octo', repo: 'app' },
        directories: { output: 'dist' }
      },
      appInfo: { version: '1.2.3', productFilename: 'Demo App', id: 'com.octo.app' }
    },
    ...overrides
  }
}

function project() {
  const dir = tempDir('erk-hook-')
  mkdirSync(join(dir, 'dist'))
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  return dir
}

test('Windows 打包：先执行消费方的两个钩子，再写构建清单', async () => {
  const dir = project()
  const log = join(dir, 'log.txt')
  json(join(dir, 'release-kit.config.json'), { hooks: { afterPack: './hooks/a.cjs' } })
  for (const name of ['a', 'b']) {
    write(
      join(dir, 'hooks', `${name}.cjs`),
      `const { appendFileSync } = require('node:fs')\nexports.default = async () => appendFileSync(process.env.ERK_TEST_LOG, '${name}\\n')\n`
    )
  }
  process.env.ERK_TEST_LOG = log
  process.env.ERK_CHAINED_AFTER_PACK = join(dir, 'hooks', 'b.cjs')
  try {
    await afterPack(context(dir))
  } finally {
    delete process.env.ERK_TEST_LOG
    delete process.env.ERK_CHAINED_AFTER_PACK
  }
  assert.equal(readFileSync(log, 'utf8'), 'a\nb\n')
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-win32-x64.json'), 'utf8')
  )
  assert.equal(manifest.platform, 'win32')
  assert.equal(manifest.arch, 'x64')
  assert.equal(manifest.baseName, 'demo-app')
  assert.equal(manifest.version, '1.2.3')
  assert.equal(manifest.productName, 'Demo App')
  assert.equal(manifest.repository.repo, 'app')
})

test('不支持的架构直接报错', async () => {
  await assert.rejects(afterPack(context(project(), { arch: 2 })), /arm64 \/ x64/)
})

test('Linux 打包：只写构建清单，不嵌入 Sparkle', async () => {
  const dir = project()
  await afterPack(context(dir, { arch: 3, electronPlatformName: 'linux' }))
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-linux-arm64.json'), 'utf8')
  )
  assert.equal(manifest.platform, 'linux')
  assert.equal(manifest.arch, 'arm64')
  assert.equal(manifest.baseName, 'demo-app')
})

test('应用版本与 package.json 不一致时拒绝', async () => {
  const dir = project()
  const ctx = context(dir)
  ctx.packager.appInfo.version = '9.9.9'
  await assert.rejects(afterPack(ctx), /不一致/)
})

test('打开 artifacts.allowVersionOverride 后，清单以应用的实际版本号为准', async () => {
  const dir = project()
  json(join(dir, 'release-kit.config.json'), { artifacts: { allowVersionOverride: true } })
  const ctx = context(dir)
  ctx.packager.appInfo.version = '90.0.2'
  await afterPack(ctx)
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-win32-x64.json'), 'utf8')
  )
  assert.equal(manifest.version, '90.0.2')
})

test('默认导出与 module.exports 是同一个钩子', () => {
  assert.equal(afterPack.default, afterPack)
})
