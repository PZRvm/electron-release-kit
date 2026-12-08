import { appendFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const { GITHUB_ENV, GITHUB_OUTPUT, LOCALAPPDATA, RUNNER_TEMP, XDG_CACHE_HOME } = process.env
const root = {
  darwin: join(homedir(), 'Library', 'Caches', 'electron'),
  win32: join(LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'electron', 'Cache'),
  linux: join(XDG_CACHE_HOME || join(homedir(), '.cache'), 'electron')
}[process.platform]
const temp = RUNNER_TEMP || tmpdir()
// electron-builder 26 uses @electron/get's platform default for the Electron ZIP.
appendFileSync(GITHUB_OUTPUT, `electron=${root}\n`)
appendFileSync(
  GITHUB_ENV,
  [
    `ELECTRON_CACHE=${root}`,
    `electron_config_cache=${root}`,
    `ELECTRON_BUILDER_CACHE=${join(temp, 'erk-electron-builder')}`,
    `ERK_CACHE_DIR=${join(temp, 'erk-cache')}`
  ].join('\n') + '\n'
)
