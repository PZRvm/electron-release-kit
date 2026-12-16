import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { BUILDER_CONFIG_ENV, loadBuilderConfig } from '../../../src/lib/config/builder-config.mjs'
import { json, tempDir, write } from '../../helpers.mjs'

const ORIGINAL_CWD = process.cwd()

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

// 隐患 27：读取顺序与导出的处理方式要和 electron-builder 26.x 自己的加载器一致，否则算出的发布计划与实际打包不符。
test('同时有 package.json#build 与配置文件时，以 package.json#build 为准（与 electron-builder 一致）', async () => {
  const dir = tempDir()
  json(join(dir, 'package.json'), {
    name: 'app',
    version: '1.0.0',
    build: { appId: 'com.from-package' }
  })
  write(join(dir, 'electron-builder.yml'), 'appId: com.from-file\n')
  assert.equal((await loadBuilderConfig(dir)).config.appId, 'com.from-package')
  assert.equal((await loadBuilderConfig(dir)).format, 'package')
  // 显式指定文件时听显式的。
  assert.equal((await loadBuilderConfig(dir, 'electron-builder.yml')).config.appId, 'com.from-file')
})

test('JS 配置：按 package.json 的 type 决定 ES 模块还是 CommonJS，函数与异步函数都会被调用并等待', async () => {
  const esm = tempDir()
  json(join(esm, 'package.json'), { name: 'app', version: '1.0.0', type: 'module' })
  write(join(esm, 'electron-builder.js'), 'export default { appId: "com.esm-js" }\n')
  assert.equal((await loadBuilderConfig(esm)).config.appId, 'com.esm-js')

  const commonjs = tempDir()
  json(join(commonjs, 'package.json'), { name: 'app', version: '1.0.0' })
  write(join(commonjs, 'electron-builder.js'), 'module.exports = { appId: "com.cjs-js" }\n')
  assert.equal((await loadBuilderConfig(commonjs)).config.appId, 'com.cjs-js')

  const asyncFactory = tempDir()
  write(
    join(asyncFactory, 'electron-builder.cjs'),
    'module.exports = async (request) => ({ appId: "com.async", projectDir: request.projectDir })\n'
  )
  const loaded = await loadBuilderConfig(asyncFactory)
  assert.equal(loaded.config.appId, 'com.async')
  assert.equal(loaded.config.projectDir, asyncFactory)
})

test('extends 与 kit 读不了的格式会被明确拒绝（项目里没有 electron-builder 加载器时），而不是算出一个与实际打包不符的计划', async () => {
  const ext = tempDir()
  write(join(ext, 'electron-builder.yml'), 'extends: ./base.yml\nappId: com.child\n')
  write(join(ext, 'base.yml'), 'productName: From Parent\n')
  await assert.rejects(loadBuilderConfig(ext), /使用了 extends.*没有可用的 electron-builder 加载器/)
  const ts = tempDir()
  write(join(ts, 'electron-builder.ts'), 'export default {}')
  await assert.rejects(loadBuilderConfig(ts), /TypeScript 格式 kit 无法读取/)
})

// 隐患 28：erk build --config 指定的配置，后续命令通过 ERK_BUILDER_CONFIG 沿用。
test('ERK_BUILDER_CONFIG 让后续命令沿用同一份配置；显式传入的文件优先', async (t) => {
  const dir = tempDir()
  json(join(dir, 'custom.json'), { appId: 'com.custom' })
  json(join(dir, 'another.json'), { appId: 'com.another' })
  const saved = process.env[BUILDER_CONFIG_ENV]
  t.after(() => {
    if (saved === undefined) delete process.env[BUILDER_CONFIG_ENV]
    else process.env[BUILDER_CONFIG_ENV] = saved
  })
  process.env[BUILDER_CONFIG_ENV] = 'custom.json'
  process.chdir(dir)
  t.after(() => process.chdir(ORIGINAL_CWD))
  assert.equal((await loadBuilderConfig(dir)).config.appId, 'com.custom')
  assert.equal((await loadBuilderConfig(dir, 'another.json')).config.appId, 'com.another')
})

test('配置缺失或格式不支持时报错', async () => {
  const dir = tempDir()
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0' })
  await assert.rejects(loadBuilderConfig(dir), /未找到 electron-builder 配置/)
  await assert.rejects(loadBuilderConfig(dir, 'missing.yml'), /不存在/)
  write(join(dir, 'config.ts'), 'export default {}')
  await assert.rejects(loadBuilderConfig(dir, 'config.ts'), /kit 无法读取/)
  write(join(dir, 'electron-builder.js'), 'module.exports = "text"\n')
  await assert.rejects(loadBuilderConfig(dir), /应导出对象/)
})

// 02-A2：--config 写了就必须有合法值。目录存在但里面没有候选配置文件时报错，
// 不再静默回退到自动发现（那会加载用户没有指名的另一份配置）。
test('--config 指向的目录存在但没有候选配置文件时报错', async () => {
  const dir = tempDir()
  write(join(dir, 'electron-builder.yml'), 'appId: com.autodiscovered\n')
  mkdirSync(join(dir, 'empty-config'))
  await assert.rejects(
    loadBuilderConfig(dir, 'empty-config'),
    /empty-config[\s\S]*没有 electron-builder 配置文件/
  )
  // 目录里有候选配置时照常工作。
  write(join(dir, 'empty-config', 'electron-builder.json'), { appId: 'com.in-dir' })
  assert.equal((await loadBuilderConfig(dir, 'empty-config')).config.appId, 'com.in-dir')
})
