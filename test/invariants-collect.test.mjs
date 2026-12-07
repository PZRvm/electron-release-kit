// 不变量 5 在汇总一侧的回归：appcast 的发布时间取自构建清单，汇总时逐字核对。
// 夹具与真实产物同构：清单带 builtAt，appcast 的 pubDate 等于它。
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareUpdateAssets } from '../src/lib/update-assets.mjs'
import { MAC_ONLY, NOTES, buildFixture, plan } from './fixtures/release-assets.mjs'
import { json } from './helpers.mjs'

const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'
const OTHER = 'Sat, 05 Dec 2026 00:00:00 GMT'
const MANIFEST = 'erk-manifest-darwin-arm64.json'
const APPCAST = 'appcast-arm64.xml'

function fixture(t) {
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  const built = buildFixture({ targets: MAC_ONLY })
  process.env.SPARKLE_PUBLIC_ED_KEY = built.keys.publicKey
  t.after(() => {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  })
  const folder = join(built.root, 'installer-mac-arm64')
  const output = join(built.root, 'release-assets')
  const collect = () => prepareUpdateAssets(built.root, output, plan, NOTES, MAC_ONLY)
  return {
    ...built,
    output,
    collect,
    manifestFile: join(folder, MANIFEST),
    appcastFile: join(folder, APPCAST)
  }
}

test('清单带 builtAt、appcast 的发布时间与之一致：汇总通过', async (t) => {
  const { collect, output } = fixture(t)
  const { assets } = await collect()
  assert.ok(assets.includes(APPCAST))
  assert.equal(existsSync(join(output, APPCAST)), true)
})

test('只改 appcast 的 pubDate：汇总拒绝，并且不在输出目录留下半成品', async (t) => {
  const { appcastFile, collect, output } = fixture(t)
  // 归档、签名、大小都没动：能拦住它的只有“发布时间必须等于清单里的那一个”。
  writeFileSync(appcastFile, readFileSync(appcastFile, 'utf8').replace(DATE, OTHER))
  await assert.rejects(collect(), /appcast 格式、版本或 URL 不符/)
  assert.equal(existsSync(output), false)
})

test('清单缺少 builtAt：汇总拒绝，不静默放行', async (t) => {
  const { manifestFile, collect, output } = fixture(t)
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  delete manifest.builtAt
  json(manifestFile, manifest)
  await assert.rejects(collect(), /缺少 builtAt/)
  assert.equal(existsSync(output), false)
})

// 如实记下这道防线的边界：EdDSA 签名只覆盖更新 ZIP，appcast 本身没有签名。
// 清单与 appcast 里的日期一起改动，汇总无从分辨；堵上它要靠签名 appcast（T9b），到时这条用例应改为拒绝。
test('边界：清单与 appcast 的发布时间一起改动时，汇总仍会通过', async (t) => {
  const { appcastFile, manifestFile, collect, output } = fixture(t)
  writeFileSync(appcastFile, readFileSync(appcastFile, 'utf8').replace(DATE, OTHER))
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  json(manifestFile, { ...manifest, builtAt: OTHER })
  await collect()
  assert.match(
    readFileSync(join(output, APPCAST), 'utf8'),
    new RegExp(`<pubDate>${OTHER}</pubDate>`)
  )
})
