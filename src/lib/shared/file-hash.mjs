import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** 文件的 SHA-256，流式读取：安装包可能有几百 MB，不整个读进内存。 */
export async function hashFile(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm)
  // 默认的 64 KB 一块太碎：读 98 MB 要一千五百多次小块读取与更新。改成 1 MB 后实测 SHA-256 与 SHA-512 各快约一成。
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk)
  return hash.digest(encoding)
}
