// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"版本与工作流"一类的修复：
//   隐患 7 / T4-N17  版本比较必须与整数语义一致（曾经按浮点数比较，超出 2^53 时认丢上一版）
//   隐患 26          workflow-check 的能力声明解析（ERK_WORKFLOW_REQUIRES）
//   T12a             resolveWorkflowRef 的规则（稳定版 → v<完整版本号>，否则 v<major>）
//   隐患 17          renderWorkflow 的分支名必须按字符串写进 YAML（true/no/123 不是布尔或数字）
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import fc from 'fast-check'
import { compareVersions, STABLE_VERSION } from '../../../src/lib/shared/versions.mjs'
import { kitVersion } from '../../../src/lib/shared/kit.mjs'
import { getCliMessages, SUPPORTED_LOCALES } from '../../../src/lib/cli/i18n.mjs'
import {
  WORKFLOW_CAPABILITIES,
  workflowCheckCommand
} from '../../../src/lib/cli/workflow-check.mjs'
import { renderWorkflow, resolveWorkflowRef } from '../../../src/lib/cli/tools.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

// 任意 X.Y.Z 版本号，含超大的分量（制造超出 2^53 的场景）。
const componentArb = fc.oneof(fc.nat(5000), fc.bigInt({ min: 0n, max: 10n ** 40n }))
const versionArb = fc
  .tuple(componentArb, componentArb, componentArb)
  .map((parts) => parts.join('.'))

test('属性（隐患 7/N17）：版本比较与整数语义一致——反对称、非自反、传递、按分量单调', () => {
  fc.assert(
    fc.property(versionArb, versionArb, (a, b) => {
      const ab = compareVersions(a, b)
      const ba = compareVersions(b, a)
      assert.equal(ab + ba, 0)
      assert.equal(compareVersions(a, a), 0)
      if (a === b) {
        assert.equal(ab, 0)
      } else {
        assert.notEqual(ab, 0)
      }
    }),
    { numRuns: 300 }
  )
  // 三元组按数值排序等价于用固定宽度十进制写法做字符串排序。
  fc.assert(
    fc.property(fc.array(versionArb, { minLength: 2, maxLength: 12 }), (versions) => {
      const fixed = (value) =>
        value
          .split('.')
          .map((part) => part.padStart(41, '0'))
          .join('')
      const expected = versions.map(fixed).sort()
      assert.deepEqual([...versions].sort(compareVersions).map(fixed), expected)
    }),
    { numRuns: 100 }
  )
  // 分量单调：任一分量增大，版本必然更"新"。
  fc.assert(
    fc.property(
      fc.nat(5000),
      fc.nat(5000),
      fc.nat(200),
      fc.integer({ min: 1, max: 5000 }),
      (major, minor, patch, bump) => {
        assert.equal(
          compareVersions(`${major}.${minor}.${patch}`, `${major + bump}.${minor}.${patch}`),
          -1
        )
        assert.equal(
          compareVersions(`${major}.${minor}.${patch}`, `${major}.${minor + bump}.${patch}`),
          -1
        )
        assert.equal(
          compareVersions(`${major}.${minor}.${patch}`, `${major}.${minor}.${patch + bump}`),
          -1
        )
      }
    ),
    { numRuns: 100 }
  )
  // 超出 2^53 的分量也按整数比较（浮点实现会在这里认错先后）。
  assert.equal(compareVersions('1.2', '1.2.0'), 0)
  const big = (n) => `${n}.${n}.0`
  assert.equal(compareVersions(big('9007199254740992'), big('9007199254740993')), -1)
  assert.equal(compareVersions(big('9007199254740993'), big('9007199254740992')), 1)
})

test('属性（隐患 26）：能力声明里认识的名字不拦截，不认识的名字被指出最低版本', () => {
  const names = [...WORKFLOW_CAPABILITIES, 'unknown-cap', 'another-unknown']
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.constantFrom(...names), fc.option(fc.nat(50), { nil: null })), {
        maxLength: 6
      }),
      (pairs) => {
        const requires = pairs.map(([name, v]) => (v == null ? name : `${name}@1.${v}.0`)).join(',')
        const unknown = pairs.filter(([name]) => !WORKFLOW_CAPABILITIES.has(name))
        const previous = {
          MAJOR: process.env.ERK_WORKFLOW_MAJOR,
          REQUIRES: process.env.ERK_WORKFLOW_REQUIRES
        }
        process.env.ERK_WORKFLOW_MAJOR = String(kitVersion.split('.')[0])
        process.env.ERK_WORKFLOW_REQUIRES = requires
        const lines = []
        const previousLog = console.log
        console.log = (...args) => lines.push(args.join(' '))
        try {
          if (unknown.length === 0) {
            workflowCheckCommand()
            // 确认行只在确实声明了能力时打印；空列表不算声明。
            assert.equal(
              lines.join('\n').includes('erk-workflow-capabilities: ok'),
              pairs.length > 0
            )
          } else {
            // 不认识的名字被点名。声明了合法版本时点出最低版本；畸形声明（不带版本或版本
            // 不是 X.Y.Z）按「未声明」处理，提示升级到最新版，不再输出 undefined。
            // 这里的版本段都是 1.v.0 的合法写法，所以只区分「带不带版本」。
            const hasVersion = unknown.some(([, v]) => v != null)
            assert.throws(
              () => workflowCheckCommand(),
              hasVersion
                ? /需要 electron-release-kit \S+ 起才有的能力/
                : /未声明最低版本.*请升级到最新版/
            )
          }
        } finally {
          console.log = previousLog
          if (previous.MAJOR === undefined) delete process.env.ERK_WORKFLOW_MAJOR
          else process.env.ERK_WORKFLOW_MAJOR = previous.MAJOR
          if (previous.REQUIRES === undefined) delete process.env.ERK_WORKFLOW_REQUIRES
          else process.env.ERK_WORKFLOW_REQUIRES = previous.REQUIRES
        }
      }
    ),
    { numRuns: 60 }
  )
})

test('属性（T12a）：工作流引用规则对任意版本号成立', () => {
  fc.assert(
    fc.property(
      fc.tuple(
        fc.nat(500),
        fc.nat(500),
        fc.nat(50),
        fc.option(fc.string({ minLength: 1, maxLength: 8 }), { nil: null })
      ),
      ([major, minor, patch, suffix]) => {
        const version =
          suffix == null ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch}-${suffix}`
        const resolved = resolveWorkflowRef(version)
        const isStable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
        if (isStable) {
          assert.deepEqual(resolved, { ref: `v${version}`, fallback: false })
        } else {
          assert.deepEqual(resolved, { ref: `v${major}`, fallback: true })
        }
      }
    ),
    { numRuns: 300 }
  )
})

test('属性（隐患 17）：分支名按字符串写进 YAML——对任意分支名，解析回来都是同一个字符串', () => {
  fc.assert(
    fc.property(
      fc.string({ minLength: 1, maxLength: 40 }).filter((s) => !/[\n\r"]/.test(s)),
      (branch) => {
        for (const lang of SUPPORTED_LOCALES) {
          const parsed = yaml.load(
            renderWorkflow({
              repository: 'O/r',
              major: '1',
              branch,
              buildCommand: 'npm run build',
              workingDirectory: '.',
              headBranch: '',
              lang
            })
          )
          assert.deepEqual(parsed.on.pull_request.branches, [branch])
          assert.equal(typeof parsed.on.pull_request.branches[0], 'string')
          assert.equal(
            getCliMessages(lang).workflowRefInvalid('a b'),
            getCliMessages(lang).workflowRefInvalid('a b')
          )
        }
      }
    ),
    { numRuns: 200 }
  )
})

// 03-B2：版本段只接受 X.Y.Z，非法版本（v1.2.0 这类）按「未声明」处理，不再让 compareVersions 抛 SyntaxError。
// 02-A5：未声明最低版本时给出「请升级到最新版」的提示，不再输出字面 undefined。
function runWorkflowCheck(requires) {
  const previous = {
    MAJOR: process.env.ERK_WORKFLOW_MAJOR,
    REQUIRES: process.env.ERK_WORKFLOW_REQUIRES
  }
  process.env.ERK_WORKFLOW_MAJOR = String(kitVersion.split('.')[0])
  process.env.ERK_WORKFLOW_REQUIRES = requires
  try {
    return workflowCheckCommand()
  } finally {
    if (previous.MAJOR === undefined) delete process.env.ERK_WORKFLOW_MAJOR
    else process.env.ERK_WORKFLOW_MAJOR = previous.MAJOR
    if (previous.REQUIRES === undefined) delete process.env.ERK_WORKFLOW_REQUIRES
    else process.env.ERK_WORKFLOW_REQUIRES = previous.REQUIRES
  }
}

test('能力声明的版本段不是 X.Y.Z 时按未声明处理，给出可读的升级提示', () => {
  for (const requires of ['cap@v1.2.0', 'cap@1.2', 'cap@latest', 'cap@']) {
    assert.throws(
      () => runWorkflowCheck(requires),
      (error) => {
        assert.ok(error instanceof Error, requires)
        assert.doesNotMatch(error.message, /SyntaxError|BigInt/)
        assert.match(error.message, /未声明最低版本/, requires)
        assert.doesNotMatch(error.message, /undefined/, requires)
        return true
      },
      requires
    )
  }
  // 带合法版本段的声明仍点出最低版本。
  assert.throws(
    () => runWorkflowCheck('cap@1.2.0'),
    /需要 electron-release-kit 1\.2\.0 起才有的能力/
  )
  // 未声明版本的不输出 undefined。
  assert.throws(() => runWorkflowCheck('cap'), /未声明最低版本/)
  assert.throws(
    () => runWorkflowCheck('cap'),
    (error) => !error.message.includes('undefined')
  )
})
