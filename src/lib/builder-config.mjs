// 读取消费方的 electron-builder 配置：YAML、JSON、JS 模块，或 package.json 的 build 字段。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const requireKit = createRequire(import.meta.url)
// 与 electron-builder 自己的搜索顺序一致；.mjs 只有显式传入 --config 时才会被它读取。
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
const UNSUPPORTED = ['.json5', '.toml', '.ts']

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** JS 模块配置统一用 require 读取，与 electron-builder 自己的加载方式一致。 */
export function requireConfigModule(file) {
  const loaded = requireKit(file)
  return typeof loaded === 'function' ? loaded() : loaded
}

/**
 * 返回 { config, file, format }。format 为 yaml / json / js 时 file 指向配置文件，
 * 为 package 时表示配置来自 package.json 的 build 字段。
 */
export async function loadBuilderConfig(projectDir = process.cwd(), explicit) {
  let file = explicit ? resolve(projectDir, explicit) : null
  if (file && existsSync(file) && statSync(file).isDirectory()) {
    file = CANDIDATES.map((name) => join(file, name)).find((item) => existsSync(item))
  }
  if (!file) {
    file = CANDIDATES.map((name) => join(projectDir, name)).find((item) => existsSync(item))
  }
  if (!file) {
    const pkgFile = join(projectDir, 'package.json')
    const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : {}
    if (isPlainObject(pkg.build)) return { config: pkg.build, file: pkgFile, format: 'package' }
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
  } else if (extension === '.mjs') {
    const loaded = await import(pathToFileURL(file).href)
    config = loaded.default !== undefined ? loaded.default : loaded
    format = 'js'
  } else if (['.js', '.cjs'].includes(extension)) {
    config = requireConfigModule(file)
    format = 'js'
  } else {
    const hint = UNSUPPORTED.includes(extension)
      ? `${basename(file)} 使用的 ${extension} 格式暂不支持，请改用 yml、yaml、json、js、cjs 或 mjs`
      : `不支持的 electron-builder 配置格式：${basename(file)}`
    throw new Error(hint)
  }
  if (typeof config === 'function') config = config()
  if (!isPlainObject(config)) throw new Error(`electron-builder 配置应导出对象：${file}`)
  return { config, file, format }
}
