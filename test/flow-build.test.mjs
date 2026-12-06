import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
  assertWindowsArm64Updater,
  buildPlatforms,
  writeChain,
  writeGeneratedConfig
} from '../src/lib/flow-build.mjs'
import { resolvePlan } from '../src/lib/plan.mjs'
import { kitRoot } from '../src/lib/sparkle-sdk.mjs'
import { commitAll, initRepo, json, tempDir, write } from './helpers.mjs'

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
  // zip 是目标级配置，优先级高于 mac：不按约定覆盖的话，消费方给 zip 设的名字会盖过约定。
  assert.equal(config.zip.artifactName, config.mac.artifactName)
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
      afterPack: './mine.cjs'
    },
    plan(),
    '日志'
  )
  assert.equal(release.config.mac.identity, identity)
  assert.equal(release.config.mac.hardenedRuntime, undefined)
  assert.deepEqual(release.config.mac.target, ['zip', 'dmg'])
  assert.equal(release.config.mac.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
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

test('zip.artifactName 与约定不一致时按约定覆盖并告警', (t) => {
  const warnings = []
  const original = console.warn
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const { config } = applyReleaseDefaults(
    { zip: { artifactName: 'custom-zip.${ext}' } },
    plan(),
    '日志'
  )
  assert.equal(config.zip.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
  assert.match(warnings.join('\n'), /artifactName 与 kit 的文件名约定不一致/)
})

test('buildPlatforms 按 electron-builder 的参数判断要打包哪些平台，不给时只打当前系统', () => {
  assert.deepEqual(buildPlatforms(['--win', '--x64', '--publish', 'never'], 'darwin'), ['win32'])
  assert.deepEqual(buildPlatforms(['--windows', '--arm64'], 'darwin'), ['win32'])
  assert.deepEqual(buildPlatforms(['--linux'], 'win32'), ['linux'])
  assert.deepEqual(buildPlatforms(['-l', 'AppImage'], 'darwin'), ['linux'])
  assert.deepEqual(buildPlatforms(['--mac', '--arm64'], 'win32'), ['darwin'])
  assert.deepEqual(buildPlatforms(['-m', '--x64'], 'linux'), ['darwin'])
  assert.deepEqual(buildPlatforms(['--mwl'], 'linux'), ['darwin', 'win32', 'linux'])
  assert.deepEqual(buildPlatforms(['--publish', 'never'], 'win32'), ['win32'])
  assert.deepEqual(buildPlatforms([], 'darwin'), ['darwin'])
})

// 在一个配置齐全的临时项目里执行 erk build，返回退出码与输出。electron-builder 没有安装：
// 走到调用它的那一步会报找不到模块，正好说明前面的检查都已通过。
function erkBuild(args, env) {
  const dir = tempDir('erk-build-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '## 改进\n- 修复若干问题')
  commitAll(dir, 'app')
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('SPARKLE_'))
  )
  const result = spawnSync(process.execPath, [join(kitRoot, 'cli.mjs'), 'build', ...args], {
    cwd: dir,
    env: { ...clean, ERK_CACHE_DIR: join(dir, 'cache'), ...env },
    encoding: 'utf8'
  })
  return { code: result.status, output: `${result.stdout}${result.stderr}` }
}

test('erk build 只在包含 macOS 目标时才要求 Sparkle 密钥，与宿主系统无关', () => {
  // 只打 Windows 或 Linux：任何宿主系统上都不应该强求 Sparkle 密钥。
  for (const args of [['--win', '--x64'], ['--linux'], ['--win', '--arm64'], ['--mwl']]) {
    const mac = args.includes('--mwl')
    const result = erkBuild([...args, '--publish', 'never'])
    if (mac) {
      assert.equal(result.code, 1, JSON.stringify(result.output))
      assert.match(result.output, /缺少 SPARKLE_PUBLIC_ED_KEY/)
    } else {
      // 通过了密钥检查，一直走到调用 electron-builder。
      assert.match(result.output, /electron-builder/)
      assert.doesNotMatch(result.output, /SPARKLE_PRIVATE_KEY/)
    }
  }
  const withKeys = erkBuild(['--mac', '--arm64', '--publish', 'never'], {
    SPARKLE_PUBLIC_ED_KEY: 'A'.repeat(43) + '=',
    SPARKLE_PRIVATE_KEY: 'B'.repeat(43) + '='
  })
  assert.doesNotMatch(withKeys.output, /缺少 SPARKLE/)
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

test('Linux 的其它目标被忽略并提示；appImage 的命名与平台级 releaseInfo 按约定补全', (t) => {
  const warnings = []
  const original = console.warn
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const { config } = applyReleaseDefaults(
    {
      linux: { target: ['deb', { target: 'rpm' }], releaseInfo: { releaseName: 'v1' } },
      appImage: { artifactName: 'custom.${ext}' },
      win: { releaseInfo: { releaseName: 'v1' } }
    },
    plan(),
    '日志'
  )
  // 其它 Linux 目标进不了发布附件，不留给后面的汇总去报错。
  assert.deepEqual(config.linux.target, ['AppImage'])
  assert.match(warnings.join('\n'), /已忽略.*deb、rpm/)
  // 目标级配置的优先级高于平台级，两处都要按约定命名。
  assert.equal(config.appImage.artifactName, 'demo-app-${version}-linux-${arch}.${ext}')
  // electron-builder 的平台级 releaseInfo 会整体取代顶层配置，更新日志要写进去。
  assert.equal(config.releaseInfo.releaseNotes, '日志')
  assert.equal(config.linux.releaseInfo.releaseNotes, '日志')
  assert.equal(config.linux.releaseInfo.releaseName, 'v1')
  assert.equal(config.win.releaseInfo.releaseNotes, '日志')
  assert.equal(config.win.releaseInfo.releaseName, 'v1')
})

test('Windows arm64 构建要求 electron-updater 6.6.4 及以上，且包名里不能有 arm64', () => {
  const dir = tempDir()
  write(join(dir, 'package.json'), '{"name":"demo-app","version":"1.2.3"}\n')
  // 应用没有安装 electron-updater：更新由应用自己负责，kit 不介入。
  assert.doesNotThrow(() => assertWindowsArm64Updater(plan(dir), dir))
  const install = (version) => {
    const root = join(dir, 'node_modules', 'electron-updater')
    json(join(root, 'package.json'), { name: 'electron-updater', version, main: 'index.js' })
    write(join(root, 'index.js'), 'module.exports = {}\n')
  }
  // 更早的版本在 ARM 设备上会装成 x64 安装包。
  install('6.6.3')
  assert.throws(() => assertWindowsArm64Updater(plan(dir), dir), /6\.6\.4.*6\.6\.3/)
  install('6.6.4')
  assert.doesNotThrow(() => assertWindowsArm64Updater(plan(dir), dir))
  install('7.0.0-alpha.1')
  assert.doesNotThrow(() => assertWindowsArm64Updater(plan(dir), dir))
  // electron-updater 挑的是文件名里含 arm64 的第一个：包名里有它时，x64 的安装包也会被选中。
  const named = resolvePlan({
    builderConfig: {},
    pkg: { name: 'arm64-tool', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir: dir,
    env: { GITHUB_REPOSITORY: 'octo/app' }
  })
  assert.throws(() => assertWindowsArm64Updater(named, dir), /含有 arm64/)
})
