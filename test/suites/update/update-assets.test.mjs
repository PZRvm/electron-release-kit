import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import fc from 'fast-check'
import { resolveTargets } from '../../../src/lib/config/config.mjs'
import {
  prepareUpdateAssets,
  validateChannelYml,
  validateUpdateAssets
} from '../../../src/lib/update/update-assets.mjs'
import {
  ALL_TARGETS,
  BASE_TARGETS,
  LINUX_ONLY,
  NOTES,
  TWO_TARGETS,
  WIN_ONLY,
  buildFixture,
  plan,
  repository,
  sha512
} from '../../fixtures/release-assets.mjs'
import { json, write } from '../../helpers.mjs'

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
    if (previous === undefined) delete process.env.SPARKLE_PUBLIC_ED_KEY
    else process.env.SPARKLE_PUBLIC_ED_KEY = previous
  })
}

// 独立列出发布附件的契约，避免改了命名实现后测试也跟着生成错误的期望。
const assetsByTarget = {
  'mac-arm64': [
    'appcast-arm64.xml',
    'demo-app-1.2.3-mac-arm64.dmg',
    'demo-app-1.2.3-mac-arm64.zip'
  ],
  'mac-x64': ['appcast-x64.xml', 'demo-app-1.2.3-mac-x64.dmg', 'demo-app-1.2.3-mac-x64.zip'],
  'win-x64': [X64_EXE, `${X64_EXE}.blockmap`, 'latest.yml'],
  'win-arm64': [ARM64_EXE, `${ARM64_EXE}.blockmap`, 'latest.yml'],
  'linux-x64': ['demo-app-1.2.3-linux-x86_64.AppImage', 'latest-linux.yml'],
  'linux-arm64': ['demo-app-1.2.3-linux-arm64.AppImage', 'latest-linux-arm64.yml']
}

test('穷举 63 种非空发布目标：只包含各目标所需的附件，Windows 共用一份清单', async (t) => {
  withoutPublicKey(t)
  for (let mask = 1; mask < 2 ** ALL_TARGETS.length; mask++) {
    const targets = ALL_TARGETS.filter((_, index) => mask & (1 << index))
    const fixture = buildFixture({ targets })
    if (targets.some(({ platform }) => platform === 'darwin')) {
      process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
    } else {
      delete process.env.SPARKLE_PUBLIC_ED_KEY
    }
    const { assets, manifests, output } = await prepare(fixture, NOTES, targets)
    const files = [
      ...new Set(['release-notes-v1.2.3.md', ...targets.flatMap(({ id }) => assetsByTarget[id])])
    ].sort()
    assert.deepEqual([...assets].sort(), files)
    assert.deepEqual(readdirSync(output).sort(), files)
    assert.deepEqual(
      Object.keys(manifests).sort(),
      targets.map(({ platform, arch }) => `${platform}-${arch}`).sort()
    )
  }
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

test('发布说明缺失或与任一平台的发布说明不一致时拒绝', async (t) => {
  withoutPublicKey(t)
  const name = 'release-notes-v1.2.3.md'
  const missing = buildFixture({ targets: WIN_ONLY })
  rmSync(join(missing.root, 'installer-win-x64', name))
  await assert.rejects(prepare(missing, NOTES, WIN_ONLY), /缺少普通附件.*release-notes/)

  for (const options of [
    { macNotes: '另一个版本' },
    { winNotes: '另一个版本' },
    { targets: LINUX_ONLY, linuxNotes: '另一个版本' }
  ]) {
    const fixture = buildFixture(options)
    process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
    await assert.rejects(prepare(fixture, NOTES, options.targets ?? BASE_TARGETS), /日志|发布说明/)
  }
  const fixture = buildFixture({ targets: WIN_ONLY })
  write(join(fixture.root, 'installer-win-arm64', name), '另一个版本')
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

test('属性：任一 Windows 架构的安装包字节变化都会导致校验失败', async (t) => {
  withoutPublicKey(t)
  await fc.assert(
    fc.asyncProperty(fc.boolean(), fc.integer({ min: 0, max: 799 }), async (arm64, offset) => {
      const arch = arm64 ? 'arm64' : 'x64'
      const fixture = buildFixture({ targets: WIN_ONLY })
      const installer = join(fixture.root, `installer-win-${arch}`, arm64 ? ARM64_EXE : X64_EXE)
      const bytes = readFileSync(installer)
      bytes[offset] ^= 1
      writeFileSync(installer, bytes)
      await assert.rejects(prepare(fixture, NOTES, WIN_ONLY), new RegExp(`SHA-512.*${arch}`))
    }),
    {
      numRuns: 16,
      examples: [
        [true, 0],
        [false, 799]
      ]
    }
  )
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

// 03-B3：writeManifest 的临时文件在进程被杀时会残留在产物目录（.erk-manifest-*.tmp）。
// 它不是产物，但也不该让之后每次 collect 都失败：意外 artifact 检查忽略它。
test('清单原子写的临时文件残留时不算意外 artifact', async (t) => {
  t.after(() => delete process.env.SPARKLE_PUBLIC_ED_KEY)
  const fixture = buildFixture()
  process.env.SPARKLE_PUBLIC_ED_KEY = fixture.keys.publicKey
  write(
    join(fixture.root, 'installer-win-x64', '.erk-manifest-win32-x64.1a2b3c4d5e6f.tmp'),
    '{ 残留的半截 JSON'
  )
  const { assets } = await prepare(fixture)
  assert.ok(assets.includes(X64_EXE))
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
