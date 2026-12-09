// 不变量 5 在汇总一侧的回归：appcast 的发布时间取自构建清单，汇总时逐字核对。
// 夹具与真实产物同构：清单带 builtAt，appcast 的 pubDate 等于它。
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareUpdateAssets } from '../../../src/lib/update/update-assets.mjs'
import { MAC_ONLY, NOTES, buildFixture, plan } from '../../fixtures/release-assets.mjs'
import { json } from '../../helpers.mjs'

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

/** 改写清单文件：patch 作用在解析出的清单对象上。 */
function patchManifest(manifestFile, patch) {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  json(manifestFile, patch(manifest) ?? manifest)
}

// 下面这些用例里，归档与它的 EdDSA 签名都没动，动的是清单（没有签名的 JSON）以及由它渲染出来的 appcast。
// 清单是汇总时校验 appcast 的依据，所以清单自己也要有出处：与已验签的 ZIP 里的 Info.plist 逐项一致。
test('清单与 appcast 一起把最低系统版本改低：汇总拒绝', async (t) => {
  const { appcastFile, manifestFile, collect, output } = fixture(t)
  patchManifest(manifestFile, (manifest) => ({ ...manifest, minimumSystemVersion: '10.13' }))
  writeFileSync(
    appcastFile,
    readFileSync(appcastFile, 'utf8').replace(
      '<sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion>',
      '<sparkle:minimumSystemVersion>10.13</sparkle:minimumSystemVersion>'
    )
  )
  // appcast 与清单对得上，签名也有效；只有 ZIP 里的应用还说自己是 13.0。
  await assert.rejects(collect(), /构建清单与更新 ZIP 里的应用不一致：LSMinimumSystemVersion/)
  assert.equal(existsSync(output), false)
})

test('清单里的更新源、appId、Sparkle 策略、公钥被改：汇总拒绝', async (t) => {
  const patches = [
    [
      '更新源指向别的仓库',
      (manifest) => ({
        ...manifest,
        sparkle: {
          ...manifest.sparkle,
          feedUrl: 'https://github.com/evil/app/releases/latest/download/appcast-arm64.xml'
        }
      })
    ],
    ['appId 换成别的应用', (manifest) => ({ ...manifest, appId: 'com.evil.app' })],
    [
      '打开自动检查更新',
      (manifest) => ({
        ...manifest,
        sparkle: {
          ...manifest.sparkle,
          policy: { ...manifest.sparkle.policy, SUEnableAutomaticChecks: true }
        }
      })
    ],
    [
      '公钥换成别的',
      (manifest) => ({
        ...manifest,
        sparkle: { ...manifest.sparkle, publicKey: 'A'.repeat(43) + '=' }
      })
    ]
  ]
  for (const [name, patch] of patches) {
    const { manifestFile, collect, output } = fixture(t)
    patchManifest(manifestFile, patch)
    await assert.rejects(collect(), /构建清单与更新 ZIP 里的应用不一致/, name)
    assert.equal(existsSync(output), false, name)
  }
})

test('汇总之后目录里的 appcast 与清单都没被改动：原样复制', async (t) => {
  const { appcastFile, collect, output } = fixture(t)
  await collect()
  assert.equal(readFileSync(join(output, APPCAST), 'utf8'), readFileSync(appcastFile, 'utf8'))
})

test('同样的产物汇总两次，输出目录逐字节相同', async (t) => {
  const { collect, output } = fixture(t)
  const snapshot = (dir) =>
    Object.fromEntries(
      readdirSync(dir)
        .sort()
        .map((name) => [name, readFileSync(join(dir, name))])
    )
  await collect()
  const first = snapshot(output)
  await collect()
  assert.deepEqual(snapshot(output), first)
})
