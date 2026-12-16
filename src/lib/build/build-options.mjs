import { join } from 'node:path'

// 同一个检出里并发构建用的独占输出目录标识：必须是安全的文件名成分。
// Windows 落盘会丢掉结尾的点号，con / nul / com1 这类保留设备名会占用设备路径：
// 这两类名字在 macOS / Linux 上合法，产物目录搬到 Windows（或被 Windows 工具消费）后就找不到了，一并拒绝。
const BUILD_ID =
  /^(?!con$|prn$|aux$|nul$|com[1-9]$|lpt[1-9]$)(?!.*\.$)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/i

// 面向用户的文案在 src/lib/cli/i18n.mjs 的 MESSAGES.build 里维护（三语）。
// 依赖方向不允许 build 引用 cli（test/suites/repo/architecture.test.mjs 守着这条规则）：cli.mjs 会把
// 当前语言的 messages.build 注入下来，这里的表只是没注入时（直接调用、测试）的 zh-CN 兜底。
export const DEFAULT_BUILD_MESSAGES = {
  configMissing: () =>
    '--config（或 -c）后面要跟一个 electron-builder 配置文件，例如 --config electron-builder.yml',
  buildIdMissing: () => '--build-id 后面要跟一个标识（字母或数字开头），例如 --build-id build-1',
  buildIdInvalid: (buildId) =>
    `--build-id 只能用字母、数字、-、_、.（字母或数字开头，64 字符以内，不能是 Windows 保留设备名或以点结尾）：${buildId}`
}

// --build-id 的值校验：先分清“漏值”与“格式不对”，两者的提示不一样。
function assertBuildId(value, messages) {
  // 值是另一个选项（或干脆没有）时按“漏值”报错：当成没给的话，构建会写进默认的输出目录，
  // 后续命令就去那里找产物。
  if (!value || !/^[A-Za-z0-9]/.test(value)) throw new Error(messages.buildIdMissing())
  if (!BUILD_ID.test(value)) throw new Error(messages.buildIdInvalid(value))
  return value
}

/**
 * 给了 --build-id 时，这次构建的产物进 outDir 下的子目录（例如 dist/build-1/）：
 * 同一个检出里并发的两次构建互不覆盖。不给时与以前完全一样。
 * parseBuildId 已完整校验过 --build-id；这里再查一遍，兜住绕过参数解析的直接调用。
 */
export function withBuildId(plan, buildId, messages = DEFAULT_BUILD_MESSAGES) {
  if (!buildId) return plan
  if (!BUILD_ID.test(buildId)) throw new Error(messages.buildIdInvalid(buildId))
  return { ...plan, outDir: join(plan.outDir, buildId) }
}

/**
 * 提取并校验 --build-id：erk build 与 mac-artifacts / artifact-list 共用这一个实现，
 * 两种写法（--build-id <值> / --build-id=<值>）都认。返回 { buildId, rest }：
 * buildId 是第一个 --build-id 的值（没写时为 undefined），rest 是去掉全部 --build-id
 * 及其值之后的剩余参数。
 */
export function parseBuildId(args, messages = DEFAULT_BUILD_MESSAGES) {
  let buildId
  const rest = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--build-id') {
      const raw = args[index + 1]
      buildId ??= assertBuildId(typeof raw === 'string' ? raw.trim() : '', messages)
      index += 1 // 值是单独一个参数：从 rest 里一并去掉。
      continue
    }
    if (arg.startsWith('--build-id=')) {
      buildId ??= assertBuildId(arg.slice('--build-id='.length).trim(), messages)
      continue
    }
    rest.push(arg)
  }
  return { buildId, rest }
}

/** erk mac-artifacts / artifact-list 的 --build-id：与 erk build 用的是同一个标识，产物才找得到。 */
export function buildIdOption(args, messages = DEFAULT_BUILD_MESSAGES) {
  return parseBuildId(args, messages).buildId
}

// --config / -c 与 --build-id 由 erk 消费，其余参数原样转给 electron-builder。
// kit 的全局选项（--lang 及其值）也在这里摘掉：放进 electron-builder 的 argv 属未定义行为，
// 它解析收紧或引入同名选项时会出错。
export function splitArgs(args, messages = DEFAULT_BUILD_MESSAGES) {
  // --build-id 的提取与校验收敛在 parseBuildId。
  const { buildId, rest } = parseBuildId(args, messages)
  const forward = []
  let explicit
  for (let i = 0; i < rest.length; i++) {
    const configMatch = rest[i].match(/^(?:--config|-c)(?:=(.*))?$/)
    if (configMatch) {
      // --config 写了就必须有合法值：漏值（是最后一个参数、空值、或跟着另一个选项）时明确报错，
      // 当成没写的话会悄悄走默认配置发现，与调用方的意图不符。
      const inline = configMatch[1]
      const value = inline !== undefined ? inline : rest[i + 1]
      if (!value || /^-{1,2}[A-Za-z]/.test(value)) throw new Error(messages.configMissing())
      explicit = value
      if (inline === undefined) i += 1
      continue
    }
    if (rest[i] === '--lang') {
      i += 1 // 值一并摘掉。
      continue
    }
    if (rest[i].startsWith('--lang=')) continue
    forward.push(rest[i])
  }
  return { explicit, forward, buildId }
}

// electron-builder 的平台参数。不给时它只打包当前系统。
const PLATFORM_FLAGS = {
  darwin: ['-m', '--mac', '--macos'],
  win32: ['-w', '--win', '--windows'],
  linux: ['-l', '--linux']
}

/** 这一次构建会打包哪些平台的安装包（Node 的平台名）。args 是转给 electron-builder 的参数。 */
export function buildPlatforms(args, host = process.platform) {
  const platforms = new Set()
  const has = (flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`))
  if (has('--mwl')) for (const platform of Object.keys(PLATFORM_FLAGS)) platforms.add(platform)
  for (const [platform, flags] of Object.entries(PLATFORM_FLAGS)) {
    if (flags.some(has)) platforms.add(platform)
  }
  return platforms.size ? [...platforms] : [host]
}
