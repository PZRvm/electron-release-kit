import { join } from 'node:path'

import { cacheDir } from '../shared/kit.mjs'
import { obtainArchive, extractArchive } from './sdk-cache.mjs'
import { sparklePin } from './sparkle-pin.mjs'

/** 下载并解压官方 Sparkle SDK，返回含 Sparkle.framework 与 bin/sign_update 的目录。 */
export function prepareSparkleSdk({ projectDir = process.cwd(), log = console.log } = {}) {
  if (process.platform !== 'darwin') throw new Error('Sparkle SDK 只能在 macOS 上准备')
  const root = join(cacheDir(projectDir), 'sparkle-sdk')
  const archive = join(root, `sparkle-${sparklePin.sparkle.version}.tar.xz`)
  obtainArchive(archive, sparklePin.sparkle, log)
  const sdkRoot = join(root, sparklePin.sparkle.version)
  extractArchive(archive, sdkRoot, ['-xf'], log)
  return sdkRoot
}
