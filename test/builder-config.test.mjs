import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadBuilderConfig } from '../src/lib/builder-config.mjs'
import { json, tempDir, write } from './helpers.mjs'

test('YAML、JSON、JS 模块与 package.json 的 build 字段都能读取', async () => {
  const ydir = tempDir()
  write(join(ydir, 'electron-builder.yml'), 'appId: com.y\nmac:\n  identity: "-"\n')
  const yloaded = await loadBuilderConfig(ydir)
  assert.equal(yloaded.format, 'yaml')
  assert.equal(yloaded.config.appId, 'com.y')
  assert.equal(yloaded.config.mac.identity, '-')

  const jdir = tempDir()
  json(join(jdir, 'electron-builder.json'), { appId: 'com.j' })
  assert.equal((await loadBuilderConfig(jdir)).config.appId, 'com.j')

  const cdir = tempDir()
  write(join(cdir, 'electron-builder.cjs'), 'module.exports = { appId: "com.c" }\n')
  assert.equal((await loadBuilderConfig(cdir)).format, 'js')

  // .mjs 不在 electron-builder 的默认搜索名单里，需要显式传入。
  const mdir = tempDir()
  write(join(mdir, 'electron-builder.config.mjs'), 'export default { appId: "com.m" }\n')
  assert.equal((await loadBuilderConfig(mdir, 'electron-builder.config.mjs')).config.appId, 'com.m')
  await assert.rejects(loadBuilderConfig(mdir), /未找到 electron-builder 配置/)

  const pdir = tempDir()
  json(join(pdir, 'package.json'), { name: 'app', version: '1.0.0', build: { appId: 'com.p' } })
  const ploaded = await loadBuilderConfig(pdir)
  assert.equal(ploaded.format, 'package')
  assert.equal(ploaded.config.appId, 'com.p')
})

test('显式 --config 优先，也可以指向目录', async () => {
  const dir = tempDir()
  json(join(dir, 'custom.json'), { appId: 'com.custom' })
  json(join(dir, 'electron-builder.json'), { appId: 'com.default' })
  assert.equal((await loadBuilderConfig(dir, 'custom.json')).config.appId, 'com.custom')
  assert.equal((await loadBuilderConfig(dir, '.')).config.appId, 'com.default')
})

test('配置缺失或格式不支持时报错', async () => {
  const dir = tempDir()
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0' })
  await assert.rejects(loadBuilderConfig(dir), /未找到 electron-builder 配置/)
  await assert.rejects(loadBuilderConfig(dir, 'missing.yml'), /不存在/)
  write(join(dir, 'config.ts'), 'export default {}')
  await assert.rejects(loadBuilderConfig(dir, 'config.ts'), /暂不支持/)
  write(join(dir, 'electron-builder.js'), 'module.exports = "text"\n')
  await assert.rejects(loadBuilderConfig(dir), /应导出对象/)
})
