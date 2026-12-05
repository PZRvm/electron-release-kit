import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { TARGETS } from '../src/lib/config.mjs'
import { checksumsCommand, publishCommand } from '../src/lib/flow-release.mjs'
import { prepareUpdateAssets } from '../src/lib/update-assets.mjs'
import { NOTES, TWO_TARGETS, buildFixture, plan } from './fixtures/release-assets.mjs'
import { commitAll, gitIn, initRepo, json, tempDir, write } from './helpers.mjs'

/**
 * 一个能执行发布命令的项目：git 仓库、打包配置、发布说明，以及 collect 之后的两个目录
 * （各目标的产物目录与汇总后的附件目录）。当前工作目录切到项目里，测试结束后切回。
 */
function releaseProject(t, targets = TARGETS) {
  const cwd = process.cwd()
  const dir = tempDir('erk-publish-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\nproductName: Demo App\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  json(join(dir, 'release-kit.config.json'), { targets: targets.map((target) => target.id) })
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), NOTES)
  const commit = commitAll(dir, 'app 1.2.3')

  // Intel 包按需生成：只发两个目标时产物目录里不能有它。
  const fixture = buildFixture({
    archs: targets.some((target) => target.id === 'mac-x64') ? ['arm64', 'x64'] : ['arm64']
  })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const assets = join(dir, 'dist', 'release-assets')
  prepareUpdateAssets(fixture.root, assets, plan, NOTES, targets)

  process.chdir(dir)
  t.after(() => {
    process.chdir(cwd)
    delete process.env.SPARKLE_PUBLIC_ED_KEY
  })
  return { assets, artifacts: fixture.root, commit }
}

// 不真的调用 GitHub：记下 publish 收到的内容并返回一个假地址。
function fakePublish(calls) {
  return async (input) => {
    calls.push(input)
    return { published: true, url: 'https://github.com/octo/app/releases/tag/v1.2.3' }
  }
}

test('publish 走完发布前的全部准备，正文里的安装包清单取自声明的目标', async (t) => {
  const { assets, artifacts, commit } = releaseProject(t)
  const calls = []
  const result = await publishCommand(assets, artifacts, { publish: fakePublish(calls) })
  assert.deepEqual(result, {
    published: true,
    url: 'https://github.com/octo/app/releases/tag/v1.2.3'
  })
  assert.equal(calls.length, 1)
  const [input] = calls
  assert.equal(input.version, '1.2.3')
  assert.equal(input.productName, 'Demo App')
  assert.equal(input.commit, commit)
  assert.deepEqual(input.repository, { owner: 'octo', repo: 'app', source: 'publish' })
  assert.match(input.body, /^## 改进\n- 修复若干问题\n\n---\n\nDemo App v1\.2\.3\n/)
  assert.match(
    input.body,
    /安装包：macOS Apple Silicon（arm64）、macOS Intel（x64）、Windows x64。/
  )
  assert.equal(input.files.length, 10)
})

test('只声明两个目标时 publish 同样可用，正文只列出发布的平台', async (t) => {
  const { assets, artifacts } = releaseProject(t, TWO_TARGETS)
  const calls = []
  await publishCommand(assets, artifacts, { publish: fakePublish(calls) })
  assert.match(calls[0].body, /安装包：macOS Apple Silicon（arm64）、Windows x64。/)
  assert.equal(calls[0].files.length, 7)
})

test('演练模式走同一段发布准备：只生成校验和', async (t) => {
  const { assets, artifacts } = releaseProject(t, TWO_TARGETS)
  await checksumsCommand(assets, artifacts)
  const lines = readFileSync(join(assets, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
  // 7 个附件各一行；校验和文件不记录它自己。
  assert.equal(lines.length, 7)
  assert.ok(lines.every((line) => /^[0-9a-f]{64}  \S+$/.test(line)))
})
