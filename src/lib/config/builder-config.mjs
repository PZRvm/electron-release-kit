// 读取消费方的 electron-builder 配置。
// 优先复用 electron-builder 自己的加载器（消费方 node_modules 里的 app-builder-lib）：
// extends 继承、JSON5、TOML、TypeScript、工厂函数与 package.json#build 的解析与合并
// 和实际打包完全一致；它加载不了的（缺 TypeScript 转译器、缺 toml 包）会抛它自己的错误。
// 找不到 app-builder-lib 时退回 kit 内置的简单加载器：yml/yaml/json/js/cjs/mjs，
// 遇到 extends 与新格式时明确报错并说明该装什么。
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

/** 目录里第一个存在的候选配置文件（顺序与 electron-builder 的查找顺序一致）；都没有时为 undefined。 */
const firstCandidate = (dir) =>
  CANDIDATES.map((name) => join(dir, name)).find((item) => existsSync(item))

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

/** JS 配置的原始导出（不做 settle）：用于判断消费方配置是不是工厂函数。 */
async function rawJsExport(file, projectDir) {
  const esm = file.endsWith('.mjs') || (file.endsWith('.js') && moduleType(projectDir) === 'module')
  if (esm) {
    const imported = await import(pathToFileURL(file).href)
    return imported.default !== undefined ? imported.default : imported
  }
  // JS 模块配置按 CommonJS 加载，与 electron-builder 对 .cjs 及非 ES 模块包里 .js 的处理一致。
  const loaded = requireKit(file)
  return loaded?.default !== undefined ? loaded.default : loaded
}

/**
 * 返回 { config, file, format }。format 为 yaml / json / json5 / toml / ts / js / package：
 * package 表示配置来自 package.json 的 build 字段。
 *
 * electron-builder（app-builder-lib）在项目里可用时委托给它：config 是它合并后的有效配置
 * （extends 递归合并、files 归一化、react-cra / electron-webpack 预设、目录形式的 --config），
 * 与实际打包用到的完全相同。
 */
export async function loadBuilderConfig(projectDir = process.cwd(), explicit) {
  const delegated = await loadViaAppBuilderLib(projectDir, explicit)
  if (delegated) return delegated
  return loadBuiltin(projectDir, explicit)
}

// --config 指向目录时（kit 对 --config 的扩展），取目录里第一个候选配置文件。
// 目录存在但没有候选配置文件时明确报错：回退到自动发现会加载用户没有指名的另一份配置，
// 与「--config 写了就必须有合法值」的设计原则不符（对齐 :163-165 缺失文件的处理）。
function explicitConfigFile(projectDir, wanted) {
  const file = resolve(projectDir, wanted)
  if (existsSync(file) && statSync(file).isDirectory()) {
    const candidate = firstCandidate(file)
    if (!candidate) {
      throw new Error(
        `--config 指向的目录（${file}）里没有 electron-builder 配置文件：` +
          '请直接指定配置文件，或在该目录里放一份 electron-builder.yml'
      )
    }
    return candidate
  }
  return file
}

// electron-builder 的配置发现规则（不真正读文件，用于确定 file / format）：
// 显式指定优先；否则 package.json 的 build 字段非 null 时用它；否则按 CANDIDATES 顺序找文件。
function effectiveConfigFile(projectDir, pkg, explicit) {
  if (explicit) return explicitConfigFile(projectDir, explicit)
  const pkgFile = join(projectDir, 'package.json')
  if (pkg?.build != null) return pkgFile
  return firstCandidate(projectDir) ?? null
}

// 加载 app-builder-lib 自己的加载器；消费方没装 electron-builder 时返回 null。
function appBuilderConfigLoader(projectDir) {
  try {
    const modulePath = createRequire(join(projectDir, 'package.json')).resolve(
      'app-builder-lib/out/util/config/config.js'
    )
    return requireKit(modulePath)
  } catch {
    return null
  }
}

async function loadViaAppBuilderLib(projectDir, explicit) {
  const ebGetConfig = appBuilderConfigLoader(projectDir)
  if (!ebGetConfig) return null
  const wanted = explicit ?? process.env[BUILDER_CONFIG_ENV]
  let configPath = null
  if (wanted) {
    configPath = explicitConfigFile(projectDir, wanted)
    if (!configPath) return null
  }
  const pkgFile = join(projectDir, 'package.json')
  let pkg = null
  try {
    pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  } catch {
    pkg = null
  }
  const file = effectiveConfigFile(projectDir, pkg, wanted)
  if (!file) return null
  const merged = await ebGetConfig.getConfig(projectDir, configPath, null)
  // getConfig 返回的是 settle 后的对象，工厂函数本身的信息已经丢失。生成发布配置时要知道
  // 原始导出是不是工厂：这里再读一次原始导出——electron-builder 刚加载过，模块缓存命中，不会重复执行。
  const factory =
    configFormat(file) === 'js' && typeof (await rawJsExport(file, projectDir)) === 'function'
  return { config: merged, file, format: configFormat(file), factory, projectDir }
}

// 配置文件的格式名，决定后续生成发布配置时的内嵌方式。
function configFormat(file) {
  if (basename(file) === 'package.json') return 'package'
  const extension = extname(file)
  if (extension === '.yml' || extension === '.yaml') return 'yaml'
  if (extension === '.json') return 'json'
  if (extension === '.json5') return 'json5'
  if (extension === '.toml') return 'toml'
  if (extension === '.ts') return 'ts'
  if (['.js', '.cjs', '.mjs'].includes(extension)) return 'js'
  return 'package'
}

/** 生成的发布配置对非 JS 格式按字面量内嵌：合并后的配置里有函数值时无法内嵌，明确报错。 */
export function assertSerializableConfig(config, { file, format }) {
  if (format === 'js') return
  const stack = [config]
  while (stack.length) {
    const current = stack.pop()
    if (typeof current === 'function') {
      throw new Error(
        `electron-builder 配置（${file}，${format} 格式）合并后包含函数值（常见的是 afterPack / beforePack 等钩子）：` +
          `kit 生成的发布配置对 ${format} 格式按字面量内嵌，无法保留函数。` +
          '请把钩子写成模块路径字符串，或把配置改用 JS 模块（.js/.cjs/.mjs）'
      )
    }
    if (Array.isArray(current)) stack.push(...current)
    else if (current && typeof current === 'object') stack.push(...Object.values(current))
  }
}

async function loadBuiltin(projectDir, explicit) {
  const wanted = explicit ?? process.env[BUILDER_CONFIG_ENV]
  let file = wanted ? explicitConfigFile(projectDir, wanted) : null
  const pkgFile = join(projectDir, 'package.json')
  const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : {}
  if (!file) {
    // electron-builder 先取 package.json 的 build 字段，只有它不存在时才找配置文件。
    if (isPlainObject(pkg.build)) {
      return { config: pkg.build, file: pkgFile, format: 'package', factory: false, projectDir }
    }
    file = firstCandidate(projectDir)
  }
  if (!file) {
    throw new Error('未找到 electron-builder 配置：请提供 electron-builder.yml，或用 --config 指定')
  }
  if (!existsSync(file)) throw new Error(`electron-builder 配置不存在：${file}`)
  const extension = extname(file)
  let config
  let format
  let factory = false
  if (extension === '.yml' || extension === '.yaml') {
    config = requireKit('js-yaml').load(readFileSync(file, 'utf8'))
    format = 'yaml'
  } else if (extension === '.json') {
    config = JSON.parse(readFileSync(file, 'utf8'))
    format = 'json'
  } else if (['.mjs', '.js', '.cjs'].includes(extension)) {
    const loaded = await rawJsExport(file, projectDir)
    factory = typeof loaded === 'function'
    config = await settle(loaded, projectDir)
    format = 'js'
  } else {
    const formatName = UNSUPPORTED[extension]
    const hint = formatName
      ? `${basename(file)} 使用的 ${formatName} 格式 kit 无法读取：先安装依赖（npm install），` +
        '让 electron-builder 自己的加载器可用；或改用 yml、yaml、json、js、cjs 或 mjs'
      : `不支持的 electron-builder 配置格式：${basename(file)}`
    throw new Error(hint)
  }
  if (typeof config === 'function') config = await settle(config, projectDir)
  if (!isPlainObject(config)) throw new Error(`electron-builder 配置应导出对象：${file}`)
  if (config.extends != null) {
    throw new Error(
      `electron-builder 配置使用了 extends（${config.extends}）：项目里没有可用的 electron-builder 加载器（先 npm install），` +
        '或把配置合并到一个文件里'
    )
  }
  return { config, file, format, factory, projectDir }
}
