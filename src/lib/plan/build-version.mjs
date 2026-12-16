// macOS 的构建版本（应用的 CFBundleVersion）：electron-builder 的三个来源、受控的格式与比较。
// Sparkle 按它判断新旧（appcast 的 sparkle:version）；发布版本（X.Y.Z）只用来展示（sparkle:shortVersionString）。
// 只使用 Node 内置模块。

/** electron-builder 在这些环境变量里找构建号（取第一个非空的）；GitHub Actions 不设置它们。 */
export const BUILD_NUMBER_ENVS = [
  'BUILD_NUMBER',
  'TRAVIS_BUILD_NUMBER',
  'APPVEYOR_BUILD_NUMBER',
  'CIRCLE_BUILD_NUM',
  'BUILD_BUILDNUMBER',
  'CI_PIPELINE_IID'
]

// 每个分量是不带前导零的非负整数，与发布版本的分量规则一致。
const BUILD_VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))*$/
// Sparkle 用 long long 存每个分量：超出有符号 64 位范围的值会被截到上限，之后的大小关系不再可信。
const MAX_COMPONENT = (1n << 63n) - 1n

const FORMAT =
  '只能由以点分隔的非负整数组成，每个分量不带前导零、不超过 9223372036854775807，例如 7、1.2.3.7 或 20261207'

/** 受控的构建版本：一到多个以点分隔的非负整数。 */
export function isBuildVersion(value) {
  if (typeof value !== 'string' || !BUILD_VERSION.test(value)) return false
  return value.split('.').every((part) => BigInt(part) <= MAX_COMPONENT)
}

// 与 compareVersions 同一条纪律：传进来的也可能是清单或上一版 appcast 这类不受控来源。
// 不是「以点分隔的非负整数」时报带原值的业务错误，不再把 BigInt 的 SyntaxError 裸露给用户。
// 分量允许前导零：比较按数值（1.02 与 1.2 相等），与受控格式的检查（不收前导零）是两回事。
const COMPARABLE_BUILD = /^\d+(\.\d+)*$/

function comparableBuild(value) {
  const text = String(value)
  if (!COMPARABLE_BUILD.test(text)) {
    throw new Error(`不能比较构建版本 "${text}"：应为以点分隔的非负整数（例如 7 或 1.2.3.7）`)
  }
  return text
}

/**
 * 与 Sparkle 2.10.1 的 SUStandardVersionComparator 对受控格式的结果一致：
 * 按点分开，逐个分量按整数比较，短的一侧后面补 0（1.2 与 1.2.0 相等）。返回 -1、0、1。
 */
export function compareBuildVersions(a, b) {
  const left = comparableBuild(a).split('.')
  const right = comparableBuild(b).split('.')
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = BigInt(left[index] ?? 0) - BigInt(right[index] ?? 0)
    if (difference !== 0n) return difference > 0n ? 1 : -1
  }
  return 0
}

// electron-builder 的 schema 只接受字符串；别的类型在它那里也会被拒，这里提前说清楚。
// 空字符串也不回退：electron-builder 会把应用的 CFBundleVersion 原样写成空的（AppInfo 的 buildVersion 就是 ''）。
function configured(value, label) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new Error(`electron-builder 配置里的 ${label} 应为字符串，实际是 ${typeof value}`)
  }
  if (value === '') {
    throw new Error(
      `electron-builder 配置里的 ${label} 不能是空字符串：应用的 CFBundleVersion 会被写成空的。不想要构建版本就去掉它`
    )
  }
  return value
}

/**
 * electron-builder 会把什么写进 macOS 应用的 CFBundleVersion（26.18.0 的 AppInfo 与 macPackager）：
 *   mac.bundleVersion                        原样使用
 *   buildVersion                             原样使用
 *   buildNumber（配置里的，或构建机环境变量里的） 接在发布版本后面：<发布版本>.<构建号>
 *   都没有                                   发布版本本身
 * 返回 null 表示没有配置构建号。
 */
export function buildNumberSource(builderConfig = {}, env = process.env) {
  const bundleVersion = configured(builderConfig.mac?.bundleVersion, 'mac.bundleVersion')
  if (bundleVersion) {
    return { source: 'electron-builder 配置里的 mac.bundleVersion', value: bundleVersion }
  }
  const buildVersion = configured(builderConfig.buildVersion, 'buildVersion')
  if (buildVersion) return { source: 'electron-builder 配置里的 buildVersion', value: buildVersion }
  const fromEnv = BUILD_NUMBER_ENVS.find((key) => env[key])
  const buildNumber = configured(
    builderConfig.buildNumber || (fromEnv && env[fromEnv]),
    'buildNumber'
  )
  // electron-builder 把纯空白的构建号当作没有。
  if (!buildNumber?.trim()) return null
  return {
    source: builderConfig.buildNumber
      ? 'electron-builder 配置里的 buildNumber'
      : `构建机的环境变量 ${fromEnv}`,
    value: buildNumber,
    // 接在发布版本后面：1.2.3 加构建号 7 是 1.2.3.7。
    suffix: true
  }
}

/** erk build 在打包开始前的检查：配置了构建号时，它写出来的 CFBundleVersion 必须是受控的格式。 */
export function assertSupportedBuildNumber(builderConfig, env) {
  const found = buildNumberSource(builderConfig, env)
  if (found && !isBuildVersion(found.value)) {
    throw new Error(
      `kit 不支持这个构建号（${found.source} 的值是 "${found.value}"）：macOS 的构建版本（CFBundleVersion）${FORMAT}。` +
        'Sparkle 按这些整数判断新旧，其它格式的更新包老用户收不到'
    )
  }
  return found
}

/**
 * 记进构建清单的构建版本：afterPack 从成品 Info.plist 读出的 CFBundleVersion。
 * 与发布版本相同（没有配置构建号）时不记，清单与不带构建号时一样；不同时必须是受控的格式。
 */
export function recordedBuildVersion(cfBundleVersion, version) {
  // Info.plist 里没有这个键：按缺少产物处理，留给归档校验去报。
  // 读键失败时读函数可能返回 null 或 undefined，都算「没有这个键」。
  if (cfBundleVersion == null || cfBundleVersion === version) return undefined
  if (!isBuildVersion(cfBundleVersion)) {
    throw new Error(
      `应用包的 CFBundleVersion 是 "${cfBundleVersion}"，与发布版本 ${version} 不同，且不是受支持的构建版本：${FORMAT}。` +
        '它来自 electron-builder 的 buildVersion / buildNumber / mac.bundleVersion 或构建机的构建号环境变量（BUILD_NUMBER 等）；' +
        'Sparkle 按这些整数判断新旧，其它格式的更新包老用户收不到更新'
    )
  }
  return cfBundleVersion
}
