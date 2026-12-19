// T9a：macOS 构建号。发布版本（X.Y.Z）与应用实际的 CFBundleVersion 分开记录：appcast 用后者做 Sparkle
// 的比较（sparkle:version），用前者展示（sparkle:shortVersionString）。
// 这里覆盖格式的边界、比较器与 Sparkle 2.10.1 标准比较器的差分、来源与优先级（与 electron-builder 26.18.0
// 自己的 AppInfo 差分）、appcast 的渲染与校验、发布前的回退检查。
// 真实 ad-hoc 签名的归档走通归档校验与官方 sign_update 的用例在 test/suites/build/mac-finish.test.mjs，
// 汇总与发布计划在 test/suites/release/release-commands.test.mjs，真实升级在 CI 的 upgrade-macos 任务。
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import fc from 'fast-check'
import { renderAppcast, validateAppcast } from '../../../src/lib/update/appcast.mjs'
import {
  BUILD_NUMBER_ENVS,
  assertSupportedBuildNumber,
  buildNumberSource,
  compareBuildVersions,
  isBuildVersion,
  recordedBuildVersion
} from '../../../src/lib/plan/build-version.mjs'
import { checkCompatibility } from '../../../src/lib/release/compatibility.mjs'
import { makeKeys, signEd25519, tempDir, write } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
// 受控的构建版本：一到五个分量，每个是不超过有符号 64 位上限的非负整数。
const MAX = (1n << 63n) - 1n
const canonical = fc
  .array(fc.bigInt({ min: 0n, max: MAX }), { minLength: 1, maxLength: 5 })
  .map((parts) => parts.map(String).join('.'))

// ---------------------------------------------------------------------------
// 格式
// ---------------------------------------------------------------------------

test('构建版本只接受以点分隔的规范化非负整数', () => {
  for (const valid of [
    '0',
    '7',
    '1.2.3',
    '1.2.3.7',
    '20261207',
    '9223372036854775807',
    '1.9223372036854775807.0'
  ]) {
    assert.equal(isBuildVersion(valid), true, valid)
  }
  for (const invalid of [
    '',
    ' 7',
    '7 ',
    '7\n',
    '07',
    '1.02',
    '1.',
    '.7',
    '1..7',
    '1.2.3-rc1',
    '1.2.3+b1',
    'v7',
    // 超过 long long 的上限：Sparkle 比较时会被截到上限。
    '9223372036854775808',
    '1.9223372036854775808',
    '１',
    undefined,
    null,
    7,
    1.2,
    {}
  ]) {
    assert.equal(isBuildVersion(invalid), false, String(invalid))
  }
})

test('非字符串的构建号配置直接报错，不猜它的意思', () => {
  assert.throws(() => buildNumberSource({ buildVersion: 7 }), /buildVersion 应为字符串/)
  assert.throws(() => buildNumberSource({ buildNumber: 1.2 }), /buildNumber 应为字符串/)
  assert.throws(
    () => buildNumberSource({ mac: { bundleVersion: 7 } }),
    /mac\.bundleVersion 应为字符串/
  )
  // null 与没写一样：electron-builder 也当作没有。
  assert.equal(buildNumberSource({ buildVersion: null, buildNumber: null }, {}), null)
  // 空字符串：electron-builder 不回退，而是把应用的 CFBundleVersion 写成空的（差分见下面的用例）。打包前就拒绝。
  for (const config of [{ buildVersion: '' }, { mac: { bundleVersion: '' } }]) {
    assert.throws(
      () => buildNumberSource(config, {}),
      /不能是空字符串：应用的 CFBundleVersion 会被写成空的/
    )
  }
  // buildVersion 的空字符串被更优先的 mac.bundleVersion 遮住时用不到，不算错误。
  assert.equal(buildNumberSource({ buildVersion: '', mac: { bundleVersion: '7' } }, {}).value, '7')
  // buildNumber 的空字符串回退到环境变量，是合法的写法。
  assert.deepEqual(buildNumberSource({ buildNumber: '' }, { BUILD_NUMBER: '456' }), {
    source: '构建机的环境变量 BUILD_NUMBER',
    value: '456',
    suffix: true
  })
})

test('recordedBuildVersion：与发布版本相同（或不带构建号）时不记，不同时必须是受控格式', () => {
  assert.equal(recordedBuildVersion('1.2.3', '1.2.3'), undefined)
  assert.equal(recordedBuildVersion(null, '1.2.3'), undefined)
  // 03-A4：读 Info.plist 的键读不到时返回 undefined，与 null 同待遇（按缺少产物处理），
  // 不该落进「不受支持的构建版本」分支报出 CFBundleVersion 是 "undefined"。
  assert.equal(recordedBuildVersion(undefined, '1.2.3'), undefined)
  assert.equal(recordedBuildVersion('1.2.3.7', '1.2.3'), '1.2.3.7')
  assert.throws(
    () => recordedBuildVersion('1.2.3-beta.7', '1.2.3'),
    /CFBundleVersion 是 "1\.2\.3-beta\.7"，与发布版本 1\.2\.3 不同，且不是受支持的构建版本/
  )
})

// ---------------------------------------------------------------------------
// 比较
// ---------------------------------------------------------------------------

test('compareBuildVersions：逐个分量按整数比较，短的一侧补 0', () => {
  const cases = [
    ['1.2.3.7', '1.2.3', 1],
    ['1.2.3', '1.2.3.0', 0],
    ['1.2', '1.2.0', 0],
    ['1.2.0.0', '1.2', 0],
    ['1.10.0', '1.9.0', 1],
    ['0', '1', -1],
    ['0.1', '0', 1],
    ['20261207', '9999', 1],
    ['5000', '1.2.3', 1],
    // 前三个分量先分出高下：带构建号的旧版升到发布版本更高的新版。
    ['1.2.3', '1.2.2.500', 1],
    ['1.0.1.100', '1.0.0.200', 1],
    ['9223372036854775806', '9223372036854775807', -1],
    ['1.2.3.7', '1.2.3.7', 0]
  ]
  for (const [a, b, expected] of cases) {
    assert.equal(compareBuildVersions(a, b), expected, `${a} 对 ${b}`)
    assert.equal(compareBuildVersions(b, a), expected === 0 ? 0 : -expected, `${b} 对 ${a}`)
  }
})

/**
 * Sparkle 2.10.1 的 SUStandardVersionComparator.m 逐行翻译：字符分类、切分、补齐、逐段比较都照原样，
 * longLongValue 溢出时返回 LLONG_MAX 也照做。返回 1 表示前者大，-1 表示后者大，0 表示相等。
 * 只用来差分：kit 的比较器必须对受控格式给出与它相同的结果。
 */
function sparkleCompare(versionA, versionB) {
  const PERIOD = 0
  const NUMBER = 1
  const STRING = 2
  const PUNCT = 3
  const SPACE = 4
  const DASH = 5
  const typeOf = (part) => {
    const character = part[0]
    if (character === '.') return PERIOD
    if (character === '-') return DASH
    if (/\d/.test(character)) return NUMBER
    if (/\s/.test(character)) return SPACE
    if (/[!-/:-@[-`{-~]/.test(character)) return PUNCT
    return STRING
  }
  const separator = (type) => type === PERIOD || type === PUNCT || type === SPACE
  const sameClass = (a, b) => a === b || (separator(a) && separator(b))
  const split = (version) => {
    const parts = []
    if (!version.length) return parts
    let current = version[0]
    let oldType = typeOf(current)
    for (let index = 1; index < version.length; index++) {
      const newType = typeOf(version[index])
      if (newType === DASH) break
      if (oldType !== newType || separator(oldType)) {
        parts.push(current)
        current = version[index]
      } else {
        current += version[index]
      }
      oldType = newType
    }
    parts.push(current)
    return parts
  }
  const longLongValue = (text) => {
    const match = /^\s*([+-]?\d+)/.exec(text)
    if (!match) return 0n
    const value = BigInt(match[1])
    if (value > MAX) return MAX
    const MIN = -(1n << 63n)
    return value < MIN ? MIN : value
  }
  const leading = (parts) => {
    let count = 0
    for (const part of parts) {
      const type = typeOf(part)
      if (type !== NUMBER && type !== PERIOD) break
      count++
    }
    return count
  }
  const a = split(versionA)
  const b = split(versionB)
  const [shorter, longer] = leading(a) > leading(b) ? [b, a] : leading(b) > leading(a) ? [a, b] : []
  if (shorter) {
    const to = leading(shorter)
    const from = leading(longer)
    for (let index = to; index < from; index++) {
      const type = typeOf(longer[index])
      if (type === PERIOD) shorter.splice(index, 0, '.')
      else if (type === NUMBER) shorter.splice(index, 0, '0')
      else throw new Error('unreachable')
    }
  }
  const count = Math.min(a.length, b.length)
  for (let index = 0; index < count; index++) {
    const typeA = typeOf(a[index])
    const typeB = typeOf(b[index])
    if (sameClass(typeA, typeB)) {
      if (typeA === NUMBER) {
        const valueA = longLongValue(a[index])
        const valueB = longLongValue(b[index])
        if (valueA > valueB) return 1
        if (valueA < valueB) return -1
      } else if (typeA === STRING && a[index] !== b[index]) {
        return a[index] < b[index] ? -1 : 1
      }
    } else if (typeA !== STRING && typeB === STRING) {
      return 1
    } else if (typeA === STRING && typeB !== STRING) {
      return -1
    } else {
      return typeA === NUMBER ? 1 : -1
    }
  }
  if (a.length !== b.length) {
    const [missing, shorterResult, largerResult] =
      a.length > b.length ? [a[count], -1, 1] : [b[count], 1, -1]
    return typeOf(missing) === STRING ? shorterResult : largerResult
  }
  return 0
}

test('Sparkle 的比较器翻译是对的：它自己的文档用例与 kit 的结论一致', () => {
  // Sparkle 文档与源码里的约定：1.0 与 1.0.0 相等；1.0b2 低于 1.0（多出来的是字符串时短的一方小）；1.0.1 高于 1.0。
  assert.equal(sparkleCompare('1.0', '1.0.0'), 0)
  assert.equal(sparkleCompare('1.0b2', '1.0'), -1)
  assert.equal(sparkleCompare('1.0', '1.0b2'), 1)
  assert.equal(sparkleCompare('1.0.1', '1.0'), 1)
  assert.equal(sparkleCompare('1.0a', '1.0'), -1)
})

test('属性：比较器是全序，并且与 Sparkle 2.10.1 的标准比较器逐个一致', () => {
  fc.assert(
    fc.property(canonical, canonical, canonical, (a, b, c) => {
      const ab = compareBuildVersions(a, b)
      const ba = compareBuildVersions(b, a)
      // 反对称、自反；Sparkle 对同一对输入给出同一个结论。
      // 相等时对 0 取负得到的是 -0，而 assert/strict 下 0 与 -0 不相等，所以相等的情况单独断言。
      if (ab === 0) assert.equal(ba, 0)
      else assert.equal(ab, -ba)
      assert.equal(ab, sparkleCompare(a, b))
      assert.equal(compareBuildVersions(a, a), 0)
      // 传递。
      const bc = compareBuildVersions(b, c)
      if (ab === 0 && bc === 0) assert.equal(compareBuildVersions(a, c), 0)
      if (ab > 0 && bc > 0) assert.equal(compareBuildVersions(a, c), 1)
      if (ab < 0 && bc < 0) assert.equal(compareBuildVersions(a, c), -1)
    }),
    { numRuns: 3000 }
  )
  // 相等当且仅当逐个分量（补 0 后）相同：两个不同的受控写法不会被 Sparkle 当成同一个版本……
  // ……除了尾部补 0 的那一种（1.2 与 1.2.0）。
  fc.assert(
    fc.property(canonical, canonical, (a, b) => {
      const same = compareBuildVersions(a, b) === 0
      const [x, y] = [a, b].map((value) => value.split('.').map(BigInt))
      const padded = (parts) =>
        parts.concat(Array(Math.max(x.length, y.length) - parts.length).fill(0n))
      assert.equal(same, padded(x).join('.') === padded(y).join('.'))
    }),
    { numRuns: 1000 }
  )
})

test('前导零按数值比较（Sparkle 与 kit 一致）；kit 的格式检查不收前导零', () => {
  assert.equal(sparkleCompare('1.02', '1.2'), 0)
  assert.equal(compareBuildVersions('1.02', '1.2'), 0)
  assert.equal(isBuildVersion('1.02'), false)
})

// 03-B1：清单或上一版 appcast 里的构建版本损坏时，报带原值的业务错误而不是裸 SyntaxError。
test('非构建版本字符串传进 compareBuildVersions 时报带原值的业务错误', () => {
  for (const bad of ['macOS 10.13', 'v1.2', '1.2.3-beta', '']) {
    assert.throws(
      () => compareBuildVersions(bad, '1.2.3'),
      (error) => {
        assert.ok(error instanceof Error, bad)
        assert.doesNotMatch(error.message, /SyntaxError|BigInt/, bad)
        assert.ok(error.message.includes(`"${bad}"`), `报错要带上原值 ${bad}：${error.message}`)
        return true
      },
      bad
    )
  }
  // 合法的输入照常：多段、单段与前导零。
  assert.equal(compareBuildVersions('1.02', '1.2'), 0)
  assert.equal(compareBuildVersions('7', '1.2.3'), 1)
})

// ---------------------------------------------------------------------------
// 来源与优先级：与 electron-builder 自己的计算差分
// ---------------------------------------------------------------------------

const appInfoModule = (() => {
  try {
    return require('app-builder-lib/out/appInfo')
  } catch {
    // 没装 electron-builder 时跳过差分（版本门禁等命令不依赖它）。
    return null
  }
})()

const electronBuilderCases = [
  ['都没配', {}, {}, '1.2.3'],
  ['配置里的 buildNumber', { buildNumber: '7' }, {}, '1.2.3.7'],
  ['配置里的 buildVersion 原样使用', { buildVersion: '1.2.3.7' }, {}, '1.2.3.7'],
  ['mac.bundleVersion 原样使用', { mac: { bundleVersion: '999' } }, {}, '999'],
  [
    'mac.bundleVersion 优先于 buildVersion 与 buildNumber',
    { mac: { bundleVersion: '999' }, buildVersion: '888', buildNumber: '7' },
    {},
    '999'
  ],
  ['buildVersion 优先于 buildNumber', { buildVersion: '888', buildNumber: '7' }, {}, '888'],
  ['构建机的环境变量', {}, { BUILD_NUMBER: '456' }, '1.2.3.456'],
  ['配置里的 buildNumber 优先于环境变量', { buildNumber: '7' }, { BUILD_NUMBER: '456' }, '1.2.3.7'],
  [
    '环境变量取第一个非空的',
    {},
    { BUILD_NUMBER: '', TRAVIS_BUILD_NUMBER: '11', CI_PIPELINE_IID: '12' },
    '1.2.3.11'
  ],
  ['纯空白的构建号当作没有', { buildNumber: '   ' }, {}, '1.2.3'],
  [
    'buildNumber 的空字符串回退到环境变量',
    { buildNumber: '' },
    { BUILD_NUMBER: '456' },
    '1.2.3.456'
  ],
  ['GitHub Actions 自带的 GITHUB_RUN_NUMBER 不算构建号', {}, { GITHUB_RUN_NUMBER: '456' }, '1.2.3']
]

/** electron-builder 26.18.0 实际写进 macOS 应用的 CFBundleVersion：macPackager 的 doPack 与它构造的 AppInfo。 */
function electronBuilderCfBundleVersion(config, version) {
  const { AppInfo } = appInfoModule
  const info = new AppInfo(
    { config, metadata: { name: 'demo-app', version, description: '' } },
    config.mac?.bundleVersion ?? null,
    null,
    false
  )
  return config.mac?.bundleVersion || info.buildVersion
}

test('来源与优先级：kit 推算的 CFBundleVersion 与 electron-builder 26.18.0 自己算出的相同', (t) => {
  if (!appInfoModule) return t.skip('没有安装 electron-builder，无法差分')
  const names = [...BUILD_NUMBER_ENVS, 'GITHUB_RUN_NUMBER']
  const saved = names.map((name) => process.env[name])
  t.after(() => {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
  })
  for (const [name, config, env, expected] of electronBuilderCases) {
    for (const key of names) delete process.env[key]
    Object.assign(process.env, env)
    const actual = electronBuilderCfBundleVersion(config, '1.2.3')
    assert.equal(actual, expected, name)
    const found = buildNumberSource(config, env)
    assert.equal(
      found ? (found.suffix ? `1.2.3.${found.value}` : found.value) : '1.2.3',
      actual,
      name
    )
  }
  // 空字符串是 electron-builder 的一个坑：它不回退，而是把 CFBundleVersion 写成空的。kit 在打包前就拒绝。
  for (const key of names) delete process.env[key]
  for (const config of [{ buildVersion: '' }, { mac: { bundleVersion: '' } }]) {
    assert.equal(electronBuilderCfBundleVersion(config, '1.2.3'), '')
    assert.throws(() => buildNumberSource(config, {}), /不能是空字符串/)
  }
})

test('构建号接在应用的实际版本号后面：试用构建覆盖版本号时也是', (t) => {
  if (!appInfoModule) return t.skip('没有安装 electron-builder，无法差分')
  const saved = process.env.BUILD_NUMBER
  t.after(() => {
    if (saved === undefined) delete process.env.BUILD_NUMBER
    else process.env.BUILD_NUMBER = saved
  })
  process.env.BUILD_NUMBER = '100'
  // extraMetadata.version 把版本号改成 1.0.1：CFBundleVersion 是 1.0.1.100，不是 1.2.3.100。
  assert.equal(electronBuilderCfBundleVersion({}, '1.0.1'), '1.0.1.100')
  assert.deepEqual(buildNumberSource({}, process.env), {
    source: '构建机的环境变量 BUILD_NUMBER',
    value: '100',
    suffix: true
  })
})

test('electron-builder 读的构建号环境变量与 kit 认识的是同一份', (t) => {
  if (!appInfoModule) return t.skip('没有安装 electron-builder，无法差分')
  const source = readFileSync(require.resolve('app-builder-lib/out/appInfo.js'), 'utf8')
  const expression = /const buildNumberEnvs = ([\s\S]*?);/.exec(source)?.[1]
  assert.ok(
    expression,
    'AppInfo.js 里找不到 buildNumberEnvs：electron-builder 的实现变了，需要复核 kit 的环境变量清单'
  )
  assert.deepEqual(
    [...expression.matchAll(/process\.env\.(\w+)/g)].map((match) => match[1]),
    BUILD_NUMBER_ENVS
  )
})

test('kit 推算出的构建版本不合规时，拒绝的信息说明来源与值', () => {
  assert.equal(assertSupportedBuildNumber({}, {}), null)
  assert.deepEqual(assertSupportedBuildNumber({ buildNumber: '7' }, {}), {
    source: 'electron-builder 配置里的 buildNumber',
    value: '7',
    suffix: true
  })
  for (const [config, env, source] of [
    [{ buildVersion: '1.2.3-rc.7' }, {}, 'electron-builder 配置里的 buildVersion'],
    [
      { mac: { bundleVersion: '1.2.3-rc.7' }, buildVersion: '9' },
      {},
      'electron-builder 配置里的 mac.bundleVersion'
    ],
    [{ buildNumber: 'rc.7' }, {}, 'electron-builder 配置里的 buildNumber'],
    [{}, { CI_PIPELINE_IID: '456.1-beta' }, '构建机的环境变量 CI_PIPELINE_IID'],
    [{ buildNumber: '9223372036854775808' }, {}, 'electron-builder 配置里的 buildNumber']
  ]) {
    const found = buildNumberSource(config, env)
    assert.equal(found.source, source)
    assert.throws(
      () => assertSupportedBuildNumber(config, env),
      new RegExp(
        `kit 不支持这个构建号（${source.replace(/[.]/g, '\\.')} 的值是 "${found.value}"）：macOS 的构建版本（CFBundleVersion）只能由以点分隔的非负整数组成`
      )
    )
  }
})

// ---------------------------------------------------------------------------
// appcast
// ---------------------------------------------------------------------------

const repository = { owner: 'octo', repo: 'app' }
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'

function appcastFixture(buildVersion) {
  const dir = tempDir('erk-build-version-')
  const keys = makeKeys()
  const bytes = randomBytes(2048)
  write(join(dir, 'demo-app-1.2.3-mac-arm64.zip'), bytes)
  const expected = {
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    ...(buildVersion && { buildVersion }),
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

const withKey = (key, run) => {
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  process.env.SPARKLE_PUBLIC_ED_KEY = key
  try {
    return run()
  } finally {
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  }
}

test('appcast：构建版本进 sparkle:version，发布版本进 shortVersionString 与标题', () => {
  const { dir, keys, expected, text } = appcastFixture('1.2.3.7')
  assert.ok(text.includes('<title>1.2.3</title>'))
  assert.ok(text.includes('<sparkle:version>1.2.3.7</sparkle:version>'))
  assert.ok(text.includes('<sparkle:shortVersionString>1.2.3</sparkle:shortVersionString>'))
  // 附件地址与发布说明仍按发布版本。
  assert.ok(
    text.includes(
      '<enclosure url="https://github.com/octo/app/releases/download/v1.2.3/demo-app-1.2.3-mac-arm64.zip"'
    )
  )
  withKey(keys.publicKey, () => validateAppcast(dir, { ...expected, date: DATE }))
})

test('appcast：不带构建号，或构建版本恰好等于发布版本时，渲染结果逐字节相同', () => {
  const { expected, text } = appcastFixture()
  const plain = renderAppcast({
    ...expected,
    length: 2048,
    signature: 'A'.repeat(86) + '==',
    date: DATE
  })
  const same = renderAppcast({
    ...expected,
    buildVersion: '1.2.3',
    length: 2048,
    signature: 'A'.repeat(86) + '==',
    date: DATE
  })
  assert.equal(same, plain)
  assert.ok(plain.includes('<sparkle:version>1.2.3</sparkle:version>'))
  void text
})

test('appcast：sparkle:version 或 shortVersionString 被改动时拒绝；期望里没有构建版本时归档必须写发布版本', () => {
  const dated = (expected) => ({ ...expected, date: DATE })
  // 带构建号：把 sparkle:version 改回发布版本，或改成别的构建号，都被拒绝。
  const built = appcastFixture('1.2.3.7')
  for (const mutated of [
    built.text.replace(
      '<sparkle:version>1.2.3.7</sparkle:version>',
      '<sparkle:version>1.2.3</sparkle:version>'
    ),
    built.text.replace(
      '<sparkle:version>1.2.3.7</sparkle:version>',
      '<sparkle:version>1.2.3.8</sparkle:version>'
    ),
    built.text.replace(
      '<sparkle:shortVersionString>1.2.3</sparkle:shortVersionString>',
      '<sparkle:shortVersionString>1.2.4</sparkle:shortVersionString>'
    )
  ]) {
    assert.notEqual(mutated, built.text)
    write(join(built.dir, 'appcast-arm64.xml'), mutated)
    assert.throws(
      () => withKey(built.keys.publicKey, () => validateAppcast(built.dir, dated(built.expected))),
      /appcast 格式、版本或 URL 不符/
    )
  }
  // 期望里不带构建版本（不带构建号的清单）：appcast 里写了别的 sparkle:version 就不对。
  const plain = appcastFixture()
  write(
    join(plain.dir, 'appcast-arm64.xml'),
    plain.text.replace(
      '<sparkle:version>1.2.3</sparkle:version>',
      '<sparkle:version>1.2.3.7</sparkle:version>'
    )
  )
  assert.throws(
    () => withKey(plain.keys.publicKey, () => validateAppcast(plain.dir, dated(plain.expected))),
    /appcast 格式、版本或 URL 不符/
  )
})

test('appcast：构建版本不是受控格式时，渲染与校验都直接报错', () => {
  const { expected } = appcastFixture()
  const base = { ...expected, length: 2048, signature: 'A'.repeat(86) + '==', date: DATE }
  for (const invalid of ['1.2.3-rc.7', '01', '9223372036854775808', null]) {
    assert.throws(
      () => renderAppcast({ ...base, buildVersion: invalid }),
      /appcast 的构建版本（CFBundleVersion）无效/
    )
  }
})

// ---------------------------------------------------------------------------
// 发布前的回退检查
// ---------------------------------------------------------------------------

const MAC = [{ id: 'mac-arm64', platform: 'darwin', arch: 'arm64' }]
const MAC_INTEL = [...MAC, { id: 'mac-x64', platform: 'darwin', arch: 'x64' }]

/** 假的 GitHub：只有一个公开版本（默认 v1.2.2），各架构的 appcast 里写着给定的 sparkle:version。 */
function github(buildVersions = {}, tag = 'v1.2.2') {
  const archs = Object.keys(buildVersions)
  return {
    get: () => [
      {
        tag_name: tag,
        draft: false,
        prerelease: false,
        assets: archs.map((arch, index) => ({ name: `appcast-${arch}.xml`, id: index + 1 }))
      }
    ],
    asset: (path) => {
      const arch = archs[Number(/assets\/(\d+)$/.exec(path)?.[1]) - 1]
      return arch
        ? `<rss><channel><sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion><sparkle:version>${buildVersions[arch]}</sparkle:version></channel></rss>`
        : null
    }
  }
}

// 这次发布 v1.2.3、只发 Apple Silicon；上一版不带构建号。appcasts 是这次各构建清单里读出来的值。
const check = (overrides) =>
  checkCompatibility({
    repository,
    version: '1.2.3',
    targets: MAC,
    appcasts: { arm64: { minimumSystemVersion: '13.0' } },
    release: {},
    api: github({ arm64: '1.2.2' }),
    ...overrides
  })
const built = (arm64, x64) => ({
  arm64: { minimumSystemVersion: '13.0', ...(arm64 && { buildVersion: arm64 }) },
  ...(x64 && { x64: { minimumSystemVersion: '13.0', buildVersion: x64 } })
})
const messageOf = (run) => {
  try {
    run()
  } catch (error) {
    return error.message
  }
  return ''
}

test('构建版本回退时拒绝，没有放行开关', () => {
  // 纯计数的构建号变小了（例如构建机的计数被重置）。
  assert.match(
    messageOf(() => check({ appcasts: built('4999'), api: github({ arm64: '5000' }) })),
    /构建版本（CFBundleVersion）不高于上一版（v1\.2\.2）：mac-arm64：5000 → 4999。.*上一版的用户收不到这次更新.*没有放行开关/
  )
  // 相等同样回退：Sparkle 不会提示更新。配置里的 buildVersion 写过一次忘了改，就是这种情况。
  assert.match(
    messageOf(() => check({ appcasts: built('1.2.2.500'), api: github({ arm64: '1.2.2.500' }) })),
    /mac-arm64：1\.2\.2\.500 → 1\.2\.2\.500/
  )
  // 另外两个放行开关对它无效。
  assert.match(
    messageOf(() =>
      check({
        appcasts: built('4999'),
        api: github({ arm64: '5000' }),
        release: { allowDroppedTargets: true, allowRaisedMinimumSystemVersion: true }
      })
    ),
    /mac-arm64：5000 → 4999/
  )
  // 更大就通过。构建号本身比上一版小不要紧：前三个分量先分出高下。
  check({ appcasts: built('1.2.3.7'), api: github({ arm64: '1.2.2.500' }) })
  check({ appcasts: built('5001'), api: github({ arm64: '5000' }) })
  check({ appcasts: built('20261207'), api: github({ arm64: '20261206' }) })
})

test('不带构建号的项目：构建版本就是发布版本，照常比较', () => {
  // 上一版也不带构建号：它的 sparkle:version 是它的发布版本，这次更高，通过。
  check()
  // 上一版用了纯计数的构建号、这次去掉构建号：1.2.3 比 5000 小，上一版的用户收不到更新，拒绝。
  assert.match(
    messageOf(() => check({ api: github({ arm64: '5000' }) })),
    /不高于上一版（v1\.2\.2）：mac-arm64：5000 → 1\.2\.3/
  )
  // 第一次启用构建号，值却比上一版小：上一版是 10.0.4，这次的纯计数 7 比 10.0.4 小，拒绝。
  assert.match(
    messageOf(() =>
      check({
        version: '10.0.5',
        appcasts: built('7'),
        api: github({ arm64: '10.0.4' }, 'v10.0.4')
      })
    ),
    /不高于上一版（v10\.0\.4）：mac-arm64：10\.0\.4 → 7/
  )
  // 接在发布版本后面的构建号不会出现这个问题。
  check({
    version: '10.0.5',
    appcasts: built('10.0.5.7'),
    api: github({ arm64: '10.0.4' }, 'v10.0.4')
  })
})

test('无从比较时不拦：上一版的 appcast 里没有 sparkle:version，或它不是受控的格式', () => {
  // 没有 sparkle:version 元素。
  const bare = { ...github(), asset: () => '<rss><channel></channel></rss>' }
  check({ appcasts: built('7'), api: bare })
  // 不是受控格式（别的工具生成的 appcast）。
  check({ appcasts: built('7'), api: github({ arm64: '1.2.2 (1000)' }) })
  // 没有构建清单：构建版本无从得知，留给后面的汇总校验去报缺少清单。
  check({ appcasts: {}, api: github({ arm64: '5000' }) })
})

test('各架构分别比较：只有回退的那个被报出来', () => {
  const both = {
    targets: MAC_INTEL,
    api: github({ arm64: '5009', x64: '5007' })
  }
  const message = messageOf(() => check({ ...both, appcasts: built('5010', '4999') }))
  assert.match(message, /mac-x64：5007 → 4999/)
  assert.doesNotMatch(message, /mac-arm64/)
  // 两个架构都更高时通过。
  check({ ...both, appcasts: built('5010', '5008') })
})

test('属性：构建版本不高于上一版当且仅当被拒绝；不带构建号时拿发布版本去比', () => {
  fc.assert(
    fc.property(canonical, canonical, fc.boolean(), (previous, current, withBuildVersion) => {
      const result = (() => {
        try {
          check({
            version: withBuildVersion ? '1.2.3' : '9.9.9',
            appcasts: built(withBuildVersion ? current : undefined),
            api: github({ arm64: previous })
          })
          return 'passed'
        } catch (error) {
          return error.message
        }
      })()
      const buildVersion = withBuildVersion ? current : '9.9.9'
      if (compareBuildVersions(buildVersion, previous) > 0) {
        assert.equal(result, 'passed')
      } else {
        assert.match(
          result,
          new RegExp(
            `mac-arm64：${previous.replaceAll('.', '\\.')} → ${buildVersion.replaceAll('.', '\\.')}`
          )
        )
      }
    }),
    { numRuns: 1000 }
  )
})
