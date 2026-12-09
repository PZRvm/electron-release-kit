// kit 生成的发布配置必须符合 electron-builder 自己的配置 schema：
// 多出一个未知或放错位置的顶层键，打包就会在加载配置时直接失败（单元测试只看 kit 自己的输出发现不了）。
// 校验用的是示例应用锁定的 electron-builder 版本。需要 app-builder-lib：
// CI 里由专门的任务安装示例应用的依赖后运行；本机没有安装时跳过。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { loadBuilderConfig } from '../../../src/lib/config/builder-config.mjs'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import { applyReleaseDefaults } from '../../../src/lib/build/release-config.mjs'
import { resolvePlan } from '../../../src/lib/plan/plan.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'

const require = createRequire(import.meta.url)
// electron-builder 的 logger 默认写 stdout（结果通道）：改道 stderr，避免纯文本挤进测试帧（batch5 同款）。
createRequire(require.resolve('app-builder-lib'))('builder-util').log.stream = process.stderr

/** 找到 app-builder-lib 的 out 目录：优先用 ERK_APP_BUILDER_LIB 指定的安装目录。 */
function findAppBuilderLib() {
  const roots = [
    process.env.ERK_APP_BUILDER_LIB,
    join(kitRoot, 'examples', 'plain', 'node_modules', 'app-builder-lib'),
    'app-builder-lib'
  ].filter(Boolean)
  for (const root of roots) {
    try {
      const base = existsSync(join(root, 'package.json'))
        ? root
        : join(kitRoot, 'node_modules', root)
      const entry = createRequire(join(base, 'package.json')).resolve('.')
      const out = dirname(entry)
      if (existsSync(join(out, 'util', 'config', 'config.js'))) return out
    } catch {
      // 换下一个候选位置。
    }
  }
  return null
}

const out = findAppBuilderLib()
const schemaTest = out ? test : test.skip

if (!out) {
  console.warn(
    '[test] 未找到 app-builder-lib，跳过发布配置的 schema 校验：在 examples/plain 执行 npm ci --ignore-scripts，或设置 ERK_APP_BUILDER_LIB'
  )
}

schemaTest('kit 补全后的发布配置符合 electron-builder 的配置 schema', async () => {
  const requireFromLib = createRequire(join(out, 'package.json'))
  const { validateConfiguration } = requireFromLib(join(out, 'util', 'config', 'config.js'))
  const { DebugLogger } = requireFromLib('builder-util')
  const pkg = { name: 'demo-app', version: '1.2.3' }
  const projectDir = join(kitRoot, 'examples', 'plain')
  const plan = resolvePlan({
    builderConfig: {},
    pkg,
    kitConfig: defaultConfig(),
    projectDir,
    env: { GITHUB_REPOSITORY: 'octo/app' }
  })
  const validate = async (builderConfig) => {
    const { config } = applyReleaseDefaults(builderConfig, plan, '## 改进\n- 修复若干问题')
    await validateConfiguration(config, new DebugLogger())
    return config
  }
  const version = requireFromLib('app-builder-lib/package.json').version
  assert.match(version, /^\d+\.\d+\.\d+$/)

  // 示例应用的配置（YAML）：CI 的发布演练就是用它打包的。
  const example = await loadBuilderConfig(projectDir)
  await validate(example.config)

  const ci = await loadBuilderConfig(projectDir, 'electron-builder.ci.yml')
  const ciConfig = await validate(ci.config)
  assert.equal(ciConfig.dmg.format, 'ULFO')
  assert.equal(ciConfig.mac.identity, example.config.mac.identity)

  // 不写任何 electron-builder 配置、以及写全 kit 会改动的几项时，补全结果同样合法。
  await validate({})
  const full = await validate({
    appId: 'com.octo.app',
    productName: 'Demo App',
    mac: { identity: 'Developer ID Application: Example', hardenedRuntime: true, target: ['zip'] },
    dmg: { title: 'Demo ${version}' },
    win: { target: [{ target: 'nsis', arch: ['x64'] }], verifyUpdateCodeSignature: true },
    nsis: { oneClick: false },
    linux: { target: ['deb'], maintainer: 'Octo' },
    appImage: { artifactName: 'custom.${ext}' },
    afterPack: './mine.cjs'
  })
  assert.deepEqual(full.linux.target, ['AppImage'])
  assert.equal(full.afterPack, 'electron-release-kit/after-pack')

  // 反向对照：多出一个 schema 之外的顶层键必须被拦下，证明校验确实生效。
  // （electron-builder 没有顶层 zip 段：macOS 的 zip 目标直接用 mac 的配置。）
  await assert.rejects(validate({ zip: {} }), /unknown property 'zip'/)
})
