// 发布前与上一个公开版本比较：停发某个架构、提高 macOS 的最低系统版本，都会让老客户端收不到更新。
// 只使用 Node 内置模块；GitHub 的访问通过调用方传入的 api 完成，便于测试。
import { compareBuildVersions, isBuildVersion } from '../plan/build-version.mjs'
import { STABLE_VERSION } from '../shared/versions.mjs'
import { compareVersions } from '../shared/versions.mjs'

/** 从一个 Release 的附件名推断它发布过哪些目标。 */
export function publishedTargets(assetNames) {
  const ids = new Set()
  for (const name of assetNames) {
    const mac = /^appcast-(arm64|x64)\.xml$/.exec(name)
    const win = /-win-(x64|arm64)-setup\.exe$/.exec(name)
    if (mac) ids.add(`mac-${mac[1]}`)
    else if (win) ids.add(`win-${win[1]}`)
    else if (/-linux-x86_64\.AppImage$/.test(name)) ids.add('linux-x64')
    else if (/-linux-arm64\.AppImage$/.test(name)) ids.add('linux-arm64')
  }
  return [...ids]
}

/**
 * 兼容性检查。返回 { previous, dropped, raised }，previous 为 null 表示没有可比的上一版（首次发布）。
 *
 *   dropped  上一版发布过、这次不再发布的目标。客户端固定读取 Latest Release 上各自的更新清单，
 *            清单随 Release 一起消失后只会得到 404；Windows 的 ARM 设备则会按 electron-updater 的回退装成 x64。
 *   raised   某个 macOS 架构的最低系统版本比上一版高：旧系统上的用户从此看不到更新。
 *
 * 两种情况都默认拒绝。确认过影响后在 release-kit.config.json 里显式放行：
 * release.allowDroppedTargets / release.allowRaisedMinimumSystemVersion。
 *
 * 另外核对 macOS 的构建版本（应用的 CFBundleVersion，appcast 的 sparkle:version）不回退：
 * Sparkle 只在它比已安装应用的大时才提示更新，不高于上一版的发布对上一版的用户等于不存在。
 * 这一种没有放行开关：回退的构建版本没有任何正当用途。清单里没有构建版本（不带构建号的项目）时，
 * 构建版本就是发布版本，照常比较——上一版带构建号、这一版去掉，同样可能让老用户收不到更新。
 */
export function checkCompatibility({
  repository,
  version,
  targets,
  appcasts = {},
  release = {},
  api
}) {
  const base = `repos/${repository.owner}/${repository.repo}`
  // 分页遍历（与 github-release 的 getReleaseByTag 同一条纪律，最多 10 页）：release 超过一页时
  // 上一版可能跌出第一页，只取第一页会让停发架构、提高最低系统版本、构建版本回退三条防线静默失效。
  const MAX_RELEASE_PAGES = 10
  const tagOf = (item) => String(item.tag_name || '').replace(/^v/, '')
  let previous
  let previousVersion
  let scanned = 0
  let truncated = false
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    const list = api.get(`${base}/releases?per_page=100&page=${page}`) ?? []
    if (!Array.isArray(list)) throw new Error('GitHub 返回的 Release 列表格式无效')
    scanned += list.length
    for (const item of list) {
      const tag = tagOf(item)
      // 只与公开的正式版本比较。
      if (
        item.draft ||
        item.prerelease ||
        !STABLE_VERSION.test(tag) ||
        compareVersions(tag, version) >= 0
      )
        continue
      if (!previous || compareVersions(tag, previousVersion) >= 0) {
        previous = item
        previousVersion = tag
      }
    }
    if (list.length < 100) break
    if (page === MAX_RELEASE_PAGES) truncated = true
  }
  if (!previous) {
    // 扫到的最后一页还是满页：列表可能还没扫完，上一版也许在更后面。返回值行为不变（仍是 null），
    // 但要让操作者知道这次的防线可能没有生效。
    if (truncated) {
      console.warn(`兼容性比较只扫了前 ${scanned} 条 release，上一版可能更旧`)
    }
    return { previous: null, dropped: [], raised: [], previousRelease: null }
  }
  const assets = previous.assets || []
  const published = publishedTargets(assets.map((asset) => asset.name))
  const current = targets.map((target) => target.id)
  const dropped = published.filter((id) => !current.includes(id))
  const raised = []
  const regressed = []
  for (const target of targets) {
    if (target.platform !== 'darwin') continue
    // 上一版没有发布这个架构的 appcast：无从比较。
    const feed = assets.find((asset) => asset.name === `appcast-${target.arch}.xml`)
    // 没有构建清单时构建版本无从得知：留到后面的汇总校验去报缺少清单。
    const built = appcasts[target.arch]
    const minimum = built?.minimumSystemVersion
    const buildVersion = built ? (built.buildVersion ?? version) : undefined
    if (!feed || (!minimum && buildVersion === undefined)) continue
    const appcast = api.asset(`${base}/releases/assets/${feed.id}`) || ''
    const before = /<sparkle:minimumSystemVersion>([^<]+)</.exec(appcast)?.[1]
    if (minimum && before && compareVersions(minimum, before) > 0)
      raised.push({ target: target.id, from: before, to: minimum })
    const previousBuild = /<sparkle:version>([^<]+)</.exec(appcast)?.[1]
    // 上一版的 appcast 里没有构建版本，或不是受控的格式：无从比较。
    if (
      buildVersion !== undefined &&
      isBuildVersion(previousBuild) &&
      compareBuildVersions(buildVersion, previousBuild) <= 0
    ) {
      regressed.push({ target: target.id, from: previousBuild, to: buildVersion })
    }
  }
  const result = { previous: previousVersion, dropped, raised, previousRelease: previous }
  if (dropped.length && !release.allowDroppedTargets) {
    throw new Error(
      `这次发布不再包含上一版（v${result.previous}）发布过的目标：${dropped.join('、')}。那个架构上已安装的用户固定读取 Latest Release 上的更新清单，之后只会得到 404，再也收不到更新。确认要停发它，请在 release-kit.config.json 里设置 release.allowDroppedTargets: true`
    )
  }
  if (raised.length && !release.allowRaisedMinimumSystemVersion) {
    throw new Error(
      `这次发布提高了 macOS 的最低系统版本（${raised.map((item) => `${item.target}：${item.from} → ${item.to}`).join('，')}），上一版是 v${result.previous}。旧系统上的用户从此看不到更新。确认要提高，请在 release-kit.config.json 里设置 release.allowRaisedMinimumSystemVersion: true`
    )
  }
  if (regressed.length) {
    throw new Error(
      `这次发布的 macOS 构建版本（CFBundleVersion）不高于上一版（v${result.previous}）：${regressed.map((item) => `${item.target}：${item.from} → ${item.to}`).join('，')}。` +
        'Sparkle 只在 appcast 的 sparkle:version 比已安装应用的大时才提示更新，上一版的用户收不到这次更新。' +
        '这一项没有放行开关：请把构建号提到比上一版大（electron-builder 的 buildVersion / buildNumber / mac.bundleVersion）'
    )
  }
  return result
}
