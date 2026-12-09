import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { sha256 } from '../shared/file-hash.mjs'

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
