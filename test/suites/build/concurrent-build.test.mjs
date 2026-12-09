// 同一个检出里并发构建互不影响（T12b）：--build-id 给每次构建一个独占的输出子目录。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import fc from 'fast-check'
import { artifactListCommand } from '../../../src/lib/build/artifact-list.mjs'
import { buildCommand } from '../../../src/lib/build/build-command.mjs'
import { buildIdOption } from '../../../src/lib/build/build-options.mjs'
import { macArtifactsCommand } from '../../../src/lib/build/mac-artifacts.mjs'
import { getCliMessages } from '../../../src/lib/cli/i18n.mjs'
import { commitAll, initRepo, json, tempDir, write } from '../../helpers.mjs'

// 一个能调用 erk build 的最小项目（与 build-commands.test.mjs 的 buildableProject 相同的做法）。
function project() {
  const dir = tempDir('erk-t12b-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '## 改进\n- 修复若干问题')
  mkdirSync(join(dir, 'node_modules', 'electron-builder'), { recursive: true })
  write(join(dir, 'node_modules', 'electron-builder', 'cli.js'), '')
  write(
    join(dir, 'node_modules', 'electron-builder', 'package.json'),
    JSON.stringify({ name: 'electron-builder', version: '26.18.0' })
  )
  commitAll(dir, 'app')
  return dir
}

const ENV = () => ({
  SPARKLE_PUBLIC_ED_KEY: 'A'.repeat(43) + '=',
  SPARKLE_PRIVATE_KEY: 'B'.repeat(43) + '=',
  GITHUB_REPOSITORY: 'octo/app',
  ERK_CACHE_DIR: undefined
})

test('属性：不同的 --build-id 生成可加载的配置，且产物写到各自目录', async (t) => {
  const dir = project()
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = { ...process.env }
  process.env.SPARKLE_PUBLIC_ED_KEY = ENV().SPARKLE_PUBLIC_ED_KEY
  process.env.SPARKLE_PRIVATE_KEY = ENV().SPARKLE_PRIVATE_KEY
  process.env.GITHUB_REPOSITORY = ENV().GITHUB_REPOSITORY
  t.after(() => {
    process.chdir(cwd)
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  // 伪 run：加载生成的配置（语法错了会在这里炸），读出它指向的输出目录，在里面写下
  // “产物”占位文件。并行的两次构建在各自目录里写文件，谁也不会覆盖谁。
  const require = createRequire(import.meta.url)
  const idSuffix = fc
    .string({ unit: fc.constantFrom(...'ab012-._'), maxLength: 62 })
    .filter((value) => !value.endsWith('.'))
  await fc.assert(
    fc.asyncProperty(idSuffix, idSuffix, async (first, second) => {
      const ids = [`a${first}`, `b${second}`]
      const build = (id) =>
        buildCommand(['--mac', '--arm64', '--build-id', id, '--publish', 'never'], {
          run(exe, args) {
            const file = args[args.indexOf('--config') + 1]
            const { directories } = require(file)
            assert.equal(directories.output, join(realpathSync(dir), 'dist', id))
            write(join(directories.output, 'installer.zip'), id)
            return Buffer.alloc(0)
          }
        })
      await Promise.all(ids.map(build))
      for (const id of ids) {
        assert.equal(readFileSync(join(dir, 'dist', id, 'installer.zip'), 'utf8'), id)
      }
    }),
    { numRuns: 12 }
  )
})

test('不给 --build-id 时输出目录与以前完全一样', async (t) => {
  const dir = project()
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = { ...process.env }
  process.env.SPARKLE_PUBLIC_ED_KEY = ENV().SPARKLE_PUBLIC_ED_KEY
  process.env.GITHUB_REPOSITORY = ENV().GITHUB_REPOSITORY
  t.after(() => {
    process.chdir(cwd)
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  const require = createRequire(import.meta.url)
  const run = (exe, args) => {
    const file = args[args.indexOf('--config') + 1]
    const config = require(file)
    assert.equal(config.directories, undefined, '不带 build-id 时不覆盖 directories.output')
    return Buffer.alloc(0)
  }
  await buildCommand(['--mac', '--arm64', '--publish', 'never'], { run })
  assert.equal(existsSync(join(dir, 'dist')), false)
})

test('--build-id 的格式受控：不安全或过长的名字在打包开始前拒绝', async (t) => {
  const dir = project()
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = { ...process.env }
  process.env.SPARKLE_PUBLIC_ED_KEY = ENV().SPARKLE_PUBLIC_ED_KEY
  process.env.GITHUB_REPOSITORY = ENV().GITHUB_REPOSITORY
  t.after(() => {
    process.chdir(cwd)
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--build-id', '../escape'], { run: () => Buffer.alloc(0) }),
    /--build-id (只能用|后面要跟)/
  )
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--build-id', '.'], { run: () => Buffer.alloc(0) }),
    /--build-id (只能用|后面要跟)/
  )
  // 写了却没给值（或后面跟着别的选项）：明确报错，不能当成没给——那会让这次构建写进默认的输出目录。
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--build-id', '--publish', 'never'], {
      run: () => Buffer.alloc(0)
    }),
    /--build-id 后面要跟一个标识/
  )
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--build-id'], { run: () => Buffer.alloc(0) }),
    /--build-id 后面要跟一个标识/
  )
})

test('--build-id 的值（erk mac-artifacts / artifact-list）：两种写法都认，写了却没给值时明确报错', () => {
  assert.equal(buildIdOption([]), undefined)
  assert.equal(buildIdOption(['arm64', '--build-id', 'build-1']), 'build-1')
  assert.equal(buildIdOption(['arm64', '--build-id=build-2']), 'build-2')
  for (const args of [['--build-id'], ['--build-id', '--config'], ['--build-id=']]) {
    assert.throws(() => buildIdOption(args), /--build-id 后面要跟一个标识/, args.join(' '))
  }
})

test('--build-id 拒绝 Windows 保留设备名与结尾点号：这些目录名落到 Windows 上就找不到', () => {
  for (const id of [
    'con',
    'CON',
    'aux',
    'nul',
    'prn',
    'com1',
    'com9',
    'lpt1',
    'lpt9',
    'Com3',
    'build-1.',
    'x..'
  ]) {
    assert.throws(() => buildIdOption(['--build-id', id]), /--build-id 只能用/, id)
  }
  // 保留名只是裸名字：更长的名字或带后缀的照常放行，其余字符的大小写不受影响。
  assert.equal(buildIdOption(['--build-id', 'console-1']), 'console-1')
  assert.equal(buildIdOption(['--build-id', 'build-2.tar']), 'build-2.tar')
})

test('--config 与 --build-id 的 zh-CN 兜底文案与 i18n 的 MESSAGES.build 一致', async () => {
  const build = getCliMessages('zh-CN').build
  assert.throws(
    () => buildIdOption(['--build-id', '--config']),
    (error) => error.message === build.buildIdMissing()
  )
  assert.throws(
    () => buildIdOption(['--build-id', 'con']),
    (error) => error.message === build.buildIdInvalid('con')
  )
  // erk build 的 --config 在解析参数时就校验：漏值（最后一个参数、空值、跟着别的选项）都明确报错，
  // 不能当成没写——那会悄悄走默认配置发现。
  await assert.rejects(
    buildCommand(['--mac', '--config'], { run: () => Buffer.alloc(0) }),
    (error) => error.message === build.configMissing()
  )
  await assert.rejects(
    buildCommand(['--mac', '--config='], { run: () => Buffer.alloc(0) }),
    (error) => error.message === build.configMissing()
  )
  await assert.rejects(
    buildCommand(['--mac', '--config', '--arm64'], { run: () => Buffer.alloc(0) }),
    (error) => error.message === build.configMissing()
  )
})

// 把 artifact-list 的输出收进来（它直写 process.stdout）。路径是相对工作区根目录的：
// CI 上 GITHUB_WORKSPACE 指向仓库根目录，这里同样按项目目录算，断言才不依赖临时目录的位置。
async function listed(dir, buildId) {
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = { GITHUB_WORKSPACE: process.env.GITHUB_WORKSPACE }
  process.env.GITHUB_WORKSPACE = dir
  const previousWrite = process.stdout.write
  const lines = []
  process.stdout.write = (chunk) => {
    lines.push(...String(chunk).split('\n'))
    return true
  }
  try {
    await artifactListCommand('win32', 'x64', undefined, buildId)
  } finally {
    process.stdout.write = previousWrite
    if (saved.GITHUB_WORKSPACE === undefined) delete process.env.GITHUB_WORKSPACE
    else process.env.GITHUB_WORKSPACE = saved.GITHUB_WORKSPACE
    process.chdir(cwd)
  }
  return lines.filter(Boolean)
}

test('artifact-list --build-id：在独占子目录里找产物，列出的路径也在它下面', async () => {
  const dir = project()
  const out = join(dir, 'dist', 'build-1')
  for (const file of [
    'demo-app-1.2.3-win-x64-setup.exe',
    'demo-app-1.2.3-win-x64-setup.exe.blockmap',
    'latest.yml',
    'release-notes-v1.2.3.md'
  ])
    write(join(out, file), 'x')
  write(
    join(out, 'win-unpacked', 'resources', 'app-update.yml'),
    'provider: github\nowner: octo\nrepo: app\n'
  )
  json(join(out, 'erk-manifest-win32-x64.json'), { baseName: 'demo-app', version: '1.2.3' })
  assert.deepEqual(await listed(dir, 'build-1'), [
    'dist/build-1/demo-app-1.2.3-win-x64-setup.exe',
    'dist/build-1/latest.yml',
    'dist/build-1/demo-app-1.2.3-win-x64-setup.exe.blockmap',
    'dist/build-1/release-notes-v1.2.3.md',
    'dist/build-1/erk-manifest-win32-x64.json'
  ])
  // 不带 --build-id 时看的还是默认的 dist：那里没有这次的产物（更新源或安装包对不上都会报错）。
  await assert.rejects(listed(dir), /缺少构建产物|ENOENT|app-update\.yml/)
})

test(
  'mac-artifacts --build-id：去独占子目录里找构建清单',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = project()
    const cwd = process.cwd()
    process.chdir(dir)
    const privateKey = process.env.SPARKLE_PRIVATE_KEY
    t.after(() => {
      process.chdir(cwd)
      if (privateKey === undefined) delete process.env.SPARKLE_PRIVATE_KEY
      else process.env.SPARKLE_PRIVATE_KEY = privateKey
    })
    await assert.rejects(
      macArtifactsCommand('arm64', undefined, 'build-1'),
      /缺少构建清单 .*dist\/build-1\/erk-manifest-darwin-arm64\.json/
    )
  }
)
