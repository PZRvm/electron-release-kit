import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ED_KEY } from '../macos/keys.mjs'
import { assertSupportedBuildNumber } from '../plan/build-version.mjs'
import { loadPlan } from '../plan/plan.mjs'
import { cacheDir } from '../shared/kit.mjs'
import { envWithoutPrivateKey } from '../update/appcast.mjs'
import { readPlanReleaseNotes, readReleaseNotes } from '../update/release-notes.mjs'
import { DEFAULT_BUILD_MESSAGES, buildPlatforms, splitArgs, withBuildId } from './build-options.mjs'
import { applyReleaseDefaults, writeChain, writeGeneratedConfig } from './release-config.mjs'
import { assertWindowsArm64Updater, toolchainWarnings } from './toolchain.mjs'

// 启动 electron-builder 的方式：测试里替换它，避免真的去打包。
const defaultRun = execFileSync

// 代码签名证书相关变量：工作流里对应的 Secret 留空时是空字符串。
const CERTIFICATE_ENVS = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']

/**
 * 打包过程的环境：不带私钥（打包只需要公钥）；为空的证书变量整个去掉，不留“空字符串算不算提供了证书”的歧义。
 */
export function packagingEnv(env = process.env, extra = {}) {
  const result = envWithoutPrivateKey(env)
  for (const key of CERTIFICATE_ENVS) {
    if (!result[key]) delete result[key]
  }
  return { ...result, ...extra }
}

/**
 * 用生成的发布配置调用 electron-builder。
 * 只通过 --config 传配置，不传 -c. 点属性参数（Windows PowerShell 会剥掉 -c 前缀）。
 */
export async function buildCommand(
  args,
  { run = defaultRun, messages = DEFAULT_BUILD_MESSAGES } = {}
) {
  const { explicit, forward, buildId } = splitArgs(args, messages)
  const { projectDir, kitConfig, builder: loaded, plan } = await loadPlan(explicit)
  const outDir = withBuildId(plan, buildId, messages).outDir
  // extraMetadata.version 覆盖实际打包的版本号（试用构建）：写进构建配置的 releaseInfo
  // 必须与 afterPack 写出的说明文件一致（文件名与正文都按实际版本），否则汇总校验会
  // 报"更新日志与发布说明不一致"。
  // electron-builder 的点属性参数有两种写法：-c.extraMetadata.version=… 与 --config.extraMetadata.version=…。
  const overridden = forward
    .map((arg) => /^(?:-c|--config)\.extraMetadata\.version=(.+)$/.exec(arg)?.[1])
    .find(Boolean)
  const { body } = overridden
    ? readReleaseNotes(overridden, kitConfig.releaseNotes, {
        root: projectDir,
        repository: plan.repository
      })
    : readPlanReleaseNotes({ projectDir, kitConfig, plan })
  const platforms = buildPlatforms(forward)
  // Sparkle 公钥只与 macOS 安装包有关：按要打包的平台判断，而不是按宿主系统，
  // 在 macOS 上只打 Windows / Linux 时同样不需要它。
  if (platforms.includes('darwin')) {
    // 打包只需要公钥（写进应用）。给更新包签名用的私钥在收尾步骤（erk mac-artifacts）才需要，不交给打包过程。
    if (!ED_KEY.test(process.env.SPARKLE_PUBLIC_ED_KEY || '')) {
      throw new Error(
        '正式 macOS 构建缺少有效的 SPARKLE_PUBLIC_ED_KEY（32 字节 Ed25519 公钥的 Base64）'
      )
    }
    // 配置了构建号时，写出来的 CFBundleVersion 必须是受控的格式：打包一开始就说清楚，
    // 而不是等 macOS 构建机跑完、签发 appcast 时才发现。
    const buildNumber = assertSupportedBuildNumber(loaded.config)
    if (buildNumber) {
      console.warn(
        `[erk] 已启用 macOS 构建号（${buildNumber.source}）：CFBundleVersion 将是 ${
          buildNumber.suffix ? `<发布版本>.${buildNumber.value}` : buildNumber.value
        }，写进 appcast 的 sparkle:version 供 Sparkle 比较新旧；sparkle:shortVersionString 仍是发布版本 ${plan.version}`
      )
    }
  }
  for (const warning of toolchainWarnings(projectDir)) console.warn(`[erk] 提醒：${warning}`)
  // Windows 的各架构共用一份 latest.yml，ARM 设备装哪个安装包由应用里的 electron-updater 决定。
  if (forward.includes('--arm64') && forward.some((arg) => /^--(win|windows)(=|$)/.test(arg))) {
    assertWindowsArm64Updater(plan, projectDir)
  }
  // 告警只针对这次要打包的平台：只打 macOS / Windows 时，不为配置里的 Linux 目标与文件名提示。
  const release = applyReleaseDefaults(loaded.config, plan, body, { platforms })
  // 生成的配置放进这一次构建独占的临时目录：同一个项目里并行的两次构建不会互相覆盖。
  // 构建结束后整个目录删掉。
  const cache = cacheDir(projectDir)
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'config-'))
  try {
    const generated = writeGeneratedConfig({
      dir,
      loaded,
      release: release.config,
      output: buildId ? outDir : undefined
    })
    const chain = writeChain(dir, loaded, projectDir)
    console.log(`[erk] 发布配置已生成：${generated}`)
    if (buildId) {
      console.log(`[erk] 这次构建的输出目录：${outDir}（--build-id ${buildId}）`)
      console.warn(
        `[erk] 后续的 erk mac-artifacts / artifact-list 请同样带上 --build-id ${buildId}`
      )
    }
    if (explicit) {
      console.warn(
        `[erk] 后续的 erk mac-artifacts / artifact-list 请同样加上 --config ${explicit}，或设置 ERK_BUILDER_CONFIG=${explicit}，否则它们会读取默认配置`
      )
    }
    const cli = createRequire(join(projectDir, 'package.json')).resolve('electron-builder/cli.js')
    const hasPublish = forward.some((arg) => arg === '--publish' || arg.startsWith('--publish='))
    run(
      process.execPath,
      [cli, '--config', generated, ...forward, ...(hasPublish ? [] : ['--publish', 'never'])],
      {
        cwd: projectDir,
        stdio: 'inherit',
        // 私钥不传给打包过程：electron-builder、项目配置、afterPack 等钩子及其子进程都拿不到它。
        env: packagingEnv(process.env, chain ? { ERK_CHAINED_AFTER_PACK: chain } : {})
      }
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
