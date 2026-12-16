import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { json, tempDir, write } from '../../helpers.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'

const require = createRequire(import.meta.url)
const afterPack = require('../../../src/hooks/after-pack.cjs')

function context(projectDir, overrides = {}) {
  return {
    outDir: join(projectDir, 'dist'),
    appOutDir: join(projectDir, 'dist', 'win-unpacked'),
    arch: 1,
    electronPlatformName: 'win32',
    packager: {
      projectDir,
      config: {
        productName: 'Demo App',
        publish: { provider: 'github', owner: 'octo', repo: 'app' },
        directories: { output: 'dist' }
      },
      appInfo: { version: '1.2.3', productFilename: 'Demo App', id: 'com.octo.app' }
    },
    ...overrides
  }
}

const NOTES = '## 改进\n- 修复若干问题'

function project() {
  const dir = tempDir('erk-hook-')
  mkdirSync(join(dir, 'dist'))
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), NOTES)
  return dir
}

test('Windows 打包：先执行消费方的两个钩子，再写构建清单', async () => {
  const dir = project()
  const log = join(dir, 'log.txt')
  json(join(dir, 'release-kit.config.json'), { hooks: { afterPack: './hooks/a.cjs' } })
  for (const name of ['a', 'b']) {
    write(
      join(dir, 'hooks', `${name}.cjs`),
      `const { appendFileSync } = require('node:fs')\nexports.default = async () => appendFileSync(process.env.ERK_TEST_LOG, '${name}\\n')\n`
    )
  }
  process.env.ERK_TEST_LOG = log
  process.env.ERK_CHAINED_AFTER_PACK = join(dir, 'hooks', 'b.cjs')
  try {
    await afterPack(context(dir))
  } finally {
    delete process.env.ERK_TEST_LOG
    delete process.env.ERK_CHAINED_AFTER_PACK
  }
  assert.equal(readFileSync(log, 'utf8'), 'a\nb\n')
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-win32-x64.json'), 'utf8')
  )
  assert.equal(manifest.platform, 'win32')
  assert.equal(manifest.arch, 'x64')
  assert.equal(manifest.baseName, 'demo-app')
  assert.equal(manifest.version, '1.2.3')
  assert.equal(manifest.productName, 'Demo App')
  assert.equal(manifest.repository.repo, 'app')
})

test('每个平台的输出目录都带一份发布说明：没有 macOS 目标时它同样要作为发布附件', async () => {
  // Windows 与 Linux 的产物目录里原本只有清单；发布说明只由 macOS 收尾步骤写出。
  for (const [arch, platform] of [
    [1, 'win32'],
    [3, 'linux'],
    [3, 'win32'],
    [1, 'linux']
  ]) {
    const dir = project()
    await afterPack(context(dir, { arch, electronPlatformName: platform }))
    assert.equal(
      readFileSync(join(dir, 'dist', 'release-notes-v1.2.3.md'), 'utf8'),
      NOTES,
      `${platform}-${arch}`
    )
  }
})

test('缺少发布说明时在写出清单之前就报错，macOS 上也不等到嵌入 Sparkle 之后', async () => {
  const dir = tempDir('erk-hook-')
  mkdirSync(join(dir, 'dist'))
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  await assert.rejects(afterPack(context(dir)), /缺少发布说明/)
  await assert.rejects(
    afterPack(
      context(dir, {
        arch: 3,
        electronPlatformName: 'darwin',
        appOutDir: join(dir, 'dist', 'mac')
      })
    ),
    /缺少发布说明/
  )
})

test('发布说明缺失但 releaseNotes.strict 为 false 时写入回退说明', async () => {
  const dir = tempDir('erk-hook-')
  mkdirSync(join(dir, 'dist'))
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  json(join(dir, 'release-kit.config.json'), { releaseNotes: { strict: false } })
  await afterPack(context(dir))
  const notes = readFileSync(join(dir, 'dist', 'release-notes-v1.2.3.md'), 'utf8')
  assert.match(notes, /releases\/tag\/v1\.2\.3/)
})

test('不支持的架构直接报错', async () => {
  await assert.rejects(afterPack(context(project(), { arch: 2 })), /arm64 \/ x64/)
})

test('Linux 打包：只写构建清单，不嵌入 Sparkle', async () => {
  const dir = project()
  await afterPack(context(dir, { arch: 3, electronPlatformName: 'linux' }))
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-linux-arm64.json'), 'utf8')
  )
  assert.equal(manifest.platform, 'linux')
  assert.equal(manifest.arch, 'arm64')
  assert.equal(manifest.baseName, 'demo-app')
})

test('应用版本与 package.json 不一致时拒绝', async () => {
  const dir = project()
  const ctx = context(dir)
  ctx.packager.appInfo.version = '9.9.9'
  await assert.rejects(afterPack(ctx), /不一致/)
})

test('打开 artifacts.allowVersionOverride 后，清单以应用的实际版本号为准', async () => {
  const dir = project()
  // 发布说明按实际版本号读（与文件名同源）：为覆盖版本补一份自己的说明。
  const OVERRIDDEN = '## 90.0.2 试用版\n- 覆盖版本的说明'
  write(join(dir, 'changelogs', 'release-notes-v90.0.2.md'), OVERRIDDEN)
  json(join(dir, 'release-kit.config.json'), { artifacts: { allowVersionOverride: true } })
  const ctx = context(dir)
  ctx.packager.appInfo.version = '90.0.2'
  await afterPack(ctx)
  const manifest = JSON.parse(
    readFileSync(join(dir, 'dist', 'erk-manifest-win32-x64.json'), 'utf8')
  )
  assert.equal(manifest.version, '90.0.2')
  // 发布说明的文件名与正文都跟随应用的实际版本号（STACK 第 5 层 R1 事项 4 的修复）。
  const notes = join(dir, 'dist', 'release-notes-v90.0.2.md')
  assert.equal(readFileSync(notes, 'utf8'), OVERRIDDEN)
})

test('默认导出与 module.exports 是同一个钩子', () => {
  assert.equal(afterPack.default, afterPack)
})

// 只用 Sparkle 的项目有自己的发布流程和更新服务器：publish 不是 GitHub、包名带作用域、
// 没有发布说明文件，这些都不该被拒绝；输出目录里也不该多出 kit 的文件。
const SELF_HOSTED = {
  SPARKLE_FEED_URL: 'https://update.example/appcast-<arch>.xml',
  SPARKLE_DOWNLOAD_URL: 'https://update.example/releases'
}

function sparkleOnlyProject(config = { sparkleOnly: true }) {
  const dir = tempDir('erk-hook-only-')
  mkdirSync(join(dir, 'dist'))
  json(join(dir, 'package.json'), { name: '@scope/desktop', version: '1.2.3', main: 'index.js' })
  json(join(dir, 'release-kit.config.json'), config)
  return dir
}

function sparkleOnlyContext(dir, overrides = {}) {
  return context(dir, {
    appOutDir: join(dir, 'dist', 'app-unpacked'),
    packager: {
      projectDir: dir,
      config: {
        productName: 'Demo App',
        publish: { provider: 'generic', url: 'https://update.example' },
        directories: { output: 'dist' }
      },
      appInfo: { version: '1.2.3', productFilename: 'Demo App', id: 'com.octo.app' }
    },
    ...overrides
  })
}

async function withSparkleOnlyEnv(run) {
  const names = [...Object.keys(SELF_HOSTED), 'SPARKLE_PUBLIC_ED_KEY']
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  Object.assign(process.env, SELF_HOSTED)
  delete process.env.SPARKLE_PUBLIC_ED_KEY
  try {
    return await run()
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]
      else process.env[name] = previous[name]
    }
  }
}

test('sparkleOnly：Windows 与 Linux 上只执行消费方的钩子，不往输出目录写任何文件', async () => {
  await withSparkleOnlyEnv(async () => {
    // 架构不在 kit 的发布目标里也无妨：这些平台上 kit 什么都不做。
    for (const [arch, platform] of [
      [1, 'win32'],
      [3, 'linux'],
      [3, 'win32'],
      [1, 'linux'],
      [2, 'win32']
    ]) {
      const dir = sparkleOnlyProject({
        sparkleOnly: true,
        hooks: { afterPack: './hook.cjs' }
      })
      const log = join(dir, 'log.txt')
      write(
        join(dir, 'hook.cjs'),
        "const { appendFileSync } = require('node:fs')\nmodule.exports = async () => appendFileSync(process.env.ERK_TEST_LOG, 'own\\n')\n"
      )
      process.env.ERK_TEST_LOG = log
      try {
        await afterPack(sparkleOnlyContext(dir, { arch, electronPlatformName: platform }))
      } finally {
        delete process.env.ERK_TEST_LOG
      }
      assert.equal(readFileSync(log, 'utf8'), 'own\n', `${platform}-${arch}`)
      assert.deepEqual(
        readdirSync(join(dir, 'dist')),
        [],
        `${platform}-${arch} 的输出目录不该有 kit 的文件`
      )
    }
  })
})

test('sparkleOnly：macOS 上直接嵌入 Sparkle，不先写发布说明和构建清单', async () => {
  await withSparkleOnlyEnv(async () => {
    const dir = sparkleOnlyProject()
    // 没有 SPARKLE_PUBLIC_ED_KEY 时 embedSparkle 在动工前就报错。能走到这一步，说明计划已经通过
    // （非 GitHub 的 publish、带作用域的包名、没有仓库地址都没有被拒）。
    await assert.rejects(
      afterPack(sparkleOnlyContext(dir, { arch: 3, electronPlatformName: 'darwin' })),
      /SPARKLE_PUBLIC_ED_KEY/
    )
    assert.deepEqual(readdirSync(join(dir, 'dist')), [])
  })
})

test('sparkleOnly 的嵌入不写构建清单，钩子在写发布说明之前就返回', () => {
  const source = readFileSync(join(kitRoot, 'src', 'hooks', 'after-pack.cjs'), 'utf8')
  const branch = source.slice(
    source.indexOf('if (sparkleOnly) {'),
    source.indexOf('// 发布说明是每次发布的附件')
  )
  assert.match(branch, /manifestFile: false/)
  assert.match(branch, /if \(!embedOnly\) return/)
})
