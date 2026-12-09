import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { download } from '../shared/download.mjs'
import { sha256 } from '../shared/file-hash.mjs'

// 缓存命中也重新校验 SHA-256：缓存被写坏或篡改时重新下载，下载结果不符则拒绝。
export function obtainArchive(file, source, log) {
  if (existsSync(file) && sha256(file) === source.sha256) return
  log(`[sparkle] 下载并校验：${source.url}`)
  download(source.url, file, { sha256: source.sha256, log })
}

// 解包目录的完成标记。目录名只由版本决定，内容只取决于校验过 SHA-256 的压缩包：解好之后不再删除。
const EXTRACTED = '.erk-extracted'

/**
 * 把压缩包解到 dir。共用缓存目录的构建可能同时解同一个包：各自解到独占的临时目录，
 * 解完再原子改名；带完成标记的目录直接复用，不会在别的构建使用它时被删掉。
 * 旧版本 kit 留下的无标记半成品要先换成新解的：递归删除会在共享路径上长时间逐个解开条目，
 * 可能误删其它进程刚发布完的目录，或因目录中途被替换而抛 ENOTEMPTY。
 * 所以先把半成品原子挪到独占名字（rename 失败即被其它进程挪走），发布自己的目录之后才删它。
 */
export function extractArchive(archive, dir, flags, log = console.log) {
  if (existsSync(join(dir, EXTRACTED))) return
  mkdirSync(dirname(dir), { recursive: true })
  const pending = join(dirname(dir), `.${basename(dir)}.${randomBytes(6).toString('hex')}.extract`)
  const stale = join(dirname(dir), `.${basename(dir)}.${randomBytes(6).toString('hex')}.stale`)
  let stolen = false
  const publish = () => {
    try {
      renameSync(pending, dir)
      return true
    } catch (error) {
      // 目录已被占用才走下面的分支，其它错误（如权限）照常抛出。
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error
      return false
    }
  }
  try {
    mkdirSync(pending)
    execFileSync('tar', [...flags, archive, '-C', pending], { stdio: 'inherit' })
    writeFileSync(join(pending, EXTRACTED), '')
    if (publish()) return
    // 目录已经存在：带完成标记说明是另一个构建刚解好的，直接用它。
    if (existsSync(join(dir, EXTRACTED))) return
    // 无标记的目录是旧版本 kit 留下的半成品。rmSync 在共享路径上逐个删除条目，
    // 会误删其它进程刚发布完的目录（协调式复现见交接报告），还会因目录中途被替换抛 ENOTEMPTY。
    // 先原子挪到独占名字：rename 失败（ENOENT）说明已被其它进程挪走，直接尝试发布。
    try {
      renameSync(dir, stale)
      stolen = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (!publish() && !existsSync(join(dir, EXTRACTED))) {
      throw new Error(`缓存目录被其它进程占用，无法完成解包：${dir}`)
    }
  } finally {
    rmSync(pending, { recursive: true, force: true })
    // 挪走的半成品在发布成功之后才删：删的始终是独占名字下的目录。
    // 删不掉也不影响使用：新目录已经就位，留下的只是一个独占名字的旧目录。提醒一句，不让构建因为清理失败而中断。
    if (stolen) {
      try {
        rmSync(stale, { recursive: true, force: true })
      } catch (error) {
        log(`[sparkle] 旧版本留下的缓存目录已挪走但删不掉，可以手动删除：${stale}（${error.code}）`)
      }
    }
  }
}
