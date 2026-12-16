'use strict'
// electron-builder 的 afterPack 入口：afterPack: electron-release-kit/after-pack
// 先执行消费方自己的钩子，写出发布说明，再在 macOS 上嵌入 Sparkle，最后写出构建清单。
// release-kit.config 的 sparkleOnly 打开时只做一件事：把 Sparkle 嵌进 macOS 应用。
const { createRequire } = require('node:module')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const requireFromKit = createRequire(__filename)
const lib = (name) => import(pathToFileURL(requireFromKit.resolve(`../lib/${name}`)).href)

async function loadHook(specifier, projectDir) {
  if (typeof specifier === 'function') return specifier
  if (typeof specifier !== 'string' || !specifier) return null
  const base = specifier.startsWith('.')
    ? resolve(projectDir, specifier)
    : createRequire(join(projectDir, 'package.json')).resolve(specifier)
  try {
    const loaded = require(base)
    return loaded.default || loaded
  } catch (error) {
    if (error.code !== 'ERR_REQUIRE_ESM') throw error
    const loaded = await import(pathToFileURL(base).href)
    return loaded.default || loaded
  }
}

async function afterPack(context) {
  const projectDir = context.packager.projectDir || process.cwd()
  const { loadKitConfig } = await lib('config/config.mjs')
  const { config } = await loadKitConfig(projectDir)
  const app = await lib('build/mac-app.mjs')
  // 只用 Sparkle 的项目有自己的发布流程：kit 不替它发布，除 macOS 之外的平台上什么都不做。
  const sparkleOnly = config.sparkleOnly === true
  const embedOnly = sparkleOnly && context.electronPlatformName === 'darwin'
  const arch = app.ARCH_BY_NUMBER[context.arch]
  if (!arch && (!sparkleOnly || embedOnly)) {
    throw new Error(`electron-release-kit 只支持 arm64 / x64，当前架构：${context.arch}`)
  }
  // 消费方自己的钩子先执行，之后才写入 Sparkle，保证它们看到的是原始产物。
  for (const specifier of [config.hooks.afterPack, process.env.ERK_CHAINED_AFTER_PACK]) {
    const hook = await loadHook(specifier, projectDir)
    if (hook) await hook(context)
  }
  if (sparkleOnly) {
    // macOS 上只嵌入，不写发布说明和构建清单：输出目录里不该多出 kit 的文件。
    if (!embedOnly) return
    const manifest = app.embedSparkle(context, { kitConfig: config, arch, manifestFile: false })
    console.log(
      `[erk] Sparkle 已嵌入 ${manifest.appName}：feed ${manifest.sparkle.feedUrl}（sparkleOnly：未写发布说明与构建清单）`
    )
    return
  }
  // 发布说明是每次发布的附件，每个平台都要写：只发 Windows / Linux 时没有 macOS 收尾步骤来提供它。
  // 先于后面的步骤写出：缺发布说明时不必等到嵌入 Sparkle 之后才失败。
  app.writeReleaseNotes(context, config)
  if (context.electronPlatformName !== 'darwin') {
    app.writePlainManifest(context, config, context.electronPlatformName, arch)
    return
  }
  const manifest = app.embedSparkle(context, { kitConfig: config, arch })
  console.log(`[erk] Sparkle 已嵌入 ${manifest.appName}：feed ${manifest.sparkle.feedUrl}`)
}

module.exports = afterPack
module.exports.default = afterPack
