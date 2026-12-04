// 把消费方的 package.json、electron-builder 配置和 release-kit.config 汇总为一份发布计划，
// 供打包钩子、appcast 生成、附件校验和发布共用，保证各环节使用同一组名称与地址。
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BASE_NAME, resolveRepository } from './config.mjs'
import { resolveElectronHeaders, STABLE_VERSION } from './sparkle-sdk.mjs'

export function readPackage(projectDir = process.cwd()) {
  const pkg = JSON.parse(readFileSync(resolve(projectDir, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !STABLE_VERSION.test(pkg.version)) {
    throw new Error(`发布需要稳定版本号（例如 1.0.2），当前 package.json 为 ${pkg.version}`)
  }
  if (typeof pkg.name !== 'string' || !pkg.name) throw new Error('package.json 缺少 name')
  return pkg
}

/** 安装包与更新清单的文件名约定。 */
export function artifactNames(baseName, version) {
  return {
    mac: (arch) => ({
      zip: `${baseName}-${version}-mac-${arch}.zip`,
      dmg: `${baseName}-${version}-mac-${arch}.dmg`,
      appcast: `appcast-${arch}.xml`
    }),
    win: (arch) => ({
      exe: `${baseName}-${version}-win-${arch}-setup.exe`,
      blockmap: `${baseName}-${version}-win-${arch}-setup.exe.blockmap`,
      latest: 'latest.yml'
    }),
    notes: `release-notes-v${version}.md`
  }
}

/** electron-builder 的 artifactName 模板，展开后与 artifactNames 一致。 */
export function artifactTemplates(baseName) {
  return {
    mac: `${baseName}-\${version}-mac-\${arch}.\${ext}`,
    win: `${baseName}-\${version}-win-\${arch}-setup.\${ext}`
  }
}

export function resolvePlan({
  builderConfig = {},
  pkg,
  kitConfig,
  projectDir = process.cwd(),
  env = process.env
}) {
  const baseName = kitConfig.artifacts.baseName || pkg.name
  if (!BASE_NAME.test(baseName)) {
    throw new Error(
      `包名 "${baseName}" 不能用于安装包文件名：请改用字母、数字、-、_、. 组成的无作用域包名，或在 release-kit.config.json 设置 artifacts.baseName`
    )
  }
  const repository = resolveRepository({ publish: builderConfig.publish, pkg, env })
  return {
    projectDir,
    name: pkg.name,
    baseName,
    version: pkg.version,
    productName: builderConfig.productName || pkg.productName || pkg.name,
    repository,
    outDir: resolve(projectDir, builderConfig.directories?.output || 'dist'),
    headers: resolveElectronHeaders(kitConfig.sparkle.headers, projectDir),
    deploymentTarget: kitConfig.sparkle.deploymentTarget,
    artifacts: artifactNames(baseName, pkg.version)
  }
}
