import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import { findReleaseNotesFile, readReleaseNotes } from '../../../src/lib/update/release-notes.mjs'
import { tempDir, write } from '../../helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const notes = defaultConfig().releaseNotes

test('默认模板同时匹配直接路径与任意层级的月份目录', () => {
  const dir = tempDir('erk-notes-')
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), 'a')
  assert.ok(
    findReleaseNotesFile(notes.file, '1.0.0', dir).endsWith('changelogs/release-notes-v1.0.0.md')
  )
  const nested = tempDir('erk-notes-')
  write(join(nested, 'changelogs', '2026-12', 'release-notes-v1.0.0.md'), 'a')
  write(join(nested, 'node_modules', 'changelogs', 'release-notes-v1.0.0.md'), 'x')
  assert.ok(findReleaseNotesFile(notes.file, '1.0.0', nested).includes('2026-12'))
  assert.equal(findReleaseNotesFile(notes.file, '2.0.0', nested), null)
})

test('同名文件跨目录重复时拒绝猜测', () => {
  const dir = tempDir('erk-notes-')
  write(join(dir, 'changelogs', '2026-11', 'release-notes-v1.0.0.md'), 'a')
  write(join(dir, 'changelogs', '2026-12', 'release-notes-v1.0.0.md'), 'b')
  assert.throws(() => findReleaseNotesFile(notes.file, '1.0.0', dir), /找到 2 份/)
})

test('属性：通配符剪枝保留 0 个、1 个或多个匹配，且 ** 可匹配零层', () => {
  const paths = [
    ['pkg-a'],
    ['pkg-a', 'nested'],
    ['pkg-b', 'nested', 'deep'],
    ['app-c'],
    ['app-c', 'pkg-d'],
    ['pkg-b', '.git'],
    ['pkg-c', 'node_modules']
  ]
  fc.assert(
    fc.property(fc.subarray(paths), fc.boolean(), (directories, recursive) => {
      const root = tempDir('erk-notes-property-')
      const version = '1.0.0'
      const name = `notes-v${version}.md`
      for (const parts of directories) write(join(root, ...parts, name), 'notes')
      const pattern = recursive ? 'pkg-?/**/notes-v<version>.md' : 'pkg-?/notes-v<version>.md'
      const expected = directories.filter(
        ([first, ...rest]) =>
          first.startsWith('pkg-') &&
          !rest.some((part) => part === '.git' || part === 'node_modules') &&
          (recursive || rest.length === 0)
      )
      const find = () => findReleaseNotesFile(pattern, version, root)
      if (expected.length > 1) {
        assert.throws(find, new RegExp(`找到 ${expected.length} 份`))
      } else {
        assert.equal(find(), expected.length ? join(root, ...expected[0], name) : null)
      }
    })
  )
})

test('去掉 BOM 与 frontmatter，统一换行', () => {
  const dir = tempDir('erk-notes-')
  write(
    join(dir, 'changelogs', 'release-notes-v1.0.0.md'),
    '\uFEFF---\r\ndescription: 说明\r\n---\r\n## 改进\r\n- 第一条\r\n- 第二条\r\n'
  )
  const result = readReleaseNotes('1.0.0', notes, { root: dir, repository })
  assert.equal(result.body, '## 改进\n- 第一条\n- 第二条')
  assert.equal(result.source, 'file')
})

test('严格模式下缺失即报错，非严格模式回退为带发布页链接的说明', () => {
  const dir = tempDir('erk-notes-')
  assert.throws(() => readReleaseNotes('1.0.0', notes, { root: dir, repository }), /缺少发布说明/)
  const fallback = readReleaseNotes('1.0.0', { ...notes, strict: false }, { root: dir, repository })
  assert.equal(fallback.source, 'fallback')
  assert.match(fallback.body, /https:\/\/github\.com\/octo\/app\/releases\/tag\/v1\.0\.0/)
})

test('正文为空或超长都报错', () => {
  const dir = tempDir('erk-notes-')
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), '---\ndescription: x\n---\n')
  assert.throws(() => readReleaseNotes('1.0.0', notes, { root: dir, repository }), /必须为 1—12000/)
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), 'x'.repeat(12001))
  assert.throws(() => readReleaseNotes('1.0.0', notes, { root: dir, repository }), /必须为 1—12000/)
})

test('不含通配符的模板直接定位文件', () => {
  const dir = tempDir('erk-notes-')
  write(join(dir, 'docs', 'notes-2.0.0.md'), '正文')
  const result = readReleaseNotes(
    '2.0.0',
    { ...notes, file: 'docs/notes-<version>.md' },
    { root: dir, repository }
  )
  assert.equal(result.body, '正文')
})
