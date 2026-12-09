// 不变量 21 的补充回归：旧版本 kit 留下的无标记半成品被并发替换时的安全。
// 调查与确定性复现见 .zcode/handoff/phase2/T4/report.md（交接材料，不进 git）。
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { json, tempDir, testCacheDir } from '../../helpers.mjs'
import { prepareSparkleSdk } from '../../../src/lib/macos/sparkle-sdk.mjs'
import { sparklePin } from '../../../src/lib/macos/sparkle-pin.mjs'

const mac = process.platform === 'darwin' ? test : test.skip

/** 私有缓存里的 racers 脚本：连续准备并立刻检查 sign_update 还在。 */
const racerScript = (url, attempts) => `
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { prepareSparkleSdk } = await import(${JSON.stringify(url)})
    for (let attempt = 0; attempt < ${attempts}; attempt++) {
      const sdk = prepareSparkleSdk({ projectDir: process.env.ERK_CACHE_DIR, log: () => {} })
      await new Promise((resolve) => setTimeout(resolve, 30))
      if (!existsSync(join(sdk, 'bin', 'sign_update'))) {
        throw new Error('sign_update 不见了')
      }
    }
  `

/** 种子：单人解一次包再删完成标记，得到“旧 kit 半成品”。返回 racer 的模块 URL。 */
async function seedStaleCache(cache) {
  mkdirSync(join(cache, 'sparkle-sdk'))
  const archive = `sparkle-${sparklePin.sparkle.version}.tar.xz`
  copyFileSync(join(testCacheDir(), 'sparkle-sdk', archive), join(cache, 'sparkle-sdk', archive))
  const url = new URL('../../../src/lib/macos/sparkle-sdk.mjs', import.meta.url).href
  const seedScript = `
    const { prepareSparkleSdk } = await import(${JSON.stringify(url)})
    prepareSparkleSdk({ projectDir: process.env.ERK_CACHE_DIR, log: () => {} })
  `
  const seed = spawnSync(process.execPath, ['--input-type=module', '-e', seedScript], {
    env: { ...process.env, ERK_CACHE_DIR: cache },
    encoding: 'utf8'
  })
  assert.equal(seed.status, 0, seed.stderr)
  const marker = join(cache, 'sparkle-sdk', sparklePin.sparkle.version, '.erk-extracted')
  assert.equal(existsSync(marker), true)
  rmSync(marker)
  return url
}

mac('旧版本 kit 留下的无标记半成品被并发替换时，已返回的目录不被破坏', async (t) => {
  const previous = process.env.ERK_CACHE_DIR
  process.env.ERK_CACHE_DIR = testCacheDir()
  const cache = tempDir('erk-race-stale-')
  t.after(() => {
    if (previous === undefined) delete process.env.ERK_CACHE_DIR
    else process.env.ERK_CACHE_DIR = previous
    rmSync(cache, { recursive: true, force: true })
  })
  // 先让共用缓存里有压缩包（后续命令要用它做种子）， racer 们在私有缓存里竞争替换半成品。
  prepareSparkleSdk({ projectDir: testCacheDir(), log: () => {} })
  const url = await seedStaleCache(cache)
  // 6 个并发 racer × 3 次：每次 prepare 返回后 30ms 检查 sign_update 还在，并真的执行它。
  const runs = Array.from(
    { length: 10 },
    (_, index) =>
      new Promise((resolve) =>
        setTimeout(() => {
          resolve(
            spawnSync(process.execPath, ['--input-type=module', '-e', racerScript(url, 4)], {
              env: { ...process.env, ERK_CACHE_DIR: cache },
              encoding: 'utf8'
            })
          )
        }, index * 40)
      )
  )
  const results = await Promise.all(runs)
  for (const [index, result] of results.entries()) {
    assert.equal(result.status, 0, `第 ${index} 个 racer 失败：${result.stderr || result.stdout}`)
  }
  // 结束后只留一个带完成标记的目录，没有任何解包 / 挪走 / 下载的临时文件。
  const root = join(cache, 'sparkle-sdk')
  const archive = `sparkle-${sparklePin.sparkle.version}.tar.xz`
  assert.deepEqual(
    readdirSync(root)
      .filter((name) => !name.endsWith('.tar.xz'))
      .sort(),
    [sparklePin.sparkle.version]
  )
  assert.equal(existsSync(join(root, sparklePin.sparkle.version, '.erk-extracted')), true)
})

mac('无标记的半成品目录会被新解的目录替换，临时文件全部清掉', async (t) => {
  const previous = process.env.ERK_CACHE_DIR
  const cache = tempDir('erk-stale-single-')
  process.env.ERK_CACHE_DIR = cache
  t.after(() => {
    rmSync(cache, { recursive: true, force: true })
    if (previous === undefined) delete process.env.ERK_CACHE_DIR
    else process.env.ERK_CACHE_DIR = previous
  })
  const url = await seedStaleCache(cache)
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', racerScript(url, 1)], {
    env: { ...process.env, ERK_CACHE_DIR: cache },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  const root = join(cache, 'sparkle-sdk')
  assert.deepEqual(
    readdirSync(root)
      .filter((name) => !name.endsWith('.tar.xz'))
      .sort(),
    [sparklePin.sparkle.version]
  )
  assert.equal(existsSync(join(root, sparklePin.sparkle.version, '.erk-extracted')), true)
})
