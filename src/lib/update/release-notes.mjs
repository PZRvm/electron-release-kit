// 每个正式版本的发布说明的唯一来源。路径可配置，缺失时是否阻断由 releaseNotes.strict 决定。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fill } from '../config/config.mjs'

const SKIPPED_DIRS = new Set(['node_modules', '.git'])

// 支持 **（跨目录）、*（目录内）和 ?；`a/**/b` 同时匹配 a/b 与 a/任意层级/b。
function globToRegExp(glob) {
  const segments = glob.split('/')
  let pattern = ''
  segments.forEach((segment, index) => {
    const last = index === segments.length - 1
    if (segment === '**') {
      pattern += last ? '(?:[^/]+/)*[^/]+' : '(?:[^/]+/)*'
      return
    }
    pattern += segment
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
    if (!last) pattern += '/'
  })
  return new RegExp(`^${pattern}$`)
}

function matchingFiles(baseDir, segments) {
  const pattern = globToRegExp(segments.join('/'))
  const globstar = segments.indexOf('**')
  const prefixes = segments.slice(0, globstar === -1 ? -1 : globstar).map(globToRegExp)
  const matches = []
  function walk(dir, prefix = '', depth = 0) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix + entry.name
      if (entry.isDirectory()) {
        // ** 之前的目录必须逐段匹配；没有 ** 时，搜索深度由模板决定。
        const possible = prefixes[depth]?.test(entry.name) ?? globstar !== -1
        if (possible && !SKIPPED_DIRS.has(entry.name)) {
          walk(join(dir, entry.name), `${relative}/`, depth + 1)
        }
      } else if (entry.isFile() && pattern.test(relative)) {
        matches.push(relative)
      }
    }
  }
  walk(baseDir)
  return matches.sort().map((file) => join(baseDir, file))
}

/**
 * 按模板找到某个版本的发布说明文件，没有通配符时直接定位。
 * 同名文件跨目录重复时拒绝猜测。
 */
export function findReleaseNotesFile(template, version, root = process.cwd()) {
  const glob = fill(template, { version })
  const segments = glob.split('/')
  const base = []
  let index = 0
  while (index < segments.length && !/[*?]/.test(segments[index])) base.push(segments[index++])
  if (index === segments.length) {
    const file = join(root, ...base)
    return existsSync(file) && statSync(file).isFile() ? file : null
  }
  const baseDir = join(root, ...base)
  if (!existsSync(baseDir) || !statSync(baseDir).isDirectory()) return null
  const matches = matchingFiles(baseDir, segments.slice(index))
  if (matches.length > 1) {
    throw new Error(
      `版本 ${version} 需要唯一的发布说明，当前找到 ${matches.length} 份：${matches.join('、')}`
    )
  }
  return matches[0] || null
}

/** 检查尚未创建的应用相对路径能否被同一个发布说明模板找到。 */
export function matchesReleaseNotesPath(template, version, path) {
  const segments = fill(template, { version }).split('/')
  const wildcard = segments.findIndex((segment) => /[*?]/.test(segment))
  if (wildcard === -1) return posix.normalize(segments.join('/')) === path
  const base = segments.slice(0, wildcard).join('/')
  const suffix = posix.relative(base, path)
  return (
    suffix !== '..' &&
    !suffix.startsWith('../') &&
    !suffix.split('/').some((segment) => SKIPPED_DIRS.has(segment)) &&
    globToRegExp(segments.slice(wildcard).join('/')).test(suffix)
  )
}

function fallbackNotes(version, repository) {
  const url = `https://github.com/${repository.owner}/${repository.repo}/releases/tag/v${version}`
  return `本版本暂无独立的更新说明。\n\n[查看 v${version} 的发布页面](${url})`
}

/** 返回发布说明正文；来源是文件或占位说明，各平台必须使用同一份。 */
export function readReleaseNotes(version, releaseNotes, { root = process.cwd(), repository } = {}) {
  const file = findReleaseNotesFile(releaseNotes.file, version, root)
  if (!file) {
    if (releaseNotes.strict) {
      throw new Error(
        `版本 ${version} 缺少发布说明：未找到 ${fill(releaseNotes.file, { version })}。请补上该文件，或在 release-kit.config.json 设置 releaseNotes.strict: false`
      )
    }
    return { body: fallbackNotes(version, repository), source: 'fallback', file: null }
  }
  const translations = (releaseNotes.translations ?? []).map(
    ({ locale, label, file: template }) => {
      const result = readReleaseNotes(
        version,
        { ...releaseNotes, translations: [], file: template, strict: true },
        { root, repository }
      )
      return { locale, label, body: result.body, file: result.file }
    }
  )
  if (new Set([file, ...translations.map((t) => t.file)]).size !== translations.length + 1)
    throw new Error('各语言需要独立的发布说明文件')
  return {
    ...(translations.length && { translations }),
    body: validateReleaseNotesBody(readFileSync(file, 'utf8'), version, releaseNotes, file),
    source: 'file',
    file
  }
}

/** 和发版使用同一套规则，也可在生成说明落盘前检查正文。 */
export function validateReleaseNotesBody(content, version, releaseNotes, file) {
  const text = content
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (!text || text.length > releaseNotes.maxLength) {
    throw new Error(`版本 ${version} 的发布说明必须为 1—${releaseNotes.maxLength} 字符：${file}`)
  }
  return text
}

/** 这次发布的发布说明：版本号与仓库取自发布计划（loadPlan 的返回值）。 */
export const readPlanReleaseNotes = ({ projectDir, kitConfig, plan }) =>
  readReleaseNotes(plan.version, kitConfig.releaseNotes, {
    root: projectDir,
    repository: plan.repository
  })
