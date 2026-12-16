import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { validateSigningKeys } from '../macos/keys.mjs'
import { loadBridgeSmoke, runAsNodeEnabled } from '../macos/native-bridge.mjs'
import { loadBuiltPlan, loadPlan } from '../plan/plan.mjs'
import { appcastExpectation, generateAppcast, validateArchive } from '../update/appcast.mjs'
import { readReleaseNotes } from '../update/release-notes.mjs'
import { DEFAULT_BUILD_MESSAGES, withBuildId } from './build-options.mjs'
import { verifyArchivedApp, verifyDmg } from './mac-artifact-validation.mjs'

function runSmoke({ executable, bridge, mode, customBridge }) {
  if (mode === 'off') return
  if (!runAsNodeEnabled(executable)) {
    if (mode === 'required') throw new Error('应用关闭了 RunAsNode fuse，无法执行原生桥加载冒烟')
    console.warn('[erk] 应用关闭了 RunAsNode fuse，已跳过原生桥加载冒烟')
    return
  }
  // 自定义桥的接口由项目自己定义，只验证它能被应用里的 Electron 加载。
  const result = loadBridgeSmoke({
    executable,
    bridge,
    requiredExports: customBridge ? [] : undefined
  })
  console.log(
    `[erk] 原生桥加载冒烟通过：Electron ${result.electron}（Node ${result.node}，${result.arch}），${customBridge ? `自定义桥 ${customBridge}` : result.buildInfo}`
  )
}

/**
 * generateAppcast 的目标：被签名、被校验的就是写进应用的那份配置，所以逐项取自刚写出的构建清单。
 * notes 是发布说明正文。
 */
export function appcastTarget(plan, manifest, arch, notes) {
  return {
    ...appcastExpectation(manifest, arch, manifest),
    appId: manifest.appId,
    // 本地联调时 appcast 里的附件地址跟着指向本地服务（构建时由 SPARKLE_DOWNLOAD_URL 记进清单）。
    downloadBase: manifest.sparkle.downloadBase,
    sparkle: manifest.sparkle,
    notes,
    projectDir: plan.projectDir
  }
}

/**
 * 把签名用的私钥从环境里取出来并删掉。
 * 收尾步骤里只有 sign_update 需要它（经标准输入传入）；验签、解包、冒烟用的 Electron
 * 以及项目的构建配置都不应该在自己的环境里看到私钥。
 */
export function takePrivateKey(env = process.env) {
  const privateKey = env.SPARKLE_PRIVATE_KEY
  delete env.SPARKLE_PRIVATE_KEY
  return privateKey
}

/**
 * electron-builder 的通用 mac 更新清单与 blockmap 不发布，Sparkle 只读 appcast。收尾时删掉。
 * blockmap 按计划里的 mac 产物名精确推导：包名自带 -mac- 时（如 my-mac-tool），
 * 按 -mac- 子串匹配会把其它平台的 blockmap 也误删。
 */
export function deleteMacGenericFiles(outDir, built, arch) {
  rmSync(join(outDir, 'latest-mac.yml'), { force: true })
  const mac = built.artifacts.mac(arch)
  for (const file of [`${mac.zip}.blockmap`, `${mac.dmg}.blockmap`]) {
    rmSync(join(outDir, file), { force: true })
  }
}

/**
 * macOS 构建收尾：核对更新 ZIP 里的应用并验签、冒烟加载原生桥、生成 appcast、校验 DMG。
 * DMG 的校验与更新 ZIP 的那一路并行（见 verifyDmg）；两路都通过才算完成。
 * configPath 是 erk build 用过的 --config，后续命令要沿用同一份配置。
 */
export async function macArtifactsCommand(
  arch,
  configPath,
  buildId,
  messages = DEFAULT_BUILD_MESSAGES
) {
  if (process.platform !== 'darwin') throw new Error('erk mac-artifacts 只能在 macOS 上运行')
  // 私钥只用于这一步里的签名：先从环境里摘掉，下面启动的子进程（codesign、ditto、Electron、hdiutil）都拿不到它。
  const privateKey = takePrivateKey()
  const context = await loadPlan(configPath)
  const { kitConfig } = context
  // --build-id 与 erk build 用的是同一个：产物在输出目录下的独占子目录里。
  const { manifest, plan: built } = loadBuiltPlan(
    withBuildId(context.plan, buildId, messages),
    'darwin',
    arch
  )
  // 两把密钥的格式与配对在动工前就核对。以前要到签发 appcast 时才查：本地试用少传一把钥匙，
  // 得先等归档核对、原生桥冒烟和 DMG 校验全部跑完，才看到“缺少有效的 SPARKLE_PUBLIC_ED_KEY”。
  validateSigningKeys({ privateKey })
  const app = join(manifest.appOutDir, manifest.appName)
  // 发布说明与 afterPack 钩子同源：都按应用实际写入的版本号取，文件名与正文才是同一个版本的。
  const { body } = readReleaseNotes(built.version, kitConfig.releaseNotes, {
    root: built.projectDir,
    repository: built.repository
  })
  const target = appcastTarget(built, manifest, arch, body)
  const zip = join(built.outDir, built.artifacts.mac(arch).zip)
  const dmg = join(built.outDir, built.artifacts.mac(arch).dmg)
  // DMG 那一路在后台开始（只读镜像，不读 ZIP、不碰私钥），与下面更新 ZIP 的核对、冒烟、签发并行。
  // 先挂一个空的错误处理：ZIP 这一路中途失败时，它之后的失败不会变成没人处理的拒绝。
  const dmgCheck = verifyDmg(dmg, app, manifest)
  dmgCheck.catch(() => {})
  try {
    // 被签名、被 Sparkle 安装的是 ZIP：先核对 ZIP 里的应用，再对输出目录里的应用做加载冒烟。
    validateArchive(zip, target)
    verifyArchivedApp(zip, app, manifest)
    runSmoke({
      executable: join(app, 'Contents', 'MacOS', manifest.executable),
      bridge: join(app, 'Contents', 'Resources', 'sparkle', 'bridge.node'),
      mode: kitConfig.sparkle.loadSmoke,
      customBridge: kitConfig.sparkle.bridge
    })
    generateAppcast(built.outDir, target, { privateKey })
    deleteMacGenericFiles(built.outDir, built, arch)
  } catch (error) {
    // ZIP 这一路失败：等 DMG 那一路收尾（子进程要结束、挂上的卷要卸载），再报错。
    // 两路都坏时把两条原因一起报出来，不把 DMG 损坏的真实原因吞掉。
    const [dmgOutcome] = await Promise.allSettled([dmgCheck])
    if (dmgOutcome.status === 'rejected') {
      const reason = dmgOutcome.reason
      const detail = reason instanceof Error ? reason.message : String(reason)
      throw new Error(`${error.message}\n另外，DMG 那一路也失败了：${detail}`)
    }
    throw error
  }
  await dmgCheck
  console.log(`[erk] macOS 产物校验完成：${manifest.sparkle.feedUrl}`)
}
