// 更新源的成品校验与私有仓库拒绝（T8a）。
// electron-builder 会把解析后的第一个 publish provider 写成应用内的 app-update.yml（Windows / Linux），
// 应用以后就去那里查更新：成品里的更新源必须与发布计划一致；仓库必须公开，否则更新源根本不可用。
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const requireKit = createRequire(import.meta.url)
const yaml = () => requireKit('js-yaml')

/**
 * 成品里 app-update.yml 的位置：resources/ 在解包目录下。目录名带架构后缀——
 * electron-builder 的规则是：架构等于该平台 defaultArch（win / linux 配置项，缺省 x64）时没有后缀，
 * 否则目录名带上架构（如 win-arm64-unpacked、linux-arm64-unpacked）。x64 缺省目录与历史行为一致。
 */
export function updateSourcePath(outDir, platform, arch, config) {
  const key = platform === 'win32' ? 'win' : 'linux'
  const defaultArch = config?.[key]?.defaultArch ?? 'x64'
  const folder = `${key}${arch === defaultArch ? '' : `-${arch}`}-unpacked`
  return join(outDir, folder, 'resources', 'app-update.yml')
}

/**
 * 从打包成品读出实际写进应用的更新源，与发布计划的仓库比对。
 * 只比对 provider/owner/repo：updaterCacheDirName、publisherName 等键由 electron-builder 自己写，不参与比对。
 * 找不到文件时明确失败：说明 electron-builder 没有解析出 GitHub 更新源，应用装上后收不到任何更新，
 * 不能悄悄放过（CI 里的构建任务直接失败，问题在发布前暴露）。
 */
export function assertUpdateSource({ outDir, platform, arch, repository, config }) {
  const file = updateSourcePath(outDir, platform, arch, config)
  if (!existsSync(file)) {
    throw new Error(
      `打包成品里没有 ${file}：electron-builder 没有把 GitHub 更新源写进应用，装上的应用将收不到任何更新。` +
        '请在 electron-builder 配置里写 publish.provider: github（带 owner/repo），或让 package.json 的 repository 指向 GitHub 仓库，再重新打包'
    )
  }
  let data
  try {
    data = yaml().load(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`app-update.yml 无法解析（${file}）：${error.message}`)
  }
  if (!data || typeof data !== 'object') {
    throw new Error(`app-update.yml 为空或不是键值映射（${file}）`)
  }
  const actual = {
    provider: data.provider,
    owner: data.owner,
    repo: data.repo
  }
  const problems = []
  if (actual.provider !== 'github') {
    problems.push(`provider 应为 github，实际是 ${JSON.stringify(actual.provider)}`)
  }
  if (actual.owner !== repository.owner) {
    problems.push(`owner 应为 ${repository.owner}，实际是 ${JSON.stringify(actual.owner)}`)
  }
  if (actual.repo !== repository.repo) {
    problems.push(`repo 应为 ${repository.repo}，实际是 ${JSON.stringify(actual.repo)}`)
  }
  if (problems.length) {
    throw new Error(
      `打包成品里的更新源与发布计划不一致（${file}）：${problems.join('；')}。` +
        'electron-builder 把 publish 的第一个 provider 写进应用，应用以后就去那里查更新；' +
        '请检查 electron-builder 配置里的 publish（github 必须是第一项）'
    )
  }
}

/**
 * 私有仓库发不出自动更新，明确拒绝：
 * Sparkle 与 electron-updater 的更新源都是公开下载地址（…/releases/latest/download/<文件> 与 api.github.com），
 * 对私有仓库不可用；把访问令牌写进配置又会随安装包分发，kit 不会这样做。
 * api 是 erk collect 已有的只读 GitHub 访问（gh api，令牌只需读权限）。
 */
export function assertPublicRepository(api, repository) {
  const name = `${repository.owner}/${repository.repo}`
  const info = api.get(`repos/${name}`)
  // 读不到仓库元数据时跳过（可能是本地无令牌的演练）：同一令牌连 releases 都读不到时，
  // 兼容性检查与后续发布本来就会失败；这里只对“确认是私有”的仓库拒绝。
  if (info?.private === true) {
    throw new Error(
      `仓库 ${name} 是私有的，无法提供自动更新：` +
        'Sparkle 与 electron-updater 的更新源使用公开下载地址（…/releases/latest/download/<文件>），对私有仓库发布返回 404，' +
        '已安装的客户端将收不到任何更新；把访问令牌写进更新源配置又会随安装包分发，kit 不会这样做。' +
        '请把发布目标换成公开仓库，或去掉自动更新目标（去掉 publish 配置并去掉 package.json 的 GitHub repository）'
    )
  }
}
