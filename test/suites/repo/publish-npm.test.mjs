// 发布到 npm 的工作流：把“npm 上是否已有这个版本”和“主版本标签是否指向这次提交”分开判断，
// 否则 npm publish 成功后标签没移动的那次运行，重跑时无法把标签补上。
// 做法是把工作流里的脚本取出来，在带假 npm / gh 的临时仓库里执行。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import fc from 'fast-check'
import { commitAll, gitIn, initRepo, json, tempDir } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const workflow = yaml.load(readFileSync(join('.github', 'workflows', 'publish-npm.yml'), 'utf8'))
const steps = workflow.jobs.publish.steps
const stateScript = steps.find((step) => step.id === 'state').run
const tagStep = steps.find((step) => step.name === '把主版本标签指向新版本')
const publishStep = steps.find((step) => step.run === 'npm publish')

// 工作流里的表达式在真实的运行器上才会被替换；这里按事件内容手工代入。
const render = (script, values) =>
  script.replace(/\$\{\{\s*([\w.]+)\s*\}\}/g, (match, path) => {
    if (!(path in values)) throw new Error(`测试没有覆盖表达式 ${match}`)
    return values[path]
  })

/** 带假 npm / gh 的临时仓库：v1 指向 1.2.0，HEAD 是 1.3.0 并带标签 v1.3.0。 */
function fixture() {
  const dir = tempDir('erk-npm-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'electron-release-kit', version: '1.2.0' })
  const old = commitAll(dir, '1.2.0')
  gitIn(dir, 'tag', 'v1', old)
  json(join(dir, 'package.json'), { name: 'electron-release-kit', version: '1.3.0' })
  const head = commitAll(dir, '1.3.0')
  gitIn(dir, 'tag', 'v1.3.0', head)
  mkdirSync(join(dir, 'src', 'lib', 'shared'), { recursive: true })
  copyFileSync(
    new URL('../../../src/lib/shared/versions.mjs', import.meta.url),
    join(dir, 'src', 'lib', 'shared', 'versions.mjs')
  )

  const bin = join(dir, 'bin')
  mkdirSync(bin)
  // 假 npm：只实现 npm view <spec> version，结果由 NPM_VIEW 决定。
  const npm = join(bin, 'npm')
  writeFileSync(
    npm,
    [
      '#!/bin/bash',
      'if [ "$1" != view ]; then echo "unexpected npm call: $*" >&2; exit 2; fi',
      'case "$NPM_VIEW" in',
      '  exists) echo "1.3.0"; exit 0 ;;',
      '  missing) echo "npm error code E404" >&2; echo "npm error 404 Not Found - GET https://registry.npmjs.org/electron-release-kit" >&2; exit 1 ;;',
      '  *) echo "npm error code EAI_AGAIN" >&2; echo "npm error request to https://registry.npmjs.org/ failed" >&2; exit 1 ;;',
      'esac'
    ].join('\n')
  )
  // 假 gh：把每次调用的参数记进 GH_LOG，并按参数真的移动或创建本地标签；
  // PATCH 一个不存在的引用时像真实 API 一样失败。
  const gh = join(bin, 'gh')
  writeFileSync(
    gh,
    [
      '#!/bin/bash',
      'printf "%s\\n" "$*" >> "$GH_LOG"',
      'method="$3" sha="" ref=""',
      'for arg in "$@"; do',
      '  case "$arg" in sha=*) sha="${arg#sha=}";; ref=*) ref="${arg#ref=}";; esac',
      'done',
      'if [ "$method" = PATCH ]; then',
      // PATCH 的目标是 API 路径 repos/<owner>/<repo>/git/refs/tags/<name>。
      '  gitref="${4#*/git/}"',
      '  git rev-parse -q --verify "$gitref" >/dev/null 2>&1 || exit 1',
      '  git update-ref "$gitref" "$sha"',
      'elif [ "$method" = POST ]; then',
      '  git update-ref "$ref" "$sha"',
      'fi',
      'exit 0'
    ].join('\n')
  )
  for (const file of [npm, gh]) chmodSync(file, 0o755)

  const env = (extra = {}) => ({
    PATH: `${bin}:${process.env.PATH}`,
    GITHUB_OUTPUT: join(dir, 'output'),
    TAG: 'v1.3.0',
    GITHUB_REPOSITORY: 'PZRvm/electron-release-kit',
    GITHUB_SHA: head,
    GH_LOG: join(dir, 'gh.log'),
    NPM_VIEW: 'missing',
    // 固定用 UTF-8 区域：macOS 自带的 bash 3.2 在这个区域下会把“$变量中文”里的中文当成变量名的一部分，
    // 脚本里的变量名必须写全花括号才能通过。
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    ...extra
  })
  const run = (script, extra = {}) =>
    spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: dir,
      env: env(extra),
      encoding: 'utf8'
    })
  const ghCalls = () => {
    const file = join(dir, 'gh.log')
    if (!existsSync(file)) return []
    const text = readFileSync(file, 'utf8').trim()
    return text ? text.split('\n') : []
  }
  return { dir, head, old, run, ghCalls }
}

test('判断 npm 上是否已有该版本时，区分“还没有”和“查询失败”', () => {
  const script = render(stateScript, {})
  const existing = fixture()
  const found = existing.run(script, { NPM_VIEW: 'exists' })
  assert.equal(found.status, 0, found.stderr)
  assert.match(readFileSync(join(existing.dir, 'output'), 'utf8'), /published=true/)

  const fresh = fixture()
  const missing = fresh.run(script, { NPM_VIEW: 'missing' })
  assert.equal(missing.status, 0, missing.stderr)
  assert.match(readFileSync(join(fresh.dir, 'output'), 'utf8'), /published=false/)

  // registry 访问失败不能当成“未发布”，否则会对已公开的版本再执行一次 npm publish。
  const down = fixture()
  const failed = down.run(script, { NPM_VIEW: 'down' })
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /查询 npm.*失败/)
  assert.equal(existsSync(join(down.dir, 'output')), false)
})

test('标签与 package.json 的版本不一致时拒绝', () => {
  const { run } = fixture()
  const result = run(render(stateScript, {}), { TAG: 'v1.4.0' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /标签 v1\.4\.0 与 package\.json 的版本 1\.3\.0 不一致/)
})

test('移动主版本标签的步骤不以“npm 上是否已有该版本”为条件', () => {
  // 只发布 npm 包这一步取决于版本是否已存在。
  assert.equal(publishStep.if, "steps.state.outputs.published != 'true'")
  // 移动标签是补齐入口，重跑时必须照常执行。
  assert.equal(tagStep.if, undefined)
  assert.doesNotMatch(tagStep.run, /published/)
  // 对账要读到已有的主版本标签，检出必须带完整历史。
  const checkout = steps.find((step) => String(step.uses).startsWith('actions/checkout@'))
  assert.equal(checkout.with['fetch-depth'], 0)
})

test('主版本标签落后于本次提交时移过来；已经指向更高版本时保持不变', () => {
  // github.token 等机密由 GitHub 注入环境；这里只需要脚本本身。
  const script = render(tagStep.run, { 'github.token': 'token' })
  // v1 指向 1.2.0：移到 1.3.0。
  const behind = fixture()
  const moved = behind.run(script)
  assert.equal(moved.status, 0, moved.stderr)
  assert.match(moved.stdout, /v1 已指向/)
  assert.equal(gitIn(behind.dir, 'rev-parse', 'refs/tags/v1'), behind.head)

  // v1 已指向 1.4.0：这是晚完成的 1.3.0，不能把入口拉回去。
  const ahead = fixture()
  json(join(ahead.dir, 'package.json'), { name: 'electron-release-kit', version: '1.4.0' })
  const newer = commitAll(ahead.dir, '1.4.0')
  gitIn(ahead.dir, 'tag', '-f', 'v1', newer)
  const kept = ahead.run(script)
  assert.equal(kept.status, 0, kept.stderr)
  assert.match(kept.stdout, /v1 已指向 1\.4\.0，不低于 1\.3\.0，保持不变/)
  assert.equal(gitIn(ahead.dir, 'rev-parse', 'refs/tags/v1'), newer)
  assert.deepEqual(ahead.ghCalls(), [])

  // 主版本标签还不存在（大版本首次发布）：创建它。
  const first = fixture()
  gitIn(first.dir, 'tag', '-d', 'v1')
  const created = first.run(script)
  assert.equal(created.status, 0, created.stderr)
  assert.match(created.stdout, /v1 此前不存在/)
  assert.equal(first.ghCalls().length, 2)
  assert.match(first.ghCalls()[0], /PATCH repos\/PZRvm\/electron-release-kit\/git\/refs\/tags\/v1/)
  assert.match(first.ghCalls()[1], /POST repos\/PZRvm\/electron-release-kit\/git\/refs/)
})

test('同一时间只发布一个版本，避免并发的标签发布互相覆盖主版本标签', () => {
  assert.ok(workflow.jobs.publish.concurrency?.group)
  assert.equal(workflow.jobs.publish.concurrency['cancel-in-progress'], false)
})

test('属性：npm 主版本标签的顺序与精确整数版本一致', () => {
  const base = 2n ** 53n
  const patch = fc.bigInt({ min: base, max: base + 100n })
  fc.assert(
    fc.property(patch, patch, (current, incoming) => {
      const { dir, run } = fixture()
      const version = (part) => `1.0.${part}`
      json(join(dir, 'package.json'), { version: version(current) })
      const existing = commitAll(dir, 'existing')
      gitIn(dir, 'tag', '-f', 'v1', existing)
      json(join(dir, 'package.json'), { version: version(incoming), description: 'candidate' })
      const candidate = commitAll(dir, 'candidate')
      const result = run(tagStep.run, { TAG: `v${version(incoming)}`, GITHUB_SHA: candidate })
      assert.equal(result.status, 0, result.stderr)
      assert.equal(
        gitIn(dir, 'rev-parse', 'refs/tags/v1'),
        incoming < current ? existing : candidate
      )
    }),
    {
      numRuns: 12,
      examples: [
        [base + 1n, base],
        [base, base + 1n]
      ]
    }
  )
})
