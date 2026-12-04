// erk keys / headers / init / native-smoke：接入与自测用的辅助命令。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { generateSparkleKeys, validateSigningKeys } from './keys.mjs'
import {
  STABLE_VERSION,
  buildBridge,
  cacheDir,
  electronHeadersUrl,
  kitPkg,
  kitRoot,
  kitVersion,
  loadBridgeSmoke,
  prepareElectronHeaders,
  prepareSparkleSdk,
  resolveElectronHeaders,
  sha256
} from './sparkle-sdk.mjs'

// 目录可能还不存在：逐级向上找到第一个存在的祖先再取真实路径。
function realPathOf(dir) {
  return existsSync(dir) ? realpathSync(dir) : join(realPathOf(dirname(dir)), basename(dir))
}

// 按真实路径比较：macOS 的临时目录等位置本身是符号链接。
function isInside(parent, file) {
  const path = relative(realpathSync(parent), realPathOf(dirname(file)))
  return !path.startsWith('..') && !path.startsWith('/')
}

/** 生成一对 Sparkle 密钥。私钥默认写入项目目录之外，避免误提交。 */
export function keysGenerateCommand({ out, stdout }) {
  if (!stdout && !out) {
    throw new Error('请用 --out <项目外的文件路径> 指定私钥保存位置，或用 --stdout 直接打印')
  }
  const keys = generateSparkleKeys()
  const publicKeyLine = `公钥（填入仓库 Variable SPARKLE_PUBLIC_ED_KEY）：\n${keys.publicKey}`
  if (stdout) {
    process.stdout.write(
      `${publicKeyLine}\n\n私钥（填入仓库 Secret SPARKLE_PRIVATE_KEY）：\n${keys.privateKey}\n`
    )
    return { file: null, publicKey: keys.publicKey }
  }
  const file = resolve(out)
  if (isInside(resolve(process.cwd()), file)) throw new Error(`私钥不能放在项目目录内：${file}`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${keys.privateKey}\n`, { mode: 0o600 })
  console.log(
    `${publicKeyLine}\n\n私钥已写入 ${file}，请把文件内容填入仓库 Secret SPARKLE_PRIVATE_KEY 并妥善备份。`
  )
  return { file, publicKey: keys.publicKey }
}

export function keysCheckCommand() {
  validateSigningKeys()
  console.log('SPARKLE_PUBLIC_ED_KEY 与 SPARKLE_PRIVATE_KEY 格式正确且相互匹配')
}

/** 下载指定版本的 Electron headers 并打印 SHA-256，供 sparkle.headers.sha256 录入时参考。 */
export function headersCommand(version) {
  if (!STABLE_VERSION.test(version || '')) throw new Error('请提供 Electron 版本号，例如 33.4.11')
  const file = join(cacheDir(process.cwd()), 'headers-probe', `node-v${version}-headers.tar.gz`)
  mkdirSync(dirname(file), { recursive: true })
  const url = electronHeadersUrl(version)
  console.log(`下载 ${url}`)
  execFileSync(
    'curl',
    ['-fLsS', '--connect-timeout', '20', '--max-time', '180', '--retry', '2', '-o', file, url],
    {
      stdio: 'inherit'
    }
  )
  console.log(
    `Electron ${version} headers\nSHA-256：${sha256(file)}\n请与 Electron 官方发布的 SHASUMS256.txt 核对后，再写入 sparkle.headers.sha256。`
  )
  return sha256(file)
}

/** 生成消费方的发布工作流：只是一个调用入口，完整流程留在 kit 仓库。 */
export function renderWorkflow({
  repository,
  major,
  branch,
  buildCommand,
  workingDirectory,
  headBranch
}) {
  const quote = (value) => JSON.stringify(value)
  const lines = [
    `# 由 electron-release-kit ${kitVersion} 生成。完整发布流程在 https://github.com/${repository}，本文件只是调用入口。`,
    'name: Release',
    '',
    'on:',
    '  pull_request:',
    `    branches: [${branch}]`,
    '    types: [closed]',
    '',
    'jobs:',
    '  release:',
    '    if: >-',
    '      github.event.pull_request.merged == true &&',
    '      github.event.pull_request.head.repo.full_name == github.repository',
    `    uses: ${repository}/.github/workflows/release.yml@v${major}`,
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

export function initCommand(options) {
  const match = kitPkg.repository.url.match(/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/)
  if (!match) throw new Error('kit 的 package.json 缺少 GitHub 仓库地址')
  const content = renderWorkflow({
    repository: match[1],
    major: kitVersion.split('.')[0],
    branch: options.branch,
    buildCommand: options.buildCommand,
    workingDirectory: options.workingDirectory,
    headBranch: options.headBranch
  })
  const file = join(process.cwd(), '.github', 'workflows', 'release.yml')
  if (options.print) {
    process.stdout.write(content)
    return { file, written: false }
  }
  if (existsSync(file)) {
    throw new Error(
      `${relative(process.cwd(), file)} 已存在，未覆盖；要查看将写入的内容请加 --print`
    )
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  console.log(`已写入 ${relative(process.cwd(), file)}\n`)
  console.log('剩余的手动步骤：')
  console.log('1. 安装依赖（若尚未安装）：npm i -D electron-release-kit')
  console.log("2. 主进程接入更新入口：import { initSparkle } from 'electron-release-kit/main'")
  console.log('3. GitHub 仓库 Settings → Secrets and variables → Actions：')
  console.log(
    '   Variable SPARKLE_PUBLIC_ED_KEY，Secret SPARKLE_PRIVATE_KEY（生成密钥：npx erk keys generate --stdout）'
  )
  console.log(
    '4. 发布说明：默认读取 changelogs/**/release-notes-v<版本号>.md，可在 release-kit.config.json 调整'
  )
  return { file, written: true }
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
