// 不变量 4/9 与计划文件自描述性的缺口回归：parseReleasePlan 的字段级校验、
// 六个目标的文件名对任意合法包名与版本互不冲突。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { parseReleasePlan, verifyPlannedAssets } from '../src/lib/release/release-plan.mjs'
import { artifactNames } from '../src/lib/plan/plan.mjs'
import { tempDir, write } from './helpers.mjs'

const VALID = {
  planVersion: 1,
  kitVersion: '1.4.0',
  repository: { owner: 'octo', repo: 'app' },
  version: '1.2.3',
  baseName: 'demo-app',
  productName: 'Demo App',
  commit: 'a'.repeat(40),
  body: '说明',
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

test('六个目标的文件名互不冲突（任意合法包名与版本）', () => {
  for (const baseName of ['demo-app', 'a', 'my_app.v2', 'App-Name_3']) {
    for (const version of ['0.0.1', '1.2.3', '10.20.30']) {
      const names = artifactNames(baseName, version)
      const all = [
        ...['arm64', 'x64'].flatMap((arch) => Object.values(names.mac(arch))),
        ...['x64', 'arm64'].flatMap((arch) => Object.values(names.win(arch))),
        ...['x64', 'arm64'].flatMap((arch) => Object.values(names.linux(arch))),
        names.notes
      ]
      // 唯一允许的重名是 Windows 两个架构共用的 latest.yml；其余名字必须两两不同。
      const counts = new Map()
      for (const name of all) counts.set(name, (counts.get(name) || 0) + 1)
      for (const [name, count] of counts) {
        const shared = name === names.win('x64').latest
        assert.equal(count, shared ? 2 : 1, `${baseName}@${version}: ${name} 出现 ${count} 次`)
      }
    }
  }
})
