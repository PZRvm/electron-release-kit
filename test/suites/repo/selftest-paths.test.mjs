import assert from 'node:assert/strict'
import test from 'node:test'
import { needsHeavyTests } from '../../../.github/scripts/selftest-paths.mjs'

test('已完整确认的纯文档、许可证和格式配置改动只跑轻量检查', () => {
  const files = ['AGENTS.md', 'docs/en/development.md', 'LICENSE', '.prettierignore', '.prettierrc']
  assert.equal(
    needsHeavyTests(
      files.map((filename) => ({ filename })),
      true
    ),
    false
  )
})

test('发布说明、fixture、工作流、锁文件和不完整的文件列表都跑全量检查', () => {
  for (const filename of [
    'examples/plain/changelogs/release-notes-v0.0.1.md',
    'test/fixtures/release-notes-v1.0.1.md',
    '.github/workflows/release.yml',
    'package-lock.json'
  ]) {
    assert.equal(needsHeavyTests([{ filename: 'docs/readme.md' }, { filename }], true), true)
  }
  assert.equal(needsHeavyTests([{ filename: 'AGENTS.md' }], false), true)
  assert.equal(needsHeavyTests([], true), true)
})

test('代码文件改名为文档时仍然跑全量检查', () => {
  const renamed = { filename: 'docs/example.md', status: 'renamed' }
  assert.equal(needsHeavyTests([{ ...renamed, previous_filename: 'src/example.mjs' }], true), true)
  assert.equal(needsHeavyTests([renamed], true), true)
  assert.equal(needsHeavyTests([{ ...renamed, previous_filename: 'docs/old.md' }], true), false)
})
