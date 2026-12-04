import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultConfig } from '../src/lib/config.mjs'
import { checkVersion } from '../src/lib/version-gate.mjs'
import { commitAll, gitIn, initRepo, json, tempDir, write } from './helpers.mjs'

function project(version = '1.0.0') {
  const dir = tempDir('erk-gate-')
  initRepo(dir)
  write(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'demo-app', version, main: 'index.js' }, null, 2)}\n`
  )
  write(join(dir, 'index.js'), '')
  write(join(dir, 'src', 'main.js'), 'app\n')
  write(join(dir, 'changelogs', `release-notes-v${version}.md`), '## 改进\n- 首个版本')
  commitAll(dir, `app ${version}`)
  return dir
}

test('没有标签时需要发布', () => {
  const result = checkVersion({ config: defaultConfig(), cwd: project() })
  assert.equal(result.publish, true)
  assert.equal(result.version, '1.0.0')
  assert.equal(result.baseName, 'demo-app')
})

test('标签指向当前提交时允许重试发布', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  assert.equal(checkVersion({ config: defaultConfig(), cwd: dir }).publish, true)
})

test('标签在别的提交且只有文档变化时跳过发布', () => {
  const dir = project()
  gitIn(dir, 'tag', '-a', 'v1.0.0', '-m', 'release')
  write(join(dir, 'README.md'), '# docs\n')
  write(join(dir, 'docs', 'guide.md'), '文档')
  commitAll(dir, 'docs only')
  const result = checkVersion({ config: defaultConfig(), cwd: dir })
  assert.equal(result.publish, false)
  assert.match(result.reason, /跳过/)
})

test('标签在别的提交且打包输入变化时要求更新版本', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'src', 'main.js'), 'changed\n')
  commitAll(dir, 'app change')
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: dir }),
    /v1.0.0 已被使用且应用或打包文件发生变化.*src\/main\.js/
  )
})

test('关闭默认排除表后，任何变化都要求更新版本', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'README.md'), '# docs\n')
  commitAll(dir, 'docs only')
  const config = defaultConfig()
  config.releaseInputs.ignore = []
  assert.throws(() => checkVersion({ config, cwd: dir }), /已被使用/)
})

test('版本低于已有标签时拒绝', () => {
  const dir = project('1.0.0')
  write(join(dir, 'src', 'main.js'), 'v2\n')
  commitAll(dir, 'bump prep')
  gitIn(dir, 'tag', 'v1.1.0')
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /低于已有版本 1\.1\.0/)
})

test('演练模式不参考标签', () => {
  const dir = project()
  gitIn(dir, 'tag', 'v1.0.0')
  write(join(dir, 'src', 'main.js'), 'changed\n')
  commitAll(dir, 'app change')
  assert.equal(checkVersion({ config: defaultConfig(), cwd: dir, dryRun: true }).publish, true)
})

test('package-lock.json 版本不一致时拒绝', () => {
  const dir = project()
  json(join(dir, 'package-lock.json'), { version: '0.9.0', packages: { '': { version: '0.9.0' } } })
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /版本不一致/)
})

test('非稳定版本号或不能用作文件名的包名时拒绝，可用 artifacts.baseName 解决', () => {
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: project('1.0.0-beta.1') }),
    /稳定版本号/
  )
  const dir = tempDir('erk-gate-')
  initRepo(dir)
  write(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: '@scope/demo-app', version: '1.0.0' })}\n`
  )
  write(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), '说明')
  commitAll(dir, 'init')
  assert.throws(() => checkVersion({ config: defaultConfig(), cwd: dir }), /artifacts\.baseName/)
  const config = defaultConfig()
  config.artifacts.baseName = 'demo-app'
  assert.equal(checkVersion({ config, cwd: dir }).baseName, 'demo-app')
})

test('发布说明缺失时在门禁阶段就报错', () => {
  const dir = project()
  assert.throws(
    () => checkVersion({ config: defaultConfig(), cwd: join(dir, 'src') }),
    (error) => error.code === 'ENOENT'
  )
})
