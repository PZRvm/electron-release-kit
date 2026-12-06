// 发布前与上一个公开版本比较：停发某个架构、提高 macOS 的最低系统版本，都会让老客户端收不到更新。
// 只使用 Node 内置模块；GitHub 的访问通过调用方传入的 api 完成，便于测试。
import { STABLE_VERSION } from './sparkle-sdk.mjs'

const compareVersions = (a, b) => {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1
  }
  return 0
}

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
  const releases = api.get(`${base}/releases?per_page=100`) || []
  const tagOf = (item) => String(item.tag_name || '').replace(/^v/, '')
  // 只与公开的正式版本比：草稿对用户不可见，预发布不占据 Latest。
  const previous = releases
    .filter((item) => !item.draft && !item.prerelease && STABLE_VERSION.test(tagOf(item)))
    .filter((item) => compareVersions(tagOf(item), version) < 0)
    .sort((a, b) => compareVersions(tagOf(a), tagOf(b)))
    .at(-1)
  if (!previous) return { previous: null, dropped: [], raised: [] }
  const assets = previous.assets || []
  const published = publishedTargets(assets.map((asset) => asset.name))
  const current = targets.map((target) => target.id)
  const dropped = published.filter((id) => !current.includes(id))
  const raised = []
  for (const target of targets) {
    const now = target.platform === 'darwin' ? appcasts[target.arch]?.minimumSystemVersion : null
    const feed = assets.find((asset) => asset.name === `appcast-${target.arch}.xml`)
    if (!now || !feed) continue
    const before = /<sparkle:minimumSystemVersion>([^<]+)</.exec(
      api.asset(`${base}/releases/assets/${feed.id}`) || ''
    )?.[1]
    if (before && compareVersions(now, before) > 0)
      raised.push({ target: target.id, from: before, to: now })
  }
  const result = { previous: tagOf(previous), dropped, raised }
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
  return result
}
