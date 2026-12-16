import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ED_KEY } from '../macos/keys.mjs'
import { readPlistDict } from '../macos/plist.mjs'
import { isBuildVersion } from '../plan/build-version.mjs'
import { sha256 } from '../shared/file-hash.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { readZipEntries } from '../update/zip-entries.mjs'

/** codesign --verify --deep --strict：应用及其内嵌的所有代码签名完好。 */
export function verifySignature(app) {
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  } catch {
    throw new Error(
      `应用签名校验失败：${app}。请确认 electron-builder 配置了 mac.identity（免费路线用 "-"）；由 PR 合并触发的工作流必须设置 CSC_FOR_PULL_REQUEST=true`
    )
  }
}

/** 在目录树里找到名为 name 的目录，不跟随符号链接。 */
function findDirectory(root, name) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = join(root, entry.name)
    if (entry.name === name) return path
    const found = findDirectory(path, name)
    if (found) return found
  }
  return null
}

/** 两份应用的主程序必须逐字节相同。 */
function assertSameExecutable(other, app, manifest, label) {
  const executable = join('Contents', 'MacOS', manifest.executable)
  if (sha256(join(other, executable)) !== sha256(join(app, executable))) {
    throw new Error(
      `${label}主程序与输出目录里的应用不一致：被签名、被打包的不是同一份应用，拒绝继续`
    )
  }
}

/**
 * 被签名、被 Sparkle 安装的是更新 ZIP，而输出目录里的应用是用来打 DMG 的，两者此前没有互相核对。
 * 把 ZIP 解到临时目录：验证其中应用的签名，并确认它的主程序与输出目录里的应用逐字节相同——
 * EdDSA 签的就是将被安装的那份应用。
 */
export function verifyArchivedApp(zip, app, manifest) {
  const dir = mkdtempSync(join(tmpdir(), 'erk-archive-'))
  try {
    execFileSync('ditto', ['-x', '-k', zip, dir], { stdio: 'inherit' })
    const archived = join(dir, manifest.appName)
    if (!existsSync(archived)) throw new Error(`更新 ZIP 的顶层没有找到应用：${manifest.appName}`)
    verifySignature(archived)
    assertSameExecutable(archived, app, manifest, '更新 ZIP 里的')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// 在后台执行的子进程（输出不透传的那种）：挂载与卸载 DMG 与 ZIP 那一路并行，靠的是它不阻塞事件循环。
const execFileAsync = promisify(execFile)

// 主程序的 Mach-O 头：magic 与 cputype（arm64 / x64）都按小端读，与 validateArchive 同一张表。
const MACHO_MAGIC = 0xfeedfacf
const CPU_TYPE = { arm64: 0x100000c, x64: 0x1000007 }

/** 从主程序的文件头识别架构：只能是 arm64 或 x64 之一。 */
function executableArchOf(file) {
  const header = readFileSync(file)
  const cputype =
    header.length >= 8 && header.readUInt32LE(0) === MACHO_MAGIC
      ? header.readUInt32LE(4)
      : undefined
  const arch = Object.keys(CPU_TYPE).find((name) => CPU_TYPE[name] === cputype)
  if (!arch) throw new Error(`无法从主程序的文件头识别架构（不是 arm64/x64 的 Mach-O）：${file}`)
  return arch
}

/**
 * 自托管发布（erk appcast）的更新包校验：不依赖 ERK 的构建清单与输出目录，只看更新包本身。
 * 先用 readZipEntries 核对中央目录（不是合法 ZIP 时在这里就失败，不浪费一次解包），
 * 再解到临时目录：顶层必须恰好一个 .app，Info.plist 各字段齐全且版本号合法，
 * 必须是经过 kit 的 afterPack 钩子嵌入 Sparkle 的应用（公钥、更新源、框架、原生桥），
 * 主程序架构只能是 arm64 或 x64，最后 codesign --verify --deep --strict 验签名——
 * 签名坏了的包装上去也起不来。临时目录用完即删。
 * 返回渲染 appcast 与钥匙核对需要的各项身份信息。
 */
export function verifyUpdateArchive(zip) {
  if (!existsSync(zip)) throw new Error(`更新包不存在：${zip}`)
  readZipEntries(zip, () => false)
  const dir = mkdtempSync(join(tmpdir(), 'erk-appcast-'))
  try {
    execFileSync('ditto', ['-x', '-k', zip, dir], { stdio: 'inherit' })
    const apps = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
      .map((entry) => entry.name)
    if (apps.length !== 1) {
      throw new Error(`更新 ZIP 的顶层必须是恰好一个 .app，实际有 ${apps.length} 个：${zip}`)
    }
    const app = join(dir, apps[0])
    const plistFile = join(app, 'Contents', 'Info.plist')
    if (!existsSync(plistFile)) throw new Error(`更新包里没有 Info.plist：${app}`)
    const plist = readPlistDict(readFileSync(plistFile))
    const stringOf = (key) => {
      const value = plist.get(key)
      return value?.type === 'string' ? value.value : undefined
    }
    for (const key of ['CFBundleIdentifier', 'CFBundleName', 'LSMinimumSystemVersion']) {
      if (!stringOf(key)) throw new Error(`应用的 ${key} 不能为空：${app}`)
    }
    const version = stringOf('CFBundleShortVersionString')
    if (!STABLE_VERSION.test(version ?? '')) {
      throw new Error(
        `应用的 CFBundleShortVersionString 不是稳定版本号（X.Y.Z）：${version ?? '未设置'}`
      )
    }
    const buildVersion = stringOf('CFBundleVersion')
    if (!isBuildVersion(buildVersion ?? '')) {
      throw new Error(
        `应用的 CFBundleVersion 不是受支持的构建版本（以点分隔的非负整数）：${buildVersion ?? '未设置'}`
      )
    }
    const embeddedKey = stringOf('SUPublicEDKey')
    if (!ED_KEY.test(embeddedKey ?? '')) {
      throw new Error(
        '更新包的应用没有嵌入有效的 SUPublicEDKey（32 字节 Ed25519 公钥的 Base64）：它不是经过 kit 的 afterPack 钩子嵌入 Sparkle 的应用'
      )
    }
    const feedUrl = stringOf('SUFeedURL')
    if (!/^https?:\/\/[^\s<>"']+$/.test(feedUrl ?? '')) {
      throw new Error(`应用的 SUFeedURL 必须是 http(s) 地址，实际是 ${feedUrl ?? '未设置'}`)
    }
    const missing = [
      existsSync(join(app, 'Contents', 'Frameworks', 'Sparkle.framework'))
        ? null
        : 'Contents/Frameworks/Sparkle.framework',
      existsSync(join(app, 'Contents', 'Resources', 'sparkle', 'bridge.node'))
        ? null
        : 'Contents/Resources/sparkle/bridge.node'
    ].filter(Boolean)
    if (missing.length) {
      throw new Error(
        `更新包缺少 Sparkle 运行时（缺 ${missing.join(' 与 ')}）：它不是经过 kit 的 afterPack 钩子嵌入 Sparkle 的应用`
      )
    }
    const executable = stringOf('CFBundleExecutable')
    if (!executable || /[/\\]/.test(executable)) {
      throw new Error('应用的 CFBundleExecutable 无效：必须是主程序文件名，不含路径分隔符')
    }
    const arch = executableArchOf(join(app, 'Contents', 'MacOS', executable))
    verifySignature(app)
    return {
      arch,
      version,
      buildVersion,
      minimumSystemVersion: stringOf('LSMinimumSystemVersion'),
      productName: stringOf('CFBundleName'),
      publicKey: embeddedKey
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * hdiutil verify 只证明镜像文件完好。挂载镜像，确认里面的应用与输出目录里、被打进 ZIP 的是同一份。
 * 挂载与卸载在后台进行：这道校验与收尾里的其它步骤并行（见 verifyDmg）。
 */
export async function verifyDmgApp(dmg, app, manifest) {
  const mount = mkdtempSync(join(tmpdir(), 'erk-dmg-'))
  let attached = false
  try {
    // attach 也在 try 里：镜像损坏或不存在时它非零退出，finally 才有机会清掉挂载点目录，
    // 不然 /tmp 里会留下一个空壳。没挂上时不需要 detach（hdiutil 只会再报一次错）。
    await execFileAsync(
      'hdiutil',
      ['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount],
      { stdio: 'ignore' }
    )
    attached = true
    const inside = findDirectory(mount, manifest.appName)
    if (!inside) throw new Error(`DMG 里没有找到应用：${manifest.appName}`)
    assertSameExecutable(inside, app, manifest, 'DMG 里的')
  } finally {
    if (attached) await execFileAsync('hdiutil', ['detach', mount, '-force'], { stdio: 'ignore' })
    rmSync(mount, { recursive: true, force: true })
  }
}

/**
 * DMG 的两道校验。它只读镜像，不读更新 ZIP、不碰私钥，所以放在后台与 ZIP 那一路并行：
 * 收尾的耗时由两路中较慢的决定，而不是相加（Intel runner 上 hdiutil verify 约 3 秒）。
 * verify 的输出照原样实时打印（和直接运行时一样），它没通过时不去挂载一个可能已损坏的镜像。
 */
export async function verifyDmg(dmg, app, manifest) {
  try {
    await runInBackground('hdiutil', ['verify', dmg])
  } catch (error) {
    throw new Error(`DMG 镜像校验失败（hdiutil verify 没有通过，退出码 ${error.code}）：${dmg}`, {
      cause: error
    })
  }
  await verifyDmgApp(dmg, app, manifest)
}

/** 起一个子进程并等它结束，输出照原样透传。promisify 的 execFile 会把输出收走，这里要的是直接写到终端上。 */
function runInBackground(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else {
        const error = new Error(`退出码 ${code ?? `信号 ${signal}`}`)
        error.code = code ?? signal
        reject(error)
      }
    })
  })
}
