import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { releaseUrls, renderAppcast } from '../src/lib/appcast.mjs'
import { TARGETS, resolveTargets } from '../src/lib/config.mjs'
import {
  prepareUpdateAssets,
  validateLatestYml,
  validateUpdateAssets
} from '../src/lib/update-assets.mjs'
import { json, makeKeys, randomFile, signEd25519, tempDir, write } from './helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const repository = { owner: 'octo', repo: 'app' }
const NOTES = '## 改进\n- 修复若干问题'
const plan = {
  baseName: 'demo-app',
  productName: 'Demo App',
  version: '1.2.3',
  repository,
  deploymentTarget: '13.0'
}
// 只发 Apple Silicon 与 Windows 的项目，例如暂不支持 Intel Mac 的应用。
const TWO_TARGETS = resolveTargets({ targets: ['mac-arm64', 'win-x64'] })

function sha512(file) {
  return createHash('sha512').update(readFileSync(file)).digest('base64')
}

/** 构建各目标的产物目录，内容与真实产物同名；archs 缺省为全部 macOS 架构。 */
function buildFixture(options = {}) {
  const root = tempDir('erk-assets-')
  const keys = options.keys || makeKeys()
  for (const arch of options.archs || ['arm64', 'x64']) {
    const dir = join(root, `installer-mac-${arch}`)
    const zip = randomFile(join(dir, `demo-app-1.2.3-mac-${arch}.zip`), 1000)
    randomFile(join(dir, `demo-app-1.2.3-mac-${arch}.dmg`), 500)
    const feedUrl = options.feedUrl ? options.feedUrl(arch) : releaseUrls(repository).feed(arch)
    write(
      join(dir, `appcast-${arch}.xml`),
      renderAppcast({
        baseName: plan.baseName,
        productName: plan.productName,
        version: plan.version,
        arch,
        repository,
        minimumSystemVersion: '13.0',
        feedUrl,
        length: 1000,
        signature: signFile(keys, zip),
        date: 'Fri, 04 Dec 2026 00:00:00 GMT'
      })
    )
    write(join(dir, 'release-notes-v1.2.3.md'), options.macNotes || NOTES)
    json(join(dir, `erk-manifest-darwin-${arch}.json`), {
      baseName: plan.baseName,
      version: plan.version,
      repository,
      minimumSystemVersion: '13.0',
      sparkle: { feedUrl }
    })
  }
  const win = join(root, 'installer-win-x64')
  const exe = randomFile(join(win, 'demo-app-1.2.3-win-x64-setup.exe'), 800)
  randomFile(join(win, 'demo-app-1.2.3-win-x64-setup.exe.blockmap'), 10)
  const digest = sha512(exe)
  write(
    join(win, 'latest.yml'),
    yaml.dump({
      version: plan.version,
      files: [{ url: 'demo-app-1.2.3-win-x64-setup.exe', sha512: digest, size: 800 }],
      path: 'demo-app-1.2.3-win-x64-setup.exe',
      sha512: digest,
      releaseDate: 'Fri, 04 Dec 2026 00:00:00 GMT',
      releaseNotes: options.winNotes || NOTES
    })
  )
  json(join(win, 'erk-manifest-win32-x64.json'), {
    baseName: plan.baseName,
    version: plan.version,
    repository
  })
  return { root, keys }
}

function signFile(keys, file) {
  return signEd25519(keys.privateKey, readFileSync(file))
}

function prepare(fixture, notes = NOTES, targets = TARGETS) {
  const output = join(fixture.root, 'release-assets')
  const result = prepareUpdateAssets(fixture.root, output, plan, notes, targets)
  return { ...result, output }
}

const withKeys = async (t, run) => {
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  return run(fixture)
}

test('只声明两个目标时，没有 Intel 包也能汇总成一份完整的附件集', async (t) => {
  await withKeys(t, (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    const { assets, manifests, output } = prepare(fixture, NOTES, TWO_TARGETS)
    assert.deepEqual([...assets].sort(), [
      'appcast-arm64.xml',
      'demo-app-1.2.3-mac-arm64.dmg',
      'demo-app-1.2.3-mac-arm64.zip',
      'demo-app-1.2.3-win-x64-setup.exe',
      'demo-app-1.2.3-win-x64-setup.exe.blockmap',
      'latest.yml',
      'release-notes-v1.2.3.md'
    ])
    assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
    assert.deepEqual(Object.keys(manifests).sort(), ['darwin-arm64', 'win32-x64'])
  })
})

test('没声明的目标即使构建过也不能悄悄发布', async (t) => {
  await withKeys(t, (fixture) => {
    assert.throws(() => prepare(fixture, NOTES, TWO_TARGETS), /发布目标之外的构建/)
  })
})

test('声明了三个目标却缺 Intel 包时拒绝', async (t) => {
  await withKeys(t, (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    assert.throws(() => prepare(fixture), /缺少构建清单.*mac-x64/)
  })
})

test('汇总目录里出现未声明目标的附件时拒绝', async (t) => {
  await withKeys(t, (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    const { output } = prepare(fixture, NOTES, TWO_TARGETS)
    write(join(output, 'appcast-x64.xml'), '<rss/>')
    assert.throws(
      () => validateUpdateAssets(output, { plan, notes: NOTES, targets: TWO_TARGETS }),
      /意外文件/
    )
  })
})

test('三个构建的产物被汇总为一份完整的附件集', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, manifests, output } = prepare(fixture)
  assert.deepEqual([...assets].sort(), [
    'appcast-arm64.xml',
    'appcast-x64.xml',
    'demo-app-1.2.3-mac-arm64.dmg',
    'demo-app-1.2.3-mac-arm64.zip',
    'demo-app-1.2.3-mac-x64.dmg',
    'demo-app-1.2.3-mac-x64.zip',
    'demo-app-1.2.3-win-x64-setup.exe',
    'demo-app-1.2.3-win-x64-setup.exe.blockmap',
    'latest.yml',
    'release-notes-v1.2.3.md'
  ])
  assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
  assert.equal(Object.keys(manifests).length, TARGETS.length)
})

test('缺少 blockmap 时也能通过', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  rmSync(join(fixture.root, 'installer-win-x64', 'demo-app-1.2.3-win-x64-setup.exe.blockmap'))
  assert.equal(prepare(fixture).assets.length, 9)
})

test('各平台更新日志不一致时拒绝', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  for (const options of [{ macNotes: '另一个版本' }, { winNotes: '另一个版本' }]) {
    const fixture = buildFixture(options)
    process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
    assert.throws(() => prepare(fixture), /日志|发布说明/)
  }
})

test('Windows 安装包被改动时拒绝', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  writeFileSync(
    join(fixture.root, 'installer-win-x64', 'demo-app-1.2.3-win-x64-setup.exe'),
    randomBytes(800)
  )
  assert.throws(() => prepare(fixture), /SHA-512/)
})

test('构建清单与当前配置不一致时拒绝', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  json(join(fixture.root, 'installer-win-x64', 'erk-manifest-win32-x64.json'), {
    baseName: 'other-app',
    version: '1.2.3',
    repository
  })
  assert.throws(() => prepare(fixture), /构建清单/)
})

test('产物目录里出现意外文件时拒绝', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  write(join(fixture.root, 'installer-win-x64', 'extra.txt'), 'x')
  assert.throws(() => prepare(fixture), /意外 artifact/)
})

test('汇总目录多出文件或与发布说明不一致时拒绝', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { output } = prepare(fixture)
  assert.throws(() => validateUpdateAssets(output, { plan, notes: '不同的说明' }), /不一致/)
  write(join(output, 'surprise.txt'), 'x')
  assert.throws(() => validateUpdateAssets(output, { plan, notes: NOTES }), /意外文件/)
})

test('构建清单记录的最低系统版本参与 appcast 校验', (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { output, manifests } = prepare(fixture)
  assert.equal(manifests['darwin-arm64'].minimumSystemVersion, '13.0')
  // 发布计划的默认值与构建时不一致，必须以清单为准才能通过。
  const raised = { ...plan, deploymentTarget: '14.0' }
  assert.throws(() => validateUpdateAssets(output, { plan: raised, notes: NOTES }), /appcast 格式/)
  validateUpdateAssets(output, {
    plan: raised,
    notes: NOTES,
    appcasts: { arm64: { minimumSystemVersion: '13.0' }, x64: { minimumSystemVersion: '13.0' } }
  })
})

test('validateLatestYml 拒绝 URL 带路径或查询串的清单', (t) => {
  const fixture = buildFixture()
  const win = join(fixture.root, 'installer-win-x64')
  const data = yaml.load(readFileSync(join(win, 'latest.yml'), 'utf8'))
  for (const url of ['../x.exe', 'x.exe?v=1', 'sub/x.exe']) {
    write(join(win, 'latest.yml'), yaml.dump({ ...data, files: [{ ...data.files[0], url }] }))
    assert.throws(() =>
      validateLatestYml(win, { version: plan.version, baseName: plan.baseName, notes: NOTES })
    )
  }
})
