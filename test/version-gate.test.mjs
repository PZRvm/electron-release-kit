import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultConfig } from '../src/lib/config.mjs'
import { versionCommand } from '../src/lib/flow-release.mjs'
import { kitRoot } from '../src/lib/sparkle-sdk.mjs'
import { checkVersion } from '../src/lib/version-gate.mjs'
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

/** 在临时项目里跑一次版本门禁，返回写进 GITHUB_OUTPUT 的字段。 */
async function gate(t, targets) {
  const cwd = process.cwd()
  const dir = project()
  if (targets) json(join(dir, 'release-kit.config.json'), { targets })
  const output = join(tempDir('erk-gate-out-'), 'output')
  process.chdir(dir)
  process.env.GITHUB_OUTPUT = output
  t.after(() => {
    process.chdir(cwd)
    delete process.env.GITHUB_OUTPUT
  })
  await versionCommand()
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

test('标签在别的提交且只有文档变化时跳过发布', () => {
  const dir = project()
  gitIn(dir, 'tag', '-a', 'v1.0.0', '-m', 'release')
  write(join(dir, 'README.md'), '# docs\n')
  write(join(dir, 'docs', 'guide.md'), '文档')
  commitAll(dir, 'docs only')
  const result = checkVersion({ config: defaultConfig(), cwd: dir })
  assert.equal(result.publish, false)
  assert.match(result.reason, /跳过/)
})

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
  // 只有文档变化时照常跳过。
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
    checkVersion({ config: defaultConfig(), cwd: join(docs, 'apps', 'desktop') }).publish,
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
  assert.equal(checkVersion({ config, cwd: join(scoped, 'apps', 'desktop') }).publish, false)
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
