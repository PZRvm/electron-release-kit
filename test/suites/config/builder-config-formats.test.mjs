// T10a：配置读取委托给 electron-builder 自己的加载器后的差分测试。
// 对各种外形的配置（extends 多层、JSON5、TOML、TypeScript、工厂函数、package.json#build、
// 显式 --config、目录形式的 --config），kit 读到的有效配置必须与 electron-builder 实际打包用的相同。
// electron-builder 一侧的基准是 Packager.validateConfig() 之后的 configuration——打包真正使用的入口。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  assertSerializableConfig,
  loadBuilderConfig
} from '../../../src/lib/config/builder-config.mjs'
import { writeGeneratedConfig } from '../../../src/lib/build/release-config.mjs'
import { tempDir } from '../../helpers.mjs'

const require = createRequire(import.meta.url)
const { Packager } = require('app-builder-lib')
const kitNodeModules = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'node_modules')

// electron-builder 的日志默认写 process.stdout，而 node --test 的每个测试文件把结果帧也写在 stdout：
// 纯文本混进帧流会让父进程切错帧，报 "Unable to deserialize cloned data due to invalid or unsupported
// version"（父进程的 uncaughtException，与本文件的断言无关；读取分块边界不同，只在部分平台偶发）。
// 本文件真的构造 Packager，会在 stdout 打出「• loaded configuration」这类行，所以把它的日志改到
// stderr——runner 会当作 test:stderr 原样展示，不影响结果。只改本测试进程，不影响 kit 与打包行为。
createRequire(require.resolve('app-builder-lib'))('builder-util').log.stream = process.stderr

// 临时项目：node_modules 软链到 kit 的 node_modules（app-builder-lib / jiti / json5 / toml 在里面）。
function fixture(files) {
  const dir = tempDir('erk-bcfg-')
  symlinkSync(kitNodeModules, join(dir, 'node_modules'), 'dir')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
  )
  for (const [name, content] of Object.entries(files)) {
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  return dir
}

// electron-builder 实际打包用的有效配置：走它自己的 Packager 入口（含 schema 校验）。
async function ebEffectiveConfig(dir, config) {
  const packager = new Packager({ projectDir: dir, config })
  await packager.validateConfig()
  return packager.config
}

async function differential(dir, config) {
  const loaded = await loadBuilderConfig(dir, typeof config === 'string' ? config : undefined)
  const expected = await ebEffectiveConfig(dir, config)
  assert.deepEqual(loaded.config, expected)
  return loaded
}

test('差分：extends 多层（yml → yml → yml）', async () => {
  const dir = fixture({
    'grandparent.yml':
      'appId: com.example.top\npublish:\n  provider: github\n  owner: top\n  repo: top\n',
    'parent.yml': 'extends: grandparent.yml\nproductName: FromParent\n',
    'electron-builder.yml': 'extends: parent.yml\nnsis:\n  oneClick: false\n'
  })
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'yaml')
  assert.equal(loaded.config.appId, 'com.example.top')
  assert.equal(loaded.config.productName, 'FromParent')
  assert.equal(loaded.config.publish.owner, 'top')
})

test('差分：JSON5（默认发现 + 显式 --config）', async () => {
  const dir = fixture({
    'electron-builder.json5': `{
      // 注释与不带引号的键
      appId: 'com.example.json5',
      publish: { provider: 'github', owner: 'example', repo: 'json5' },
    }`
  })
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'json5')
  const explicit = await differential(dir, 'electron-builder.json5')
  assert.equal(explicit.config.appId, 'com.example.json5')
})

test('差分：TOML（需要 toml 包；electron-builder 26.18.0 自己不带）', async () => {
  const dir = fixture({
    'electron-builder.toml':
      'appId = "com.example.toml"\n[publish]\nprovider = "github"\nowner = "example"\nrepo = "toml"\n'
  })
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'toml')
  assert.equal(loaded.config.publish.repo, 'toml')
})

test('差分：TypeScript 配置（经 electron-builder 依赖里的 jiti 转译）', async () => {
  const dir = fixture({
    'electron-builder.ts': `import type { Configuration } from 'app-builder-lib'
const config: Configuration = {
  appId: 'com.example.ts',
  publish: { provider: 'github', owner: 'example', repo: 'ts' },
  productName: 'TsApp',
}
export default config
`
  })
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'ts')
  assert.equal(loaded.config.productName, 'TsApp')
})

test('差分：工厂函数配置（异步也可以）', async () => {
  const dir = fixture({
    'electron-builder.js': `module.exports = async ({ projectDir }) => ({
  appId: 'com.example.factory',
  publish: { provider: 'github', owner: 'example', repo: 'factory' },
  productName: 'FactoryApp',
})
`
  })
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'js')
  assert.equal(loaded.config.productName, 'FactoryApp')
})

test('差分：package.json#build', async () => {
  const dir = tempDir('erk-bcfg-pkg-')
  symlinkSync(kitNodeModules, join(dir, 'node_modules'), 'dir')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'demo-app',
      version: '1.2.3',
      main: 'index.js',
      build: {
        appId: 'com.example.pkgbuild',
        publish: { provider: 'github', owner: 'p', repo: 'b' }
      }
    })
  )
  const loaded = await differential(dir)
  assert.equal(loaded.format, 'package')
  assert.equal(loaded.config.appId, 'com.example.pkgbuild')
})

test('差分：extends 的 file: 前缀与 ./ 相对路径', async () => {
  // electron-builder 的 loadParentConfig：普通字符串先按相对路径找，再 require.resolve；
  // file: 前缀只按相对路径。kit 不复刻这套解析——委托后与 electron-builder 天然一致。
  const dir = fixture({
    'shared/base.yml':
      'appId: com.example.shared\npublish:\n  provider: github\n  owner: shared\n  repo: shared\n',
    'electron-builder.yml': 'extends: ./shared/base.yml\nproductName: Shared\n'
  })
  const loaded = await differential(dir)
  assert.equal(loaded.config.appId, 'com.example.shared')
  const dir2 = fixture({
    'shared/base.yml':
      'appId: com.example.shared2\npublish:\n  provider: github\n  owner: shared\n  repo: shared2\n',
    'electron-builder.yml': 'extends: file:shared/base.yml\nproductName: Shared2\n'
  })
  const loaded2 = await differential(dir2)
  assert.equal(loaded2.config.appId, 'com.example.shared2')
})

test('回退：项目里没有 electron-builder 时，yml 照常读取；extends 与新格式明确报错', async () => {
  // 没有 node_modules：委托不可用，走 kit 内置加载器（与旧版行为一致）。
  const plain = tempDir('erk-bcfg-plain-')
  writeFileSync(
    join(plain, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
  )
  writeFileSync(
    join(plain, 'electron-builder.yml'),
    'appId: com.example.plain\npublish:\n  provider: github\n  owner: p\n  repo: plain\n'
  )
  const loaded = await loadBuilderConfig(plain)
  assert.equal(loaded.format, 'yaml')
  assert.equal(loaded.config.appId, 'com.example.plain')

  const extendsDir = tempDir('erk-bcfg-ext-')
  writeFileSync(
    join(extendsDir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
  )
  writeFileSync(join(extendsDir, 'base.yml'), 'appId: com.example.base\n')
  writeFileSync(join(extendsDir, 'electron-builder.yml'), 'extends: base.yml\n')
  await assert.rejects(() => loadBuilderConfig(extendsDir), /没有可用的 electron-builder 加载器/)

  const tsDir = tempDir('erk-bcfg-ts-')
  writeFileSync(
    join(tsDir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
  )
  writeFileSync(
    join(tsDir, 'electron-builder.ts'),
    "export default { appId: 'com.example.ts', publish: { provider: 'github', owner: 't', repo: 's' } }\n"
  )
  await assert.rejects(() => loadBuilderConfig(tsDir), /先安装依赖/)
})

test('回退下的 --config 显式路径仍然工作', async () => {
  const dir = tempDir('erk-bcfg-explicit-')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
  )
  writeFileSync(
    join(dir, 'custom.yml'),
    'appId: com.example.custom\npublish:\n  provider: github\n  owner: c\n  repo: custom\n'
  )
  const loaded = await loadBuilderConfig(dir, 'custom.yml')
  assert.equal(loaded.format, 'yaml')
  assert.equal(loaded.config.appId, 'com.example.custom')
})

test('字面量内嵌守卫：合并后的配置含函数值时明确报错（如 extends 的 JS 父配置里的钩子）', async () => {
  const dir = fixture({
    'parent.js': `module.exports = { afterPack: function (context) {} }\n`,
    'electron-builder.yml': 'extends: ./parent.js\nproductName: Fn\n'
  })
  const loaded = await loadBuilderConfig(dir)
  assert.equal(typeof loaded.config.afterPack, 'function')
  assert.throws(() => assertSerializableConfig(loaded.config, loaded), /无法保留函数/)
})

test('生成的发布配置（字面量内嵌）经 electron-builder 读回后与 kit 的视图一致', async () => {
  const dir = fixture({
    'base.yml':
      'appId: com.example.embed\npublish:\n  provider: github\n  owner: embed\n  repo: embed\n',
    'electron-builder.yml': 'extends: base.yml\nproductName: Embed\nnsis:\n  oneClick: false\n'
  })
  const loaded = await loadBuilderConfig(dir)
  // kit 生成的发布配置只覆写平台段与 afterPack（kit 自己的钩子），并把 extends 去掉
  // （父配置的值已经在合并结果里，保留它会被 electron-builder 再合并一遍）。
  // 验证“合并视图（去 extends）+ 覆写”这条链与 electron-builder 读回的视图一致。
  const { extends: _drop, ...merged } = loaded.config
  const release = {
    ...merged,
    nsis: { ...merged.nsis, oneClick: true },
    afterPack: 'electron-release-kit/after-pack'
  }
  const out = tempDir('erk-bcfg-gen-')
  const generated = writeGeneratedConfig({ dir: out, loaded, release })
  const expected = await ebEffectiveConfig(dir, generated)
  assert.equal(expected.nsis.oneClick, true)
  assert.deepEqual(expected, release)
  assert.equal(expected.appId, 'com.example.embed')
})
