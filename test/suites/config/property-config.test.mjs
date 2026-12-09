// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"配置发现与成品路径"一类的修复：
//   隐患 27/28 + T10a  配置发现顺序：--config > ERK_BUILDER_CONFIG > package.json#build > 候选文件列表
//   隐患 28            ERK_BUILDER_CONFIG 让后续命令沿用同一份配置
//   T8a                解包目录名按 getArchSuffix 规则带架构后缀（win-arm64-unpacked 等）
//   review             SPARKLE_FEED_URL 的字符白名单：展开占位符后必须是干净的 http(s) 地址
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { loadBuilderConfig, BUILDER_CONFIG_ENV } from '../../../src/lib/config/builder-config.mjs'
import { defaultConfig, resolveFeedUrl } from '../../../src/lib/config/config.mjs'
import { updateSourcePath } from '../../../src/lib/update/update-source.mjs'
import { tempDir } from '../../helpers.mjs'

// 内置加载器支持的候选文件与极简有效内容（顺序即 electron-builder 的查找顺序）。
const CANDIDATES = [
  'electron-builder.yml',
  'electron-builder.yaml',
  'electron-builder.json',
  'electron-builder.js'
]
const CONTENTS = {
  'electron-builder.yml': 'appId: com.example.yml\n',
  'electron-builder.yaml': 'appId: com.example.yaml\n',
  'electron-builder.json': '{"appId": "com.example.json"}',
  'electron-builder.js': "module.exports = { appId: 'com.example.js' }\n"
}

function project(files, pkgBuild) {
  const dir = tempDir('erk-prop-cfg-')
  let pkg = { name: 'app', version: '1.0.0', main: 'index.js' }
  if (pkgBuild) pkg = { ...pkg, build: { appId: 'com.example.pkgbuild' } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  writeFileSync(join(dir, 'index.js'), '')
  for (const name of files) writeFileSync(join(dir, name), CONTENTS[name])
  return dir
}

test('属性（隐患 27/T10a）：配置发现对任意文件组合都按 electron-builder 的规则', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...CANDIDATES), { maxLength: 4 }),
      fc.boolean(),
      async (files, pkgBuild) => {
        const unique = [...new Set(files)]
        const dir = project(unique, pkgBuild)
        const expectedFile = pkgBuild
          ? join(dir, 'package.json')
          : unique.length
            ? join(
                dir,
                CANDIDATES.find((name) => unique.includes(name))
              )
            : null
        if (!expectedFile) {
          await assert.rejects(loadBuilderConfig(dir), /未找到 electron-builder 配置/)
          return
        }
        const loaded = await loadBuilderConfig(dir)
        assert.equal(loaded.file, expectedFile)
        assert.ok(exists(loaded.file))
      }
    ),
    { numRuns: 120 }
  )
})

test('属性（隐患 28）：--config 显式指定 > ERK_BUILDER_CONFIG > 自动发现', async () => {
  const previous = process.env[BUILDER_CONFIG_ENV]
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CANDIDATES),
        fc.option(fc.constantFrom(...CANDIDATES), { nil: null }),
        async (explicit, envConfig) => {
          const dir = project([...CANDIDATES], false)
          if (envConfig == null) delete process.env[BUILDER_CONFIG_ENV]
          else process.env[BUILDER_CONFIG_ENV] = envConfig
          // 显式指定永远赢。
          const loaded = await loadBuilderConfig(dir, explicit)
          assert.equal(loaded.file, join(dir, explicit))
          // 不传显式参数时沿用环境变量；没有时回到自动发现（yml 排最前）。
          const viaEnv = await loadBuilderConfig(dir)
          assert.equal(viaEnv.file, join(dir, envConfig ?? 'electron-builder.yml'))
        }
      ),
      { numRuns: 24 }
    )
  } finally {
    if (previous === undefined) delete process.env[BUILDER_CONFIG_ENV]
    else process.env[BUILDER_CONFIG_ENV] = previous
  }
})

test('属性（T8a）：解包目录名对任意（架构, defaultArch, 平台）组合都符合 getArchSuffix 规则', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('x64', 'arm64'),
      fc.option(fc.constantFrom('x64', 'arm64'), { nil: null }),
      fc.constantFrom('win32', 'linux'),
      (arch, defaultArch, platform) => {
        const key = platform === 'win32' ? 'win' : 'linux'
        const config = defaultArch == null ? undefined : { [key]: { defaultArch } }
        const path = updateSourcePath('/out', platform, arch, config)
        const effectiveDefault = defaultArch ?? 'x64'
        const folder = `${key}${arch === effectiveDefault ? '' : `-${arch}`}-unpacked`
        assert.equal(path, join('/out', folder, 'resources', 'app-update.yml'))
      }
    ),
    { numRuns: 60 }
  )
})

// resolveFeedUrl 支持的占位符与它的 fill 取值一致（owner / repo / arch）；白名单与 resolveDownloadBase 相同。
const FEED_REPOSITORY = { owner: 'octo', repo: 'app' }
const FEED_PLACEHOLDERS = { '<arch>': 'x64', '<owner>': 'octo', '<repo>': 'app' }
const FEED_CLEAN = /^https?:\/\/[^\s<>"']+$/

test('属性（feed URL 白名单）：展开占位符后必须是不含空白与引号的 http(s) 地址', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('https://example.com/appcast', 'http://127.0.0.1:8787/appcast'),
      fc.constantFrom(
        '',
        '.xml',
        '-<arch>.xml',
        '-<owner>.xml',
        '?a=1#f',
        ' ',
        '\t',
        '"',
        "'",
        '<>',
        '/x y'
      ),
      (base, tail) => {
        const url = base + tail
        const https = url.startsWith('https://')
        const config = defaultConfig()
        const run = () =>
          resolveFeedUrl({
            arch: 'x64',
            repository: FEED_REPOSITORY,
            config: { ...config, sparkle: { ...config.sparkle, allowInsecureFeed: !https } },
            env: { SPARKLE_FEED_URL: url }
          })
        const expanded = url.replace(
          /<(arch|owner|repo)>/g,
          (placeholder) => FEED_PLACEHOLDERS[placeholder]
        )
        if (FEED_CLEAN.test(expanded)) {
          // 干净的 http(s)：照常放行；非 HTTPS 只在显式允许后放行（insecure 如实记录）。
          const feed = run()
          assert.equal(feed.url, expanded)
          assert.equal(feed.insecure, !https)
          assert.equal(feed.overridden, true)
        } else {
          // 展开后仍含空白、引号、尖括号，或不是 http(s)：无论 allowInsecureFeed 与否都拒绝。
          assert.throws(run, /SPARKLE_FEED_URL/)
        }
      }
    ),
    { numRuns: 100 }
  )
})

function exists(file) {
  try {
    readFileSync(file)
    return true
  } catch {
    return false
  }
}
