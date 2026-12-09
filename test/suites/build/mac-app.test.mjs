// 隐患 10：sparkle.deploymentTarget 以前没有传给编译器，桥固定按 13.0 编译，而 Info.plist 可能写着别的版本。
// 结果可能是“应用声称支持某个系统，桥却在那里加载不了”，或者用户调高部署目标后桥仍按旧值编译。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import fc from 'fast-check'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import {
  infoPlistPolicy,
  resolveDeploymentTarget,
  writeReleaseNotes
} from '../../../src/lib/build/mac-app.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'
import { sparklePin } from '../../../src/lib/macos/sparkle-pin.mjs'

const require = createRequire(import.meta.url)

test('部署目标取应用最低系统版本、用户配置、kit 下限三者的最高值', () => {
  // 用户配置得比 kit 的下限还低：以下限为准，桥不会在它加载不了的系统上被加载。
  assert.equal(
    resolveDeploymentTarget({ appMinimum: '11.0', configured: '12.0' }),
    sparklePin.deploymentTarget
  )
  // 用户配置最高：按用户配置。
  assert.equal(resolveDeploymentTarget({ appMinimum: '12.0', configured: '14.0' }), '14.0')
  // Electron 自带的最低系统版本最高（新版 Electron 要求更新的系统）：按它。
  assert.equal(resolveDeploymentTarget({ appMinimum: '15.0', configured: '13.0' }), '15.0')
  // 应用没有写最低系统版本时。
  assert.equal(resolveDeploymentTarget({ appMinimum: null, configured: '13.0' }), '13.0')
  assert.equal(resolveDeploymentTarget({ appMinimum: undefined, configured: '13.5' }), '13.5')
})

// 桥只能在 macOS 上编译；其余平台只跑上面那个纯函数的用例。
const mac = process.platform === 'darwin' ? test : test.skip

mac('buildBridge 把部署目标原样交给编译器；embedSparkle 传的就是上面算出的那个值', async (t) => {
  const child = require('node:child_process')
  const calls = []
  const realExecFileSync = child.execFileSync
  child.execFileSync = (command, args) => {
    calls.push([command, args])
    return ''
  }
  const { syncBuiltinESMExports } = require('node:module')
  syncBuiltinESMExports()
  t.after(() => {
    child.execFileSync = realExecFileSync
    syncBuiltinESMExports()
  })
  const { buildBridge } = await import('../../../src/lib/macos/native-bridge.mjs')
  const options = {
    arch: 'arm64',
    sdkRoot: '/sdk',
    includeDir: '/include',
    output: '/tmp/erk-bridge.node'
  }
  buildBridge(options)
  buildBridge({ ...options, deploymentTarget: '14.0' })
  const targetOf = (index) => calls[index][1].find((arg) => arg.startsWith('-mmacosx-version-min='))
  assert.equal(targetOf(0), '-mmacosx-version-min=13.0')
  assert.equal(targetOf(1), '-mmacosx-version-min=14.0')

  // embedSparkle 用算出来的部署目标调用 buildBridge，而不是让它取默认值。
  const source = readFileSync(join(kitRoot, 'src', 'lib', 'build', 'mac-app.mjs'), 'utf8')
  const call = source.slice(
    source.indexOf('const bridgeFile = join('),
    source.indexOf('log(\n    `[erk] 原生桥已编译')
  )
  assert.match(call, /buildBridge\(\{[\s\S]*deploymentTarget,[\s\S]*\}\)/)
  // 写进 Info.plist、记进清单的也是同一个值。
  assert.match(source, /LSMinimumSystemVersion: minimumSystemVersion/)
  assert.match(source, /const minimumSystemVersion = deploymentTarget/)
})

test('属性：任意附加 plist 值都不影响 signedFeed 的两个必要开关', () => {
  const base = defaultConfig()
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.oneof(fc.integer(), fc.string(), fc.boolean()),
      (explicit, value) => {
        const infoPlist = {
          CustomKey: value,
          ...(explicit && { SUVerifyUpdateBeforeExtraction: true })
        }
        const policy = infoPlistPolicy({
          ...base,
          sparkle: { ...base.sparkle, infoPlist, signedFeed: true }
        })
        assert.equal(policy.CustomKey, value)
        assert.equal(policy.SURequireSignedFeed, true)
        assert.equal(policy.SUVerifyUpdateBeforeExtraction, true)
      }
    ),
    { examples: [[false, 'extra']] }
  )
})

test('infoPlistPolicy：默认不写这两个键，infoPlist 里的其它键原样生效', () => {
  const base = defaultConfig()
  const policy = infoPlistPolicy(base)
  assert.equal(policy.SURequireSignedFeed, undefined)
  assert.equal(policy.SUVerifyUpdateBeforeExtraction, undefined)
  const custom = infoPlistPolicy({
    ...base,
    sparkle: { ...base.sparkle, infoPlist: { SUShowReleaseNotes: false } }
  })
  assert.equal(custom.SUShowReleaseNotes, false)
})

test('writeReleaseNotes 按实际打包的版本号读说明：版本覆盖时文件名与正文一致', () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'erk-notes-'))
  try {
    mkdirSync(join(dir, 'changelogs'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        repository: { url: 'https://github.com/octo/app' }
      })
    )
    writeFileSync(join(dir, 'changelogs', 'release-notes-v1.0.0.md'), 'package.json 版本的说明')
    writeFileSync(join(dir, 'changelogs', 'release-notes-v9.9.9.md'), '覆盖版本的说明')
    const base = defaultConfig()
    const kitConfig = { ...base, artifacts: { ...base.artifacts, allowVersionOverride: true } }
    const context = {
      packager: { projectDir: dir, appInfo: { version: '9.9.9' }, config: {} },
      outDir: join(dir, 'dist')
    }
    mkdirSync(context.outDir, { recursive: true })
    writeReleaseNotes(context, kitConfig)
    const body = readFileSync(join(context.outDir, 'release-notes-v9.9.9.md'), 'utf8')
    assert.equal(body, '覆盖版本的说明')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('版本号相同时 writeReleaseNotes 输出逐字节不变', () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'erk-notes-'))
  try {
    mkdirSync(join(dir, 'changelogs'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        version: '1.2.3',
        repository: { url: 'https://github.com/octo/app' }
      })
    )
    writeFileSync(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '正常的说明\n\n第二段')
    const context = {
      packager: { projectDir: dir, appInfo: { version: '1.2.3' }, config: {} },
      outDir: join(dir, 'dist')
    }
    mkdirSync(context.outDir, { recursive: true })
    writeReleaseNotes(context, defaultConfig())
    const bytes = readFileSync(join(context.outDir, 'release-notes-v1.2.3.md'))
    assert.ok(bytes.equals(Buffer.from('正常的说明\n\n第二段')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
