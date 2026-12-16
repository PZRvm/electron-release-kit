// 构建清单：afterPack 钩子把成品的位置和关键参数写成 <输出目录> 下的一个普通文件，
// 之后的 appcast 生成、附件校验和发布都以它为准，不再重复推算应用名和路径。
// 用普通文件而不是点目录：CI 上传产物时默认会排除隐藏路径。
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function manifestName(platform, arch) {
  return `erk-manifest-${platform}-${arch}.json`
}

export function manifestPath(outDir, platform, arch) {
  return join(outDir, manifestName(platform, arch))
}

export function writeManifest(outDir, platform, arch, data) {
  const file = manifestPath(outDir, platform, arch)
  // 先写同目录的临时文件再改名（与 cli/tools.mjs 写私钥的 --force 路径同一做法）：
  // 写入中途进程被杀只会留下完整的旧清单，不会留下截断的 JSON 让后面的步骤读到一半。
  const pending = join(
    outDir,
    `.${manifestName(platform, arch)}.${randomBytes(6).toString('hex')}.tmp`
  )
  try {
    writeFileSync(pending, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' })
    renameSync(pending, file)
  } catch (error) {
    rmSync(pending, { force: true })
    throw error
  }
  return file
}

export function readManifest(outDir, platform, arch) {
  const file = manifestPath(outDir, platform, arch)
  if (!existsSync(file)) {
    throw new Error(
      `缺少构建清单 ${file}：请通过 erk build 打包，或在 electron-builder 配置里设置 afterPack: electron-release-kit/after-pack`
    )
  }
  const text = readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch (error) {
    // 只换掉解析错误：文件读不到时让上面的调用方看到原始的 IO 错误。
    throw new Error(`构建清单 ${file} 不是有效的 JSON：${error.message}`)
  }
}
