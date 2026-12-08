import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import fc from 'fast-check'
import { resolveTargets } from '../src/lib/config/config.mjs'
import {
  prepareUpdateAssets,
  validateChannelYml,
  validateUpdateAssets
} from '../src/lib/update/update-assets.mjs'
import {
  ALL_TARGETS,
  BASE_TARGETS,
  LINUX_ONLY,
  MAC_ONLY,
  NOTES,
  TWO_TARGETS,
  WIN_LINUX,
  WIN_ONLY,
  buildFixture,
  plan,
  repository,
  sha512
} from './fixtures/release-assets.mjs'
import { json, write } from './helpers.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const X64_EXE = 'demo-app-1.2.3-win-x64-setup.exe'
const ARM64_EXE = 'demo-app-1.2.3-win-arm64-setup.exe'

async function prepare(fixture, notes = NOTES, targets = BASE_TARGETS) {
  const output = join(fixture.root, 'release-assets')
  const result = await prepareUpdateAssets(fixture.root, output, plan, notes, targets)
  return { ...result, output }
}

const withKeys = async (t, run) => {
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  return run(fixture)
}

// 临时清掉环境里的 Sparkle 公钥：只发 Windows / Linux 的发布流程不应该依赖它。
function withoutPublicKey(t) {
  const previous = process.env.SPARKLE_PUBLIC_ED_KEY
  delete process.env.SPARKLE_PUBLIC_ED_KEY
  t.after(() => {
    if (previous !== undefined) process.env.SPARKLE_PUBLIC_ED_KEY = previous
  })
}

test('只声明两个目标时，没有 Intel 包也能汇总成一份完整的附件集', async (t) => {
  await withKeys(t, async (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    const { assets, manifests, output } = await prepare(fixture, NOTES, TWO_TARGETS)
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

test('只发 Windows：没有 macOS 产物、没有 Sparkle 公钥也能汇总成一份完整的附件集', async (t) => {
  withoutPublicKey(t)
  const fixture = buildFixture({ targets: WIN_ONLY })
  const { assets, manifests, output } = await prepare(fixture, NOTES, WIN_ONLY)
  assert.deepEqual([...assets].sort(), [
    'demo-app-1.2.3-win-arm64-setup.exe',
    'demo-app-1.2.3-win-arm64-setup.exe.blockmap',
    'demo-app-1.2.3-win-x64-setup.exe',
    'demo-app-1.2.3-win-x64-setup.exe.blockmap',
    'latest.yml',
    'release-notes-v1.2.3.md'
  ])
  assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
  assert.deepEqual(Object.keys(manifests).sort(), ['win32-arm64', 'win32-x64'])
  // Windows 两个架构共用一份清单，x64 排在最前。
  const data = yaml.load(readFileSync(join(output, 'latest.yml'), 'utf8'))
  assert.deepEqual(
    data.files.map((entry) => entry.url),
    [X64_EXE, ARM64_EXE]
  )
})

test('属性：过渡期 latest.yml 的 x64 在前，由文件名后缀决定', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('x64', 'x86_64'),
      fc.nat(9999),
      fc.boolean(),
      async (token, id, currentIsX64) => {
        const baseName = `demo-${token}-${id}`
        const current = WIN_ONLY[currentIsX64 ? 0 : 1]
        const previous = WIN_ONLY[currentIsX64 ? 1 : 0]
        const targets = [current]
        const { root } = buildFixture({ targets, baseName })
        const carriedDir = join(root, 'previous')
        const from = '1.2.2'
        const url = `${baseName}-${from}-win-${previous.arch}-setup.exe`
        const installer = write(join(carriedDir, url), 'previous installer')
        const carried = {
          carriedDir,
          carried: [{ name: url, from }],
          entries: { 'latest.yml': { entries: [{ url, sha512: sha512(installer) }] } }
        }
        const output = join(root, 'release-assets')
        await prepareUpdateAssets(root, output, { ...plan, baseName }, NOTES, targets, carried)
        const { files } = yaml.load(readFileSync(join(output, 'latest.yml'), 'utf8'))
        assert.deepEqual(
          files.map((file) => file.url),
          [
            `${baseName}-${currentIsX64 ? plan.version : from}-win-x64-setup.exe`,
            `${baseName}-${currentIsX64 ? from : plan.version}-win-arm64-setup.exe`
          ]
        )
      }
    ),
    { numRuns: 20, examples: [['x64', 0, false]] }
  )
})

test('只发 macOS：汇总与校验都不涉及 electron-updater 的清单', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture({ targets: MAC_ONLY })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, manifests, output } = await prepare(fixture, NOTES, MAC_ONLY)
  assert.deepEqual([...assets].sort(), [
    'appcast-arm64.xml',
    'appcast-x64.xml',
    'demo-app-1.2.3-mac-arm64.dmg',
    'demo-app-1.2.3-mac-arm64.zip',
    'demo-app-1.2.3-mac-x64.dmg',
    'demo-app-1.2.3-mac-x64.zip',
    'release-notes-v1.2.3.md'
  ])
  assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
  assert.deepEqual(Object.keys(manifests).sort(), ['darwin-arm64', 'darwin-x64'])
})

test('只发 Linux、或 Windows 与 Linux 混搭：各自的更新清单逐份校验', async (t) => {
  withoutPublicKey(t)
  for (const [targets, manifests, files] of [
    [
      LINUX_ONLY,
      ['linux-arm64', 'linux-x64'],
      [
        'demo-app-1.2.3-linux-arm64.AppImage',
        'demo-app-1.2.3-linux-x86_64.AppImage',
        'latest-linux-arm64.yml',
        'latest-linux.yml'
      ]
    ],
    [
      WIN_LINUX,
      ['linux-x64', 'win32-arm64'],
      [
        'demo-app-1.2.3-linux-x86_64.AppImage',
        'demo-app-1.2.3-win-arm64-setup.exe',
        'demo-app-1.2.3-win-arm64-setup.exe.blockmap',
        'latest-linux.yml',
        'latest.yml'
      ]
    ]
  ]) {
    const fixture = buildFixture({ targets })
    const { assets, manifests: found, output } = await prepare(fixture, NOTES, targets)
    assert.deepEqual(Object.keys(found).sort(), manifests)
    for (const file of [...files, 'release-notes-v1.2.3.md']) {
      assert.ok(assets.includes(file), `缺少 ${file}`)
    }
    assert.equal(assets.length, files.length + 1)
    assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
  }
})

test('发布说明是每个平台都要带的附件：缺失或与其它平台不一致时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const notes = 'release-notes-v1.2.3.md'
  // Windows / Linux 的产物目录里没有发布说明。
  const missing = buildFixture({ targets: WIN_ONLY })
  rmSync(join(missing.root, 'installer-win-x64', notes))
  await assert.rejects(prepare(missing, NOTES, WIN_ONLY), /缺少普通附件.*release-notes/)

  // 各平台的发布说明必须逐字一致。
  const mismatch = buildFixture({ targets: LINUX_ONLY, linuxNotes: '另一个版本' })
  await assert.rejects(prepare(mismatch, NOTES, LINUX_ONLY), /日志|发布说明/)
  const fixture = buildFixture({ targets: WIN_ONLY })
  write(join(fixture.root, 'installer-win-arm64', notes), '另一个版本')
  await assert.rejects(prepare(fixture, NOTES, WIN_ONLY), /日志不一致/)
})

test('没声明的目标即使构建过也不能悄悄发布', async (t) => {
  await withKeys(t, async (fixture) => {
    await assert.rejects(prepare(fixture, NOTES, TWO_TARGETS), /发布目标之外的构建/)
  })
})

test('声明了三个目标却缺 Intel 包时拒绝', async (t) => {
  await withKeys(t, async (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    await assert.rejects(prepare(fixture), /缺少构建清单.*mac-x64/)
  })
})

test('汇总目录里出现未声明目标的附件时拒绝', async (t) => {
  await withKeys(t, async (fixture) => {
    rmSync(join(fixture.root, 'installer-mac-x64'), { recursive: true })
    const { output } = await prepare(fixture, NOTES, TWO_TARGETS)
    write(join(output, 'appcast-x64.xml'), '<rss/>')
    await assert.rejects(
      validateUpdateAssets(output, { plan, notes: NOTES, targets: TWO_TARGETS }),
      /意外文件/
    )
  })
})

test('三个构建的产物被汇总为一份完整的附件集', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, manifests, output } = await prepare(fixture)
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
  assert.equal(Object.keys(manifests).length, BASE_TARGETS.length)
})

test('缺少 blockmap 时也能通过', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  rmSync(join(fixture.root, 'installer-win-x64', 'demo-app-1.2.3-win-x64-setup.exe.blockmap'))
  assert.equal((await prepare(fixture)).assets.length, 9)
})

const TWO_WINDOWS = resolveTargets({
  targets: ['win-arm64', 'mac-x64', 'win-x64', 'mac-arm64']
})

// electron-updater 在 files 里取文件名含当前架构的第一个，找不到则取第一个，所以 x64 必须排在前面。
test('Windows 两个架构的更新清单合并成一份，x64 排在最前', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture({ targets: TWO_WINDOWS })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, output } = await prepare(fixture, NOTES, TWO_WINDOWS)
  const data = yaml.load(readFileSync(join(output, 'latest.yml'), 'utf8'))
  assert.deepEqual(
    data.files.map((entry) => entry.url),
    [X64_EXE, ARM64_EXE]
  )
  assert.equal(data.path, X64_EXE)
  assert.equal(data.sha512, data.files[0].sha512)
  assert.equal(data.releaseNotes, NOTES)
  assert.equal(assets.filter((file) => file === 'latest.yml').length, 1)
  assert.ok(assets.includes(ARM64_EXE))
})

test('Windows arm64 的安装包被改动时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture({ targets: TWO_WINDOWS })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  writeFileSync(join(fixture.root, 'installer-win-arm64', ARM64_EXE), randomBytes(800))
  await assert.rejects(prepare(fixture, NOTES, TWO_WINDOWS), /SHA-512.*arm64/)
})

test('汇总后的 Windows 清单多出未声明架构时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { output } = await prepare(fixture)
  const data = yaml.load(readFileSync(join(output, 'latest.yml'), 'utf8'))
  writeFileSync(
    join(output, 'latest.yml'),
    yaml.dump({ ...data, files: [data.files[0], { url: ARM64_EXE, sha512: 'x' }] })
  )
  await assert.rejects(
    validateUpdateAssets(output, { plan, notes: NOTES }),
    /更新清单的版本或文件错误/
  )
})

const WITH_LINUX = resolveTargets({
  targets: ['linux-arm64', 'win-x64', 'linux-x64', 'mac-arm64']
})

test('Linux 的每个架构各有一份更新清单', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture({ targets: WITH_LINUX })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, manifests } = await prepare(fixture, NOTES, WITH_LINUX)
  for (const file of [
    'demo-app-1.2.3-linux-x86_64.AppImage',
    'latest-linux.yml',
    'demo-app-1.2.3-linux-arm64.AppImage',
    'latest-linux-arm64.yml'
  ]) {
    assert.ok(assets.includes(file), `缺少 ${file}`)
  }
  assert.deepEqual(Object.keys(manifests).sort(), [
    'darwin-arm64',
    'linux-arm64',
    'linux-x64',
    'win32-x64'
  ])
})

test('声明全部目标时汇总为一份完整的附件集', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture({ targets: ALL_TARGETS })
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { assets, manifests, output } = await prepare(fixture, NOTES, ALL_TARGETS)
  assert.equal(assets.length, 16)
  assert.deepEqual(readdirSync(output).sort(), [...assets].sort())
  assert.equal(Object.keys(manifests).length, ALL_TARGETS.length)
})

test('各平台更新日志不一致时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  for (const options of [
    { macNotes: '另一个版本' },
    { winNotes: '另一个版本' },
    { targets: WITH_LINUX, linuxNotes: '另一个版本' }
  ]) {
    const fixture = buildFixture(options)
    process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
    await assert.rejects(prepare(fixture, NOTES, options.targets || BASE_TARGETS), /日志|发布说明/)
  }
})

test('Windows 安装包被改动时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  writeFileSync(
    join(fixture.root, 'installer-win-x64', 'demo-app-1.2.3-win-x64-setup.exe'),
    randomBytes(800)
  )
  await assert.rejects(prepare(fixture), /SHA-512/)
})

test('构建清单与当前配置不一致时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  json(join(fixture.root, 'installer-win-x64', 'erk-manifest-win32-x64.json'), {
    baseName: 'other-app',
    version: '1.2.3',
    repository
  })
  await assert.rejects(prepare(fixture), /构建清单/)
})

test('产物目录里出现意外文件时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  write(join(fixture.root, 'installer-win-x64', 'extra.txt'), 'x')
  await assert.rejects(prepare(fixture), /意外 artifact/)
})

test('汇总目录多出文件或与发布说明不一致时拒绝', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { output } = await prepare(fixture)
  await assert.rejects(validateUpdateAssets(output, { plan, notes: '不同的说明' }), /不一致/)
  write(join(output, 'surprise.txt'), 'x')
  await assert.rejects(validateUpdateAssets(output, { plan, notes: NOTES }), /意外文件/)
})

test('构建清单记录的最低系统版本参与 appcast 校验', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  const { output, manifests } = await prepare(fixture)
  assert.equal(manifests['darwin-arm64'].minimumSystemVersion, '13.0')
  // 发布计划的默认值与构建时不一致，必须以清单为准才能通过。
  const raised = { ...plan, deploymentTarget: '14.0' }
  await assert.rejects(validateUpdateAssets(output, { plan: raised, notes: NOTES }), /appcast 格式/)
  await validateUpdateAssets(output, {
    plan: raised,
    notes: NOTES,
    appcasts: { arm64: { minimumSystemVersion: '13.0' }, x64: { minimumSystemVersion: '13.0' } }
  })
})

test('validateChannelYml 拒绝 URL 带路径或查询串的清单', async () => {
  const fixture = buildFixture()
  const win = join(fixture.root, 'installer-win-x64')
  const data = yaml.load(readFileSync(join(win, 'latest.yml'), 'utf8'))
  for (const url of ['../x.exe', 'x.exe?v=1', 'sub/x.exe']) {
    write(join(win, 'latest.yml'), yaml.dump({ ...data, files: [{ ...data.files[0], url }] }))
    await assert.rejects(
      validateChannelYml(win, {
        file: 'latest.yml',
        files: [X64_EXE],
        version: plan.version,
        notes: NOTES
      })
    )
  }
})
