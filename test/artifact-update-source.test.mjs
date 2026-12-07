// T8a：从打包成品里读出实际写进应用的更新源，与发布计划比对；私有仓库明确拒绝。
// electron-builder 会把解析后的第一个 publish provider 写成 resources/app-update.yml（Windows / Linux），
// 应用以后就去那里查更新——成品里的更新源必须与发布计划一致，否则老用户收不到更新。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import {
  assertPublicRepository,
  assertUpdateSource,
  updateSourcePath
} from '../src/lib/update/update-source.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

function unpackedDir(extraYml, folder = 'win-unpacked') {
  const dir = mkdtempSync(join(tmpdir(), 'erk-app-update-'))
  const resources = join(dir, folder, 'resources')
  mkdirSync(resources, { recursive: true })
  writeFileSync(join(resources, 'app-update.yml'), extraYml)
  return dir
}

const expected = { owner: 'octo', repo: 'app' }

test('一致：provider/owner/repo 与发布计划相同即通过（额外键如 updaterCacheDirName 不影响）', () => {
  const dir = unpackedDir(
    yaml.dump({
      provider: 'github',
      owner: 'octo',
      repo: 'app',
      updaterCacheDirName: 'demo-app-updater'
    })
  )
  assert.equal(
    updateSourcePath(dir, 'win32', 'x64'),
    join(dir, 'win-unpacked', 'resources', 'app-update.yml')
  )
  assertUpdateSource({ outDir: dir, platform: 'win32', arch: 'x64', repository: expected })
})

test('解包目录名按架构与 win/linux 的 defaultArch 变化（electron-builder 的 getArchSuffix 规则）', () => {
  // 缺省 defaultArch 是 x64：arm64 带后缀，x64 不带。
  assert.equal(
    updateSourcePath('/out', 'win32', 'arm64'),
    join('/out', 'win-arm64-unpacked', 'resources', 'app-update.yml')
  )
  assert.equal(
    updateSourcePath('/out', 'linux', 'arm64'),
    join('/out', 'linux-arm64-unpacked', 'resources', 'app-update.yml')
  )
  assert.equal(
    updateSourcePath('/out', 'win32', 'x64'),
    join('/out', 'win-unpacked', 'resources', 'app-update.yml')
  )
  // 配置把该平台的 defaultArch 改成 arm64 时，arm64 没有后缀、x64 反而带上。
  assert.equal(
    updateSourcePath('/out', 'win32', 'arm64', { win: { defaultArch: 'arm64' } }),
    join('/out', 'win-unpacked', 'resources', 'app-update.yml')
  )
  assert.equal(
    updateSourcePath('/out', 'win32', 'x64', { win: { defaultArch: 'arm64' } }),
    join('/out', 'win-x64-unpacked', 'resources', 'app-update.yml')
  )
  const dir = unpackedDir(
    yaml.dump({ provider: 'github', owner: 'octo', repo: 'app' }),
    'linux-arm64-unpacked'
  )
  assertUpdateSource({ outDir: dir, platform: 'linux', arch: 'arm64', repository: expected })
})

test('不一致：provider 不是 github、owner/repo 与计划不同，都要失败并说明差异', () => {
  for (const content of [
    { provider: 'generic', url: 'https://example.com/updates' },
    { provider: 'github', owner: 'octo', repo: 'other' },
    { provider: 'github', owner: 'someone-else', repo: 'app' },
    { provider: 'github' }
  ]) {
    const dir = unpackedDir(yaml.dump(content))
    assert.throws(
      () => assertUpdateSource({ outDir: dir, platform: 'win32', repository: expected }),
      /app-update\.yml/
    )
  }
})

test('缺文件：明确报错，不悄悄放过（CI 里构建失败而不是发出去一个收不到更新的应用）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-app-update-missing-'))
  assert.throws(
    () => assertUpdateSource({ outDir: dir, platform: 'win32', repository: expected }),
    /app-update\.yml/
  )
  // linux-unpacked 同理。
  assert.throws(
    () => assertUpdateSource({ outDir: dir, platform: 'linux', repository: expected }),
    /app-update\.yml/
  )
})

test('空文件与不可解析的内容都要失败', () => {
  const empty = unpackedDir('')
  assert.throws(
    () => assertUpdateSource({ outDir: empty, platform: 'win32', repository: expected }),
    /app-update\.yml/
  )
  const broken = unpackedDir('provider: [unclosed\n  - item')
  assert.throws(
    () => assertUpdateSource({ outDir: broken, platform: 'win32', repository: expected }),
    /app-update\.yml/
  )
})

test('私有仓库：明确拒绝并说明原因；公开仓库与读不到元数据时放行', () => {
  const calls = []
  const api = {
    get(path) {
      calls.push(path)
      if (path === 'repos/octo/private') return { private: true }
      if (path === 'repos/octo/public') return { private: false }
      return null
    }
  }
  assert.throws(() => assertPublicRepository(api, { owner: 'octo', repo: 'private' }), /私有/)
  assertPublicRepository(api, { owner: 'octo', repo: 'public' })
  // 读不到仓库元数据（null / private 字段缺失）时放行：collect 的其它读取在那种环境下本来就会失败。
  assertPublicRepository(api, { owner: 'octo', repo: 'gone' })
  assertPublicRepository(api, { owner: 'octo', repo: 'odd' })
  assert.deepEqual(calls, [
    'repos/octo/private',
    'repos/octo/public',
    'repos/octo/gone',
    'repos/octo/odd'
  ])
})
