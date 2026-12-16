// 不变量 4/9 与计划文件自描述性的缺口回归：parseReleasePlan 的字段级校验、
// 六个目标的文件名对任意合法包名与版本互不冲突。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { renderReleaseBody } from '../../../src/lib/release/github-release.mjs'
import { checksumsCommand, publishCommand } from '../../../src/lib/release/release-commands.mjs'
import { parseReleasePlan, verifyPlannedAssets } from '../../../src/lib/release/release-plan.mjs'
import { artifactNames, artifactTemplates } from '../../../src/lib/plan/plan.mjs'
import { tempDir, write } from '../../helpers.mjs'

const VALID = {
  planVersion: 1,
  kitVersion: '1.4.0',
  repository: { owner: 'octo', repo: 'app' },
  version: '1.2.3',
  baseName: 'demo-app',
  productName: 'Demo App',
  commit: 'a'.repeat(40),
  body: '说明',
  targets: ['win-x64'],
  compatibility: null,
  files: [{ name: 'release-notes-v1.2.3.md', size: 10, sha256: 'b'.repeat(64) }]
}

test('发布计划的格式版本与字段逐项校验', () => {
  assert.equal(parseReleasePlan(JSON.stringify(VALID)).version, '1.2.3')
  // 整个文件不是对象时同样拒绝。
  assert.throws(() => parseReleasePlan(JSON.stringify(['nope'])), /格式版本不受支持/)
  for (const [name, change, message] of [
    ['格式版本', { planVersion: 2 }, /格式版本不受支持/],
    ['缺必填字段', { version: undefined }, /缺少 version/],
    ['版本号无效', { version: '1.0' }, /版本号无效/],
    ['仓库缺 owner', { repository: { repo: 'app' } }, /目标仓库/],
    ['仓库含斜杠', { repository: { owner: 'octo/x', repo: 'app' } }, /目标仓库/],
    ['提交号无效', { commit: 'zz'.repeat(20) }, /提交号无效/],
    ['附件缺 sha256', { files: [{ name: 'a.zip', size: 1 }] }, /附件记录无效/],
    [
      '附件 sha256 非十六进制',
      { files: [{ name: 'a.zip', size: 1, sha256: 'z'.repeat(64) }] },
      /附件记录无效/
    ],
    [
      '附件大小为 0',
      { files: [{ name: 'a.zip', size: 0, sha256: 'b'.repeat(64) }] },
      /附件记录无效/
    ],
    [
      '附件名含路径',
      { files: [{ name: '../a.zip', size: 1, sha256: 'b'.repeat(64) }] },
      /附件记录无效/
    ],
    [
      '附件名是校验和文件',
      { files: [{ name: 'SHA256SUMS.txt', size: 1, sha256: 'b'.repeat(64) }] },
      /附件记录无效/
    ],
    ['没有附件', { files: [] }, /没有附件/]
  ]) {
    const patched = { ...VALID, ...change }
    assert.throws(() => parseReleasePlan(JSON.stringify(patched)), message, name)
  }
})

// 07-A1：targets 与 compatibility 此前完全不校验，损坏或手工编辑的计划会在
// assertPlannedBody 处以裸 TypeError 炸开，或渲染出 undefined 的平台标签。
test('发布计划里的 targets 与 compatibility 必须合法', () => {
  assert.deepEqual(parseReleasePlan(JSON.stringify(VALID)).targets, ['win-x64'])
  assert.equal(parseReleasePlan(JSON.stringify(VALID)).compatibility, null)
  for (const [name, change, message] of [
    ['targets 缺省', { targets: undefined }, /发布目标/],
    ['targets 是字符串', { targets: 'win-x64' }, /发布目标/],
    ['targets 是空数组', { targets: [] }, /发布目标/],
    ['targets 含未知目标 id', { targets: ['win-x64', 'dos-x64'] }, /发布目标/],
    ['compatibility 是数字', { compatibility: 42 }, /兼容性结论/]
  ]) {
    const patched = { ...VALID, ...change }
    assert.throws(() => parseReleasePlan(JSON.stringify(patched)), message, name)
  }
})

test('属性：每个 macOS 构建版本必须对应一个 appcast 附件', async () => {
  const directory = tempDir('erk-plan-build-version-')
  const name = VALID.files[0].name
  const notes = Buffer.from('release notes')
  write(join(directory, name), notes)
  const files = [
    { name, size: notes.length, sha256: createHash('sha256').update(notes).digest('hex') }
  ]
  await fc.assert(
    fc.asyncProperty(fc.constantFrom('arm64', 'x64'), fc.nat(), async (arch, build) => {
      const text = JSON.stringify({
        ...VALID,
        files,
        buildVersions: { [`mac-${arch}`]: `1.0.${build}` }
      })
      await assert.rejects(
        verifyPlannedAssets(directory, parseReleasePlan(text)),
        /附件清单里没有 appcast/
      )
    })
  )
})

// febba16：发布计划绑定实际附件，演练和发布在写出校验和或调用发布器前必须通过同一份核对。
test('属性：演练与计划发布对一致字节放行，对任意单字节变化拒绝', async (t) => {
  const directory = tempDir('erk-verified-release-')
  const attachments = join(directory, 'assets')
  const name = VALID.files[0].name
  const file = join(attachments, name)
  const planFile = join(directory, 'release-plan.json')
  const checksums = join(attachments, 'SHA256SUMS.txt')
  const release = t.mock.fn()
  await fc.assert(
    fc.asyncProperty(
      fc.uint8Array({ minLength: 1, maxLength: 512 }),
      fc.nat(),
      async (bytes, index) => {
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const notes = Buffer.from(bytes)
        const body = renderReleaseBody({
          ...VALID,
          notes: notes.toString('utf8'),
          platforms: ['Windows x64']
        })
        write(file, notes)
        write(
          planFile,
          JSON.stringify({
            ...VALID,
            body,
            targets: ['win-x64'],
            files: [{ name, size: bytes.length, sha256 }]
          })
        )
        await checksumsCommand(attachments, undefined, { planFile })
        assert.equal(readFileSync(checksums, 'utf8'), `${sha256}  ${name}\n`)
        await publishCommand(attachments, undefined, { planFile, publish: release })
        assert.equal(release.mock.callCount(), 1)
        release.mock.resetCalls()
        bytes[index % bytes.length] ^= 1
        write(file, Buffer.from(bytes))
        await assert.rejects(checksumsCommand(attachments, undefined, { planFile }), /SHA-256/)
        await assert.rejects(
          publishCommand(attachments, undefined, { planFile, publish: release }),
          /SHA-256/
        )
        assert.equal(release.mock.callCount(), 0)
        assert.equal(readFileSync(checksums, 'utf8'), `${sha256}  ${name}\n`)
      }
    ),
    { numRuns: 16 }
  )
})

test('属性：打包模板与六个目标的发布计划接受相同的文件名', () => {
  const segment = fc.string({ unit: fc.constantFrom(...'aZ09.-_'), maxLength: 64 })
  fc.assert(
    fc.property(
      segment,
      fc.nat(99999),
      fc.constantFrom('..', '-', ''),
      (suffix, patch, separator) => {
        const baseName = `demo${separator}${suffix}`
        const version = `1.2.${patch}`
        const names = artifactNames(baseName, version)
        const templates = artifactTemplates(baseName)
        const expand = (platform, arch, ext) =>
          templates[platform]
            .replace('${version}', version)
            .replace('${arch}', arch)
            .replace('${ext}', ext)
        const installers = ['arm64', 'x64'].flatMap((arch) => [
          [expand('mac', arch, 'zip'), names.mac(arch).zip],
          [expand('mac', arch, 'dmg'), names.mac(arch).dmg],
          [expand('win', arch, 'exe'), names.win(arch).exe],
          [
            expand('linux', arch === 'x64' ? 'x86_64' : arch, 'AppImage'),
            names.linux(arch).appImage
          ]
        ])
        for (const [built, published] of installers) assert.equal(built, published)
        const uniqueNames = ['mac', 'win', 'linux'].flatMap((platform) =>
          ['arm64', 'x64'].flatMap((arch) => Object.values(names[platform](arch)))
        )
        uniqueNames.push(names.notes)
        assert.equal(uniqueNames.filter((name) => name === 'latest.yml').length, 2)
        assert.equal(new Set(uniqueNames).size, uniqueNames.length - 1)
        const files = [...installers.map(([, name]) => name), names.notes].map((name) => ({
          name,
          size: 1,
          sha256: 'b'.repeat(64)
        }))
        const plan = { ...VALID, baseName, version, files }
        assert.deepEqual(parseReleasePlan(JSON.stringify(plan)).files, files)
        const duplicate = { ...plan, files: [...files, files[0]] }
        assert.throws(() => parseReleasePlan(JSON.stringify(duplicate)), /附件名重复/)
      }
    ),
    { examples: [['app', 0, '..']] }
  )
})
