// 构建清单：afterPack 钩子把成品的位置和关键参数写成 <输出目录> 下的一个普通文件，
// 之后的 appcast 生成、附件校验和发布都以它为准，不再重复推算应用名和路径。
// 用普通文件而不是点目录：CI 上传产物时默认会排除隐藏路径。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MANIFEST_FILE = /^erk-manifest-[a-z0-9]+-[a-z0-9]+\.json$/

export function manifestName(platform, arch) {
  return `erk-manifest-${platform}-${arch}.json`
}

export function manifestPath(outDir, platform, arch) {
  return join(outDir, manifestName(platform, arch))
}

export function isManifest(file) {
  return MANIFEST_FILE.test(file)
}

export function writeManifest(outDir, platform, arch, data) {
  const file = manifestPath(outDir, platform, arch)
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
  return file
}

export function readManifest(outDir, platform, arch) {
  const file = manifestPath(outDir, platform, arch)
  if (!existsSync(file)) {
    throw new Error(
      `缺少构建清单 ${file}：请通过 erk build 打包，或在 electron-builder 配置里设置 afterPack: electron-release-kit/after-pack`
    )
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}
