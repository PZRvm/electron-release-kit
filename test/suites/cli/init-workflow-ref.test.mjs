// T12a：erk init 生成的工作流引用默认不可变（v<完整版本号>）。
// 覆盖：默认（稳定版本号）、显式 --workflow-ref、非稳定版本号退回 v<major> 并提醒、无效引用、三语消息。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { kitVersion } from '../../../src/lib/shared/kit.mjs'
import { SUPPORTED_LOCALES, getCliMessages } from '../../../src/lib/cli/i18n.mjs'
import { initCommand, renderWorkflow, resolveWorkflowRef } from '../../../src/lib/cli/tools.mjs'
import { tempDir } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const repository = 'PZRvm/electron-release-kit'
const base = {
  repository,
  major: '1',
  branch: 'main',
  buildCommand: 'npm run build',
  workingDirectory: '.',
  headBranch: '',
  lang: 'zh-CN'
}

test('resolveWorkflowRef：稳定版本号 → v<完整版本号>，非稳定 → v<major> 并标记 fallback', () => {
  assert.deepEqual(resolveWorkflowRef('1.3.0'), { ref: 'v1.3.0', fallback: false })
  assert.deepEqual(resolveWorkflowRef('0.1.0'), { ref: 'v0.1.0', fallback: false })
  assert.deepEqual(resolveWorkflowRef('1.4.0-beta prerelease').ref, 'v1')
  assert.equal(resolveWorkflowRef('1.4.0-beta prerelease').fallback, true)
  assert.deepEqual(resolveWorkflowRef('2.0.0-rc.1'), { ref: 'v2', fallback: true })
  assert.deepEqual(resolveWorkflowRef(''), { ref: 'v0', fallback: true })
})

test('默认引用：稳定版本号生成不可变的 v<完整版本号>', () => {
  assert.match(kitVersion, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  const parsed = yaml.load(renderWorkflow({ ...base, workflowRef: `v${kitVersion}` }))
  assert.equal(
    parsed.jobs.release.uses,
    `${repository}/.github/workflows/release.yml@v${kitVersion}`
  )
})

test('显式 --workflow-ref：原样写入（v<major> 与分支名都可以），仍是合法 YAML', () => {
  for (const ref of ['v1', 'v1.3.0', 'main', 'release-2.x']) {
    const parsed = yaml.load(renderWorkflow({ ...base, workflowRef: ref }))
    assert.equal(parsed.jobs.release.uses, `${repository}/.github/workflows/release.yml@${ref}`)
  }
})

test('无效的工作流引用被拒绝：空白字符或空串', () => {
  assert.throws(() => renderWorkflow({ ...base, workflowRef: 'v1 dev' }), /工作流引用/)
  assert.throws(() => renderWorkflow({ ...base, workflowRef: '  ' }), /工作流引用/)
})

function capture(run) {
  const chunks = []
  const previous = process.stdout.write
  process.stdout.write = (chunk) => {
    chunks.push(String(chunk))
    return true
  }
  try {
    run()
  } finally {
    process.stdout.write = previous
  }
  return chunks.join('')
}

function captureError(run) {
  const lines = []
  const previous = console.error
  console.error = (...args) => lines.push(args.join(' '))
  try {
    run()
  } finally {
    console.error = previous
  }
  return lines.join('\n')
}

test('init 默认（kit 版本号是稳定版）生成 v<完整版本号>；--print 不写文件', () => {
  assert.match(kitVersion, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  const dir = tempDir('erk-init-ref-')
  const previous = process.cwd()
  process.chdir(dir)
  try {
    let printed
    const stdout = capture(() => {
      printed = initCommand({ print: true, lang: 'zh-CN', buildCommand: 'npm run build' })
    })
    assert.equal(printed.written, false)
    assert.ok(!existsSync(join(dir, '.github', 'workflows', 'release.yml')))
    assert.match(stdout, new RegExp(`uses: .*@v${kitVersion}$`, 'm'))
    assert.equal(printed.content, stdout)
  } finally {
    process.chdir(previous)
  }
})

test('init 非稳定版本号退回 v<major> 并向 stderr 打印提醒', () => {
  const dir = tempDir('erk-init-ref-dev-')
  const previous = process.cwd()
  process.chdir(dir)
  try {
    let result
    const notice = captureError(() => {
      result = initCommand({ lang: 'zh-CN' }, '1.4.0-beta.2')
    })
    const text = readFileSync(result.file, 'utf8')
    assert.match(text, /uses: .*@v1$/m)
    assert.match(notice, /1\.4\.0-beta\.2/)
    assert.match(notice, /\bv1\b/)
  } finally {
    process.chdir(previous)
  }
})

test('init 显式 --workflow-ref 优先于默认规则，不打印退回提醒', () => {
  const dir = tempDir('erk-init-ref-explicit-')
  const previous = process.cwd()
  process.chdir(dir)
  try {
    let result
    const notice = captureError(() => {
      result = initCommand({ lang: 'zh-CN', workflowRef: 'v1' }, '1.3.0')
    })
    assert.match(readFileSync(result.file, 'utf8'), /uses: .*@v1$/m)
    assert.equal(notice, '')
    let devPrint
    const devNotice = captureError(() => {
      capture(() => {
        devPrint = initCommand({ print: true, lang: 'zh-CN', workflowRef: 'main' }, '1.4.0-beta.2')
      })
    })
    assert.equal(devPrint.written, false)
    assert.equal(devNotice, '')
  } finally {
    process.chdir(previous)
  }
})

test('三语消息键一致：退回提醒与无效引用都能按参数插值', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const messages = getCliMessages(locale)
    assert.equal(typeof messages.workflowRefFallback, 'function')
    assert.equal(typeof messages.workflowRefInvalid, 'function')
    const fallback = messages.workflowRefFallback('1.4.0-beta.2', 'v1')
    assert.match(fallback, /1\.4\.0-beta\.2/)
    assert.match(fallback, /v1/)
    const invalid = messages.workflowRefInvalid('a b')
    assert.match(invalid, /a b/)
  }
})
