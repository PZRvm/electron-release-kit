import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

function findTestFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return findTestFiles(path)
    return entry.isFile() && entry.name.endsWith('.test.mjs') ? [path] : []
  })
}

// 直接传目录或 glob 在不同 Node 版本和 shell 下的行为不同。
const files = findTestFiles(fileURLToPath(new URL('./suites/', import.meta.url))).sort()
if (files.length === 0) throw new Error('test/suites 中没有找到测试文件')

const { error, status } = spawnSync(
  process.execPath,
  ['--test', ...process.argv.slice(2), ...files],
  { stdio: 'inherit' }
)
if (error) throw error
process.exitCode = status ?? 1
