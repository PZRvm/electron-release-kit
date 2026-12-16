import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { format } from 'node:util'
import { test } from 'node:test'
import fc from 'fast-check'
import { loadBuilderConfig } from '../../../src/lib/config/builder-config.mjs'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import {
  KIT_HOOK_SPECIFIER,
  applyReleaseDefaults,
  writeChain,
  writeGeneratedConfig
} from '../../../src/lib/build/release-config.mjs'
import { buildCommand, packagingEnv } from '../../../src/lib/build/build-command.mjs'
import { assertWindowsArm64Updater, toolchainWarnings } from '../../../src/lib/build/toolchain.mjs'
import { artifactListCommand } from '../../../src/lib/build/artifact-list.mjs'
import { deleteMacGenericFiles } from '../../../src/lib/build/mac-artifacts.mjs'
import { loadBuiltPlan } from '../../../src/lib/plan/plan.mjs'
import { buildPlatforms, splitArgs } from '../../../src/lib/build/build-options.mjs'
import {
  workflowCheckCommand,
  WORKFLOW_CAPABILITIES_OK
} from '../../../src/lib/cli/workflow-check.mjs'
import { artifactNames, resolvePlan } from '../../../src/lib/plan/plan.mjs'
import { writeManifest } from '../../../src/lib/plan/manifest.mjs'
import { kitRoot, kitVersion } from '../../../src/lib/shared/kit.mjs'
import { commitAll, initRepo, json, tempDir, write } from '../../helpers.mjs'

// CLI 的控制台输出改道到 stderr（PR #16 同款）：结果通道（stdout）只留测试帧，
// runner 把 stderr 按 test:stderr 原样展示，结论不变。用例内部的捕获侦听在此之后
// 赋值、恢复时拿到的也是这份改道后的函数，链路不受影响。
console.log = (...args) => process.stderr.write(`${format(...args)}\n`)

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
  // DMG 的 blockmap 不发布，也不计算：Sparkle 只读 appcast。
  assert.equal(config.dmg.writeUpdateInfo, false)
  // electron-builder 的 schema 没有顶层 zip：macOS 的 zip 目标直接用 mac.artifactName，kit 不另造一个 zip 段。
  assert.equal('zip' in config, false)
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

// 06-B1：消费方 JS 配置导出工厂函数时，生成的发布配置不能再直接展开（展开函数得到空对象，
// appId、files 全丢）。electron-builder 读到导出的函数会调用并等待（app-builder-lib load.js 的 readConfig）。
test('函数式 JS 配置生成的发布配置求值后 appId、files 等齐全', async () => {
  const cases = [
    [
      'electron-builder.cjs',
      'module.exports = () => ({ appId: "com.fn", files: ["app/**"] })\n',
      false
    ],
    [
      'electron-builder.config.mjs',
      'export default async () => ({ appId: "com.fn-esm", files: ["app/**"] })\n',
      true
    ]
  ]
  for (const [name, content, esm] of cases) {
    const dir = tempDir()
    write(join(dir, name), content)
    const loaded = await loadBuilderConfig(dir, name)
    const generated = writeGeneratedConfig({
      dir: join(dir, '.cache'),
      loaded,
      release: applyReleaseDefaults(loaded.config, plan(dir), '日志').config
    })
    const exported = esm
      ? (await import(pathToFileURL(generated).href)).default
      : require(generated)
    // electron-builder 对导出的函数会以 request 调用并 await 结果。
    const value = typeof exported === 'function' ? await exported({ projectDir: dir }) : exported
    assert.equal(value.appId, esm ? 'com.fn-esm' : 'com.fn', name)
    assert.deepEqual(value.files, ['app/**'], name)
    assert.equal(value.afterPack, KIT_HOOK_SPECIFIER, name)
    assert.equal(value.mac.identity, '-', name)
    // 覆盖键不吞消费方的键：工厂返回的其它字段保留。
    const withExtra = tempDir()
    write(
      join(withExtra, 'electron-builder.cjs'),
      'module.exports = () => ({ appId: "com.extra", productName: "Extra", directories: { output: "out" } })\n'
    )
    const extraLoaded = await loadBuilderConfig(withExtra, 'electron-builder.cjs')
    const extraGenerated = writeGeneratedConfig({
      dir: join(withExtra, '.cache'),
      loaded: extraLoaded,
      release: applyReleaseDefaults(extraLoaded.config, plan(withExtra), '日志').config
    })
    const extraValue = await require(extraGenerated)()
    assert.equal(extraValue.productName, 'Extra')
    assert.equal(extraValue.directories.output, 'out')
  }
})

test('消费方已经指向 kit 自己的钩子时不再串接', async () => {
  const dir = tempDir()
  write(join(dir, 'electron-builder.yml'), `afterPack: ${KIT_HOOK_SPECIFIER}\n`)
  mkdirSync(join(dir, 'node_modules'))
  symlinkSync(kitRoot, join(dir, 'node_modules', 'electron-release-kit'), 'dir')
  const loaded = await loadBuilderConfig(dir)
  assert.equal(writeChain(join(dir, '.cache'), loaded, dir), null)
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

// 02-A4：--lang 是 kit 的全局选项，不该原样透传给 electron-builder（放进它的 argv 属未定义行为）。
test('splitArgs 把 --lang 及其值从透传参数里摘掉', () => {
  const { forward } = splitArgs(['--lang', 'en', '--mac', '--arm64', '--publish', 'never'])
  assert.deepEqual(forward, ['--mac', '--arm64', '--publish', 'never'])
  const inline = splitArgs(['--lang=zh-CN', '--win'])
  assert.deepEqual(inline.forward, ['--win'])
  // 其它参数不受影响；--config 的消费行为照旧。
  const mixed = splitArgs(['--mac', '--lang', 'en', '-c', 'eb.yml', '--x64'])
  assert.deepEqual(mixed.forward, ['--mac', '--x64'])
  assert.equal(mixed.explicit, 'eb.yml')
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
      assert.match(result.output, /缺少(?:有效的)? SPARKLE_PUBLIC_ED_KEY/)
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

test('告警只针对这次要打包的平台，发布配置仍各平台一律按约定补全', (t) => {
  const warnings = []
  const original = console.warn
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const config = {
    mac: { artifactName: 'custom-mac.${ext}' },
    linux: { target: ['deb', 'snap'] },
    appImage: { artifactName: 'custom.${ext}' }
  }
  // 只打 macOS：Linux 的目标与 appImage 的命名跟这次构建无关，不提示；macOS 自己的命名照常提示。
  const mac = applyReleaseDefaults(config, plan(), '日志', { platforms: ['darwin'] }).config
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /文件名约定不一致.*-mac-\$\{arch\}/)
  // 补全后的配置不变：没在打的平台也按约定补全。
  assert.deepEqual(mac.linux.target, ['AppImage'])
  assert.equal(mac.appImage.artifactName, 'demo-app-${version}-linux-${arch}.${ext}')
  // 只打 Linux：轮到 macOS 的命名不提示，Linux 的两条照常提示。
  warnings.length = 0
  const linux = applyReleaseDefaults(config, plan(), '日志', { platforms: ['linux'] }).config
  assert.equal(warnings.length, 2)
  assert.match(warnings.join('\n'), /已忽略.*deb、snap/)
  assert.match(warnings.join('\n'), /文件名约定不一致.*-linux-\$\{arch\}/)
  assert.equal(linux.mac.artifactName, 'demo-app-${version}-mac-${arch}.${ext}')
  // 只打 Windows：三段都与它无关。
  warnings.length = 0
  applyReleaseDefaults(config, plan(), '日志', { platforms: ['win32'] })
  assert.deepEqual(warnings, [])
  // 两个平台都打：三段都提示。
  warnings.length = 0
  applyReleaseDefaults(config, plan(), '日志', { platforms: ['darwin', 'linux'] })
  assert.equal(warnings.length, 3)
  // 不告诉它要打哪些平台时，每一段都提示。
  warnings.length = 0
  applyReleaseDefaults(config, plan(), '日志')
  assert.equal(warnings.length, 3)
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

test('applyReleaseDefaults：只提供 Windows 证书时，macOS 仍然做 ad-hoc 签名', (t) => {
  const saved = { WIN_CSC_LINK: process.env.WIN_CSC_LINK, CSC_LINK: process.env.CSC_LINK }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  delete process.env.CSC_LINK
  // 以前把 WIN_CSC_LINK 也算作“macOS 有证书”，只签 Windows 的项目会丢掉 macOS 的 ad-hoc 签名。
  process.env.WIN_CSC_LINK = 'windows-only.p12'
  assert.equal(applyReleaseDefaults({}, plan(), '日志').config.mac.identity, '-')
  process.env.CSC_LINK = 'mac.p12'
  assert.equal(applyReleaseDefaults({}, plan(), '日志').config.mac.identity, undefined)
})

function buildableProject() {
  const dir = tempDir('erk-build-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '## 改进\n- 修复若干问题')
  commitAll(dir, 'app')
  return dir
}

// 隐患 1：打包只需要公钥；即使环境里有私钥，也不传给打包过程（electron-builder、项目配置、钩子及其子进程）。
test('erk build 打 macOS 包只要求公钥，私钥不传给打包过程', async (t) => {
  const dir = buildableProject()
  const saved = { ...process.env }
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  const cwd = process.cwd()
  process.chdir(dir)
  t.after(() => process.chdir(cwd))
  delete process.env.SPARKLE_PUBLIC_ED_KEY
  delete process.env.SPARKLE_PRIVATE_KEY
  process.env.ERK_CACHE_DIR = join(dir, 'cache')
  process.env.GITHUB_REPOSITORY = 'octo/app'
  const calls = []
  // 调用 electron-builder 的那一刻记下生成的配置文件是否存在（构建结束后它会被清理）。
  const run = (...args) => {
    calls.push({ args, configExisted: existsSync(args[1][2]) })
  }
  // 缺公钥时仍然在打包前报错。
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--publish', 'never'], { run }),
    /缺少有效的 SPARKLE_PUBLIC_ED_KEY/
  )
  // 只有公钥（没有私钥）：打包可以开始。私钥要到收尾步骤签名时才需要。
  process.env.SPARKLE_PUBLIC_ED_KEY = 'A'.repeat(43) + '='
  write(join(dir, 'node_modules', 'electron-builder', 'cli.js'), '')
  await buildCommand(['--mac', '--arm64', '--publish', 'never'], { run })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].args[1][1], '--config')
  assert.equal(calls[0].configExisted, true)
  // 环境里有私钥时打包照常进行，但子进程的环境里没有它。
  // 工作流里留空的证书 Secret 是空字符串：整个去掉；有值时照常传给 electron-builder。
  process.env.SPARKLE_PRIVATE_KEY = 'B'.repeat(43) + '='
  process.env.CSC_LINK = ''
  process.env.WIN_CSC_KEY_PASSWORD = ''
  await buildCommand(['--mac', '--arm64', '--publish', 'never'], { run })
  assert.equal('SPARKLE_PRIVATE_KEY' in calls[1].args[2].env, false)
  assert.equal(calls[1].args[2].env.SPARKLE_PUBLIC_ED_KEY, 'A'.repeat(43) + '=')
  assert.equal('CSC_LINK' in calls[1].args[2].env, false)
  assert.equal('WIN_CSC_KEY_PASSWORD' in calls[1].args[2].env, false)
  assert.deepEqual(packagingEnv({ CSC_LINK: 'cert.p12', SPARKLE_PRIVATE_KEY: 'k', OTHER: '1' }), {
    CSC_LINK: 'cert.p12',
    OTHER: '1'
  })
  // Windows / Linux 的打包同样拿不到私钥。
  await buildCommand(['--win', '--x64', '--publish', 'never'], { run })
  assert.equal('SPARKLE_PRIVATE_KEY' in calls[2].args[2].env, false)
  // 构建结束后独占的配置目录被清理。
  const cache = join(dir, 'cache')
  assert.deepEqual(readdirSync(cache), [])
})

// T9a：构建号不再一律拒绝。格式受控的放行并提醒；不受控的（Sparkle 没法按整数比较）在调用 electron-builder 之前就拒绝。
// 格式与来源的逐项用例在 test/suites/plan/build-version.test.mjs。
test('erk build：格式不受支持的构建号在打包一开始就拒绝，受支持的放行并提醒', async (t) => {
  const dir = buildableProject()
  const saved = { ...process.env }
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  const original = console.warn
  const warnings = []
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const cwd = process.cwd()
  process.chdir(dir)
  t.after(() => process.chdir(cwd))
  process.env.ERK_CACHE_DIR = join(dir, 'cache')
  process.env.GITHUB_REPOSITORY = 'octo/app'
  process.env.SPARKLE_PUBLIC_ED_KEY = 'A'.repeat(43) + '='
  write(join(dir, 'node_modules', 'electron-builder', 'cli.js'), '')
  const calls = []
  const run = (...args) => calls.push(args)
  const builderConfig = (extra) =>
    write(
      join(dir, 'electron-builder.yml'),
      'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n' + extra
    )

  builderConfig('buildNumber: "1.0-beta"\n')
  await assert.rejects(
    buildCommand(['--mac', '--arm64', '--publish', 'never'], { run }),
    /kit 不支持这个构建号（electron-builder 配置里的 buildNumber 的值是 "1\.0-beta"）.*CFBundleVersion/
  )
  assert.equal(calls.length, 0)
  assert.deepEqual(
    warnings.filter((line) => line.includes('构建号')),
    []
  )

  builderConfig('buildNumber: "7"\n')
  await buildCommand(['--mac', '--arm64', '--publish', 'never'], { run })
  assert.equal(calls.length, 1)
  assert.ok(
    warnings.some(
      (line) =>
        /已启用 macOS 构建号（electron-builder 配置里的 buildNumber）/.test(line) &&
        line.includes('<发布版本>.7') &&
        line.includes('发布版本 1.2.3')
    ),
    warnings.join('\n')
  )

  // 只打 Windows / Linux 时构建号与 macOS 无关：不检查，也不提醒。
  builderConfig('buildNumber: "1.0-beta"\n')
  await buildCommand(['--win', '--x64', '--publish', 'never'], { run })
  assert.equal(calls.length, 2)
  assert.equal(warnings.filter((line) => line.includes('构建号')).length, 1)
})

// 配置里留着 Linux 目标很常见（平时用 electron-builder 本地打 Linux 包，只用 erk 发 macOS 与 Windows）。
// 以前每次 erk build 都为它们告警，三个平台的构建任务都打印两条与本次构建无关的 Linux 提示。
test('erk build：只打 macOS 或 Windows 时，不为配置里的 Linux 目标和命名告警', async (t) => {
  const dir = buildableProject()
  const saved = { ...process.env }
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  const original = console.warn
  const warnings = []
  console.warn = (message) => warnings.push(message)
  t.after(() => {
    console.warn = original
  })
  const cwd = process.cwd()
  process.chdir(dir)
  t.after(() => process.chdir(cwd))
  process.env.ERK_CACHE_DIR = join(dir, 'cache')
  process.env.GITHUB_REPOSITORY = 'octo/app'
  process.env.SPARKLE_PUBLIC_ED_KEY = 'A'.repeat(43) + '='
  write(join(dir, 'node_modules', 'electron-builder', 'cli.js'), '')
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n' +
      'linux:\n  target: [AppImage, snap, deb]\nappImage:\n  artifactName: ${name}-${version}.${ext}\n'
  )
  const generated = []
  // 调用 electron-builder 的那一刻读出生成的发布配置（构建结束后它会被清理）。
  const run = (...args) => generated.push(require(args[1][2]))
  const linuxWarnings = () =>
    warnings.filter((line) => /Linux 只发布 AppImage|文件名约定不一致/.test(line))

  await buildCommand(['--mac', '--arm64', '--publish', 'never'], { run })
  await buildCommand(['--win', '--x64', '--publish', 'never'], { run })
  assert.deepEqual(linuxWarnings(), [])
  // 发布配置本身不随之变化：Linux 段照样按约定补全。
  for (const config of generated) {
    assert.deepEqual(config.linux.target, ['AppImage'])
    assert.equal(config.appImage.artifactName, 'demo-app-${version}-linux-${arch}.${ext}')
  }

  await buildCommand(['--linux', '--x64', '--publish', 'never'], { run })
  assert.equal(linuxWarnings().length, 2)
  assert.match(linuxWarnings().join('\n'), /已忽略.*snap、deb/)
})

test('依赖版本超出已验证范围时提醒，但不阻断', (t) => {
  const dir = tempDir('erk-toolchain-')
  // 依赖没装：不提醒。
  assert.deepEqual(toolchainWarnings(dir), [])
  const install = (name, version) =>
    json(join(dir, 'node_modules', name, 'package.json'), {
      name,
      version,
      main: 'index.js'
    })
  install('app-builder-lib', '26.18.0')
  install('electron', '45.3.0')
  install('electron-updater', '6.6.4')
  assert.deepEqual(toolchainWarnings(dir), [])
  install('app-builder-lib', '27.0.1')
  install('electron', '50.0.0')
  install('electron-updater', '5.1.0')
  const warnings = toolchainWarnings(dir)
  assert.equal(warnings.length, 3)
  assert.match(warnings.join('\n'), /electron-builder 27\.0\.1 未在 kit 里验证过/)
  assert.match(warnings.join('\n'), /Electron 50\.0\.0 未在 kit 里验证过/)
  assert.match(warnings.join('\n'), /electron-updater 5\.1\.0 早于已验证的 6\.x/)
})

test('workflow-check：工作流声明它需要的能力，项目安装的版本不认识就说明它太旧', (t) => {
  const saved = {
    ERK_WORKFLOW_MAJOR: process.env.ERK_WORKFLOW_MAJOR,
    ERK_WORKFLOW_REQUIRES: process.env.ERK_WORKFLOW_REQUIRES
  }
  const log = console.log
  const lines = []
  console.log = (line) => lines.push(line)
  t.after(() => {
    console.log = log
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const major = kitVersion.split('.')[0]
  process.env.ERK_WORKFLOW_MAJOR = major
  const matched = `[erk] 工作流 v${major} 与 electron-release-kit ${kitVersion} 匹配`
  // 只比较主版本号挡不住的情况：同一个大版本里，工作流用上了旧版 CLI 没有的能力。
  process.env.ERK_WORKFLOW_REQUIRES = 'release-plan@1.4.0'
  workflowCheckCommand()
  // 确认行给工作流看：只有逐一确认过全部能力的 CLI 才打印它。工作流不把“没有报错”当成“配套”。
  assert.deepEqual(lines, [matched, WORKFLOW_CAPABILITIES_OK])
  // 工作流没有声明能力时只报匹配，不需要确认。
  lines.length = 0
  process.env.ERK_WORKFLOW_REQUIRES = ''
  workflowCheckCommand()
  assert.deepEqual(lines, [matched])
  lines.length = 0
  process.env.ERK_WORKFLOW_REQUIRES = 'release-plan@1.4.0,something-new@1.9.0,another@1.7.0'
  assert.throws(
    () => workflowCheckCommand(),
    /需要 electron-release-kit 1\.9\.0 起才有的能力（something-new、another）.*安装的是 [\d.]+/
  )
  // 不认识其中一项时既不报匹配，也不确认。
  assert.deepEqual(lines, [])
  process.env.ERK_WORKFLOW_MAJOR = String(Number(major) + 1)
  assert.throws(() => workflowCheckCommand(), /v\d+\.x，而项目安装的是/)
})

test('artifact-list 沿用 erk build --config 指定的配置（参数或 ERK_BUILDER_CONFIG）', async (t) => {
  const dir = buildableProject()
  // 项目没有用默认文件名，配置是 --config 指定的 custom.yml，输出目录也不是默认的 dist。
  rmSync(join(dir, 'electron-builder.yml'))
  write(
    join(dir, 'custom.yml'),
    'appId: com.octo.app\ndirectories:\n  output: out\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  const out = join(dir, 'out')
  const files = ['demo-app-1.2.3-win-x64-setup.exe', 'latest.yml', 'release-notes-v1.2.3.md']
  for (const file of files) write(join(out, file), 'x')
  // artifact-list 会读成品里的更新源并与发布计划比对：与 custom.yml 的 publish 一致。
  write(
    join(out, 'win-unpacked', 'resources', 'app-update.yml'),
    'provider: github\nowner: octo\nrepo: app\n'
  )
  json(join(out, 'erk-manifest-win32-x64.json'), {
    baseName: 'demo-app',
    version: '1.2.3'
  })
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = {
    ERK_BUILDER_CONFIG: process.env.ERK_BUILDER_CONFIG,
    GITHUB_OUTPUT: process.env.GITHUB_OUTPUT
  }
  delete process.env.ERK_BUILDER_CONFIG
  // 工作流里通过 GITHUB_OUTPUT 取值：输出写进文件，读它即可。
  const outputFile = join(dir, 'github-output')
  process.env.GITHUB_OUTPUT = outputFile
  // CI 上 runner 会设置 GITHUB_WORKSPACE（指向仓库根目录），这里按项目目录算相对路径。
  const savedWorkspace = process.env.GITHUB_WORKSPACE
  process.env.GITHUB_WORKSPACE = dir
  t.after(() => {
    process.chdir(cwd)
    if (savedWorkspace === undefined) delete process.env.GITHUB_WORKSPACE
    else process.env.GITHUB_WORKSPACE = savedWorkspace
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  // artifact-list 的列表走 process.stdout.write 直写：捕获掉，不让它进结果通道。
  const output = () => {
    const writes = []
    const previousWrite = process.stdout.write
    process.stdout.write = (chunk) => writes.push(String(chunk))
    return artifactListCommand('win32', 'x64', configPath.value)
      .then(
        () => readFileSync(outputFile, 'utf8'),
        (error) => error
      )
      .finally(() => {
        process.stdout.write = previousWrite
      })
  }
  const configPath = { value: undefined }
  // 不给配置：默认搜索找不到 custom.yml——这正是 --config 没有被沿用时的表现。
  const missing = await output()
  assert.ok(missing instanceof Error, '应当报错')
  assert.match(missing.message, /未找到 electron-builder 配置/)
  configPath.value = 'custom.yml'
  const explicit = await output()
  assert.match(explicit, /files<<ERK_ARTIFACTS\nout\/demo-app-1\.2\.3-win-x64-setup\.exe\n/)
  assert.match(explicit, /erk-manifest-win32-x64\.json/)
  configPath.value = undefined
  process.env.ERK_BUILDER_CONFIG = 'custom.yml'
  assert.match(await output(), /files<<ERK_ARTIFACTS\nout\/demo-app-1\.2\.3-win-x64-setup\.exe\n/)
})

// 06-B5：工作区位于符号链接路径下（macOS 的 /var → /private/var）时，产物一侧也要按真实路径
// 求相对路径。根目录一侧做了 realpath，产物一侧不做：路径写法不一致时（配置里写绝对路径、
// 环境变量给逻辑写法），会输出 ../../../var/... 这种指错方向的相对路径。
test('artifact-list：路径写法含符号链接时输出稳定的相对路径', async (t) => {
  const dir = tempDir('erk-artifact-list-')
  // tempDir 建在 /var/folders/...（逻辑写法）；cwd 在 chdir 后是 /private/var/...（真实写法）。
  // 两者指向同一个目录，只差符号链接——这正是要复现的不对称。
  if (realpathSync(dir) === dir) {
    return t.skip('临时目录不是符号链接路径，复现不了 /var → /private/var 的场景')
  }
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  const out = join(dir, 'dist')
  const files = ['demo-app-1.2.3-win-x64-setup.exe', 'latest.yml', 'release-notes-v1.2.3.md']
  for (const file of files) write(join(out, file), 'x')
  // artifact-list 会读成品里的更新源并与发布计划比对：与配置的 publish 一致。
  write(
    join(out, 'win-unpacked', 'resources', 'app-update.yml'),
    'provider: github\nowner: octo\nrepo: app\n'
  )
  json(join(out, 'erk-manifest-win32-x64.json'), { baseName: 'demo-app', version: '1.2.3' })
  // 配置里的输出目录是绝对路径的逻辑写法：resolve 会原样保留它，产物一侧就带着符号链接写法。
  write(
    join(dir, 'electron-builder.yml'),
    `appId: com.octo.app\ndirectories:\n  output: ${out}\npublish:\n  provider: github\n  owner: octo\n  repo: app\n`
  )
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '## 改进\n- 修复若干问题')
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = {
    ERK_BUILDER_CONFIG: process.env.ERK_BUILDER_CONFIG,
    GITHUB_OUTPUT: process.env.GITHUB_OUTPUT,
    GITHUB_WORKSPACE: process.env.GITHUB_WORKSPACE
  }
  delete process.env.ERK_BUILDER_CONFIG
  const outputFile = join(dir, 'github-output')
  process.env.GITHUB_OUTPUT = outputFile
  // 工作区给的是逻辑写法：真实写法只差在 realpath 之后。
  process.env.GITHUB_WORKSPACE = dir
  t.after(() => {
    process.chdir(cwd)
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  // artifact-list 的列表走 process.stdout.write 直写：捕获掉，不让它进结果通道。
  const previousWrite = process.stdout.write
  process.stdout.write = () => true
  try {
    await artifactListCommand('win32', 'x64')
  } finally {
    process.stdout.write = previousWrite
  }
  const output = readFileSync(outputFile, 'utf8')
  assert.match(output, /(^|\n)dist\/demo-app-1\.2\.3-win-x64-setup\.exe\n/)
  assert.doesNotMatch(output, /\.\.\//)
})

test('loadBuiltPlan：版本覆盖时以构建清单记录的版本重算产物名', () => {
  const dir = tempDir('erk-built-plan-')
  writeManifest(dir, 'darwin', 'arm64', { version: '9.9.9', baseName: 'demo-app' })
  const plan = {
    outDir: dir,
    version: '1.0.0',
    artifacts: artifactNames('demo-app', '1.0.0')
  }
  const { manifest, plan: built } = loadBuiltPlan(plan, 'darwin', 'arm64')
  assert.equal(manifest.version, '9.9.9')
  assert.equal(built.version, '9.9.9')
  assert.equal(built.artifacts.mac('arm64').zip, 'demo-app-9.9.9-mac-arm64.zip')
  assert.equal(built.artifacts.mac('arm64').dmg, 'demo-app-9.9.9-mac-arm64.dmg')
  assert.notEqual(built.artifacts, plan.artifacts)
})

// 03-A1：版本覆盖时 baseName 也要跟着清单走，别让 baseName 与 artifacts 各说各话。
test('loadBuiltPlan：清单 baseName 与配置不一致时，返回对象两者一致', () => {
  const dir = tempDir('erk-built-plan-')
  writeManifest(dir, 'darwin', 'arm64', { version: '9.9.9', baseName: 'other-name' })
  const plan = {
    outDir: dir,
    version: '1.0.0',
    baseName: 'demo-app',
    artifacts: artifactNames('demo-app', '1.0.0')
  }
  const { plan: built } = loadBuiltPlan(plan, 'darwin', 'arm64')
  assert.equal(built.baseName, 'other-name')
  assert.equal(built.artifacts.mac('arm64').zip, 'other-name-9.9.9-mac-arm64.zip')
})

test('loadBuiltPlan：版本一致时原样返回计划', () => {
  const dir = tempDir('erk-built-plan-')
  writeManifest(dir, 'darwin', 'arm64', { version: '1.2.3', baseName: 'demo-app' })
  const plan = { outDir: dir, version: '1.2.3', artifacts: artifactNames('demo-app', '1.2.3') }
  const { plan: built } = loadBuiltPlan(plan, 'darwin', 'arm64')
  assert.equal(built, plan)
})

// 03-A1：版本覆盖时 baseName 也要跟着清单走，别让 baseName 与 artifacts 各说各话。
test('loadBuiltPlan：清单 baseName 与配置不一致时，返回对象两者一致', () => {
  const dir = tempDir('erk-built-plan-')
  writeManifest(dir, 'darwin', 'arm64', { version: '9.9.9', baseName: 'other-name' })
  const plan = {
    outDir: dir,
    version: '1.0.0',
    baseName: 'demo-app',
    artifacts: artifactNames('demo-app', '1.0.0')
  }
  const { plan: built } = loadBuiltPlan(plan, 'darwin', 'arm64')
  assert.equal(built.baseName, 'other-name')
  assert.equal(built.artifacts.mac('arm64').zip, 'other-name-9.9.9-mac-arm64.zip')
})

test('deleteMacGenericFiles：按计划的产物名精确删 mac blockmap，包名含 -mac- 的其它平台产物不动', () => {
  const dir = tempDir('erk-mac-generic-')
  const write = (name) => writeFileSync(join(dir, name), 'x')
  write('latest-mac.yml')
  write('demo-app-1.2.3-mac-arm64.zip.blockmap')
  write('demo-app-1.2.3-mac-arm64.dmg.blockmap')
  write('demo-app-1.2.3-win-x64-setup.exe.blockmap')
  // 包名自带 -mac- 的 Windows 产物：按 -mac- 子串匹配会把它误删（06-B2）。
  write('my-mac-tool-1.0.0-win-x64-setup.exe.blockmap')
  write('demo-app-1.2.3-mac-arm64.zip')
  deleteMacGenericFiles(dir, { artifacts: artifactNames('demo-app', '1.2.3') }, 'arm64')
  assert.deepStrictEqual(readdirSync(dir).sort(), [
    'demo-app-1.2.3-mac-arm64.zip',
    'demo-app-1.2.3-win-x64-setup.exe.blockmap',
    'my-mac-tool-1.0.0-win-x64-setup.exe.blockmap'
  ])
})

test('属性：试用构建的 releaseInfo 与 afterPack 都按覆盖后的版本读取发布说明', async (t) => {
  const dir = tempDir('erk-notes-version-')
  initRepo(dir)
  json(join(dir, 'package.json'), { name: 'demo-app', version: '1.2.3', main: 'index.js' })
  write(
    join(dir, 'electron-builder.yml'),
    'appId: com.octo.app\npublish:\n  provider: github\n  owner: octo\n  repo: app\n'
  )
  write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '默认版本的说明')
  mkdirSync(join(dir, 'node_modules', 'electron-builder'), { recursive: true })
  write(join(dir, 'node_modules', 'electron-builder', 'cli.js'), '')
  write(
    join(dir, 'node_modules', 'electron-builder', 'package.json'),
    JSON.stringify({ name: 'electron-builder', version: '26.18.0' })
  )
  commitAll(dir, 'app')
  const cwd = process.cwd()
  process.chdir(dir)
  const saved = { ...process.env }
  process.env.SPARKLE_PUBLIC_ED_KEY = 'A'.repeat(43) + '='
  t.after(() => {
    process.chdir(cwd)
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  const require = createRequire(import.meta.url)
  const { writeReleaseNotes } = await import('../../../src/lib/build/mac-app.mjs')
  await fc.assert(
    fc.asyncProperty(
      fc.nat(9999),
      fc.constantFrom('-c', '--config', null),
      async (patch, argument) => {
        const version = argument ? `2.0.${patch}` : '1.2.3'
        if (argument)
          write(join(dir, 'changelogs', `release-notes-v${version}.md`), `notes for ${version}`)
        const flags = argument ? [`${argument}.extraMetadata.version=${version}`] : []
        let generatedNotes
        await buildCommand(['--mac', '--arm64', '--dir', ...flags, '--publish', 'never'], {
          run(exe, args) {
            const config = require(args[args.indexOf('--config') + 1])
            generatedNotes = config.releaseInfo.releaseNotes
          }
        })
        const outDir = join(dir, 'dist')
        mkdirSync(outDir, { recursive: true })
        const kitConfig = defaultConfig()
        kitConfig.artifacts.allowVersionOverride = true
        writeReleaseNotes(
          {
            packager: {
              projectDir: dir,
              appInfo: { version },
              config: { publish: { provider: 'github', owner: 'octo', repo: 'app' } }
            },
            outDir
          },
          kitConfig
        )
        assert.equal(
          generatedNotes,
          readFileSync(join(outDir, `release-notes-v${version}.md`), 'utf8')
        )
      }
    ),
    {
      numRuns: 12,
      examples: [
        [1, '-c'],
        [2, '--config'],
        [0, null]
      ]
    }
  )
})
