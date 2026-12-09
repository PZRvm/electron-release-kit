// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"环境与密钥"一类的修复：
//   隐患 1  私钥不进打包环境（envWithoutPrivateKey / packagingEnv）
//   隐患 2  erk keys generate 不覆盖已有文件、不跟随符号链接、权限 0600
//   隐患 29 构建号在打包前检查（T9a 之前一律拒绝；之后格式受控的放行，其余仍拒绝）
//   隐患 30 sparkle.infoPlist 的 SURequireSignedFeed 被拒绝
//   附录 B  空字符串的证书变量被整个去掉
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { envWithoutPrivateKey } from '../../../src/lib/update/appcast.mjs'
import {
  BUILD_NUMBER_ENVS,
  assertSupportedBuildNumber,
  buildNumberSource,
  isBuildVersion
} from '../../../src/lib/plan/build-version.mjs'
import { packagingEnv } from '../../../src/lib/build/build-command.mjs'
import { loadKitConfig } from '../../../src/lib/config/config.mjs'
import { keysGenerateCommand } from '../../../src/lib/cli/tools.mjs'
import { tempDir } from '../../helpers.mjs'

// 任意键值的环境映射；排除 Node 会特殊处理的少数键。
const envMap = fc.dictionary(
  fc.constantFrom(...['A', 'B', 'SPARKLE_PRIVATE_KEY']),
  fc.oneof(fc.constant(''), fc.constantFrom('value', '/tmp/link.p12', 'CSC_LINK'))
)

test('属性（隐患 1）：无论环境里有什么，打包环境都不带 SPARKLE_PRIVATE_KEY', () => {
  fc.assert(
    fc.property(envMap, fc.record({ key: fc.boolean(), value: fc.string() }), (env, tweak) => {
      const candidate = tweak.key ? { ...env, SPARKLE_PRIVATE_KEY: tweak.value } : env
      const packaged = packagingEnv(candidate)
      assert.equal('SPARKLE_PRIVATE_KEY' in packaged, false)
      // 去掉私钥之外，其它键的值原样保留。
      for (const [k, v] of Object.entries(candidate)) {
        if (k !== 'SPARKLE_PRIVATE_KEY' && v !== '') assert.equal(packaged[k], v)
      }
      // envWithoutPrivateKey 同样只删这一个键。
      assert.deepEqual(envWithoutPrivateKey(candidate), packaged)
    }),
    { numRuns: 200 }
  )
})

test('属性（附录 B）：为空的证书变量被整个去掉，非空的保留、没写的不出现', () => {
  const certKeys = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']
  fc.assert(
    fc.property(
      fc.record({
        CSC_LINK: fc.constantFrom('', 'x', '/tmp/a.p12'),
        CSC_KEY_PASSWORD: fc.constantFrom('', 'pw'),
        WIN_CSC_LINK: fc.constantFrom('', '/tmp/b.p12'),
        WIN_CSC_KEY_PASSWORD: fc.constantFrom('', 'pw2')
      }),
      (env) => {
        const packaged = packagingEnv(env)
        for (const key of certKeys) {
          // 在打包环境里的充要条件：环境里有这个键且值非空。
          assert.equal(key in packaged, Boolean(env[key]))
          if (key in packaged) assert.equal(packaged[key], env[key])
        }
      }
    ),
    { numRuns: 60 }
  )
})

test('属性（隐患 2）：keys generate 拒绝覆盖任何已有文件；--force 才替换且权限 0600', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), (existing) => {
      const dir = tempDir('erk-prop-keys-')
      const file = join(dir, 'sparkle.key')
      writeFileSync(file, existing)
      assert.throws(() => keysGenerateCommand({ out: file, lang: 'zh-CN' }), /已存在/)
      assert.equal(readText(file), existing)
      const result = keysGenerateCommand({ out: file, force: true, lang: 'zh-CN' })
      assert.match(result.publicKey, /^[A-Za-z0-9+/]{43}=$/)
      assert.equal(readText(file).length, 44 + 1) // 32 字节 seed 的 Base64（44 字符）+ 换行
      if (process.platform !== 'win32') {
        assert.equal(fileMode(file) & 0o777, 0o600)
      }
    }),
    { numRuns: 30 }
  )
})

test('属性（隐患 2）：keys generate 拒绝通过符号链接写入，无论链接指向哪类文件', () => {
  fc.assert(
    fc.property(fc.string(), (target) => {
      const dir = tempDir('erk-prop-symlink-')
      const real = join(dir, 'real.txt')
      writeFileSync(real, target)
      const link = join(dir, 'sparkle.key')
      symlinkSync(real, link)
      assert.throws(() => keysGenerateCommand({ out: link, lang: 'zh-CN' }), /符号链接/)
      // 目标文件没有被写穿。
      assert.equal(readText(real), target)
    }),
    { numRuns: 30 }
  )
})

// 小工具：读文本与取权限位。
import { readFileSync, statSync } from 'node:fs'
const readText = (file) => readFileSync(file, 'utf8')
const fileMode = (file) => statSync(file).mode

test('属性（隐患 29）：构建号的任何来源都过同一道格式检查——受控的放行，其余在打包前拒绝', () => {
  // 受控的构建版本：一到五个分量，每个是不超过有符号 64 位上限的非负整数。
  const canonical = fc
    .array(fc.bigInt({ min: 0n, max: (1n << 63n) - 1n }), { minLength: 1, maxLength: 5 })
    .map((parts) => parts.map(String).join('.'))
  // 也混入任意字符串：格式检查必须对没见过的输入成立。
  const value = () => fc.oneof(canonical, fc.string({ maxLength: 12 }))
  fc.assert(
    fc.property(
      value(),
      value(),
      value(),
      fc.constantFrom(...BUILD_NUMBER_ENVS),
      value(),
      (buildVersion, buildNumber, bundleVersion, envKey, envValue) => {
        const config = {}
        if (buildVersion) config.buildVersion = buildVersion
        if (buildNumber) config.buildNumber = buildNumber
        if (bundleVersion) config.mac = { bundleVersion }
        // GitHub Actions 自带的变量不算构建号（electron-builder 不读它）。
        const env = { GITHUB_RUN_NUMBER: '456' }
        if (envValue) env[envKey] = envValue
        const found = buildNumberSource(config, env)
        if (!found) {
          assert.equal(assertSupportedBuildNumber(config, env), null)
          return
        }
        if (isBuildVersion(found.value)) {
          assert.deepEqual(assertSupportedBuildNumber(config, env), found)
          return
        }
        // 拒绝时说明构建号来自哪里、值是什么。
        assert.throws(
          () => assertSupportedBuildNumber(config, env),
          (error) =>
            error.message.includes(
              `kit 不支持这个构建号（${found.source} 的值是 "${found.value}"）`
            )
        )
      }
    ),
    { numRuns: 400 }
  )
})

test('属性（隐患 30）：sparkle.infoPlist 的 SURequireSignedFeed 无论配什么真值都被拒绝', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(fc.constant(true), fc.string({ minLength: 1 }), fc.integer({ min: 1 })),
      fc.dictionary(fc.string({ minLength: 1, maxLength: 12 }), fc.string()),
      async (truthy, otherKeys) => {
        const dir = tempDir('erk-prop-infoplist-')
        mkdirSync(dir, { recursive: true })
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({ name: 'demo-app', version: '1.2.3', main: 'index.js' })
        )
        writeFileSync(join(dir, 'index.js'), '')
        const infoPlist = { SURequireSignedFeed: truthy }
        for (const [k, v] of Object.entries(otherKeys)) {
          if (/^[A-Za-z][A-Za-z0-9]*$/.test(k) && !k.startsWith('SU')) infoPlist[k] = v
        }
        writeFileSync(
          join(dir, 'release-kit.config.json'),
          JSON.stringify({ sparkle: { infoPlist } })
        )
        await assert.rejects(() => loadKitConfig(dir), /SURequireSignedFeed/)
        rmSync(dir, { recursive: true, force: true })
      }
    ),
    { numRuns: 40 }
  )
})
