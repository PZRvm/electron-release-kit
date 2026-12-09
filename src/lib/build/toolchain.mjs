import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readInstalledElectron } from '../macos/electron-headers.mjs'

// 已在 kit 里跑过完整发布流程的版本。其它版本不阻断，只提醒。
const VERIFIED = { builderMajor: 26, electronMin: 33, electronMax: 45, updaterMin: 6 }

/**
 * 项目依赖里某个包的版本；没装（或解析不出）时为 null。
 * 优先直接解析它的 package.json；包用 exports 限制导出时这条路会被拒，改从包的入口文件反推。
 */
function installedVersion(projectDir, name) {
  try {
    const require = createRequire(join(projectDir, 'package.json'))
    let file
    try {
      file = require.resolve(`${name}/package.json`)
    } catch {
      const entry = require.resolve(name)
      const marker = entry.match(
        new RegExp(`node_modules[\\\\/]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]`)
      )
      if (!marker) return null
      file = join(entry.slice(0, marker.index), 'node_modules', name, 'package.json')
    }
    const version = JSON.parse(readFileSync(file, 'utf8')).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/**
 * 依赖版本与已验证范围的差距。只提醒不阻断：范围内的组合在 kit 里跑过全流程，
 * 范围外的大多数也能用，但出问题时先看这里。
 */
export function toolchainWarnings(projectDir) {
  const warnings = []
  const majorOf = (version) => Number(String(version).split('.')[0])
  const builder = installedVersion(projectDir, 'app-builder-lib')
  if (builder && majorOf(builder) !== VERIFIED.builderMajor) {
    warnings.push(
      `electron-builder ${builder} 未在 kit 里验证过（已验证的是 ${VERIFIED.builderMajor}.x）：打包配置、更新清单的格式可能与约定不一致`
    )
  }
  try {
    const electron = readInstalledElectron(projectDir)
    const major = majorOf(electron)
    if (major < VERIFIED.electronMin || major > VERIFIED.electronMax) {
      warnings.push(
        `Electron ${electron} 未在 kit 里验证过（已验证的是 ${VERIFIED.electronMin}–${VERIFIED.electronMax}）：原生桥只在这两个大版本上做过加载冒烟`
      )
    }
  } catch {
    // 依赖还没装时不提醒：electron-builder 自己会报错。
  }
  const updater = installedVersion(projectDir, 'electron-updater')
  if (updater && majorOf(updater) < VERIFIED.updaterMin) {
    warnings.push(
      `electron-updater ${updater} 早于已验证的 ${VERIFIED.updaterMin}.x：Windows 与 Linux 的自动更新行为可能与约定不一致`
    )
  }
  return warnings
}

/**
 * electron-updater 从 6.6.4 起才按设备架构在共用的 latest.yml 里选安装包；更早的版本总是取第一个，
 * ARM 设备会装成 x64。它挑的是“文件名里含当前架构的第一个”，所以 x64 必须排在最前，
 * 包名里也不能出现 arm64，否则 x64 的安装包同样会被 ARM 设备选中。
 * 应用没有安装 electron-updater 时不管：更新由应用自己负责。
 */
export function assertWindowsArm64Updater(plan, projectDir) {
  if (/arm64/i.test(plan.baseName)) {
    throw new Error(
      `包名 ${plan.baseName} 里含有 arm64：electron-updater 靠文件名里的架构名选安装包，x64 的安装包也会被 ARM 设备选中。请在 release-kit.config.json 里用 artifacts.baseName 换一个包名`
    )
  }
  // 应用没有安装 electron-updater：更新由应用自己负责，kit 不介入。
  const version = installedVersion(projectDir, 'electron-updater')
  if (!version) return
  const current = String(version).split('.').map(Number)
  const minimum = [6, 6, 4]
  const firstDiff = current.findIndex((part, index) => part !== minimum[index])
  if (firstDiff !== -1 && current[firstDiff] < minimum[firstDiff]) {
    throw new Error(
      `Windows arm64 的自动更新需要 electron-updater 6.6.4 或更高版本，当前是 ${version}：更早的版本在 ARM 设备上会装成 x64 安装包`
    )
  }
}
