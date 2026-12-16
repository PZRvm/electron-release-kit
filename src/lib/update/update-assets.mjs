// 各平台更新附件的校验与汇总：缺架构、错签名、日志不一致、额外文件都算失败。
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { basename, dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import {
  appcastExpectation,
  assertManifestMatchesArchive,
  validateAppcast,
  verifyArchiveSignature
} from './appcast.mjs'
import { isBuildVersion } from '../plan/build-version.mjs'
import { defaultTargets } from '../config/config.mjs'
import { manifestName, readManifest } from '../plan/manifest.mjs'
import {
  ARTIFACT_PLATFORM,
  CHECKSUMS_FILE,
  artifactNames,
  buildArtifactFiles,
  installerOf,
  targetArtifacts
} from '../plan/plan.mjs'
import { hashFile } from '../shared/file-hash.mjs'

const requireKit = createRequire(import.meta.url)
// js-yaml 到真正读写清单时才加载：version 等门禁命令在 npm ci 之前运行，那时还没有第三方包。
const yaml = () => requireKit('js-yaml')

const installerPrefix = 'installer-'
// 产物目录与工作流上传的 artifact 同名。
export function installerFolder(target) {
  return `${installerPrefix}${ARTIFACT_PLATFORM[target.platform]}-${target.arch}`
}

// Actions 把匹配到的唯一一个 artifact 直接解到下载目录；多目标仍按 artifact 名分目录。
export function installerDirectory(input, target, targetCount) {
  const nested = join(input, installerFolder(target))
  return targetCount === 1 &&
    !existsSync(nested) &&
    existsSync(join(input, manifestName(target.platform, target.arch)))
    ? input
    : nested
}

// electron-updater 取 files 里文件名含当前架构的第一个，找不到则取 files[0]，所以 x64 排最前。
const isX64Installer = (name) => name.endsWith('-win-x64-setup.exe')
const x64First = (a, b) => Number(isX64Installer(b)) - Number(isX64Installer(a))

/**
 * electron-updater 读取的更新清单，按声明目标给出每份清单里应当出现的文件。
 * Windows 的各架构共用一份 latest.yml；Linux 的各架构各有一份。
 * 停发的 Windows 架构带进来的条目（carried.entries）也在共用清单里；合并后 x64 排在最前。
 */
function channelFiles(names, targets, carried) {
  const files = []
  const windows = targets.filter((target) => target.platform === 'win32')
  if (windows.length) {
    const file = names.win('x64').latest
    files.push({
      file,
      // 顺序与汇总时合并出来的一致（见 prepareUpdateAssets）。
      files: [
        ...windows.map((target) => installerOf(targetArtifacts(names, target))),
        ...(carried?.entries?.[file]?.entries ?? []).map((entry) => entry.url)
      ].sort(x64First)
    })
  }
  for (const target of targets) {
    if (target.platform !== 'linux') continue
    const artifacts = targetArtifacts(names, target)
    files.push({ file: artifacts.latest, files: [installerOf(artifacts)] })
  }
  return files
}

function readChannelYml(directory, { file, files, version, notes }) {
  const data = yaml().load(readFileSync(join(directory, file), 'utf8'))
  const urls = Array.isArray(data?.files) ? data.files.map((entry) => entry?.url) : []
  if (
    data?.version !== version ||
    urls.length !== files.length ||
    urls.some((url, index) => url !== files[index])
  ) {
    throw new Error(`更新清单的版本或文件错误：${file}`)
  }
  for (const entry of data.files) {
    if (
      typeof entry.url !== 'string' ||
      basename(entry.url) !== entry.url ||
      /[?#%\\]/.test(entry.url)
    ) {
      throw new Error(`更新清单 URL 非法：${entry.url}`)
    }
  }
  if (
    data.path &&
    !data.files.some((entry) => entry.url === data.path && entry.sha512 === data.sha512)
  ) {
    throw new Error(`${file} 的兼容字段与 files 不一致`)
  }
  if (data.releaseNotes !== notes) throw new Error(`${file} 的更新日志与发布说明不一致`)
  return data
}

/** 校验更新清单及其按顺序引用的每一份安装包。 */
export async function validateChannelYml(directory, expected) {
  const data = readChannelYml(directory, expected)
  for (const entry of data.files) {
    const path = join(directory, entry.url)
    const stat = lstatSync(path)
    // 旧版 electron-builder 写的清单不带 size；有它时必须与文件一致。
    if (
      !stat.isFile() ||
      stat.size === 0 ||
      (entry.size !== undefined && stat.size !== entry.size) ||
      (await hashFile(path, 'sha512', 'base64')) !== entry.sha512
    ) {
      throw new Error(`更新附件大小或 SHA-512 不符：${entry.url}`)
    }
  }
  return data
}

/**
 * 带进来的上一版产物必须在目录里，且是带进来的那一份。
 * 汇总时它们刚从上一版 Release 取来、核对过，只看它在不在；直接面对已汇总目录时
 * （erk checksums / publish 不带计划文件）逐份对上一版 Release 核对：expect 是它在上一版里的样子。
 */
async function assertCarriedFile(directory, entry) {
  const path = join(directory, entry.name)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.size === 0) {
    throw new Error(`带进来的上一版产物缺失或为空：${entry.name}`)
  }
  const { expect } = entry
  if (!expect) return
  const mismatch = () =>
    new Error(`带进来的上一版产物与上一版 Release 里的那一份不一致：${entry.name}`)
  if (expect.text !== undefined) {
    if (readFileSync(path, 'utf8') !== expect.text) throw mismatch()
    return
  }
  const { size, sha256, sha512, ed25519 } = expect
  if (
    (size !== undefined && stat.size !== size) ||
    (sha256 !== undefined && (await hashFile(path)) !== sha256) ||
    (sha512 !== undefined && (await hashFile(path, 'sha512', 'base64')) !== sha512) ||
    (ed25519 !== undefined &&
      !verifyArchiveSignature(path, ed25519, process.env.SPARKLE_PUBLIC_ED_KEY))
  ) {
    throw mismatch()
  }
}

export const translatedNotesName = (version, locale) => `release-notes-v${version}.${locale}.md`

// 只替换本版日志链接。安装包、签名和带入的历史条目逐字节保留。
function translationFiles(directory, version, archs, translations) {
  const files = new Map()
  for (const { locale, body } of translations) {
    const name = translatedNotesName(version, locale)
    files.set(name, body)
    for (const arch of archs) {
      const xml = readFileSync(join(directory, `appcast-${arch}.xml`), 'utf8')
      const suffix = `/release-notes-v${version}.md</sparkle:releaseNotesLink>`
      if (xml.includes('<!-- sparkle-signatures:') || !xml.includes(suffix))
        throw new Error('无法生成本地化 appcast')
      files.set(
        `appcast-${arch}.${locale}.xml`,
        xml.replace(suffix, '/' + name + '</sparkle:releaseNotesLink>')
      )
    }
  }
  return files
}
const byLocale = (translations) =>
  Object.fromEntries(translations.map(({ locale, body }) => [locale, body]))

/**
 * 校验汇总目录恰好是一份完整的发布附件：声明的每个目标都在，没声明的目标不出现。
 * appcasts 按架构给出构建时实际写入的最低系统版本与发布时间（builtAt），缺省取发布计划；
 * 带构建号时再给出构建版本 buildVersion（应用的 CFBundleVersion）。
 * 发布说明是每次发布的附件，与声明了哪些平台无关。
 * carried 是放行停发 / 提高之后带进来的上一版产物（见 carryover.mjs）：它们算这次发布的一部分。
 */
export async function validateUpdateAssets(
  directory,
  { plan, notes, translations = [], appcasts = {}, targets = defaultTargets(), carried = null }
) {
  const names = artifactNames(plan.baseName, plan.version)
  const channels = channelFiles(names, targets, carried)
  for (const channel of channels) {
    const data = await validateChannelYml(directory, { ...channel, version: plan.version, notes })
    if (
      channel.file === names.win('x64').latest &&
      !isDeepStrictEqual(
        data.localizedReleaseNotes,
        translations.length ? byLocale(translations) : undefined
      )
    )
      throw new Error('Windows 译文与发布说明不一致')
  }
  const stored = readFileSync(join(directory, names.notes), 'utf8')
  if (stored !== notes) throw new Error('release-notes 附件与发布说明不一致')
  const macArchs = targets.flatMap((target) => (target.platform === 'darwin' ? [target.arch] : []))
  for (const arch of macArchs) {
    // 清单里记了构建版本（带构建号）时，appcast 的 sparkle:version 必须是它；
    // 提高了最低系统版本的架构，appcast 里还带着上一版兼容的条目。
    validateAppcast(directory, {
      ...appcastExpectation(plan, arch, appcasts[arch] ?? {}),
      ...(carried?.items?.[arch] && { carriedItem: carried.items[arch] })
    })
  }
  const translated = translationFiles(directory, plan.version, macArchs, translations)
  for (const [name, body] of translated) {
    if (readFileSync(join(directory, name), 'utf8') !== body)
      throw new Error('译文附件不一致：' + name)
  }
  const required = [
    ...translated.keys(),
    ...macArchs.flatMap((arch) => [
      names.mac(arch).dmg,
      names.mac(arch).zip,
      names.mac(arch).appcast
    ]),
    ...targets.flatMap((target) => {
      const installer = installerOf(targetArtifacts(names, target))
      return installer ? [installer] : []
    }),
    ...channels.map((channel) => channel.file),
    names.notes
  ]
  const optional = targets.flatMap((target) => buildArtifactFiles(names, target).optional)
  for (const file of required) {
    const stat = lstatSync(join(directory, file))
    if (!stat.isFile() || stat.size === 0) throw new Error(`附件为空：${file}`)
  }
  const all = readdirSync(directory)
  const carriedFiles = carried?.carried ?? []
  const carriedNames = carriedFiles.map((entry) => entry.name)
  // SHA256SUMS.txt 每次发布都重新生成，上一次运行留下的那份不算意外文件。
  const extra = all.filter(
    (file) =>
      !required.includes(file) &&
      !optional.includes(file) &&
      file !== CHECKSUMS_FILE &&
      !carriedNames.includes(file)
  )
  if (extra.length) throw new Error(`发布目录包含意外文件：${extra.join('、')}`)
  for (const entry of carriedFiles) await assertCarriedFile(directory, entry)
  return [...required, ...optional.filter((file) => all.includes(file)), ...carriedNames]
}

/**
 * 汇总各目标的产物：复制到临时目录，校验最终要发布的字节，全部通过后再替换输出目录。
 * 所以中途失败不会在输出目录里留下半成品，重复运行的结果与第一次相同。
 */
export async function prepareUpdateAssets(
  input,
  output,
  plan,
  notes,
  targets = defaultTargets(),
  carried = null,
  translations = []
) {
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
  mkdirSync(dirname(output), { recursive: true })
  const staging = mkdtempSync(join(dirname(output), `.${basename(output)}.tmp-`))
  try {
    // 带进来的上一版产物先放进暂存目录：与这次的产物一起接受校验，一起进发布计划。
    for (const entry of carried?.carried ?? []) {
      copyFileSync(
        join(carried.carriedDir, entry.name),
        join(staging, entry.name),
        constants.COPYFILE_FICLONE
      )
    }
    const manifests = {}
    const windows = []
    for (const target of targets) {
      const folder = installerFolder(target)
      const directory = installerDirectory(input, target, targets.length)
      const manifest = readManifest(directory, target.platform, target.arch)
      if (
        manifest.baseName !== plan.baseName ||
        manifest.version !== plan.version ||
        manifest.repository?.owner !== plan.repository.owner ||
        manifest.repository?.repo !== plan.repository.repo
      ) {
        throw new Error(`构建清单与当前仓库配置不一致：${folder}`)
      }
      // appcast 的发布时间取自清单，汇总时逐字核对。清单里没有它就无从核对：按缺少产物处理，不静默放行。
      if (
        target.platform === 'darwin' &&
        (typeof manifest.builtAt !== 'string' || !manifest.builtAt)
      ) {
        throw new Error(
          `构建清单缺少 builtAt（appcast 的发布时间）：${folder}。请用当前版本的 electron-release-kit 重新构建`
        )
      }
      // 带构建号时清单记着应用实际的 CFBundleVersion：它必须是受控的格式，Sparkle 才能按它比较新旧。
      if (
        target.platform === 'darwin' &&
        manifest.buildVersion !== undefined &&
        !isBuildVersion(manifest.buildVersion)
      ) {
        throw new Error(
          `构建清单里的构建版本（CFBundleVersion）不是受支持的格式：${folder} 的 ${JSON.stringify(manifest.buildVersion)}。请用当前版本的 electron-release-kit 重新构建`
        )
      }
      manifests[`${target.platform}-${target.arch}`] = manifest
      const { required, optional } = buildArtifactFiles(names, target)
      required.push(names.notes)
      for (const asset of required) {
        // 缺失与不是普通文件都算缺少：给出的是附件名，而不是底层 ENOENT 的路径。
        if (!lstatSync(join(directory, asset), { throwIfNoEntry: false })?.isFile()) {
          throw new Error(`缺少普通附件：${folder}/${asset}`)
        }
      }
      if (readFileSync(join(directory, names.notes), 'utf8') !== notes) {
        throw new Error(`各平台更新日志不一致：${folder}/${names.notes}`)
      }
      const artifacts = targetArtifacts(names, target)
      if (target.platform === 'win32') {
        // 单架构清单先核对元数据；安装包的 SHA-512 在合并后的清单中校验。
        windows.push(
          readChannelYml(directory, {
            file: artifacts.latest,
            files: [installerOf(artifacts)],
            version: plan.version,
            notes
          })
        )
      }
      const manifestFile = manifestName(target.platform, target.arch)
      for (const asset of readdirSync(directory)) {
        // writeManifest 的临时文件在进程被杀时会残留（.erk-manifest-*.tmp）。它不是产物，
        // 但也不该让之后每次 collect 都失败：当它不存在，不进附件清单。
        if (/^\.erk-manifest-.+\.tmp$/.test(asset)) continue
        const source = join(directory, asset)
        if (asset !== manifestFile && !required.includes(asset) && !optional.includes(asset)) {
          throw new Error(`意外 artifact：${folder}/${asset}`)
        }
        if (!lstatSync(source).isFile()) throw new Error(`附件不是普通文件：${asset}`)
        if (asset === manifestFile || (target.platform === 'win32' && asset === artifacts.latest))
          continue
        // 发布说明由每个构建各带一份，内容一致时只保留一份。
        if (existsSync(join(staging, asset))) {
          if (
            asset === names.notes &&
            readFileSync(source).equals(readFileSync(join(staging, asset)))
          ) {
            continue
          }
          throw new Error(`重复 artifact：${asset}`)
        }
        copyFileSync(source, join(staging, asset), constants.COPYFILE_FICLONE)
      }
    }
    // Windows 的各架构共用一份 latest.yml：分开构建时每个架构只写自己那一条，这里合并。
    // 停发的 Windows 架构带进来的条目（carried.entries）也并进来；校验时按同样的顺序核对。
    // 没有谁再用这份清单时（整个平台停发），上一版的清单由 carryover 原样带进来，不在这一步处理。
    if (windows.length) {
      const file = names.win('x64').latest
      const carriedEntries = carried?.entries?.[file]?.entries ?? []
      const merged = [...windows.flatMap((channel) => channel.files), ...carriedEntries]
      merged.sort((a, b) => x64First(a.url, b.url))
      writeFileSync(
        join(staging, file),
        yaml().dump(
          {
            ...windows[0],
            files: merged,
            ...(translations.length && { localizedReleaseNotes: byLocale(translations) })
          },
          { lineWidth: -1 }
        )
      )
    }
    // 提高最低系统版本的 macOS 架构：appcast 追加上一版兼容的条目，供旧系统上的客户端挑到。
    for (const [arch, item] of Object.entries(carried?.items ?? {})) {
      const path = join(staging, `appcast-${arch}.xml`)
      const text = readFileSync(path, 'utf8')
      writeFileSync(path, text.replace('\n  </channel>', `\n${item}\n  </channel>`))
    }
    const appcasts = {}
    for (const { platform, arch } of targets) {
      if (platform === 'darwin') appcasts[arch] = manifests[`darwin-${arch}`]
    }
    for (const [name, body] of translationFiles(
      staging,
      plan.version,
      Object.keys(appcasts),
      translations
    )) {
      writeFileSync(join(staging, name), body, { flag: 'wx' })
    }
    const assets = await validateUpdateAssets(staging, {
      plan,
      notes,
      translations,
      appcasts,
      targets,
      carried
    })
    // appcast 已核对；再用已验签的归档核对作为 appcast 依据的构建清单。
    for (const [arch, manifest] of Object.entries(appcasts)) {
      assertManifestMatchesArchive(join(staging, names.mac(arch).zip), manifest)
    }
    // 校验全部通过，才用新目录替换输出目录。
    rmSync(output, { recursive: true, force: true })
    renameSync(staging, output)
    return { assets, manifests, carried }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
