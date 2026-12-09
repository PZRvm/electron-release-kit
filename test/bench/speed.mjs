// 性能基准：给 erk 的启动、汇总 / 演练 / 发布的各个阶段、macOS 收尾与原生桥编译计时。
// 每个阶段先预热一次，再重复若干次取中位数。GitHub 的访问与上传都是假的（不联网）：
// 只测本地的读取、校验、复制与签名。
//
// 用法（仓库根目录，依赖已装好；macOS 的部分还要求 examples/plain 装好依赖、clang 可用）：
//   node test/bench/speed.mjs                 全部
//   node test/bench/speed.mjs 整条 7          只跑名称里含“整条”的阶段，每个重复 7 次
//   node test/bench/speed.mjs --rebuild       重新打包示例应用后再测
// 阶段名：启动、整条、阶段、收尾、原生桥。非 macOS 只跑“启动”。
//
// 汇总与收尾用一份真实产物：没有可复用的时候，脚本用一对一次性密钥现场打包 examples/plain
// （约一分钟，会覆盖它的 dist）。密钥放在系统临时目录的 erk-bench 下（0600），只给基准用，
// 别拿去发布。其余四个目标用同量级大小的随机文件代替，只参与哈希与复制。
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  appcastExpectation,
  assertManifestMatchesArchive,
  generateAppcast,
  signArchive,
  validateAppcast,
  validateArchive
} from '../../src/lib/update/appcast.mjs'
import { loadKitConfig, resolveTargets } from '../../src/lib/config/config.mjs'
import { appcastTarget, macArtifactsCommand } from '../../src/lib/build/mac-artifacts.mjs'
import {
  verifyArchivedApp,
  verifyDmgApp,
  verifySignature
} from '../../src/lib/build/mac-artifact-validation.mjs'
import {
  checksumsCommand,
  collectCommand,
  publishCommand
} from '../../src/lib/release/release-commands.mjs'
import { collectAssets } from '../../src/lib/release/github-release.mjs'
import { generateSparkleKeys } from '../../src/lib/macos/keys.mjs'
import {
  readReleasePlan,
  verifyPlannedAssets,
  writeReleasePlan
} from '../../src/lib/release/release-plan.mjs'
import { buildBridge, loadBridgeSmoke } from '../../src/lib/macos/native-bridge.mjs'
import { hashFile } from '../../src/lib/shared/file-hash.mjs'
import { kitRoot, kitVersion } from '../../src/lib/shared/kit.mjs'
import {
  prepareElectronHeaders,
  resolveElectronHeaders
} from '../../src/lib/macos/electron-headers.mjs'
import { prepareSparkleSdk } from '../../src/lib/macos/sparkle-sdk.mjs'
import {
  prepareUpdateAssets,
  validateChannelYml,
  validateUpdateAssets
} from '../../src/lib/update/update-assets.mjs'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const filter = args.find((arg) => !/^\d+$/.test(arg) && arg !== '--rebuild') || ''
const runs = Number(args.find((arg) => /^\d+$/.test(arg)) || 5)
const ARCH = process.arch === 'x64' ? 'x64' : 'arm64'
const NAME = 'erk-example-plain'
const repository = { owner: 'PZRvm', repo: 'electron-release-kit' }
const WORK = join(tmpdir(), 'erk-bench')
const quiet = { log: () => {} }
const size = (file) => `${(statSync(file).size / 1048576).toFixed(0)} MB`

const rows = []
// 一个阶段：先预热一次，再重复 count 次取中位数。
async function bench(name, fn, count = runs) {
  if (filter && !name.includes(filter)) return
  await fn()
  const samples = []
  for (let index = 0; index < count; index++) {
    const started = performance.now()
    await fn()
    samples.push(performance.now() - started)
  }
  samples.sort((a, b) => a - b)
  const median = samples[Math.floor(samples.length / 2)]
  rows.push({ name, median })
  console.log(`${median.toFixed(1).padStart(9)} ms  ${name}`)
}
const note = (message) => console.log(`${''.padStart(12)}${message}`)
// 跑整条命令时收起它自己的输出：基准的结果里只留各个阶段的时间。
async function silenced(fn) {
  const { log, warn } = console
  const out = process.stdout.write.bind(process.stdout)
  const err = process.stderr.write.bind(process.stderr)
  console.log = console.warn = () => {}
  process.stdout.write = process.stderr.write = () => true
  try {
    return await fn()
  } finally {
    console.log = log
    console.warn = warn
    process.stdout.write = out
    process.stderr.write = err
  }
}
// 整条命令的耗时：另起一个进程跑，连同进程启动一起计。
const timedProcess = (args, options) => () => {
  const result = spawnSync(process.execPath, args, {
    stdio: 'ignore',
    ...options
  })
  if (result.status !== 0) throw new Error(`node ${args.join(' ')} 以 ${result.status} 退出`)
}

// ---- 启动 ----
const example = join(kitRoot, 'examples', 'plain')
const cli = join(kitRoot, 'cli.mjs')
await bench('启动：node 空进程（参照）', timedProcess(['-e', ''], {}), 20)
await bench('启动：erk --help', timedProcess([cli, '--help'], { cwd: example }), 20)
await bench(
  '启动：erk version --dry-run',
  timedProcess([cli, 'version', '--dry-run'], { cwd: example }),
  20
)
if (process.platform !== 'darwin') process.exit(0)
// 筛选只命中启动阶段的（如「启动」）时，后面没有要计时的了：直接退出。否则会继续为收尾与
// 整条命令准备真实产物（现场打包、伪造安装包），既慢又会因为没有签发 appcast 而失败。
if (filter.startsWith('启动')) process.exit(0)

// ---- 真实产物：没有可复用的就用一次性密钥打包示例应用 ----
const dist = join(example, 'dist')
const VERSION = JSON.parse(readFileSync(join(example, 'package.json'))).version
const manifestFile = join(dist, `erk-manifest-darwin-${ARCH}.json`)
const keysFile = join(WORK, `keys-${ARCH}.json`)
const reusable = () =>
  !args.includes('--rebuild') &&
  existsSync(keysFile) &&
  existsSync(manifestFile) &&
  readdirSync(dist).some((name) => name.endsWith('.dmg')) &&
  JSON.parse(readFileSync(manifestFile, 'utf8')).sparkle.publicKey ===
    JSON.parse(readFileSync(keysFile, 'utf8')).publicKey
let keys
if (reusable()) {
  keys = JSON.parse(readFileSync(keysFile, 'utf8'))
} else {
  note('没有可复用的示例应用产物：现场打包（约一分钟）…\n')
  keys = generateSparkleKeys()
  mkdirSync(WORK, { recursive: true })
  writeFileSync(keysFile, JSON.stringify(keys), { mode: 0o600 })
  const env = {
    ...process.env,
    SPARKLE_PUBLIC_ED_KEY: keys.publicKey,
    CSC_FOR_PULL_REQUEST: 'true'
  }
  for (const name of [
    'SPARKLE_PRIVATE_KEY',
    'SPARKLE_FEED_URL',
    'SPARKLE_DOWNLOAD_URL',
    'ERK_KIT_CONFIG',
    'ERK_BUILDER_CONFIG'
  ]) {
    delete env[name]
  }
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: example, stdio: 'inherit' })
  execFileSync(
    process.execPath,
    [join(kitRoot, 'cli.mjs'), 'build', '--mac', `--${ARCH}`, '--publish', 'never'],
    { cwd: example, env, stdio: 'inherit' }
  )
}
process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
const NOTES = readFileSync(join(dist, `release-notes-v${VERSION}.md`), 'utf8')
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
const app = join(dist, `mac-${ARCH}`, manifest.appName)
const distZip = join(dist, `${NAME}-${VERSION}-mac-${ARCH}.zip`)
const distDmg = join(dist, `${NAME}-${VERSION}-mac-${ARCH}.dmg`)

// ---- macOS 收尾：各道校验 ----
const plan = {
  projectDir: example,
  baseName: NAME,
  productName: manifest.productName,
  version: VERSION,
  repository,
  deploymentTarget: '13.0'
}
const target = appcastTarget(plan, manifest, ARCH, NOTES)
const sdkRoot = prepareSparkleSdk({ projectDir: kitRoot, ...quiet })
const extracted = join(WORK, 'extracted')
const extract = () => {
  rmSync(extracted, { recursive: true, force: true })
  execFileSync('ditto', ['-x', '-k', distZip, extracted], { stdio: 'ignore' })
  return join(extracted, manifest.appName)
}
await bench('收尾：ditto -x -k（把更新 ZIP 解开）', extract)
// 解开一次留着给后面只测 codesign 的阶段用（在预热那一次里解，不计入时间）。
let extractedApp
await bench('收尾：codesign --verify --deep --strict（解开后的应用）', () => {
  extractedApp ??= extract()
  return verifySignature(extractedApp)
})
await bench('收尾：verifyArchivedApp（ditto + codesign + 主程序哈希）', () =>
  verifyArchivedApp(distZip, app, manifest)
)
await bench('收尾：loadBridgeSmoke（用成品 Electron 加载原生桥）', () =>
  loadBridgeSmoke({
    executable: join(app, 'Contents', 'MacOS', manifest.executable),
    bridge: join(app, 'Contents', 'Resources', 'sparkle', 'bridge.node')
  })
)
await bench('收尾：sign_update（官方工具读 ZIP 并签名）', () =>
  signArchive(distZip, sdkRoot, { privateKey: keys.privateKey })
)
await bench('收尾：generateAppcast（validateArchive + 签名 + 渲染 + validateAppcast）', () =>
  generateAppcast(dist, target, { privateKey: keys.privateKey })
)
await bench('收尾：hdiutil verify（DMG 镜像校验）', () =>
  execFileSync('hdiutil', ['verify', distDmg], { stdio: 'ignore' })
)
await bench('收尾：verifyDmgApp（挂载 + 主程序哈希 + 卸载）', () =>
  verifyDmgApp(distDmg, app, manifest)
)
await bench('收尾：prepareSparkleSdk（命中缓存，校验压缩包）', () =>
  prepareSparkleSdk({ projectDir: kitRoot, ...quiet })
)
await bench('收尾：validateArchive（核对 ZIP 里的 Info.plist 与主程序）', () =>
  validateArchive(distZip, target)
)
await bench('整条：erk mac-artifacts（不含 electron-builder 打包）', () =>
  silenced(async () => {
    process.env.SPARKLE_PRIVATE_KEY = keys.privateKey
    const cwd = process.cwd()
    process.chdir(example)
    try {
      await macArtifactsCommand(ARCH)
    } finally {
      process.chdir(cwd)
      delete process.env.SPARKLE_PRIVATE_KEY
    }
  })
)
note(`产物：ZIP ${size(distZip)}、DMG ${size(distDmg)}\n`)

// ---- 原生桥编译 ----
const headers = resolveElectronHeaders('kit')
const includeDir = prepareElectronHeaders(headers, { projectDir: kitRoot, ...quiet })
await bench('原生桥：buildBridge（clang -O2 编译）', () =>
  buildBridge({
    arch: ARCH,
    sdkRoot,
    includeDir,
    headersVersion: headers.version,
    deploymentTarget: '13.0',
    output: join(WORK, 'bridge.node')
  })
)
console.log('')

// ---- 汇总、演练、发布：此时 dist 里带着刚签发的 appcast ----
generateAppcast(dist, target, { privateKey: keys.privateKey })
const input = join(WORK, `update-artifacts-${VERSION}`)
const project = join(input, 'project')
if (!existsSync(join(input, '.ready'))) {
  rmSync(input, { recursive: true, force: true })
  mkdirSync(project, { recursive: true })
  // 真实的 Windows / Linux 安装包约 95–100 MB。
  const seed = join(input, 'random.bin')
  writeFileSync(seed, randomBytes(98 * 1024 * 1024))
  for (const [platform, arch, linuxArch] of [
    ['win', 'x64'],
    ['win', 'arm64'],
    ['linux', 'x64', 'x86_64'],
    ['linux', 'arm64', 'arm64']
  ]) {
    const installer =
      platform === 'win'
        ? `${NAME}-${VERSION}-win-${arch}-setup.exe`
        : `${NAME}-${VERSION}-linux-${linuxArch}.AppImage`
    const dir = join(input, `installer-${platform}-${arch}`)
    mkdirSync(dir, { recursive: true })
    copyFileSync(seed, join(dir, installer))
    const digest = createHash('sha512')
      .update(readFileSync(join(dir, installer)))
      .digest('base64')
    writeFileSync(
      join(
        dir,
        platform === 'win'
          ? 'latest.yml'
          : arch === 'x64'
            ? 'latest-linux.yml'
            : `latest-linux-${arch}.yml`
      ),
      require('js-yaml').dump({
        version: VERSION,
        files: [{ url: installer, sha512: digest }],
        path: installer,
        sha512: digest,
        releaseDate: 'Fri, 04 Dec 2026 00:00:00 GMT',
        releaseNotes: NOTES
      })
    )
    writeFileSync(join(dir, `release-notes-v${VERSION}.md`), NOTES)
    writeFileSync(
      join(dir, `erk-manifest-${platform === 'win' ? 'win32' : 'linux'}-${arch}.json`),
      `${JSON.stringify({ baseName: NAME, version: VERSION, repository }, null, 2)}\n`
    )
  }
  rmSync(seed)
  // 能执行发布命令的项目：git 仓库、package.json、electron-builder 配置、release-kit 配置、发布说明。
  mkdirSync(join(project, 'changelogs'), { recursive: true })
  writeFileSync(
    join(project, 'package.json'),
    `${JSON.stringify({ name: NAME, version: VERSION, main: 'src/main.js' }, null, 2)}\n`
  )
  writeFileSync(
    join(project, 'electron-builder.yml'),
    `appId: com.pzrvm.erk-example\nproductName: ERK Example\npublish:\n  provider: github\n  owner: ${repository.owner}\n  repo: ${repository.repo}\n`
  )
  writeFileSync(
    join(project, 'release-kit.config.json'),
    `${JSON.stringify({ targets: [`mac-${ARCH}`, 'win-x64', 'win-arm64', 'linux-x64', 'linux-arm64'] }, null, 2)}\n`
  )
  writeFileSync(join(project, 'changelogs', `release-notes-v${VERSION}.md`), NOTES)
  const git = (...command) =>
    execFileSync(
      'git',
      ['-c', 'user.email=bench@example.com', '-c', 'user.name=bench', ...command],
      { cwd: project }
    )
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  writeFileSync(join(input, '.ready'), '')
}
// 每次都用 dist 里现在的 macOS 产物（ZIP、DMG、appcast、构建清单、发布说明）。
const macDir = join(input, `installer-mac-${ARCH}`)
rmSync(macDir, { recursive: true, force: true })
mkdirSync(macDir)
for (const name of [
  basename(distZip),
  basename(distDmg),
  `appcast-${ARCH}.xml`,
  basename(manifestFile),
  `release-notes-v${VERSION}.md`
]) {
  copyFileSync(join(dist, name), join(macDir, name))
}
const zip = join(macDir, basename(distZip))
const dmg = join(macDir, basename(distDmg))
const installer = join(input, 'installer-win-x64', `${NAME}-${VERSION}-win-x64-setup.exe`)
const cwd = process.cwd()
process.chdir(project)
const kitConfig = (await loadKitConfig(project)).config
const targets = resolveTargets(kitConfig)
const appcasts = { [ARCH]: manifest }
const output = join(WORK, `release-assets-${VERSION}`)
const planFile = join(WORK, `release-plan-${VERSION}.json`)
const fakeApi = () => ({ get: () => [], asset: () => null, removeAsset: () => '' })
const fakePublish = async ({ directory, files, verifiedAssets }) => {
  await collectAssets(directory, files, verifiedAssets)
  return { published: true, url: 'https://example.invalid' }
}
const collect = () =>
  silenced(() => {
    rmSync(output, { recursive: true, force: true })
    rmSync(planFile, { force: true })
    return collectCommand(input, output, { planFile, api: fakeApi() })
  })
note(
  `夹具：ZIP ${size(zip)}、DMG ${size(dmg)}、4 个安装包各 ${size(installer)}，共 ${targets.length} 个目标\n`
)
await bench('整条：erk collect（含写发布计划）', collect)
await bench('整条：erk checksums（产物目录与已有计划）', () =>
  silenced(() => checksumsCommand(output, input, { planFile, api: fakeApi() }))
)
await bench('整条：erk checksums（CI 演练，只用已有计划）', () =>
  silenced(() => checksumsCommand(output, undefined, { planFile, api: fakeApi() }))
)
await bench('整条：erk publish --plan（核对计划与附件并写校验和；不上传）', () =>
  silenced(() =>
    publishCommand(output, undefined, { planFile, publish: fakePublish, api: fakeApi() })
  )
)
if (!existsSync(planFile)) await collect()
const staged = join(WORK, `staging-${VERSION}`)
await bench('阶段：prepareUpdateAssets（复制并校验待发附件）', async () => {
  rmSync(staged, { recursive: true, force: true })
  await prepareUpdateAssets(input, staged, plan, NOTES, targets)
})
const assets = await validateUpdateAssets(output, { plan, notes: NOTES, appcasts, targets })
await bench('阶段：validateUpdateAssets（汇总目录的整遍校验）', () =>
  validateUpdateAssets(output, { plan, notes: NOTES, appcasts, targets })
)
await bench('阶段：validateChannelYml（读一个安装包并算 SHA-512）', () =>
  validateChannelYml(join(input, 'installer-win-x64'), {
    file: 'latest.yml',
    files: [basename(installer)],
    version: VERSION,
    notes: NOTES
  })
)
await bench('阶段：validateAppcast（整读 ZIP 并做 EdDSA 验签）', () =>
  validateAppcast(macDir, appcastExpectation(plan, ARCH, manifest))
)
await bench('阶段：assertManifestMatchesArchive（从 ZIP 读取所需条目）', () =>
  assertManifestMatchesArchive(zip, manifest)
)
await bench('阶段：hashFile（流式读 ZIP 算 SHA-256）', () => hashFile(zip))
await bench('阶段：复制 ZIP 与 DMG（copyFileSync）', () => {
  copyFileSync(zip, join(WORK, 'copy.zip'))
  copyFileSync(dmg, join(WORK, 'copy.dmg'))
})
await bench('阶段：writeReleasePlan（每个附件算 SHA-256）', () =>
  writeReleasePlan(join(WORK, `bench-plan-${VERSION}.json`), {
    directory: output,
    files: assets,
    repository,
    version: VERSION,
    baseName: NAME,
    productName: manifest.productName,
    commit: 'a'.repeat(40),
    body: 'x',
    targets: targets.map((target) => target.id)
  })
)
await bench('阶段：collectAssets（每个附件算 SHA-256，写 SHA256SUMS.txt）', () =>
  collectAssets(output, assets)
)
await bench('阶段：verifyPlannedAssets（每个附件算 SHA-256 并与计划核对）', () =>
  verifyPlannedAssets(output, readReleasePlan(planFile))
)
process.chdir(cwd)
const total = assets.reduce((sum, file) => sum + statSync(join(output, file)).size, 0)
note(`汇总目录共 ${assets.length} 个附件、${(total / 1048576).toFixed(0)} MB`)
writeFileSync(
  join(WORK, `results-${filter ? filter.replace(/[^\w一-龥]/g, '_') : 'all'}.json`),
  `${JSON.stringify({ kitVersion, rows }, null, 2)}\n`
)
