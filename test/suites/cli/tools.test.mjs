import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { PassThrough } from 'node:stream'
import { format } from 'node:util'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { WORKFLOW_CAPABILITIES } from '../../../src/lib/cli/workflow-check.mjs'
import { parseLocaleChoice, promptLocale, resolveLocale } from '../../../src/lib/cli/i18n.mjs'
import { generateSparkleKeys } from '../../../src/lib/macos/keys.mjs'
import { kitVersion } from '../../../src/lib/shared/kit.mjs'
// CLI 的控制台输出改道到 stderr（PR #16 同款）：结果通道（stdout）只留测试帧，
// runner 把 stderr 按 test:stderr 原样展示，结论不变。用例内部的捕获侦听在此之后
// 赋值、恢复时拿到的也是这份改道后的函数，链路不受影响。
console.log = (...args) => process.stderr.write(`${format(...args)}\n`)

import {
  assertPrivateKeyMode,
  initCommand,
  keysCheckCommand,
  keysGenerateCommand,
  renderWorkflow
} from '../../../src/lib/cli/tools.mjs'
import { validateSigningKeys } from '../../../src/lib/macos/keys.mjs'
import { commitAll, initRepo, tempDir } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const repository = `PZRvm/electron-release-kit`

const options = {
  repository,
  major: kitVersion.split('.')[0],
  branch: 'main',
  buildCommand: 'npm run build',
  workingDirectory: '.',
  headBranch: '',
  lang: 'zh-CN'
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

test('分支名按字符串写进 YAML：true / no / 123 这类名字不会被解析成布尔值或数字', () => {
  for (const branch of ['true', 'no', '123', '1.10', 'null', 'release-2.x']) {
    const parsed = yaml.load(renderWorkflow({ ...options, branch }))
    assert.deepEqual(parsed.on.pull_request.branches, [branch])
    assert.equal(typeof parsed.on.pull_request.branches[0], 'string')
    // 消费方自己写分支过滤时的写法（引号）保留 GitHub 的语义：只按字面匹配分支名。
    assert.match(
      renderWorkflow({ ...options, branch }),
      new RegExp(`branches: \\[${JSON.stringify(branch)}\\]`)
    )
  }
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
    // --print 的输出走 process.stdout.write 直写：捕获掉，不让它进结果通道。
    const writes = []
    const previousWrite = process.stdout.write
    process.stdout.write = (chunk) => writes.push(String(chunk))
    let printed
    try {
      printed = initCommand({ ...options, print: true })
    } finally {
      process.stdout.write = previousWrite
    }
    assert.equal(printed.written, false)
    assert.ok(writes.join('').includes('name: Release'), '--print 应当打印工作流内容')
  } finally {
    process.chdir(cwd)
  }
})

test('密钥生成：--stdout 打印两把钥匙，私钥不能写进项目目录', () => {
  const output = capture(() => keysGenerateCommand({ stdout: true, lang: 'zh-CN' }))
  assert.match(output, /公钥[^\n]+\n[A-Za-z0-9+/]{43}=/)
  assert.match(output, /私钥[^\n]+\n[A-Za-z0-9+/]{43}=/)
  assert.throws(() => keysGenerateCommand({ lang: 'zh-CN' }), /--out/)
  const cwd = process.cwd()
  const dir = tempDir('erk-keys-')
  process.chdir(dir)
  try {
    assert.throws(
      () => keysGenerateCommand({ out: 'inside/key.txt', lang: 'zh-CN' }),
      /不能放在项目目录内/
    )
    assert.throws(
      () => keysGenerateCommand({ out: join(dir, 'key.txt'), lang: 'zh-CN' }),
      /不能放在项目目录内/
    )
    const outside = join(tempDir('erk-keys-out-'), 'sparkle.key')
    const result = keysGenerateCommand({ out: outside, lang: 'zh-CN' })
    assert.match(readFileSync(result.file, 'utf8'), /^[A-Za-z0-9+/]{43}=\n$/)
    // 新文件只有本人可读写。
    if (process.platform !== 'win32') assert.equal(statSync(outside).mode & 0o777, 0o600)
  } finally {
    process.chdir(cwd)
  }
})

test('keys generate --out 不覆盖已有的私钥文件，符号链接也不写，--force 才换新的', () => {
  // 输出目录与当前目录分开：私钥不能写进当前目录所在的项目。
  const dir = tempDir('erk-keys-out-')
  const keys = generateSparkleKeys()
  const file = join(dir, 'sparkle.key')
  writeFileSync(file, `${keys.privateKey}\n`, { mode: 0o600 })

  // 目标文件已存在：拒绝，原文件不动。
  assert.throws(() => keysGenerateCommand({ out: file, lang: 'zh-CN' }), /已存在.*--force/)
  assert.throws(() => keysGenerateCommand({ out: file, lang: 'en' }), /already exists.*--force/)
  assert.equal(readFileSync(file, 'utf8'), `${keys.privateKey}\n`)

  // 目标是符号链接：不跟随写入，链接和它指向的文件都保持原样。
  const link = join(dir, 'link.key')
  symlinkSync(file, link)
  assert.throws(() => keysGenerateCommand({ out: link, lang: 'zh-CN' }), /符号链接|symbolic link/)
  assert.throws(
    () => keysGenerateCommand({ out: link, force: true, lang: 'zh-CN' }),
    /符号链接|symbolic link/
  )
  assert.equal(readFileSync(file, 'utf8'), `${keys.privateKey}\n`)
  assert.ok(lstatSync(link).isSymbolicLink())

  // 悬空的符号链接同样拒绝。
  const dangling = join(dir, 'dangling.key')
  symlinkSync(join(dir, 'nowhere.key'), dangling)
  assert.throws(
    () => keysGenerateCommand({ out: dangling, lang: 'zh-CN' }),
    /符号链接|symbolic link/
  )

  // --force 才替换；替换后内容确实换了，权限仍是 0600。
  const forced = keysGenerateCommand({ out: file, force: true, lang: 'zh-CN' })
  const replaced = readFileSync(file, 'utf8').trim()
  assert.match(replaced, /^[A-Za-z0-9+/]{43}=$/)
  assert.notEqual(replaced, keys.privateKey)
  // 返回的公钥与写进文件的私钥确实是同一对。
  assert.doesNotThrow(() =>
    validateSigningKeys({ publicKey: forced.publicKey, privateKey: replaced })
  )
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('私钥文件写出后权限必须是 0600：偏了就修正，修不了就报错', (t) => {
  if (process.platform === 'win32') return t.skip('Windows 没有 POSIX 权限位')
  const dir = tempDir('erk-keys-out-')
  const file = join(dir, 'sparkle.key')
  // 模拟会去掉属主写权限位的 umask：只靠创建时的 mode 参数，文件会以 0400 落盘。
  const previous = process.umask(0o200)
  try {
    keysGenerateCommand({ out: file, lang: 'zh-CN' })
    assert.equal(statSync(file).mode & 0o777, 0o600)
  } finally {
    process.umask(previous)
  }
  assert.doesNotThrow(() => assertPrivateKeyMode(0o100600))
  assert.throws(() => assertPrivateKeyMode(0o100644), /0600/)
  assert.throws(() => assertPrivateKeyMode(0o100400), /0600/)
})

test('keys generate --out 的项目边界按 git 根目录判断，而不是当前目录', (t) => {
  const cwd = process.cwd()
  const repo = tempDir('erk-keys-repo-')
  initRepo(repo)
  const sub = join(repo, 'packages', 'app')
  mkdirSync(sub, { recursive: true })
  process.chdir(sub)
  t.after(() => process.chdir(cwd))
  // 在子目录里运行：仓库根目录下的文件同样在项目内，不能写。
  assert.throws(
    () => keysGenerateCommand({ out: join(repo, 'sparkle.key'), lang: 'zh-CN' }),
    /项目目录内|inside the project/
  )
  // 仓库之外的路径照常可以写。
  const outside = join(tempDir('erk-keys-out-'), 'sparkle.key')
  assert.equal(typeof keysGenerateCommand({ out: outside, lang: 'zh-CN' }).publicKey, 'string')
})

test('resolveLocale 支持显式语言、ERK_LANG 与系统区域，拒绝未知语言', () => {
  assert.equal(resolveLocale('zh-CN', {}), 'zh-CN')
  assert.equal(resolveLocale('zh-TW', {}), 'zh-TW')
  assert.equal(resolveLocale('tw', {}), 'zh-TW')
  assert.equal(resolveLocale('zh_Hant_HK', {}), 'zh-TW')
  assert.equal(resolveLocale('en', {}), 'en')
  assert.equal(resolveLocale('en-US', {}), 'en')
  assert.equal(resolveLocale(undefined, { ERK_LANG: 'en' }), 'en')
  assert.equal(resolveLocale(undefined, { ERK_LANG: 'zh-TW', LANG: 'en_US.UTF-8' }), 'zh-TW')
  assert.equal(resolveLocale('zh-CN', { ERK_LANG: 'en' }), 'zh-CN')
  assert.equal(resolveLocale(undefined, { LANG: 'zh_TW.UTF-8' }), 'zh-TW')
  assert.equal(resolveLocale(undefined, { LC_ALL: 'en_GB.UTF-8' }), 'en')
  assert.equal(resolveLocale(undefined, { LANG: 'C.UTF-8' }), 'zh-CN')
  assert.throws(() => resolveLocale('fr', {}), /不支持的语言/)
  assert.throws(() => resolveLocale(undefined, { ERK_LANG: 'jp' }), /ERK_LANG/)
})

test('init 与 keys 命令兼容 简体中文 / 繁體中文 / English', () => {
  const cwd = process.cwd()
  for (const [lang, headerPat, donePat, existsPat, pubPat, matchedPat] of [
    [
      'zh-TW',
      /產生.*僅為呼叫入口/,
      /剩餘的手動步驟/,
      /已存在，未覆蓋/,
      /公鑰[^\n]+\n[A-Za-z0-9+/]{43}=/,
      /配對/
    ],
    [
      'en',
      /Generated by electron-release-kit/,
      /Remaining manual steps/,
      /already exists and was not overwritten/,
      /Public key[^\n]+\n[A-Za-z0-9+/]{43}=/,
      /valid and match/
    ]
  ]) {
    const wf = renderWorkflow({ ...options, lang })
    assert.ok(yaml.load(wf))
    assert.match(wf, headerPat)

    const dir = tempDir(`erk-init-${lang}-`)
    process.chdir(dir)
    try {
      let written
      const stdout = captureLog(() => {
        written = initCommand({ ...options, lang })
      })
      assert.equal(written.written, true)
      assert.equal(written.locale, lang)
      assert.match(stdout, donePat)
      assert.throws(() => initCommand({ ...options, lang }), existsPat)
    } finally {
      process.chdir(cwd)
    }

    const keysOut = capture(() => keysGenerateCommand({ stdout: true, lang }))
    assert.match(keysOut, pubPat)
    const keys = generateSparkleKeys()
    const prevPub = process.env.SPARKLE_PUBLIC_ED_KEY
    const prevPriv = process.env.SPARKLE_PRIVATE_KEY
    process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
    process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
    try {
      const checkOut = captureLog(() => keysCheckCommand({ lang }))
      assert.match(checkOut, matchedPat)
    } finally {
      if (prevPub === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
      else process.env.SPARKLE_PUBLIC_ED_KEY = prevPub
      if (prevPriv === undefined) delete process.env.SPARKLE_PRIVATE_KEY
      else process.env.SPARKLE_PRIVATE_KEY = prevPriv
    }
  }
})

test('parseLocaleChoice 与 promptLocale 支持序号选择、默认值、重试与 EOF 回退', async () => {
  assert.equal(parseLocaleChoice('1', 'zh-CN'), 'en')
  assert.equal(parseLocaleChoice('2', 'en'), 'zh-CN')
  assert.equal(parseLocaleChoice('3', 'en'), 'zh-TW')
  assert.equal(parseLocaleChoice('', 'zh-TW'), 'zh-TW')
  assert.equal(parseLocaleChoice('tw', 'en'), 'zh-TW')
  assert.equal(parseLocaleChoice('invalid', 'en'), null)

  const runPrompt = async (lines, env = { LANG: 'zh_CN.UTF-8' }) => {
    const input = new PassThrough()
    const output = new PassThrough()
    let text = ''
    output.on('data', (chunk) => {
      text += chunk.toString('utf8')
    })
    const promise = promptLocale({ input, output, env })
    for (const line of lines) input.write(`${line}\n`)
    input.end()
    const picked = await promise
    return { picked, text }
  }

  const first = await runPrompt(['1'])
  assert.equal(first.picked, 'en')
  assert.match(first.text, /1\) English \(en\)/)
  assert.match(first.text, /2\) 简体中文 \(zh-CN\)/)
  assert.match(first.text, /3\) 繁體中文 \(zh-TW\)/)

  const retried = await runPrompt(['9', '3'])
  assert.equal(retried.picked, 'zh-TW')
  assert.match(retried.text, /Please enter 1, 2, or 3/)

  const eof = await runPrompt([], { LANG: 'en_US.UTF-8' })
  assert.equal(eof.picked, 'en')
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

function captureLog(run) {
  const previous = console.log
  const lines = []
  console.log = (...args) => lines.push(args.join(' '))
  try {
    run()
  } finally {
    console.log = previous
  }
  return lines.join('\n')
}

test('仓库里的工作流都能解析，action 全部钉到提交', () => {
  const dir = join(process.cwd(), '.github', 'workflows')
  const sources = readdirSync(dir).filter((file) => file.endsWith('.yml'))
  assert.deepEqual(sources.sort(), [
    'pages.yml',
    'publish-npm.yml',
    'release.yml',
    'selftest-paths.yml',
    'selftest-signing.yml',
    'selftest.yml'
  ])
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
  // Sparkle 密钥只在声明了 macOS 目标时才需要：只发 Windows / Linux 的项目不必配置。
  assert.equal(inputs['sparkle-public-ed-key'].required, false)
  assert.equal(secrets.SPARKLE_PRIVATE_KEY.required, false)
  // 产物名前缀默认为空：消费方不传它时，产物名与不写这个输入时逐字一致。
  assert.equal(inputs['artifact-name-prefix'].default, '')
  assert.deepEqual(parsed.permissions, { contents: 'read' })
  assert.deepEqual(Object.keys(parsed.jobs), [
    'prepare',
    'build',
    'build-mac',
    'smoke',
    'collect',
    'publish'
  ])
  // 版本门禁拿不到私钥本身：它只通过“是否提供”的布尔值做存在性检查。
  const gateEnv = [parsed.jobs.prepare.env, ...parsed.jobs.prepare.steps.map((step) => step.env)]
    .filter(Boolean)
    .flatMap((env) => Object.values(env))
  assert.equal(gateEnv.includes('${{ secrets.SPARKLE_PRIVATE_KEY }}'), false)
  const gate = parsed.jobs.prepare.steps.find((step) => step.id === 'matrix')
  assert.match(gate.env.SPARKLE_PRIVATE_KEY_PROVIDED, /secrets\.SPARKLE_PRIVATE_KEY != ''/)
  // 可选目标各有默认 runner：公开仓库可以直接使用，不配置也能构建。
  assert.equal(inputs['windows-arm64-runner'].default, 'windows-11-arm')
  assert.equal(inputs['linux-x64-runner'].default, 'ubuntu-24.04')
  assert.equal(inputs['linux-arm64-runner'].default, 'ubuntu-24.04-arm')
  // 演练必须检出最新提交：事件里的 merge_commit_sha 在刚推送后往往还是上一次的合并结果，
  // 用它会让演练测到旧代码。正式发布不受影响，仍然检出合并提交。
  // 门禁自己、以及发布任务检出 kit 时用的是这个规则；构建、冒烟、汇总检出门禁给出的提交（见下一个用例）。
  const refs = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.uses === 'string' && node.uses.startsWith('actions/checkout@')) {
      refs.push(node.with.ref)
    }
    for (const value of Object.values(node)) walk(value)
  }
  walk(parsed.jobs)
  assert.equal(refs.length, 7)
  for (const ref of refs.filter((item) => item !== '${{ needs.prepare.outputs.ref }}')) {
    assert.match(ref, /inputs\.dry-run && .*github\.event\.pull_request\.head\.sha/)
  }
  assert.equal(refs.filter((item) => item === '${{ needs.prepare.outputs.ref }}').length, 4)
})

test('版本门禁读 Release 状态：令牌只交给这一步、任务只有读权限；补发时后面的任务检出标签所在的提交', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const { prepare, build, 'build-mac': buildMac, smoke, collect } = parsed.jobs
  // 令牌只交给读 Release 状态的那一步，门禁任务只有读权限：调用方给的是写权限也不升级。
  assert.deepEqual(prepare.permissions, { contents: 'read' })
  const withToken = prepare.steps.filter((step) => step.env?.GH_TOKEN)
  assert.deepEqual(
    withToken.map((step) => step.id),
    ['version']
  )
  assert.equal(withToken[0].env.GH_TOKEN, '${{ github.token }}')
  // 门禁给出补发的提交；没有时退回原来的检出规则。
  assert.equal(prepare.outputs.ref, '${{ steps.ref.outputs.ref }}')
  const ref = prepare.steps.find((step) => step.id === 'ref')
  assert.equal(ref.env.RESUME_REF, '${{ steps.version.outputs.ref }}')
  assert.match(ref.env.DEFAULT_REF, /inputs\.dry-run && .*github\.event\.pull_request\.head\.sha/)
  assert.equal(ref.run, 'echo "ref=${RESUME_REF:-${DEFAULT_REF}}" >> "$GITHUB_OUTPUT"')
  // 构建、冒烟、汇总检出的是同一个提交：补发时就是标签所在的提交。
  for (const job of [build, buildMac, smoke, collect]) {
    const checkout = job.steps.find((step) => String(step.uses).startsWith('actions/checkout@'))
    assert.equal(checkout.with.ref, '${{ needs.prepare.outputs.ref }}')
  }
})

test('私钥只出现在 macOS 收尾这一步；可选的代码签名证书只注入对应平台的打包步骤', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const { jobs } = parsed
  const { secrets } = parsed.on.workflow_call
  const stepsUsing = (secret) =>
    Object.entries(jobs).flatMap(([job, definition]) =>
      [definition.env, ...(definition.steps || []).map((step) => step.env)]
        .filter(Boolean)
        .filter((env) => Object.values(env).includes(`\${{ secrets.${secret} }}`))
        .map(() => job)
    )
  // 只有构建任务里的收尾这一步拿到私钥。打包步骤以前也拿着它：electron-builder、项目配置与钩子都能读到。
  assert.deepEqual(stepsUsing('SPARKLE_PRIVATE_KEY'), ['build', 'build-mac'])
  assert.strictEqual(jobs.build.steps, jobs['build-mac'].steps)
  const build = jobs.build.steps
  const package_ = build.filter((step) => step.name?.startsWith('Package for'))
  assert.equal(package_.length, 2)
  for (const step of package_) {
    assert.equal(JSON.stringify(step.env).includes('SPARKLE_PRIVATE_KEY'), false)
  }
  const finalize = build.find(
    (step) => step.name === 'Verify macOS packages and generate the appcast'
  )
  assert.equal(finalize.if, "runner.os == 'macOS'")
  assert.equal(finalize.env.SPARKLE_PRIVATE_KEY, '\${{ secrets.SPARKLE_PRIVATE_KEY }}')
  // 证书都是可选的，并且只交给对应平台。
  for (const name of [
    'macos-certificate',
    'macos-certificate-password',
    'windows-certificate',
    'windows-certificate-password'
  ]) {
    assert.equal(secrets[name].required, false)
  }
  const macStep = package_.find((step) => step.if == "runner.os == 'macOS'")
  const otherStep = package_.find((step) => step.if == "runner.os != 'macOS'")
  assert.deepEqual(macStep.env, {
    CSC_LINK: '\${{ secrets.macos-certificate }}',
    CSC_KEY_PASSWORD: '\${{ secrets.macos-certificate-password }}'
  })
  assert.deepEqual(otherStep.env, {
    WIN_CSC_LINK: '\${{ secrets.windows-certificate }}',
    WIN_CSC_KEY_PASSWORD: '\${{ secrets.windows-certificate-password }}'
  })
})

test('直接调用可复用工作流时，没合并的 PR 进不了正式发布；工作流声明它需要的 CLI 能力', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const guard = parsed.jobs.prepare.if
  // 演练模式跳过来源判断。
  assert.match(guard, /^inputs\.dry-run \|\|/)
  assert.match(guard, /github\.event\.pull_request\.merged == true/)
  assert.match(guard, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/)
  const check = parsed.jobs.build.steps.find(
    (step) => step.name === 'Check kit and workflow compatibility'
  )
  // 工作流用到的每一项 CLI 能力都登记在这份 CLI 里：名字写错的话，配套的 CLI 也会被当成太旧。
  const required = check.env.ERK_WORKFLOW_REQUIRES.split(',')
  assert.deepEqual(required, ['release-plan@1.4.0', 'resume-release@1.4.0'])
  for (const item of required) assert.ok(WORKFLOW_CAPABILITIES.has(item.split('@')[0]), item)
  // 其它任务都依赖版本门禁，门禁不放行时它们不会运行。
  for (const name of ['build', 'build-mac', 'collect']) {
    assert.ok(parsed.jobs[name].needs.includes('prepare'))
  }
  assert.ok(parsed.jobs.publish.needs.includes('prepare'))
})

// 工作流以确认行为准，不把“没有报错”当成“配套”：早于能力检查的 CLI 不报错，也不确认。
test(
  '校验 kit 的一步：CLI 没有打印能力确认行就失败，并说明是项目安装的版本太旧',
  () => {
    const step = yaml
      .load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
      .jobs.build.steps.find((step) => step.name === 'Check kit and workflow compatibility')
    const run = (cli) => {
      const project = tempDir('erk-workflow-check-')
      const kit = join(project, 'node_modules', 'electron-release-kit')
      mkdirSync(kit, { recursive: true })
      writeFileSync(join(kit, 'cli.mjs'), cli)
      return spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
        cwd: project,
        env: {
          PATH: process.env.PATH,
          ERK_WORKFLOW_MAJOR: '1',
          ERK_WORKFLOW_REQUIRES: 'release-plan@1.4.0'
        },
        encoding: 'utf8'
      })
    }
    // 现在的 CLI：报匹配，并确认工作流声明的能力。
    const current = run(
      "console.log('[erk] 工作流 v1 与 electron-release-kit 1.4.0 匹配')\nconsole.log('erk-workflow-capabilities: ok')\n"
    )
    assert.equal(current.status, 0, current.stderr)
    // 能力检查出现之前的 CLI：不认识 ERK_WORKFLOW_REQUIRES，照样报匹配并成功退出。
    const old = run("console.log('[erk] 工作流 v1 与 electron-release-kit 1.3.0 匹配')\n")
    assert.notEqual(old.status, 0)
    assert.match(
      `${old.stdout}${old.stderr}`,
      /没有确认这份工作流需要的能力（release-plan@1\.4\.0）.*请先升级项目依赖里的 electron-release-kit/
    )
    // CLI 自己报错（大版本不一致、不认识某个能力）：原样显示它的报错。
    const failed = run(
      "console.error('[erk] 工作流来自 electron-release-kit v2.x'); process.exit(1)\n"
    )
    assert.notEqual(failed.status, 0)
    assert.match(`${failed.stdout}${failed.stderr}`, /工作流来自 electron-release-kit v2\.x/)
  },
  { skip: process.platform === 'win32' }
)

test('带写权限的发布任务不检出消费方的仓库、不运行项目代码；命令里的路径经环境变量传入', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const { publish, collect } = parsed.jobs
  // 发布任务只检出 kit 自己（与工作流同一个提交），只安装 kit 的生产依赖。
  const checkout = publish.steps.find((step) => String(step.uses).startsWith('actions/checkout@'))
  assert.equal(checkout.with.repository, '\${{ job.workflow_repository }}')
  assert.equal(
    checkout.with.ref,
    '\${{ inputs.dry-run && github.event.pull_request.head.repo.full_name == job.workflow_repository && github.event.pull_request.head.sha || job.workflow_sha }}'
  )
  assert.ok(
    publish.steps.some(
      (step) => step.run === 'npm ci --prefix .release-kit-src --omit=dev --no-audit --no-fund'
    )
  )
  assert.equal(JSON.stringify(publish).includes('inputs.install-command'), false)
  assert.equal(JSON.stringify(publish).includes('inputs.build-command'), false)
  // 令牌只交给发布这一步。
  const tokenSteps = publish.steps.filter((step) => JSON.stringify(step).includes('github.token'))
  assert.deepEqual(
    tokenSteps.map((step) => step.name),
    ['Publish']
  )
  assert.match(
    tokenSteps[0].run,
    /publish "\$ERK_OUTPUT_DIRECTORY\/release-assets" --plan "\$ERK_OUTPUT_DIRECTORY\/release-plan\.json"/
  )
  // 汇总任务给 collect 和旧版 checksums 提供读取历史版本所需的令牌。
  assert.equal(collect.permissions, undefined)
  const collectToken = collect.steps.filter((step) => JSON.stringify(step).includes('github.token'))
  assert.deepEqual(
    collectToken.map((step) => step.name),
    ['Verify release assets', 'Generate checksums without publishing']
  )
  // 任何 shell 命令都不直接拼接目录类输入（引号、命令替换会被 shell 执行）。
  for (const [name, job] of Object.entries(parsed.jobs)) {
    for (const step of job.steps || []) {
      if (typeof step.run !== 'string') continue
      for (const input of ['output-directory', 'working-directory']) {
        assert.equal(step.run.includes(`\${{ inputs.${input} }}`), false, `${name}: ${step.name}`)
      }
    }
  }
  assert.equal(collect.env.ERK_OUTPUT_DIRECTORY, '\${{ inputs.output-directory }}')
  assert.equal(publish.env.ERK_OUTPUT_DIRECTORY, '\${{ inputs.output-directory }}')
  assert.match(
    collect.steps.find((step) => step.name === 'Verify release assets').run,
    /collect "\$ERK_OUTPUT_DIRECTORY\/update-artifacts" "\$ERK_OUTPUT_DIRECTORY\/release-assets" --plan "\$ERK_OUTPUT_DIRECTORY\/release-plan\.json"/
  )
  // 正式发布在整个仓库内串行。
  assert.equal(publish.concurrency.group, 'release-publish')
  assert.equal(publish.concurrency['cancel-in-progress'], false)
})

test('可复用工作流的阶段依赖：冒烟只等构建，汇总与冒烟并行，正式发布等两者都通过', () => {
  const { jobs } = yaml.load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
  const needs = (name) => jobs[name].needs.map((job) => String(job))
  // 只有写权限的任务是发布；安装依赖、运行项目代码的汇总任务只要读权限。
  assert.deepEqual(
    Object.entries(jobs)
      .filter(([, job]) => job.permissions?.contents === 'write')
      .map(([name]) => name),
    ['publish']
  )
  // 汇总任务没有自己的 permissions：继承工作流级的只读权限。
  assert.equal(jobs.collect.permissions, undefined)
  assert.equal(jobs.smoke.permissions?.contents, undefined)
  // Windows/Linux 冒烟只等对应的构建组，汇总则要求所有声明的构建组成功。
  assert.deepEqual(
    needs('smoke').filter((job) => job !== 'prepare'),
    ['build']
  )
  assert.deepEqual(
    needs('collect').filter((job) => job !== 'prepare'),
    ['build', 'build-mac']
  )
  assert.match(
    jobs.collect.if,
    /needs\.prepare\.outputs\.non-mac == 'none' \|\| needs\.build\.result == 'success'/
  )
  assert.match(
    jobs.collect.if,
    /needs\.prepare\.outputs\.mac == 'none' \|\| needs\.build-mac\.result == 'success'/
  )
  // 冒烟是可选的：没有给命令、或没有 Windows / Linux 目标时整组跳过。
  assert.match(jobs.smoke.if, /inputs\.smoke-command != ''/)
  assert.match(jobs.smoke.if, /needs\.prepare\.outputs\.smoke != 'none'/)
  assert.equal(jobs.smoke.strategy['fail-fast'], false)
  // 冒烟命令通过环境变量拿到安装包路径和期望的进程架构，输入不直接拼进 shell 之外的求值位置。
  const smokeStep = jobs.smoke.steps.find((step) => step.name === 'Smoke test the installer')
  assert.equal(smokeStep.run, '${{ inputs.smoke-command }}')
  assert.equal(smokeStep.env.ERK_INSTALLER_PATH, '${{ steps.installer.outputs.path }}')
  assert.equal(smokeStep.env.ERK_EXPECT_ARCH, '${{ matrix.arch }}')
  // 发布只发生在非演练模式，且冒烟不能失败；冒烟被跳过时照常发布。
  assert.deepEqual(needs('publish'), ['prepare', 'collect', 'smoke'])
  assert.match(jobs.publish.if, /!inputs\.dry-run/)
  assert.match(jobs.publish.if, /needs\.collect\.result == 'success'/)
  assert.match(
    jobs.publish.if,
    /inputs\.smoke-command == '' \|\| needs\.prepare\.outputs\.smoke == 'none' \|\| needs\.smoke\.result == 'success'/
  )
  // 演练不创建任何东西：发布任务不会运行，汇总任务只生成校验和。
  const checksums = jobs.collect.steps.find((step) => step.name?.startsWith('Generate checksums'))
  assert.equal(checksums.if, '${{ inputs.dry-run }}')
  assert.equal(checksums.env.ERK_WORKFLOW_REQUIRES, 'plan-only-checksums@1.6.1')
  assert.match(checksums.run, /checksums "\$assets" --plan "\$plan"/)
  assert.match(
    checksums.run,
    /checksums "\$assets" "\$ERK_OUTPUT_DIRECTORY\/update-artifacts" --plan/
  )
  // 并发组：正式发布按 PR 号串行；演练按运行号分组，同一个 PR 上的多个演练才不会互相排队。
  const group = yaml.load(
    readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8')
  ).concurrency
  assert.match(
    group.group,
    /inputs\.dry-run && format\('release-dry-run-\{0\}-\{1\}', github\.run_id, inputs\.artifact-name-prefix\)/
  )
  assert.match(
    group.group,
    /format\('release-pr-\{0\}', github\.event\.pull_request\.number \|\| github\.run_id\)/
  )
  assert.equal(group['cancel-in-progress'], false)
  // 汇总任务把校验过的附件和发布计划一起交给发布任务；发布任务原样下载。
  const uploads = jobs.collect.steps.filter((step) =>
    String(step.uses).startsWith('actions/upload-artifact@')
  )
  assert.equal(uploads.length, 1)
  // 产物名带可选前缀：默认为空时与以前的裸名字逐字一致。
  assert.equal(uploads[0].with.name, '${{ inputs.artifact-name-prefix }}release-assets')
  assert.match(uploads[0].with.path, /release-assets\n.*release-plan\.json/)
  const downloads = jobs.publish.steps.filter((step) =>
    String(step.uses).startsWith('actions/download-artifact@')
  )
  assert.equal(downloads[0].with.name, '${{ inputs.artifact-name-prefix }}release-assets')
})

test('冒烟任务定位安装包的脚本：目录名经环境变量传入，找到的是真实存在的绝对路径', () => {
  const step = yaml
    .load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
    .jobs.smoke.steps.find((step) => step.id === 'installer')
  // 脚本里不出现工作流输入：目录名与扩展名都经环境变量传入，输入里有引号或命令替换也不会被 shell 执行。
  assert.doesNotMatch(step.run, /\$\{\{/)
  // 模拟一个 monorepo：工作区根目录与应用目录（working-directory）不是同一个目录。
  const workspace = tempDir('erk-smoke-path-')
  const folder = join(workspace, 'apps', 'desktop', 'dist', 'smoke', 'installer-linux-x64')
  mkdirSync(folder, { recursive: true })
  const installer = join(folder, 'demo-app-1.2.3-linux-x86_64.AppImage')
  writeFileSync(installer, 'x')
  // 同目录里还有清单与发布说明，不能被当成安装包。
  writeFileSync(join(folder, 'latest-linux.yml'), 'x')
  writeFileSync(join(folder, 'release-notes-v1.2.3.md'), 'x')
  const output = join(workspace, 'output')
  const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
    cwd: join(workspace, 'apps', 'desktop'),
    env: {
      PATH: process.env.PATH,
      GITHUB_WORKSPACE: workspace,
      GITHUB_OUTPUT: output,
      ERK_SMOKE_DIR: 'apps/desktop/dist/smoke/installer-linux-x64',
      ERK_SMOKE_EXT: 'AppImage'
    },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  // 第一次 CI 就是这里错了：拼出来的路径漏了应用目录，冒烟脚本找不到安装包。
  assert.equal(readFileSync(output, 'utf8'), `path=${installer}\n`)
  // 目录名里带着引号与命令替换时也只是路径，不会被 shell 执行；目录真实存在、里面有安装包时照常定位。
  mkdirSync(join(workspace, 'apps/"; touch pwned; echo "'), { recursive: true })
  const hostileInstaller = join(workspace, 'apps/"; touch pwned; echo "', 'demo-app-1.2.3.AppImage')
  writeFileSync(hostileInstaller, 'x')
  const hostileOutput = join(workspace, 'output2')
  const hostile = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
    cwd: workspace,
    env: {
      PATH: process.env.PATH,
      GITHUB_WORKSPACE: workspace,
      GITHUB_OUTPUT: hostileOutput,
      ERK_SMOKE_DIR: 'apps/"; touch pwned; echo "',
      ERK_SMOKE_EXT: 'AppImage'
    },
    encoding: 'utf8'
  })
  assert.equal(hostile.status, 0, hostile.stderr)
  assert.equal(readFileSync(hostileOutput, 'utf8'), `path=${hostileInstaller}\n`)
  assert.equal(existsSync(join(workspace, 'pwned')), false)
  // glob 未命中时立刻报错：不写出 path，冒烟命令不会拿到一条字面模式拼成的路径。
  const missingOutput = join(workspace, 'output3')
  const missing = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
    cwd: workspace,
    env: {
      PATH: process.env.PATH,
      GITHUB_WORKSPACE: workspace,
      GITHUB_OUTPUT: missingOutput,
      ERK_SMOKE_DIR: 'apps/desktop/dist/smoke/installer-linux-x64',
      ERK_SMOKE_EXT: 'deb'
    },
    encoding: 'utf8'
  })
  assert.notEqual(missing.status, 0, missing.stderr)
  assert.match(`${missing.stdout}${missing.stderr}`, /::error::.*没有找到/)
  assert.equal(existsSync(missingOutput), false)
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
  // 演练只等一次性密钥，与单元测试、原生桥冒烟并行；安装包冒烟由可复用工作流完成。
  assert.deepEqual(parsed.jobs.release.needs, ['keys'])
  assert.equal(parsed.jobs.release.with['smoke-command'], 'node scripts/smoke.mjs')
  assert.equal('smoke' in parsed.jobs, false)
  // 重跑会换密钥，两份演练各自的产物都要先删掉，否则同名产物上传会冲突。
  assert.match(
    parsed.jobs.keys.steps.find((step) => step.id !== 'keys' && step.run?.includes('gh api')).run,
    /startswith\("installer-"\) or startswith\("win-only-installer-"\)/
  )
  assert.match(
    parsed.jobs.keys.steps.find((step) => step.id !== 'keys' && step.run?.includes('gh api')).run,
    /"release-assets" or \.name == "win-only-release-assets"/
  )
  // 生成的发布配置要按 electron-builder 自己的 schema 校验：这个任务真的装了 app-builder-lib 并运行该测试。
  const schema = parsed.jobs.schema
  assert.match(
    schema.steps.find((step) => String(step.run).startsWith('npm ci --prefix examples/plain')).run,
    /--ignore-scripts/
  )
  assert.equal(schema.steps.at(-1).run, 'node --test test/suites/build/builder-schema.test.mjs')
})

// 构建矩阵的脚本写在工作流里，这里取出来单独执行，验证“声明了目标就必须有 runner”和密钥检查。
const matrixScript = () =>
  yaml
    .load(readFileSync(join('.github', 'workflows', 'release.yml'), 'utf8'))
    .jobs.prepare.steps.find((step) => step.id === 'matrix')
    .run.match(/node <<'NODE'.*\n([\s\S]*?)\n\s*NODE/)[1]

/** 脚本用 GITHUB_OUTPUT 的多行格式输出；这里取出名为 name 的那一项。 */
const outputOf = (result, name) => result.stdout.match(new RegExp(`^${name}=(.*)$`, 'm'))[1]

test('工作流矩阵穷举：每个目标子集恰好分配给应运行的任务', () => {
  const script = new Script(matrixScript())
  const targets = ['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'linux-x64', 'linux-arm64']
  for (let mask = 0; mask < 2 ** targets.length; mask++) {
    const selected = targets.filter((id, index) => mask & (1 << index))
    const env = {
      SPARKLE_PRIVATE_KEY_PROVIDED: 'true',
      SPARKLE_PUBLIC_ED_KEY: 'A'.repeat(43) + '='
    }
    for (const id of targets) {
      const key = id.replaceAll('-', '_').toUpperCase()
      env[`BUILD_${key}`] = String(selected.includes(id))
      env[`RUNNER_${key}`] = `runner-${id}`
    }
    const outputs = []
    const run = () =>
      script.runInNewContext({ process: { env }, console: { log: (line) => outputs.push(line) } })
    if (!selected.length) {
      assert.throws(run, /没有可构建的发布目标/)
      continue
    }
    run()
    const installed = selected.map((id) => {
      const [platform, arch] = id.split('-')
      return { platform, arch, os: `runner-${id}` }
    })
    const mac = installed.filter(({ platform }) => platform === 'mac')
    const nonMac = installed.filter(({ platform }) => platform !== 'mac')
    const encode = (targets) => (targets.length ? JSON.stringify({ include: targets }) : 'none')
    assert.deepEqual(outputs, [
      `mac=${encode(mac)}`,
      `non-mac=${encode(nonMac)}`,
      `smoke=${encode(nonMac.map((target) => ({ ...target, ext: target.platform === 'win' ? 'exe' : 'AppImage' })))}`
    ])
  }
})

function matrix(builds, { runners = {}, keys = {} } = {}) {
  const script = matrixScript()
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(BUILD|RUNNER)_|^SPARKLE_/.test(key))
  )
  for (const [id, enabled] of Object.entries(builds)) {
    env[`BUILD_${id.replaceAll('-', '_').toUpperCase()}`] = String(enabled)
  }
  // 私钥只以“是否提供”的形式进入脚本，与工作流里的写法一致。
  if ('private' in keys) env.SPARKLE_PRIVATE_KEY_PROVIDED = String(keys.private)
  if ('public' in keys) env.SPARKLE_PUBLIC_ED_KEY = keys.public
  return spawnSync(process.execPath, ['-e', script], {
    env: { ...env, ...runners },
    encoding: 'utf8'
  })
}

test('构建矩阵：声明的目标必须有 runner，否则在版本门禁就报错', () => {
  const runners = {
    RUNNER_MAC_ARM64: 'macos-15',
    RUNNER_MAC_X64: 'macos-15-intel',
    RUNNER_WIN_X64: 'windows-2025'
  }
  const keys = { public: 'ZBe+bqOe6N6fyjKwVSFWusy+FzeTuSzk6Szhxf0SL24=', private: true }
  const built = matrix({ 'mac-arm64': true, 'mac-x64': false, 'win-x64': true }, { runners, keys })
  assert.equal(built.status, 0, built.stderr)
  assert.deepEqual(JSON.parse(outputOf(built, 'mac')), {
    include: [{ platform: 'mac', arch: 'arm64', os: 'macos-15' }]
  })
  assert.deepEqual(JSON.parse(outputOf(built, 'non-mac')), {
    include: [{ platform: 'win', arch: 'x64', os: 'windows-2025' }]
  })
  // 声明了 win-arm64 却没给 runner：现在就报错，而不是跳过它、等其余目标跑完再在汇总时失败。
  const blank = matrix({ 'mac-arm64': true, 'win-x64': true, 'win-arm64': true }, { runners, keys })
  assert.notEqual(blank.status, 0)
  assert.match(blank.stderr, /targets 声明了 win-arm64/)
})

test('构建矩阵：声明了 macOS 目标而没有 Sparkle 密钥时，版本门禁给出明确的报错', () => {
  const runners = {
    RUNNER_MAC_ARM64: 'macos-15',
    RUNNER_MAC_X64: 'macos-15-intel',
    RUNNER_WIN_X64: 'windows-2025',
    RUNNER_WIN_ARM64: 'windows-11-arm',
    RUNNER_LINUX_X64: 'ubuntu-24.04'
  }
  const key = { public: 'ZBe+bqOe6N6fyjKwVSFWusy+FzeTuSzk6Szhxf0SL24=', private: true }
  const mac = { 'mac-arm64': true, 'win-x64': true }
  // 两把都没给：一次说清缺什么、怎么补。
  const none = matrix(mac, { runners, keys: { public: '', private: false } })
  assert.notEqual(none.status, 0)
  assert.match(none.stderr, /targets 声明了 mac-arm64/)
  assert.match(none.stderr, /sparkle-public-ed-key/)
  assert.match(none.stderr, /SPARKLE_PRIVATE_KEY/)
  assert.match(none.stderr, /去掉 macOS 目标/)
  // 只缺私钥：只报私钥。
  const noPrivate = matrix(mac, { runners, keys: { public: key.public, private: false } })
  assert.notEqual(noPrivate.status, 0)
  assert.match(noPrivate.stderr, /缺少 SPARKLE_PRIVATE_KEY/)
  assert.doesNotMatch(noPrivate.stderr, /缺少 sparkle-public-ed-key/)
  // 只缺公钥：只报公钥。
  const noPublic = matrix(mac, { runners, keys: { public: '', private: true } })
  assert.notEqual(noPublic.status, 0)
  assert.match(noPublic.stderr, /缺少 sparkle-public-ed-key/)
  assert.doesNotMatch(noPublic.stderr, /缺少 SPARKLE_PRIVATE_KEY/)
  // 公钥格式不对：同样在门禁拦下，不等到 macOS 构建机跑完打包才发现。
  const malformed = matrix(mac, { runners, keys: { public: 'not-a-key', private: true } })
  assert.notEqual(malformed.status, 0)
  assert.match(malformed.stderr, /sparkle-public-ed-key.*32 字节/)
  // 两个都给全：通过。
  const ok = matrix(mac, { runners, keys: key })
  assert.equal(ok.status, 0, ok.stderr)
})

test('构建矩阵：只发 Windows / Linux 时不需要任何 Sparkle 密钥', () => {
  const runners = {
    RUNNER_WIN_X64: 'windows-2025',
    RUNNER_WIN_ARM64: 'windows-11-arm',
    RUNNER_LINUX_X64: 'ubuntu-24.04'
  }
  const windows = matrix(
    { 'win-x64': true, 'win-arm64': true },
    { runners, keys: { public: '', private: false } }
  )
  assert.equal(windows.status, 0, windows.stderr)
  assert.equal(outputOf(windows, 'mac'), 'none')
  assert.deepEqual(JSON.parse(outputOf(windows, 'non-mac')), {
    include: [
      { platform: 'win', arch: 'x64', os: 'windows-2025' },
      { platform: 'win', arch: 'arm64', os: 'windows-11-arm' }
    ]
  })
  const linux = matrix({ 'linux-x64': true }, { runners, keys: { public: '', private: false } })
  assert.equal(linux.status, 0, linux.stderr)
})

test('单平台演练：只发 Windows 的调用不传 Sparkle 密钥，走的是正式的可复用工作流', () => {
  const parsed = yaml.load(readFileSync(join('.github', 'workflows', 'selftest.yml'), 'utf8'))
  const call = parsed.jobs['release-win-only']
  assert.equal(call.uses, './.github/workflows/release.yml')
  assert.equal(call.with['dry-run'], true)
  assert.equal(call.with['working-directory'], 'examples/plain')
  // 与全量演练共用一次运行，产物名必须带前缀区分，否则 upload-artifact 会因重名直接失败。
  assert.equal(call.with['artifact-name-prefix'], 'win-only-')
  assert.deepEqual(call.needs, parsed.jobs.release.needs)
  // 不传公钥输入，也不传任何机密。
  assert.equal(call.with['sparkle-public-ed-key'], undefined)
  assert.equal(call.secrets, undefined)
  // 演练用的另一份配置只声明 Windows 目标，放在示例应用目录里。
  const config = JSON.parse(
    readFileSync(join('examples', 'plain', call.with['kit-config']), 'utf8')
  )
  assert.deepEqual(config.targets, ['win-x64', 'win-arm64'])
  // 两个 Windows 安装包各做一次启动冒烟。
  assert.equal(call.with['smoke-command'], 'node scripts/smoke.mjs')
})
