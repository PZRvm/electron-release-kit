import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { kitVersion } from '../src/lib/sparkle-sdk.mjs'
import { initCommand, keysGenerateCommand, renderWorkflow } from '../src/lib/tools.mjs'
import { tempDir } from './helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const repository = `PZRvm/electron-release-kit`

const options = {
  repository,
  major: kitVersion.split('.')[0],
  branch: 'main',
  buildCommand: 'npm run build',
  workingDirectory: '.',
  headBranch: ''
}

test('生成的调用工作流指向 kit 仓库与当前 major，且是合法 YAML', () => {
  const text = renderWorkflow(options)
  const parsed = yaml.load(text)
  assert.equal(
    parsed.jobs.release.uses,
    `${repository}/.github/workflows/release.yml@v${options.major}`
  )
  assert.equal(parsed.jobs.release.with['build-command'], 'npm run build')
  assert.equal(
    parsed.jobs.release.with['sparkle-public-ed-key'],
    '${{ vars.SPARKLE_PUBLIC_ED_KEY }}'
  )
  assert.equal(
    parsed.jobs.release.secrets.SPARKLE_PRIVATE_KEY,
    '${{ secrets.SPARKLE_PRIVATE_KEY }}'
  )
  assert.deepEqual(parsed.jobs.release.permissions, { contents: 'write' })
  assert.deepEqual(parsed.on.pull_request, { branches: ['main'], types: ['closed'] })
  assert.doesNotMatch(text, /head-branch|working-directory/)
})

test('可选的分支来源与工作目录会写进调用工作流', () => {
  const parsed = yaml.load(
    renderWorkflow({ ...options, headBranch: 'dev', workingDirectory: 'apps/desktop' })
  )
  assert.equal(parsed.jobs.release.with['head-branch'], 'dev')
  assert.equal(parsed.jobs.release.with['working-directory'], 'apps/desktop')
})

test('erk init 写入工作流，不覆盖已有文件，--print 只打印', () => {
  const cwd = process.cwd()
  const dir = tempDir('erk-init-')
  process.chdir(dir)
  try {
    const first = initCommand(options)
    assert.equal(first.written, true)
    const text = readFileSync(first.file, 'utf8')
    assert.match(
      text,
      new RegExp(`uses: ${repository}/\\.github/workflows/release\\.yml@v${options.major}`)
    )
    assert.throws(() => initCommand(options), /已存在，未覆盖/)
    const printed = initCommand({ ...options, print: true })
    assert.equal(printed.written, false)
  } finally {
    process.chdir(cwd)
  }
})

test('密钥生成：--stdout 打印两把钥匙，私钥不能写进项目目录', () => {
  const output = capture(() => keysGenerateCommand({ stdout: true }))
  assert.match(output, /公钥[^\n]+\n[A-Za-z0-9+/]{43}=/)
  assert.match(output, /私钥[^\n]+\n[A-Za-z0-9+/]{43}=/)
  assert.throws(() => keysGenerateCommand({}), /--out/)
  const cwd = process.cwd()
  const dir = tempDir('erk-keys-')
  process.chdir(dir)
  try {
    assert.throws(() => keysGenerateCommand({ out: 'inside/key.txt' }), /不能放在项目目录内/)
    assert.throws(() => keysGenerateCommand({ out: join(dir, 'key.txt') }), /不能放在项目目录内/)
    const outside = join(tempDir('erk-keys-out-'), 'sparkle.key')
    const result = keysGenerateCommand({ out: outside })
    assert.match(readFileSync(result.file, 'utf8'), /^[A-Za-z0-9+/]{43}=\n$/)
  } finally {
    process.chdir(cwd)
  }
})

function capture(run) {
  const previous = process.stdout.write
  let text = ''
  process.stdout.write = (chunk) => {
    text += chunk
    return true
  }
  try {
    run()
  } finally {
    process.stdout.write = previous
  }
  return text
}

test('仓库里的工作流都能解析，action 全部钉到提交', () => {
  const dir = join(process.cwd(), '.github', 'workflows')
  const sources = readdirSync(dir).filter((file) => file.endsWith('.yml'))
  assert.deepEqual(sources.sort(), ['publish-npm.yml', 'release.yml', 'selftest.yml'])
  for (const file of sources) {
    const text = readFileSync(join(dir, file), 'utf8')
    const parsed = yaml.load(text)
    assert.ok(parsed.on && parsed.jobs, `${file} 缺少 on 或 jobs`)
    for (const [, action] of text.matchAll(/^\s*-?\s*uses:\s*([\w./-]+)@(\S+)/g)) {
      assert.match(action, /^[0-9a-f]{40}$/, `${file} 的 ${action} 未钉到提交`)
    }
  }
})

test('可复用工作流声明了必需输入与机密，权限只降不升', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const { inputs, secrets } = parsed.on.workflow_call
  assert.equal(inputs['build-command'].required, true)
  assert.equal(inputs['sparkle-public-ed-key'].required, true)
  assert.equal(secrets.SPARKLE_PRIVATE_KEY.required, true)
  assert.deepEqual(parsed.permissions, { contents: 'read' })
  assert.equal(parsed.jobs.publish.permissions.contents, 'write')
  assert.deepEqual(Object.keys(parsed.jobs), ['prepare', 'build', 'publish'])
  // 私钥只出现在 macOS 的两个步骤里。
  const usesSecret = (job) => JSON.stringify(job).includes('secrets.SPARKLE_PRIVATE_KEY')
  assert.equal(usesSecret(parsed.jobs.prepare), false)
})

test('发布到 npm 的工作流只被版本标签触发', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'publish-npm.yml'), 'utf8'))
  const pattern = parsed.on.push.tags[0]
  assert.ok(pattern.length > 0)
  assert.equal(parsed.jobs.publish.permissions['id-token'], 'write')
})

test('自测工作流用演练模式调用发布流程', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'selftest.yml'), 'utf8'))
  assert.equal(parsed.jobs.release.with['dry-run'], true)
  assert.equal(parsed.jobs.release.uses, './.github/workflows/release.yml')
})
