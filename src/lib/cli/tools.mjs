// erk keys / headers / init / native-smoke：接入与自测用的辅助命令。
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { getCliMessages, resolveLocale } from './i18n.mjs'
import { generateSparkleKeys, validateSigningKeys } from '../macos/keys.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { buildBridge, loadBridgeSmoke } from '../macos/native-bridge.mjs'
import { cacheDir, kitPkg, kitRoot, kitVersion } from '../shared/kit.mjs'
import { download } from '../shared/download.mjs'
import {
  electronHeadersUrl,
  prepareElectronHeaders,
  resolveElectronHeaders
} from '../macos/electron-headers.mjs'
import { prepareSparkleSdk } from '../macos/sparkle-sdk.mjs'
import { sha256 } from '../shared/file-hash.mjs'

// 目录可能还不存在：逐级向上找到第一个存在的祖先再取真实路径。
function realPathOf(dir) {
  return existsSync(dir) ? realpathSync(dir) : join(realPathOf(dirname(dir)), basename(dir))
}

// 按真实路径比较：macOS 的临时目录等位置本身是符号链接。
function isInside(parent, file) {
  const path = relative(realpathSync(parent), realPathOf(dirname(file)))
  return !path.startsWith('..') && !path.startsWith('/')
}

// 私钥不能写进仓库：项目边界取 git 根目录，不在 git 仓库里时退回当前目录。
function projectRoot() {
  try {
    return realpathSync(
      execFileSync('git', ['rev-parse', '--show-toplevel'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim()
    )
  } catch {
    return resolve(process.cwd())
  }
}

/** 私钥文件只能属主读写（权限位 0600）：其它权限都可能让同机的其它用户读到它。 */
export function assertPrivateKeyMode(mode) {
  if (process.platform === 'win32') return
  const permission = mode & 0o777
  if (permission !== 0o600) {
    throw new Error(`私钥文件权限应为 0600，实际是 ${permission.toString(8).padStart(4, '0')}`)
  }
}

/** 写出私钥：独占创建，不覆盖已有文件，也不跟随符号链接。 */
function savePrivateKey(file, content, { force, messages }) {
  mkdirSync(dirname(file), { recursive: true })
  // 符号链接可能指向仓库里的文件，或者被别人换掉：不跟随写入。
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(messages.symlinkRefused(file))
  }
  if (force) {
    // 替换已有的普通文件：先写同目录的临时文件再改名，中途失败不会留下半截私钥。
    const pending = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`)
    writeFileSync(pending, content, { mode: 0o600, flag: 'wx' })
    renameSync(pending, file)
  } else {
    // wx：路径已存在（包括符号链接）时直接失败，不存在“先检查再写入”之间的空档。
    try {
      writeFileSync(file, content, { mode: 0o600, flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      throw new Error(messages.keyExists(file))
    }
  }
  // 创建时的 mode 会被 umask 改写：以 0600 落盘后再核对一次。
  chmodSync(file, 0o600)
  assertPrivateKeyMode(statSync(file).mode)
}

/**
 * 生成一对 Sparkle 密钥。私钥默认写入项目目录之外，避免误提交。
 * 目标文件已存在时拒绝：覆盖掉的如果是发过版的私钥，老用户就再也收不到更新。
 */
export function keysGenerateCommand({ out, stdout, force = false, lang }) {
  const locale = resolveLocale(lang)
  const messages = getCliMessages(locale).keys
  if (!stdout && !out) {
    throw new Error(messages.needOutOrStdout)
  }
  const keys = generateSparkleKeys()
  const publicKeyLine = `${messages.publicKeyLabel}\n${keys.publicKey}`
  if (stdout) {
    process.stdout.write(`${publicKeyLine}\n\n${messages.privateKeyLabel}\n${keys.privateKey}\n`)
    return { file: null, publicKey: keys.publicKey }
  }
  const file = resolve(out)
  if (isInside(projectRoot(), file)) throw new Error(messages.insideProject(file))
  savePrivateKey(file, `${keys.privateKey}\n`, { force, messages })
  console.log(`${publicKeyLine}\n\n${messages.privateKeyWritten(file)}`)
  return { file, publicKey: keys.publicKey }
}

export function keysCheckCommand({ lang } = {}) {
  const messages = getCliMessages(resolveLocale(lang)).keys
  validateSigningKeys()
  console.log(messages.keysMatched)
}

/**
 * 下载指定版本的 Electron headers 并打印 SHA-256，供 sparkle.headers.sha256 录入时参考。
 * 下载逻辑与正式构建共用同一份（断点续传、按错误类型重试、总时长预算）。
 */
export function headersCommand(version) {
  if (!STABLE_VERSION.test(version || '')) throw new Error('请提供 Electron 版本号，例如 33.4.11')
  const file = join(cacheDir(process.cwd()), 'headers-probe', `node-v${version}-headers.tar.gz`)
  const url = electronHeadersUrl(version)
  console.log(`下载 ${url}`)
  download(url, file)
  const digest = sha256(file)
  console.log(
    `Electron ${version} headers\nSHA-256：${digest}\n请与 Electron 官方发布的 SHASUMS256.txt 核对后，再写入 sparkle.headers.sha256。`
  )
  return digest
}

/**
 * 工作流引用的默认值：稳定版本号（X.Y.Z）对应发布时打出的不可变标签 v<完整版本号>；
 * 开发中的版本号（如 1.4.0-beta.2）还没有对应的发布标签，退回可移动的 v<major>，由调用方提醒。
 */
export function resolveWorkflowRef(version) {
  if (STABLE_VERSION.test(version || '')) return { ref: `v${version}`, fallback: false }
  const major = String(version || '').split('.')[0] || '0'
  return { ref: `v${major}`, fallback: true }
}

/** 生成消费方的发布工作流：只是一个调用入口，完整流程留在 kit 仓库。 */
export function renderWorkflow({
  repository,
  major,
  branch,
  buildCommand,
  workingDirectory,
  headBranch,
  lang,
  workflowRef
}) {
  const messages = getCliMessages(resolveLocale(lang))
  const quote = (value) => JSON.stringify(value)
  const ref = workflowRef ? String(workflowRef).trim() : `v${major}`
  if (!ref || !/^\S+$/.test(ref)) {
    throw new Error(messages.workflowRefInvalid(String(workflowRef)))
  }
  const lines = [
    messages.workflowHeader(kitVersion, repository),
    'name: Release',
    '',
    'on:',
    '  pull_request:',
    // 分支名按字符串写出：true、no、123 这类名字不加引号会被 YAML 解析成布尔值或数字。
    `    branches: [${JSON.stringify(branch)}]`,
    '    types: [closed]',
    '',
    'jobs:',
    '  release:',
    '    if: >-',
    '      github.event.pull_request.merged == true &&',
    '      github.event.pull_request.head.repo.full_name == github.repository',
    `    uses: ${repository}/.github/workflows/release.yml@${ref}`,
    '    permissions:',
    '      contents: write',
    '    with:',
    `      build-command: ${quote(buildCommand)}`
  ]
  if (headBranch) lines.push(`      head-branch: ${quote(headBranch)}`)
  if (workingDirectory && workingDirectory !== '.') {
    lines.push(`      working-directory: ${quote(workingDirectory)}`)
  }
  lines.push(
    '      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}',
    '    secrets:',
    '      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}',
    ''
  )
  return lines.join('\n')
}

export function initCommand(options, version = kitVersion) {
  const locale = resolveLocale(options.lang)
  const messages = getCliMessages(locale)
  const match = kitPkg.repository.url.match(/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/)
  if (!match) throw new Error('kit 的 package.json 缺少 GitHub 仓库地址')
  // 默认生成不可变的版本标签（稳定版版本号 v<完整版本号>）；开发中的版本号退回 v<major> 并提醒。
  const explicitRef = typeof options.workflowRef === 'string' ? options.workflowRef.trim() : ''
  let workflowRef
  let refFallbackNotice = null
  if (explicitRef) {
    workflowRef = explicitRef
  } else {
    const resolved = resolveWorkflowRef(version)
    workflowRef = resolved.ref
    if (resolved.fallback) {
      refFallbackNotice = messages.workflowRefFallback(version, workflowRef)
    }
  }
  const content = renderWorkflow({
    repository: match[1],
    major: kitVersion.split('.')[0],
    branch: options.branch,
    buildCommand: options.buildCommand,
    workingDirectory: options.workingDirectory,
    headBranch: options.headBranch,
    lang: locale,
    workflowRef
  })
  const file = join(process.cwd(), '.github', 'workflows', 'release.yml')
  if (options.print) {
    process.stdout.write(content)
    if (refFallbackNotice) console.error(refFallbackNotice)
    return { file, written: false, locale, content }
  }
  if (existsSync(file)) {
    throw new Error(messages.initExists(relative(process.cwd(), file)))
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  if (refFallbackNotice) console.error(refFallbackNotice)
  for (const line of messages.initDone(relative(process.cwd(), file))) {
    console.log(line)
  }
  return { file, written: true, locale }
}

/**
 * 编译原生桥并用指定的 Electron 加载，验证钉死的 headers 与目标 Electron 兼容。
 * bridge 指向项目自己的桥源码时只验证能加载，不按 kit 的接口检查。
 */
export function nativeSmokeCommand({ arch, electron, bridge }) {
  if (process.platform !== 'darwin') throw new Error('native-smoke 只能在 macOS 上运行')
  if (arch !== process.arch)
    throw new Error(`请在 ${arch} 主机上测 ${arch}，当前主机是 ${process.arch}`)
  const sdkRoot = prepareSparkleSdk({ projectDir: kitRoot })
  const headers = resolveElectronHeaders('kit')
  const includeDir = prepareElectronHeaders(headers, { projectDir: kitRoot })
  const output = join(
    cacheDir(kitRoot),
    'smoke',
    bridge ? `custom-bridge-${arch}.node` : `bridge-${arch}.node`
  )
  buildBridge({
    arch,
    sdkRoot,
    includeDir,
    headersVersion: headers.version,
    output,
    extraRpath: sdkRoot,
    source: bridge ? resolve(bridge) : undefined
  })
  const result = loadBridgeSmoke({
    executable: resolve(electron),
    bridge: output,
    requiredExports: bridge ? [] : undefined
  })
  console.log(
    bridge
      ? `自定义桥加载冒烟通过：Electron ${result.electron}（Node ${result.node}，${result.arch}），桥源码 ${bridge}`
      : `原生桥加载冒烟通过：Electron ${result.electron}（Node ${result.node}，${result.arch}），${result.buildInfo}`
  )
  return result
}
