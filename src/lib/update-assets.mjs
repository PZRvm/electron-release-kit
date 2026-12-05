// 各平台更新附件的校验与汇总：缺架构、错签名、日志不一致、额外文件都算失败。
import { createHash } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { validateAppcast } from './appcast.mjs'
import { TARGETS } from './config.mjs'
import { isManifest, manifestName, readManifest } from './manifest.mjs'
import { artifactNames } from './plan.mjs'

const requireKit = createRequire(import.meta.url)

export const installerPrefix = 'installer-'

export function installerFolder(target) {
  return `${installerPrefix}${target.platform === 'darwin' ? 'mac' : 'win'}-${target.arch}`
}

/** 校验 electron-updater 的 latest.yml：版本、文件名、大小与 SHA-512、更新日志。 */
export function validateLatestYml(directory, { version, baseName, notes }) {
  const names = artifactNames(baseName, version)
  const data = requireKit('js-yaml').load(
    readFileSync(join(directory, names.win('x64').latest), 'utf8')
  )
  if (
    data?.version !== version ||
    !Array.isArray(data.files) ||
    data.files.length !== 1 ||
    data.files[0].url !== names.win('x64').exe
  ) {
    throw new Error('Windows 更新清单的版本或文件错误：latest.yml')
  }
  for (const entry of data.files) {
    if (
      typeof entry.url !== 'string' ||
      basename(entry.url) !== entry.url ||
      /[?#%\\]/.test(entry.url)
    ) {
      throw new Error(`更新清单 URL 非法：${entry.url}`)
    }
    const path = join(directory, entry.url)
    const stat = lstatSync(path)
    const hash = createHash('sha512').update(readFileSync(path)).digest('base64')
    if (!stat.isFile() || stat.size === 0 || stat.size !== entry.size || hash !== entry.sha512) {
      throw new Error(`更新附件大小或 SHA-512 不符：${entry.url}`)
    }
  }
  if (
    data.path &&
    !data.files.some((entry) => entry.url === data.path && entry.sha512 === data.sha512)
  ) {
    throw new Error('latest.yml 的兼容字段与 files 不一致')
  }
  if (data.releaseNotes !== notes) throw new Error('latest.yml 的更新日志与发布说明不一致')
  return data
}

/**
 * 校验汇总目录恰好是一份完整的发布附件：声明的每个目标都在，没声明的目标不出现。
 * appcasts 按架构给出构建时实际写入的最低系统版本，缺省取发布计划。
 */
export function validateUpdateAssets(directory, { plan, notes, appcasts = {}, targets = TARGETS }) {
  const names = artifactNames(plan.baseName, plan.version)
  validateLatestYml(directory, { version: plan.version, baseName: plan.baseName, notes })
  const stored = readFileSync(join(directory, names.notes), 'utf8')
  if (stored !== notes) throw new Error('release-notes 附件与发布说明不一致')
  const macArchs = targets.flatMap((target) => (target.platform === 'darwin' ? [target.arch] : []))
  for (const arch of macArchs) {
    validateAppcast(directory, {
      baseName: plan.baseName,
      productName: plan.productName,
      version: plan.version,
      arch,
      repository: plan.repository,
      minimumSystemVersion: appcasts[arch]?.minimumSystemVersion ?? plan.deploymentTarget
    })
  }
  const required = [
    ...macArchs.flatMap((arch) => [
      names.mac(arch).dmg,
      names.mac(arch).zip,
      names.mac(arch).appcast
    ]),
    names.win('x64').exe,
    names.win('x64').latest,
    names.notes
  ]
  const optional = [names.win('x64').blockmap]
  for (const file of required) {
    const stat = lstatSync(join(directory, file))
    if (!stat.isFile() || stat.size === 0) throw new Error(`附件为空：${file}`)
  }
  const all = readdirSync(directory)
  const extra = all.filter((file) => !required.includes(file) && !optional.includes(file))
  if (extra.length) throw new Error(`发布目录包含意外文件：${extra.join('、')}`)
  return [...required, ...optional.filter((file) => all.includes(file))]
}

/** artifact 按平台与架构分目录；每份 feed 先验签，重复的发布说明必须正文完全一致。 */
export function prepareUpdateAssets(input, output, plan, notes, targets = TARGETS) {
  mkdirSync(output, { recursive: true })
  const names = artifactNames(plan.baseName, plan.version)
  const folders = targets.map(installerFolder)
  // 没声明的目标即使构建过也不发布，更不能悄悄混进这次发布。
  for (const entry of readdirSync(input)) {
    if (entry.startsWith(installerPrefix) && !folders.includes(entry)) {
      throw new Error(
        `产物目录含发布目标之外的构建：${entry}（需要发布就在 release-kit.config.json 的 targets 里声明它）`
      )
    }
  }
  const manifests = {}
  for (const target of targets) {
    const folder = installerFolder(target)
    const directory = join(input, folder)
    const manifest = readManifest(directory, target.platform, target.arch)
    if (
      manifest.baseName !== plan.baseName ||
      manifest.version !== plan.version ||
      manifest.repository?.owner !== plan.repository.owner ||
      manifest.repository?.repo !== plan.repository.repo
    ) {
      throw new Error(`构建清单与当前仓库配置不一致：${folder}`)
    }
    manifests[`${target.platform}-${target.arch}`] = manifest
    const isMac = target.platform === 'darwin'
    const allowed = isMac
      ? [
          names.mac(target.arch).zip,
          names.mac(target.arch).dmg,
          names.mac(target.arch).appcast,
          names.notes
        ]
      : [names.win('x64').exe, names.win('x64').blockmap, names.win('x64').latest]
    for (const asset of allowed.filter((file) => !file.endsWith('.blockmap'))) {
      if (!lstatSync(join(directory, asset)).isFile())
        throw new Error(`缺少普通附件：${folder}/${asset}`)
    }
    if (isMac) {
      validateAppcast(directory, {
        baseName: plan.baseName,
        productName: plan.productName,
        version: plan.version,
        arch: target.arch,
        repository: plan.repository,
        minimumSystemVersion: manifest.minimumSystemVersion
      })
      if (readFileSync(join(directory, names.notes), 'utf8') !== notes) {
        throw new Error(`各平台更新日志不一致：${folder}/${names.notes}`)
      }
    } else {
      validateLatestYml(directory, { version: plan.version, baseName: plan.baseName, notes })
    }
    const existing = readdirSync(output)
    for (const asset of readdirSync(directory)) {
      // 构建清单随产物一起上传，供发布命令读取；它不进入发布附件。
      if (isManifest(asset)) {
        if (asset !== manifestName(target.platform, target.arch))
          throw new Error(`意外 artifact：${folder}/${asset}`)
        if (!lstatSync(join(directory, asset)).isFile())
          throw new Error(`附件不是普通文件：${asset}`)
        continue
      }
      if (!allowed.includes(asset)) throw new Error(`意外 artifact：${folder}/${asset}`)
      const source = join(directory, asset)
      if (!lstatSync(source).isFile()) throw new Error(`附件不是普通文件：${asset}`)
      // 发布说明由两个 mac 构建各带一份，内容一致时只保留一份。
      if (existing.includes(asset)) {
        if (asset === names.notes && readFileSync(source).equals(readFileSync(join(output, asset))))
          continue
        throw new Error(`重复 artifact：${asset}`)
      }
      copyFileSync(source, join(output, asset))
    }
  }
  const appcasts = {}
  for (const { platform, arch } of targets) {
    if (platform === 'darwin') appcasts[arch] = manifests[`darwin-${arch}`]
  }
  const assets = validateUpdateAssets(output, { plan, notes, appcasts, targets })
  return { assets, manifests }
}
