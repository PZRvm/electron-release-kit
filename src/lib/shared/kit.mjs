import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const kitRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
export const kitPkg = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
)
export const kitVersion = kitPkg.version

export function cacheDir(projectDir = process.cwd()) {
  const override = process.env.ERK_CACHE_DIR
  return override
    ? resolve(override)
    : join(projectDir, 'node_modules', '.cache', 'electron-release-kit')
}
