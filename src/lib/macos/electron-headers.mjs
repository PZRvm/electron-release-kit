import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STABLE_VERSION } from '../shared/versions.mjs'

import { cacheDir } from '../shared/kit.mjs'
import { obtainArchive, extractArchive } from './sdk-cache.mjs'
import { sparklePin } from './sparkle-pin.mjs'

/** 下载并解压 Electron headers，返回可作为 -I 的 include 目录。 */
export function prepareElectronHeaders(
  headers,
  { projectDir = process.cwd(), log = console.log } = {}
) {
  const root = join(cacheDir(projectDir), 'electron-headers')
  const archive = join(root, `node-v${headers.version}-headers.tar.gz`)
  obtainArchive(archive, headers, log)
  const dir = join(root, `v${headers.version}`)
  extractArchive(archive, dir, ['-xzf'], log)
  return join(dir, 'node_headers', 'include', 'node')
}

export function readInstalledElectron(projectDir) {
  const file = join(projectDir, 'node_modules', 'electron', 'package.json')
  if (!existsSync(file)) throw new Error('未找到 node_modules/electron/package.json，请先安装依赖')
  return JSON.parse(readFileSync(file, 'utf8')).version
}

/**
 * headers 的三种配置：
 *   不填或 "kit"               用 kit 钉死的 headers，与消费方的 Electron 版本解耦
 *   { sha256 }                 版本自动取 node_modules/electron，SHA-256 必填
 *   { version, sha256, url? }  消费方自己钉死版本与 SHA-256
 * 任何模式都不允许没有 SHA-256 就下载。
 */
export function resolveElectronHeaders(option, projectDir = process.cwd()) {
  const kit = sparklePin.electronHeaders
  if (option === undefined || option === null || option === 'kit') {
    return { version: kit.version, url: kit.url, sha256: kit.sha256, source: 'kit' }
  }
  if (typeof option !== 'object' || Array.isArray(option)) {
    throw new Error('sparkle.headers 配置无效：应为 "kit" 或 { version?, sha256, url? }')
  }
  const { version, url, sha256 } = option
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('sparkle.headers.sha256 必填：没有 SHA-256 就不会下载 headers')
  }
  const resolved = version || readInstalledElectron(projectDir)
  if (typeof resolved !== 'string' || !STABLE_VERSION.test(resolved)) {
    throw new Error(`Electron headers 版本号无效：${resolved}`)
  }
  return {
    version: resolved,
    url: url || electronHeadersUrl(resolved),
    sha256,
    source: 'project'
  }
}

/** Electron 官方 headers 的下载地址。 */
export function electronHeadersUrl(version) {
  return `https://artifacts.electronjs.org/headers/dist/v${version}/node-v${version}-headers.tar.gz`
}
