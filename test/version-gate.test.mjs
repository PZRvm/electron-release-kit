import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, readFileSync, rmSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { defaultConfig } from '../src/lib/config/config.mjs'
import { versionCommand } from '../src/lib/release/flow-release.mjs'
import { kitRoot } from '../src/lib/sparkle/sparkle-sdk.mjs'
import * as versionGate from '../src/lib/release/version-gate.mjs'
import { checkVersion } from '../src/lib/release/version-gate.mjs'
import { commitAll, gitIn, initRepo, json, tempDir, write } from './helpers.mjs'

function project(version = '1.0.0') {
  const dir = tempDir('erk-gate-')
  initRepo(dir)
  write(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'demo-app', version, main: 'index.js' }, null, 2)}\n`
  )
  write(join(dir, 'index.js'), '')
  write(join(dir, 'src', 'main.js'), 'app\n')
  write(join(dir, 'changelogs', `release-notes-v${version}.md`), '## 改进\n- 首个版本')
  commitAll(dir, `app ${version}`)
  return dir
}

test('没有标签时需要发布', () => {
  const result = checkVersion({ config: defaultConfig(), cwd: project() })
  assert.equal(result.publish, true)
  assert.equal(result.version, '1.0.0')
  assert.equal(result.baseName, 'demo-app')
  assert.deepEqual(result.targets, ['mac-arm64', 'mac-x64', 'win-x64'])
})

// 工作流在 npm ci 之前运行版本门禁，自测的密钥任务也不安装依赖。
// 把 CLI 复制到没有 node_modules 的目录里执行：任何在模块加载阶段就引入第三方包的改动都会在这里暴露。
test('version 与 keys 不依赖已安装的第三方包，可以在 npm ci 之前运行', () => {
  const kit = tempDir('erk-kit-')
  for (const item of ['cli.mjs', 'package.json', 'sdk', 'src']) {
    cpSync(join(kitRoot, item), join(kit, item), { recursive: true })
  }
  const run = (...args) =>
    execFileSync(process.execPath, [join(kit, 'cli.mjs'), ...args], {
      cwd: project(),
      encoding: 'utf8'
    })
  assert.match(run('version', '--dry-run'), /发布版本：v1\.0\.0/)
  assert.match(run('keys', 'generate', '--stdout'), /^[A-Za-z0-9+/]{43}=$/m)
})

/**
 * 在临时项目里跑一次版本门禁，返回写进 GITHUB_OUTPUT 的字段。
 * GITHUB_REPOSITORY 在 Actions 里始终存在：测试里临时去掉，发布的仓库由测试自己指定。
 */
async function gate(t, targets, { api, repository, dir: project_ } = {}) {
  const cwd = process.cwd()
  const dir = project_ ?? project()
  if (targets) json(join(dir, 'release-kit.config.json'), { targets })
  const output = join(tempDir('erk-gate-out-'), 'output')
  const saved = process.env.GITHUB_REPOSITORY
  process.chdir(dir)
  process.env.GITHUB_OUTPUT = output
  delete process.env.GITHUB_REPOSITORY
  t.after(() => {
    process.chdir(cwd)
    delete process.env.GITHUB_OUTPUT
    if (saved !== undefined) process.env.GITHUB_REPOSITORY = saved
  })
  await versionCommand({ api, repository })
  const text = readFileSync(output, 'utf8')
  const fields = Object.fromEntries(
    text
      .trim()
      .split('\n')
      .map((line) => {
        const index = line.indexOf('=')
        return [line.slice(0, index), line.slice(index + 1)]
      })
  )
  return { fields, text }
}

// 六个目标的开关；顺序与 TARGETS 一致。
const SWITCHES = [
  'build_mac_arm64',
  'build_mac_x64',
  'build_win_x64',
  'build_win_arm64',
  'build_linux_x64',
  'build_linux_arm64'
]
const switchesOf = (fields) => SWITCHES.map((name) => fields[name])

test('版本门禁按配置输出各发布目标的开关，工作流据此跳过未声明的目标', async (t) => {
  const { fields } = await gate(t, ['mac-arm64', 'win-x64'])
  assert.equal(fields.version, '1.0.0')
  assert.equal(fields.publish, 'true')
  assert.match(fields.kit_major, /^\d+$/)
  // 可选目标没声明时开关为 false，工作流据此不为它占用 runner。
  assert.deepEqual(switchesOf(fields), ['true', 'false', 'true', 'false', 'false', 'false'])
})

test('声明了 Windows arm64 与 Linux 时，版本门禁打开对应的开关', async (t) => {
  const { fields } = await gate(t, [
    'mac-arm64',
    'win-x64',
    'win-arm64',
    'linux-x64',
    'linux-arm64'
  ])
  assert.deepEqual(switchesOf(fields), ['true', 'false', 'true', 'true', 'true', 'true'])
})

test('只发 macOS、只发 Windows、只发 Linux 时，门禁只为声明的目标打开开关', async (t) => {
  for (const [targets, expected] of [
    [['win-x64'], ['false', 'false', 'true', 'false', 'false', 'false']],
    [
      ['win-x64', 'win-arm64'],
      ['false', 'false', 'true', 'true', 'false', 'false']
    ],
    [['mac-arm64'], ['true', 'false', 'false', 'false', 'false', 'false']],
    [
      ['mac-arm64', 'mac-x64'],
      ['true', 'true', 'false', 'false', 'false', 'false']
    ],
    [
      ['linux-x64', 'linux-arm64'],
      ['false', 'false', 'false', 'false', 'true', 'true']
    ],
    [
      ['linux-arm64', 'win-arm64'],
      ['false', 'false', 'false', 'true', 'false', 'true']
    ]
  ]) {
    const { fields } = await gate(t, targets)
    assert.deepEqual(switchesOf(fields), expected, targets.join(' + '))
    assert.equal(fields.publish, 'true')
  }
})

test('targets 为空时版本门禁直接报错，不会一个目标都不构建', async () => {
  const cwd = process.cwd()
  const dir = project()
  json(join(dir, 'release-kit.config.json'), { targets: [] })
  process.chdir(dir)
  try {
    await assert.rejects(versionCommand, /targets 不能为空/)
  } finally {
    process.chdir(cwd)
  }
})

test('标签指向当前提交时允许重试发布', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  assert.equal(checkVersion({ config: defaultConfig(), cwd: dir }).publish, true)
})

// 标签在别的提交上、发布输入没有变化时，要不要发布取决于 GitHub 上这个版本的 Release 处在哪种状态：
// 只有标签、还是草稿、已经公开。门禁用传入的 api 读它；这里用假的 api，不访问 GitHub。
const OCTO = { owner: 'octo', repo: 'app' }
const releaseOf = (fields) => ({ tag_name: 'v1.0.0', draft: false, assets: [], ...fields })

/** 记下门禁对 GitHub 的每一次读取；releases 是 /releases 列表接口的返回。 */
function fakeApi(releases = []) {
  const calls = []
  return {
    calls,
    get(path) {
      calls.push(path)
      return path.includes('/releases?') ? releases : null
    }
  }
}

/** v1.0.0 的标签在上一个提交上，之后只改了文档。 */
function taggedProject() {
  const dir = project()
  gitIn(dir, 'tag', '-a', 'v1.0.0', '-m', 'release')
  write(join(dir, 'README.md'), '# docs\n')
  write(join(dir, 'docs', 'guide.md'), '文档')
  commitAll(dir, 'docs only')
  return { dir, tagCommit: gitIn(dir, 'rev-parse', 'v1.0.0^{}') }
}

test('标签在别的提交、Release 已公开且只有文档变化时跳过发布', () => {
  const { dir } = taggedProject()
  const api = fakeApi([releaseOf({})])
  const result = checkVersion({ config: defaultConfig(), cwd: dir, api, repository: OCTO })
  assert.equal(result.publish, false)
  assert.equal(result.ref, '')
  assert.match(result.reason, /v1\.0\.0 已发布.*跳过/)
  // 草稿不会出现在 /releases/tags/{tag}，只能走列表接口按 tag_name 找。
  assert.deepEqual(api.calls, ['repos/octo/app/releases?per_page=100&page=1'])
})

test('属性：只有非发布输入变更时，缺失或草稿 Release 按标签提交补发', () => {
  fc.assert(
    fc.property(fc.nat(9999), fc.nat(9999), fc.boolean(), (minor, patch, draft) => {
      const version = `1.${minor}.${patch}`
      const dir = project(version)
      const tag = `v${version}`
      const tagCommit = gitIn(dir, 'rev-parse', 'HEAD')
      gitIn(dir, 'tag', '-a', tag, '-m', 'release')
      write(join(dir, 'docs', 'guide.md'), '文档')
      commitAll(dir, 'docs only')
      const api = fakeApi(draft ? [{ ...releaseOf({ draft: true }), tag_name: tag }] : [])
      const result = checkVersion({ config: defaultConfig(), cwd: dir, api, repository: OCTO })
      assert.equal(result.publish, true)
      assert.equal(result.ref, tagCommit)
      assert.match(result.reason, draft ? /草稿.*补发/ : /只有标签.*补发/)
    }),
    {
      numRuns: 12,
      examples: [
        [0, 0, false],
        [0, 0, true]
      ]
    }
  )
})

test('门禁只在需要时读 Release：没有标签、标签指向当前提交、演练模式都不访问 GitHub', () => {
  const refusing = {
    get() {
      throw new Error('不应访问 GitHub')
    }
  }
  const check = (dir, extra = {}) =>
    checkVersion({ config: defaultConfig(), cwd: dir, api: refusing, repository: OCTO, ...extra })
  const fresh = project()
  assert.equal(check(fresh).publish, true)
  assert.equal(check(fresh).ref, '')
  // 标签指向当前提交：允许直接重试发布，不必读 Release。
  const retry = project()
  gitIn(retry, 'tag', 'v1.0.0')
  assert.equal(check(retry).publish, true)
  assert.equal(check(retry).ref, '')
  // 演练模式不参考标签。
  const { dir } = taggedProject()
  assert.equal(check(dir, { dryRun: true }).publish, true)
  assert.equal(check(dir, { dryRun: true }).ref, '')
})

test('读不到 Release 状态时报错并带上原因，不再静默跳过', () => {
  const { dir } = taggedProject()
  const api = {
    get() {
      throw new Error(
        'gh api repos/octo/app/releases：HTTP 403 (Resource not accessible by integration)'
      )
    }
  }
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: dir, api, repository: OCTO }),
    /无法确认 v1\.0\.0 的 Release 是否已公开.*403/
  )
})

test('标签所在的提交不在当前分支的历史里时拒绝补发', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  // 另起一条没有共同历史的分支，文件原样带过去：发布输入看起来没有变化。
  gitIn(dir, 'checkout', '-q', '--orphan', 'unrelated')
  commitAll(dir, 'unrelated history')
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: dir, api: fakeApi([]), repository: OCTO }),
    /v1\.0\.0 的标签所在的提交不在当前分支的历史里.*拒绝补发/
  )
})

test('标签所在提交里的版本号与标签不符时拒绝补发', () => {
  const dir = project('9.9.9')
  gitIn(dir, 'tag', 'v1.0.0')
  write(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'demo-app', version: '1.0.0', main: 'index.js' }, null, 2)}\n`
  )
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), '## 改进\n- 首个版本')
  commitAll(dir, 'fix version')
  // 只有 src 算发布输入：package.json 的变化不要求换版本号。
  const config = defaultConfig()
  config.releaseInputs.paths = ['src']
  assert.throws(
    () => checkVersion({ config, cwd: dir, api: fakeApi([]), repository: OCTO }),
    /v1\.0\.0 的标签所在的提交里版本号是 9\.9\.9.*拒绝补发/
  )
})

test('读 Release 的仓库：GITHUB_REPOSITORY 优先，其次是 origin 远程地址', () => {
  const { dir } = taggedProject()
  const resolve = versionGate.resolveGateRepository
  const cases = [
    ['git@github.com:octo/app.git', OCTO],
    ['https://github.com/octo/app.git', OCTO],
    ['https://github.com/octo/app', OCTO],
    ['ssh://git@github.com/octo/app.git', OCTO]
  ]
  for (const [url, expected] of cases) {
    gitIn(dir, 'remote', 'add', 'origin', url)
    assert.deepEqual(resolve({ env: {}, cwd: dir }), expected, url)
    gitIn(dir, 'remote', 'remove', 'origin')
  }
  assert.deepEqual(resolve({ env: { GITHUB_REPOSITORY: 'octo/app' }, cwd: dir }), OCTO)
  assert.throws(
    () => resolve({ env: {}, cwd: dir }),
    /无法确定发布到哪个 GitHub 仓库.*GITHUB_REPOSITORY.*origin/
  )
})

test('version 命令只在补发时写出 ref，工作流据此检出标签所在的提交', async (t) => {
  const gateIn = async (releases) => {
    const { dir, tagCommit } = taggedProject()
    const { fields } = await gate(t, undefined, { api: fakeApi(releases), repository: OCTO, dir })
    return { fields, tagCommit }
  }
  // 已公开：跳过，没有 ref。
  const skipped = await gateIn([releaseOf({})])
  assert.equal(skipped.fields.publish, 'false')
  assert.equal(skipped.fields.ref, undefined)
  // 只有标签：补发，ref 是标签所在的提交。
  const resumed = await gateIn([])
  assert.equal(resumed.fields.publish, 'true')
  assert.equal(resumed.fields.ref, resumed.tagCommit)
})

test(
  '命令行的原样调用：只有标签时输出补发，GITHUB_OUTPUT 带上标签所在的提交',
  () => {
    const { dir, tagCommit } = taggedProject()
    gitIn(dir, 'remote', 'add', 'origin', 'https://github.com/octo/app.git')
    const bin = tempDir('erk-gate-bin-')
    const stateFile = join(bin, 'state.json')
    cpSync(join(import.meta.dirname, 'fixtures', 'fake-gh.cjs'), join(bin, 'gh'))
    chmodSync(join(bin, 'gh'), 0o755)
    const output = join(bin, 'output')
    const run = (releases) => {
      json(stateFile, { tagExists: true, releases, latest: null, nextAssetId: 100 })
      // GITHUB_OUTPUT 是追加写的：每次运行都从空文件开始。
      rmSync(output, { force: true })
      return spawnSync(process.execPath, [join(kitRoot, 'cli.mjs'), 'version'], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: `${bin}${delimiter}${process.env.PATH}`,
          HOME: process.env.HOME,
          GH_TOKEN: 'test',
          GITHUB_OUTPUT: output,
          FAKE_GH_STATE: stateFile
        }
      })
    }
    // 只有标签：以前输出“跳过安装包构建与 Release”，现在补发。
    const resumed = run([])
    assert.equal(resumed.status, 0, `${resumed.stdout}${resumed.stderr}`)
    assert.match(resumed.stdout, /v1\.0\.0 的标签已存在.*补发/)
    assert.equal(readFileSync(output, 'utf8').match(/^ref=(.*)$/m)[1], tagCommit)
    // 已公开：照常跳过，没有 ref。
    const skipped = run([releaseOf({})])
    assert.equal(skipped.status, 0, `${skipped.stdout}${skipped.stderr}`)
    assert.match(skipped.stdout, /v1\.0\.0 已发布.*跳过/)
    assert.equal(readFileSync(output, 'utf8').includes('ref='), false)
  },
  { skip: process.platform === 'win32' }
)

// 隐患 25：monorepo 里应用的子目录之外（共享包、根 lockfile）的变化也是这个应用的打包输入。
test('monorepo：应用目录之外的共享包变化不算纯文档改动', () => {
  const repo = tempDir('erk-gate-')
  initRepo(repo)
  const app = join(repo, 'apps', 'desktop')
  write(join(repo, 'packages', 'shared', 'index.js'), 'v1\n')
  write(
    join(app, 'package.json'),
    `${JSON.stringify({ name: 'desktop', version: '1.0.0' }, null, 2)}\n`
  )
  write(join(app, 'changelogs', 'release-notes-v1.0.0.md'), '首个版本')
  commitAll(repo, 'init')
  gitIn(repo, 'tag', 'v1.0.0')
  // 应用目录一个字都没改，改的是它依赖的共享包与根目录的 lockfile。
  write(join(repo, 'packages', 'shared', 'index.js'), 'v2：修了一个崩溃\n')
  write(join(repo, 'package-lock.json'), '{}')
  commitAll(repo, 'fix shared package')
  // 以前：在 apps/desktop 里跑门禁，git diff 只看当前目录，被当成“无变化”而跳过发布。
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: app }),
    /v1\.0\.0 已被使用且应用或打包文件发生变化.*(packages\/shared\/index\.js|package-lock\.json)/
  )
  // 只有文档变化、而且那个版本已经公开时照常跳过。
  const docs = tempDir('erk-gate-')
  initRepo(docs)
  write(
    join(docs, 'apps', 'desktop', 'package.json'),
    `${JSON.stringify({ name: 'desktop', version: '1.0.0' }, null, 2)}\n`
  )
  write(join(docs, 'apps', 'desktop', 'changelogs', 'release-notes-v1.0.0.md'), '首个版本')
  commitAll(docs, 'init')
  gitIn(docs, 'tag', 'v1.0.0')
  write(join(docs, 'packages', 'shared', 'README.md'), '# 文档')
  commitAll(docs, 'docs only')
  assert.equal(
    checkVersion({
      config: defaultConfig(),
      cwd: join(docs, 'apps', 'desktop'),
      api: fakeApi([releaseOf({})]),
      repository: OCTO
    }).publish,
    false
  )
  // releaseInputs.paths 相对仓库根目录：用它把检测范围限定到这个应用自己的输入。
  const scoped = tempDir('erk-gate-')
  initRepo(scoped)
  write(
    join(scoped, 'apps', 'desktop', 'package.json'),
    `${JSON.stringify({ name: 'desktop', version: '1.0.0' }, null, 2)}\n`
  )
  write(join(scoped, 'apps', 'desktop', 'changelogs', 'release-notes-v1.0.0.md'), '首个版本')
  write(join(scoped, 'apps', 'mobile', 'index.js'), 'mobile v1\n')
  commitAll(scoped, 'init')
  gitIn(scoped, 'tag', 'v1.0.0')
  write(join(scoped, 'apps', 'mobile', 'index.js'), 'mobile v2\n')
  commitAll(scoped, 'mobile change')
  const config = defaultConfig()
  config.releaseInputs.paths = ['apps/desktop']
  assert.equal(
    checkVersion({
      config,
      cwd: join(scoped, 'apps', 'desktop'),
      api: fakeApi([releaseOf({})]),
      repository: OCTO
    }).publish,
    false
  )
})

test('标签在别的提交且打包输入变化时要求更新版本', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'src', 'main.js'), 'changed\n')
  commitAll(dir, 'app change')
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: dir }),
    /v1.0.0 已被使用且应用或打包文件发生变化.*src\/main\.js/
  )
})

test('关闭默认排除表后，任何变化都要求更新版本', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'README.md'), '# docs\n')
  commitAll(dir, 'docs only')
  const config = defaultConfig()
  config.releaseInputs.ignore = []
  assert.throws(() => checkVersion({ config, cwd: dir }), /已被使用/)
})

test('版本低于已有标签时拒绝', () => {
  const dir = project('1.0.0')
  write(join(dir, 'src', 'main.js'), 'v2\n')
  commitAll(dir, 'bump prep')
  gitIn(dir, 'tag', 'v1.1.0')
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /低于已有版本 1\.1\.0/)
})

test('演练模式不参考标签', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'src', 'main.js'), 'changed\n')
  commitAll(dir, 'app change')
  assert.equal(checkVersion({ config: defaultConfig(), cwd: dir, dryRun: true }).publish, true)
})

test('package-lock.json 版本不一致时拒绝', () => {
  const dir = project()
  json(join(dir, 'package-lock.json'), { version: '0.9.0', packages: { '': { version: '0.9.0' } } })
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /版本不一致/)
})

test('非稳定版本号或不能用作文件名的包名时拒绝，可用 artifacts.baseName 解决', () => {
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: project('1.0.0-beta.1') }),
    /稳定版本号/
  )
  const dir = tempDir('erk-gate-')
  initRepo(dir)
  write(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: '@scope/demo-app', version: '1.0.0' })}\n`
  )
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), '说明')
  commitAll(dir, 'init')
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /artifacts\.baseName/)
  const config = defaultConfig()
  config.artifacts.baseName = 'demo-app'
  assert.equal(checkVersion({ config, cwd: dir }).baseName, 'demo-app')
})

test('发布说明缺失时在门禁阶段就报错', () => {
  const dir = project()
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: join(dir, 'src') }),
    (error) => error.code === 'ENOENT'
  )
})
