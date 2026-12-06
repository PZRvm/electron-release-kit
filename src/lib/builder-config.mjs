// 读取消费方的 electron-builder 配置：package.json 的 build 字段、YAML、JSON、JS 模块。
// 读取顺序与导出的处理方式向 electron-builder 26.x 自己的加载器看齐，kit 算出的发布计划才和实际打包用的一致。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { isPlainObject } from './config.mjs'

const requireKit = createRequire(import.meta.url)
// 找不到 package.json 的 build 字段时，按这个顺序找配置文件（与 electron-builder 一致）。
// .mjs 不在其中，只有显式传入 --config（或 ERK_BUILDER_CONFIG）时才会被读取。
const CANDIDATES = [
  'electron-builder.yml',
  'electron-builder.yaml',
  'electron-builder.json',
  'electron-builder.json5',
  'electron-builder.toml',
  'electron-builder.js',
  'electron-builder.cjs',
  'electron-builder.ts'
]
// kit 读不了的格式。与其算出一个与实际打包不一致的发布计划，不如现在就说清楚。
const UNSUPPORTED = {
  '.json5': 'JSON5',
  '.toml': 'TOML',
  '.ts': 'TypeScript'
}

// 试用构建或 monorepo 想让后续命令（mac-artifacts、artifact-list、collect）沿用 erk build --config 指定的配置时，用这个环境变量。
export const BUILDER_CONFIG_ENV = 'ERK_BUILDER_CONFIG'

/** JS 模块配置按 CommonJS 加载，与 electron-builder 对 .cjs 及非 ES 模块包里 .js 的处理一致。 */
export function requireConfigModule(file) {
  const loaded = requireKit(file)
  return typeof loaded === 'function' ? loaded : loaded
}

/** 配置可以是一个对象、一个返回对象的函数（可能是异步的）。electron-builder 会调用它并等待结果。 */
async function settle(config, projectDir) {
  const resolved = typeof config === 'function' ? await config({ projectDir }) : config
  return await Promise.resolve(resolved)
}

/** 应用根目录的 package.json 的 type 字段决定 .js 是 ES 模块还是 CommonJS。 */
function moduleType(projectDir) {
  const file = join(projectDir, 'package.json')
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')).type
  } catch {
    return undefined
  }
}

/**
 * 返回 { config, file, format }。format 为 yaml / json / js / package：
 * package 表示配置来自 package.json 的 build 字段。
 *
 * 查找顺序与 electron-builder 26.x 一致：显式指定的文件优先；没有时先看 package.json 的 build 字段，
 * 再按 CANDIDATES 的顺序找配置文件。
 */
export async function loadBuilderConfig(projectDir = process.cwd(), explicit) {
  const wanted = explicit ?? process.env[BUILDER_CONFIG_ENV]
  let file = wanted ? resolve(projectDir, wanted) : null
  if (file && existsSync(file) && statSync(file).isDirectory()) {
    file = CANDIDATES.map((name) => join(file, name)).find((item) => existsSync(item))
  }
  const pkgFile = join(projectDir, 'package.json')
  const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : {}
  if (!file) {
    // electron-builder 先取 package.json 的 build 字段，只有它不存在时才找配置文件。
    if (isPlainObject(pkg.build)) return { config: pkg.build, file: pkgFile, format: 'package' }
    file = CANDIDATES.map((name) => join(projectDir, name)).find((item) => existsSync(item))
  }
  if (!file) {
    throw new Error('未找到 electron-builder 配置：请提供 electron-builder.yml，或用 --config 指定')
  }
  if (!existsSync(file)) throw new Error(`electron-builder 配置不存在：${file}`)
  const extension = extname(file)
  let config
  let format
  if (extension === '.yml' || extension === '.yaml') {
    config = requireKit('js-yaml').load(readFileSync(file, 'utf8'))
    format = 'yaml'
  } else if (extension === '.json') {
    config = JSON.parse(readFileSync(file, 'utf8'))
    format = 'json'
  } else if (['.mjs', '.js', '.cjs'].includes(extension)) {
    const esm = extension === '.mjs' || (extension === '.js' && moduleType(projectDir) === 'module')
    let loaded
    if (esm) {
      const imported = await import(pathToFileURL(file).href)
      loaded = imported.default !== undefined ? imported.default : imported
    } else {
      loaded = requireConfigModule(file)
      loaded = loaded?.default !== undefined ? loaded.default : loaded
    }
    config = await settle(loaded, projectDir)
    format = 'js'
  } else {
    const formatName = UNSUPPORTED[extension]
    const hint = formatName
      ? `${basename(file)} 使用的 ${formatName} 格式暂不支持，请改用 yml、yaml、json、js、cjs 或 mjs`
      : `不支持的 electron-builder 配置格式：${basename(file)}`
    throw new Error(hint)
  }
  if (typeof config === 'function') config = await settle(config, projectDir)
  if (!isPlainObject(config)) throw new Error(`electron-builder 配置应导出对象：${file}`)
  if (config.extends != null) {
    throw new Error(
      `electron-builder 配置使用了 extends（${config.extends}）：kit 不会合并父配置，算出的发布计划会与实际打包不一致。请把配置合并到一个文件里，或改用 JS 配置在模块内展开后再导出`
    )
  }
  return { config, file, format }
}
