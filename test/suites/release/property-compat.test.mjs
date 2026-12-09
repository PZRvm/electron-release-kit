// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"兼容性"一类的修复：
//   隐患 4  停发架构 / 提高最低系统版本：checkCompatibility 的规则表
//           （dropped 恰为"上一版发布过而这次没有"，raised 恰为"现在比上一版高"）
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fc from 'fast-check'
import { checkCompatibility, publishedTargets } from '../../../src/lib/release/compatibility.mjs'

// 分页列表的假 api：GitHub 按创建时间从新到旧返回，每页最多 100 条。
function pagedApi(pages) {
  const calls = []
  const api = {
    get(path) {
      calls.push(path)
      const page = Number(path.match(/[?&]page=(\d+)/)?.[1] ?? 1)
      return pages[page - 1] ?? null
    },
    asset: () => null
  }
  return { api, calls }
}

const ALL_TARGETS = ['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'linux-x64', 'linux-arm64']

// raised 的顺序由 targets 的顺序决定，断言前按目标名排序；排序两个对象数组时不能省比较函数
// （不传时全部变成 "[object Object]"，等于没排序，mac-x64 排在 mac-arm64 前面时就会误报）。
const byTarget = (a, b) => a.target.localeCompare(b.target)

// 六个目标的安装包 / 更新清单文件名约定（plan.mjs artifactNames）。
const assetNameFor = {
  'mac-arm64': (v) => `appcast-arm64.xml`,
  'mac-x64': () => `appcast-x64.xml`,
  'win-x64': (v) => `demo-${v}-win-x64-setup.exe`,
  'win-arm64': (v) => `demo-${v}-win-arm64-setup.exe`,
  'linux-x64': () => `demo-1.0.0-linux-x86_64.AppImage`,
  'linux-arm64': () => `demo-1.0.0-linux-arm64.AppImage`
}

test('属性：上一版是低于当前版本的最高公开稳定版，同版本取最后一项', () => {
  const candidates = fc.array(
    fc.record({
      patch: fc.nat(50),
      draft: fc.boolean(),
      prerelease: fc.boolean()
    })
  )
  fc.assert(
    fc.property(candidates, fc.nat(50), (items, current) => {
      const releases = items.map(({ patch, ...state }, id) => ({
        ...state,
        id,
        tag_name: `v1.0.${patch}`
      }))
      const eligible = items.flatMap(({ patch, draft, prerelease }, index) =>
        !draft && !prerelease && patch < current ? [index] : []
      )
      const maxPatch = Math.max(...eligible.map((index) => items[index].patch))
      const last = eligible.findLast((index) => items[index].patch === maxPatch)
      const actual = checkCompatibility({
        repository: { owner: 'octo', repo: 'app' },
        version: `1.0.${current}`,
        targets: [],
        api: { get: () => releases }
      })
      assert.equal(actual.previousRelease, last === undefined ? null : releases[last])
    }),
    {
      examples: [
        [
          [
            { patch: 3, draft: false, prerelease: false },
            { patch: 3, draft: false, prerelease: false }
          ],
          4
        ]
      ]
    }
  )
})

test('属性（隐患 4）：publishedTargets 从附件名推断的目标集合，对任意目标子集构成一一对应', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom(...ALL_TARGETS), { maxLength: 6 }), (subset) => {
      const unique = [...new Set(subset)]
      const names = unique.map((id) => assetNameFor[id]('1.0.0'))
      assert.deepEqual([...publishedTargets(names)].sort(), [...unique].sort())
    }),
    { numRuns: 200 }
  )
})

test('属性（隐患 4）：checkCompatibility 的规则表——dropped 与 raised 恰按定义产生，未放行时拒绝', () => {
  // 上一次发布发布过 prevTargets；这次发布 curTargets；macOS 各架构的最低系统版本可能提高。
  const targetArb = fc.array(fc.constantFrom(...ALL_TARGETS), { maxLength: 6 })
  fc.assert(
    fc.property(
      targetArb,
      targetArb,
      fc.record({ arm64: fc.nat(2), x64: fc.nat(2) }),
      fc.boolean(),
      fc.boolean(),
      (prevRaw, curRaw, minVersions, allowDropped, allowRaised) => {
        const prevTargets = [...new Set(prevRaw)]
        const curTargets = [...new Set(curRaw)]
        const previousVersion = '1.0.0'
        const version = '1.1.0'
        const prevAssets = prevTargets.map((id) => ({
          name: assetNameFor[id](previousVersion),
          id: 10
        }))
        // macOS 架构的最低系统版本：上一版固定 10.x；这次按生成器给出 10.y / 11.y。
        const appcasts = {
          arm64: { minimumSystemVersion: minVersions.arm64 === 0 ? '10.0' : '11.0' },
          x64: { minimumSystemVersion: minVersions.x64 === 0 ? '10.0' : '11.0' }
        }
        const api = {
          get(path) {
            if (path.includes('/releases?')) {
              return [
                {
                  tag_name: `v${previousVersion}`,
                  draft: false,
                  prerelease: false,
                  assets: prevAssets
                },
                { tag_name: `v9.9.9`, draft: false, prerelease: false, assets: [] }
              ]
            }
            return null
          },
          asset(path) {
            // 上一版 appcast 里的最低系统版本固定 10.0。
            return '<?xml version="1.0"?><rss><sparkle:minimumSystemVersion>10.0</sparkle:minimumSystemVersion></rss>'
          }
        }
        const targets = curTargets.map((id) => {
          const [family, arch] = id.split('-')
          const platform = family === 'mac' ? 'darwin' : family === 'win' ? 'win32' : 'linux'
          return { id, platform, arch }
        })
        const dropped = prevTargets.filter((id) => !curTargets.includes(id))
        const raised = []
        for (const id of ['arm64', 'x64']) {
          const targetId = `mac-${id}`
          if (curTargets.includes(targetId) && prevTargets.includes(targetId)) {
            if (appcasts[id].minimumSystemVersion !== '10.0') {
              raised.push({ target: targetId, from: '10.0', to: appcasts[id].minimumSystemVersion })
            }
          }
        }
        const shouldThrow = (dropped.length && !allowDropped) || (raised.length && !allowRaised)
        const release = {
          allowDroppedTargets: allowDropped,
          allowRaisedMinimumSystemVersion: allowRaised
        }
        if (shouldThrow) {
          assert.throws(
            () =>
              checkCompatibility({
                repository: { owner: 'o', repo: 'r' },
                version,
                targets,
                appcasts,
                release,
                api
              }),
            (error) => /不再包含上一版|最低系统版本/.test(error.message)
          )
          return
        }
        const result = checkCompatibility({
          repository: { owner: 'o', repo: 'r' },
          version,
          targets,
          appcasts,
          release,
          api
        })
        assert.deepEqual(
          {
            previous: result.previous,
            dropped: [...result.dropped].sort(),
            raised: [...result.raised].sort(byTarget)
          },
          {
            previous: previousVersion,
            dropped: [...dropped].sort(),
            raised: [...raised].sort(byTarget)
          }
        )
      }
    ),
    { numRuns: 250 }
  )
})

// 曾经只取第一页：release 超过一页时上一版跌出列表，停发架构、提高最低系统版本、
// 构建版本回退三条防线静默失效（本应默认拒绝的检查 fail-open）。
test('上一版跌出第一页时分页遍历：第二页才找到上一版', () => {
  // 第一页的 100 条全部比当前版本新，上一版 v0.9.0 在第二页。
  const pages = [
    Array.from({ length: 100 }, (_, index) => ({
      tag_name: `v2.${index}.0`,
      draft: false,
      prerelease: false,
      assets: []
    })),
    [{ tag_name: 'v0.9.0', draft: false, prerelease: false, assets: [] }]
  ]
  const { api, calls } = pagedApi(pages)
  const result = checkCompatibility({
    repository: { owner: 'o', repo: 'r' },
    version: '1.0.0',
    targets: [],
    api
  })
  assert.equal(result.previous, '0.9.0')
  assert.deepEqual(calls, [
    'repos/o/r/releases?per_page=100&page=1',
    'repos/o/r/releases?per_page=100&page=2'
  ])
})

test('扫到页数上限还没找到上一版时提示，返回值行为不变', () => {
  // 10 页都是满页且全部比当前版本新：上一版可能在更后面，也可能不存在。
  const pages = Array.from({ length: 10 }, () =>
    Array.from({ length: 100 }, (_, index) => ({
      tag_name: `v2.${index}.0`,
      draft: false,
      prerelease: false,
      assets: []
    }))
  )
  const { api } = pagedApi(pages)
  const quiet = console.warn
  const warned = []
  console.warn = (message) => warned.push(message)
  try {
    const result = checkCompatibility({
      repository: { owner: 'o', repo: 'r' },
      version: '1.0.0',
      targets: [],
      api
    })
    assert.equal(result.previous, null)
    assert.deepEqual(result.dropped, [])
    assert.deepEqual(result.raised, [])
  } finally {
    console.warn = quiet
  }
  assert.equal(warned.length, 1)
  assert.match(warned[0], /兼容性比较只扫了前 1000 条 release，上一版可能更旧/)
})

test('列表自然扫完而没有上一版（首次发布）时不提示', () => {
  // 第二页不满 100 条：列表确实到头了，没有上一版就是没有，不需要告警。
  const pages = [
    Array.from({ length: 100 }, (_, index) => ({
      tag_name: `v1.${index + 1}.0`,
      draft: false,
      prerelease: false,
      assets: []
    })),
    [{ tag_name: 'v1.0.0', draft: false, prerelease: false, assets: [] }]
  ]
  const { api } = pagedApi(pages)
  const quiet = console.warn
  const warned = []
  console.warn = (message) => warned.push(message)
  try {
    const result = checkCompatibility({
      repository: { owner: 'o', repo: 'r' },
      version: '1.0.0',
      targets: [],
      api
    })
    assert.equal(result.previous, null)
  } finally {
    console.warn = quiet
  }
  assert.equal(warned.length, 0)
})
