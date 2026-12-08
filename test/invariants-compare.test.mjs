// 发布一侧的版本比较与兼容性检查的边界（不变量 2 的 Latest 规则、15 的发布一侧、16）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkCompatibility } from '../src/lib/release/compatibility.mjs'
import { makeLatestFor } from '../src/lib/release/github-release.mjs'
import { workflowCheckCommand } from '../src/lib/build/flow-build.mjs'
import { kitVersion } from '../src/lib/sparkle/sparkle-sdk.mjs'
import { compareVersions } from '../src/lib/plan/version-compare.mjs'

// 2^53 + 1 是 Number 存不下的第一个整数：它与 2^53 在按浮点数比较时是相等的。
const HUGE = '9007199254740993'
const FLOOR = '9007199254740992'

test('compareVersions 按整数比较，很大的段也不丢精度', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1)
  assert.equal(compareVersions('1.2', '1.2.0'), 0)
  assert.equal(compareVersions('0.0.10', '0.0.9'), 1)
  assert.equal(compareVersions(`${FLOOR}.0.0`, `${HUGE}.0.0`), -1)
  assert.equal(compareVersions(`${HUGE}.0.1`, `${HUGE}.0.0`), 1)
})

test('Latest 只前进：远端是更大的版本时，晚完成的旧版本不占据 Latest', () => {
  assert.equal(makeLatestFor('1.4.1', 'v1.4.0'), 'true')
  assert.equal(makeLatestFor('1.4.0', 'v1.4.1'), 'false')
  assert.equal(makeLatestFor('1.4.0', 'v1.4.0'), 'true')
  assert.equal(makeLatestFor('1.4.0', 'v2.0.0-beta.1'), 'true')
  // 版本门禁按整数比较，能分辨这两个版本；发布这边以前按浮点数比较，会把它们当成相等，让更旧的版本占据 Latest。
  assert.equal(makeLatestFor(`${FLOOR}.0.0`, `v${HUGE}.0.0`), 'false')
  assert.equal(makeLatestFor(`${HUGE}.0.0`, `v${FLOOR}.0.0`), 'true')
})

test('Latest 模型：串行的读写不回退，读写交错有反例', () => {
  // 两次发布各有一次读和一次提交。枚举保持各自先读后提交的六种交错。
  const schedules = ['aAbB', 'abAB', 'abBA', 'bBaA', 'baAB', 'baBA']
  const versions = { a: '1.0.1', b: '1.0.2' }
  const counterexamples = []
  for (const schedule of schedules) {
    const choices = {}
    let latest = 'v1.0.0'
    for (const step of schedule) {
      const job = step.toLowerCase()
      if (step === job) {
        choices[job] = makeLatestFor(versions[job], latest)
      } else if (choices[job] === 'true') {
        latest = `v${versions[job]}`
      }
    }
    if (latest !== 'v1.0.2') counterexamples.push(schedule)
  }
  assert.deepEqual(counterexamples, ['abBA', 'baBA'])
})

test('工作流能力声明的报错里，取的是真正最高的那个最低版本', (t) => {
  const names = ['ERK_WORKFLOW_MAJOR', 'ERK_WORKFLOW_REQUIRES']
  const saved = names.map((name) => process.env[name])
  t.after(() => {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
  })
  process.env.ERK_WORKFLOW_MAJOR = kitVersion.split('.')[0]
  // 低的写在前面时，把两个版本当成相等也能碰巧取对；高的写在前面才会取错。
  process.env.ERK_WORKFLOW_REQUIRES = `also-not@${HUGE}.0.0,not-a-capability@${FLOOR}.0.0`
  assert.throws(
    () => workflowCheckCommand(),
    new RegExp(`需要 electron-release-kit ${HUGE}\\.0\\.0 起`)
  )
})

// ---------------------------------------------------------------------------
// 兼容性检查：与上一个公开版本比较
// ---------------------------------------------------------------------------

const MAC = [{ id: 'mac-arm64', platform: 'darwin', arch: 'arm64' }]

/** 假的 GitHub：releases 里每个版本都带着 assets，上一版的 appcast 里写着 minimum。 */
function github({ tags = ['v1.2.2'], minimum = '13.0', assets = ['appcast-arm64.xml'] } = {}) {
  return {
    get: () =>
      tags.map((tag_name) => ({
        tag_name,
        draft: false,
        prerelease: false,
        assets: assets.map((name, index) => ({ name, id: index + 1 }))
      })),
    asset: () =>
      `<rss><sparkle:minimumSystemVersion>${minimum}</sparkle:minimumSystemVersion></rss>`
  }
}

const check = (overrides) =>
  checkCompatibility({
    repository: { owner: 'octo', repo: 'app' },
    version: '1.2.3',
    targets: MAC,
    appcasts: { arm64: { minimumSystemVersion: '13.0' } },
    release: {},
    api: github(),
    ...overrides
  })

test('最低系统版本持平或降低时不报提高，只有严格提高才报', () => {
  const cases = [
    ['13.0', []],
    ['14.0', []],
    ['12.0', [{ target: 'mac-arm64', from: '12.0', to: '13.0' }]]
  ]
  for (const [before, raised] of cases) {
    // 报出提高之后照样拒绝，所以这里先放行，只看它报不报。
    assert.deepEqual(
      check({
        api: github({ minimum: before }),
        release: { allowRaisedMinimumSystemVersion: true }
      }).raised,
      raised,
      `上一版是 ${before}`
    )
  }
})

test('被停发的目标恰是“上一版发布过的目标减去本次声明的目标”', () => {
  const result = check({
    release: { allowDroppedTargets: true },
    api: github({
      assets: [
        'appcast-arm64.xml',
        'appcast-x64.xml',
        'demo-1.2.2-win-x64-setup.exe',
        'demo-1.2.2-linux-x86_64.AppImage',
        'release-notes-v1.2.2.md'
      ]
    })
  })
  assert.deepEqual(result.dropped, ['mac-x64', 'win-x64', 'linux-x64'])
  // 不放行时拒绝。
  assert.throws(
    () => check({ api: github({ assets: ['appcast-arm64.xml', 'appcast-x64.xml'] }) }),
    /不再包含上一版/
  )
  // 上一版发布过的都在这次的目标里：没有停发。
  assert.deepEqual(
    check({
      targets: [...MAC, { id: 'win-x64', platform: 'win32', arch: 'x64' }],
      api: github({ assets: ['appcast-arm64.xml', 'demo-1.2.2-win-x64-setup.exe'] })
    }).dropped,
    []
  )
})

test('没有可比的上一版时两者都为空', () => {
  const empty = { previous: null, dropped: [], raised: [], previousRelease: null }
  assert.deepEqual(check({ api: github({ tags: [] }) }), empty)
  // 不低于当前版本的 Release 不算上一版。
  assert.deepEqual(check({ api: github({ tags: ['v1.2.3', 'v1.2.4'] }) }), empty)
})

test('很大的版本号：比当前高的上一版不会被当成“没有上一版”', () => {
  // 上一版是 2^53，这次是 2^53 + 1：按浮点数比较两者相等，上一版会被当成“不低于当前版本”而认丢。
  const result = check({
    version: `${HUGE}.0.0`,
    appcasts: { arm64: { minimumSystemVersion: '14.0' } },
    release: { allowRaisedMinimumSystemVersion: true },
    api: github({ tags: [`v${FLOOR}.0.0`], minimum: '13.0' })
  })
  assert.equal(result.previous, `${FLOOR}.0.0`)
  assert.deepEqual(result.raised, [{ target: 'mac-arm64', from: '13.0', to: '14.0' }])
})
