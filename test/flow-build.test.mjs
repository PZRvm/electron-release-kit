import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { loadBuilderConfig } from '../src/lib/builder-config.mjs'
import { defaultConfig } from '../src/lib/config.mjs'
import {
  KIT_HOOK_SPECIFIER,
  applyReleaseDefaults,
  writeChain,
  writeGeneratedConfig
} from '../src/lib/flow-build.mjs'
import { resolvePlan } from '../src/lib/plan.mjs'
import { kitRoot } from '../src/lib/sparkle-sdk.mjs'
import { tempDir, write } from './helpers.mjs'

const require = createRequire(import.meta.url)

function plan(projectDir = tempDir()) {
  return resolvePlan({
    builderConfig: {},
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env: { GITHUB_REPOSITORY: 'octo/app' }
  })
}

test('发布配置补全签名、目标、命名、更新日志与钩子', () => {
  const release = applyReleaseDefaults({ appId: 'com.x' }, plan(), '日志')
  const { config } = release
  assert.equal(config.appId, 'com.x')
  assert.equal(config.mac.identity, '-')
  assert.equal(config.mac.hardenedRuntime, false)
  assert.deepEqual(config.mac.target, ['dmg', 'zip'])
  assert.deepEqual(config.win.target, ['nsis'])
  // Linux 只发 AppImage：electron-updater 在 Linux 上能自动更新、也跨发行版的格式。
  assert.deepEqual(config.linux.target, ['AppImage'])
  assert.equal(config.mac.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
  assert.equal(config.dmg.artifactName, config.mac.artifactName)
  assert.equal(config.nsis.artifactName, 'demo-app-${version}-win-${arch}-setup.${ext}')
  assert.equal(config.linux.artifactName, 'demo-app-${version}-linux-${arch}.${ext}')
  assert.equal(config.releaseInfo.releaseNotes, '日志')
  assert.equal(config.afterPack, KIT_HOOK_SPECIFIER)
  assert.equal(release.chain, undefined)
})

test('artifactName 用 ${name} 写法时与约定等价，不告警', (t) => {
  const warnings = []
  const original = console.warn
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const template = '${name}-${version}-mac-${arch}.${ext}'
  const { config } = applyReleaseDefaults(
    { mac: { artifactName: template }, dmg: { artifactName: template } },
    plan(),
    '日志'
  )
  assert.deepEqual(warnings, [])
  assert.equal(config.mac.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
  // 展开后的文件名确实相同。
  const expand = (value) => value.replace('${name}', 'demo-app').replace('${version}', '1.2.3')
  assert.equal(expand(template), expand(config.mac.artifactName))
})

test('保留显式配置的证书，已有的钩子被串接，文件名按约定覆盖', () => {
  const identity = 'Developer ID Application: Example'
  const release = applyReleaseDefaults(
    {
      mac: { identity, target: ['zip'], artifactName: 'custom.${ext}' },
      linux: { target: ['deb'] },
      afterPack: './mine.cjs'
    },
    plan(),
    '日志'
  )
  assert.equal(release.config.mac.identity, identity)
  assert.equal(release.config.mac.hardenedRuntime, undefined)
  assert.deepEqual(release.config.mac.target, ['zip', 'dmg'])
  assert.equal(release.config.mac.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
  assert.deepEqual(release.config.linux.target, ['deb', 'AppImage'])
  assert.equal(release.chain, './mine.cjs')
})

test('提供了证书材料时不强加 ad-hoc 签名', () => {
  const previous = process.env.CSC_LINK
  process.env.CSC_LINK = 'certificate'
  try {
    const { config } = applyReleaseDefaults({}, plan(), '日志')
    assert.equal(config.mac.identity, undefined)
  } finally {
    if (previous === undefined) delete process.env.CSC_LINK
    else process.env.CSC_LINK = previous
  }
})

test('生成的配置能被加载：JS 配置保留函数，YAML 配置内嵌字面量', async () => {
  // CommonJS 配置
  const dir = tempDir()
  write(
    join(dir, 'electron-builder.cjs'),
    'module.exports = { appId: "x", afterSign: () => 1, afterPack: "./mine.cjs" }\n'
  )
  write(join(dir, 'mine.cjs'), 'exports.default = async function mine() {}\n')
  const loaded = await loadBuilderConfig(dir)
  const generated = writeGeneratedConfig({
    dir: join(dir, '.cache'),
    loaded,
    release: applyReleaseDefaults(loaded.config, plan(dir), '日志').config
  })
  const config = require(generated)
  assert.equal(config.appId, 'x')
  assert.equal(typeof config.afterSign, 'function')
  assert.equal(config.afterPack, KIT_HOOK_SPECIFIER)
  assert.equal(config.mac.identity, '-')
  const chain = writeChain(join(dir, '.cache'), loaded, dir)
  assert.equal(typeof require(chain).default, 'function')

  // YAML 配置
  const ydir = tempDir()
  write(join(ydir, 'electron-builder.yml'), 'appId: com.y\nmac:\n  target: [zip]\n')
  const yloaded = await loadBuilderConfig(ydir)
  const ygenerated = writeGeneratedConfig({
    dir: join(ydir, '.cache'),
    loaded: yloaded,
    release: applyReleaseDefaults(yloaded.config, plan(ydir), '日志').config
  })
  const yconfig = require(ygenerated)
  assert.equal(yconfig.appId, 'com.y')
  assert.deepEqual(yconfig.mac.target, ['zip', 'dmg'])
  assert.equal(writeChain(join(ydir, '.cache'), yloaded, ydir), null)

  // ES 模块配置
  const edir = tempDir()
  write(
    join(edir, 'electron-builder.config.mjs'),
    'export default { appId: "com.z", afterPack(context) {} }\n'
  )
  const eloaded = await loadBuilderConfig(edir, 'electron-builder.config.mjs')
  const egenerated = writeGeneratedConfig({
    dir: join(edir, '.cache'),
    loaded: eloaded,
    release: applyReleaseDefaults(eloaded.config, plan(edir), '日志').config
  })
  assert.ok(egenerated.endsWith('.mjs'))
  const econfig = (await import(pathToFileURL(egenerated).href)).default
  assert.equal(econfig.appId, 'com.z')
  assert.equal(econfig.afterPack, KIT_HOOK_SPECIFIER)
  const echain = writeChain(join(edir, '.cache'), eloaded, edir)
  assert.equal(typeof (await import(pathToFileURL(echain).href)).default, 'function')
})

test('消费方已经指向 kit 自己的钩子时不再串接', async () => {
  const dir = tempDir()
  write(join(dir, 'electron-builder.yml'), `afterPack: ${KIT_HOOK_SPECIFIER}\n`)
  mkdirSync(join(dir, 'node_modules'))
  symlinkSync(kitRoot, join(dir, 'node_modules', 'electron-release-kit'), 'dir')
  const loaded = await loadBuilderConfig(dir)
  assert.equal(writeChain(join(dir, '.cache'), loaded, dir), null)
})

test('ESM 格式的 afterPack 路径原样串接，不被 require 包装破坏', async () => {
  const dir = tempDir()
  write(join(dir, 'electron-builder.yml'), 'appId: com.esm\nafterPack: ./mine.mjs\n')
  write(join(dir, 'mine.mjs'), 'export default async function mine() {}\n')
  const loaded = await loadBuilderConfig(dir)
  const chain = writeChain(join(dir, '.cache'), loaded, dir)
  assert.equal(chain, join(dir, 'mine.mjs'))
  assert.equal(typeof (await import(pathToFileURL(chain).href)).default, 'function')
})
