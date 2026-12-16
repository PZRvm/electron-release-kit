// 只读 ZIP 里需要的条目：解析中央目录，按需解压指定条目，不把整个压缩包读进内存。
// Ed25519 验签必须拿到完整的文件内容，但 Info.plist 与主程序这样零散的条目不必整包读入。
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

/** 读满请求的字节数；返回值不足说明文件被截断或字段被伪造，报「ZIP 条目数据不完整」。 */
function readExact(fd, buffer, length, position, name) {
  const read = readSync(fd, buffer, 0, length, position)
  if (read !== length) throw new Error(`ZIP 条目数据不完整：${name}`)
  return read
}

/**
 * 读出 ZIP 里匹配的条目（同步）。
 * matcher 是条目名到布尔值的函数；返回 { name: Buffer }。只从磁盘读中央目录与这些条目的字节段。
 */
export function readZipEntries(file, matcher) {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    const tailSize = Math.min(size, 65558)
    const tail = Buffer.alloc(tailSize)
    readSync(fd, tail, 0, tailSize, size - tailSize)
    // 从后往前找 EOCD（ZIP 注释最长 65535 字节）。找到的第一个签名必须就是文件末尾的 EOCD：
    // 它的注释长度字段要与 EOCD 之后的实际剩余字节数一致，否则是伪造或损坏的结尾，fail-closed。
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) !== EOCD) continue
      if (tail.readUInt16LE(i + 20) !== tail.length - i - 22) {
        throw new Error('ZIP 中央目录损坏：EOCD 的注释长度与实际剩余字节数不符')
      }
      eocd = i
      break
    }
    if (eocd === -1) throw new Error('不是 ZIP 文件（找不到中央目录结尾）')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOffset = tail.readUInt32LE(eocd + 16)
    // EOCD 的任一 32 位字段是 0xFFFFFFFF 表示 zip64 归档：本工具只读普通 ZIP。
    if (cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new Error('不支持 zip64 格式的 ZIP 文件')
    }
    // 中央目录大小以文件大小为上限：字段被伪造到最大 4 GiB 时不再尝试同等大小的分配。
    if (cdSize > size) {
      throw new Error(`ZIP 中央目录损坏：中央目录大小 ${cdSize} 超过文件大小 ${size}`)
    }
    const central = Buffer.alloc(cdSize)
    readExact(fd, central, cdSize, cdOffset, '中央目录')
    const entries = {}
    let offset = 0
    for (let i = 0; i < count; i++) {
      if (offset + 46 > central.length || central.readUInt32LE(offset) !== CENTRAL)
        throw new Error('ZIP 中央目录损坏')
      const method = central.readUInt16LE(offset + 10)
      const compressedSize = central.readUInt32LE(offset + 20)
      const nameLength = central.readUInt16LE(offset + 28)
      const extraLength = central.readUInt16LE(offset + 30)
      const commentLength = central.readUInt16LE(offset + 32)
      const localOffset = central.readUInt32LE(offset + 42)
      const name = central.toString('utf8', offset + 46, offset + 46 + nameLength)
      offset += 46 + nameLength + extraLength + commentLength
      if (!matcher(name)) continue
      // 本地文件头里的大小可能是 0（流式压缩时写在数据描述符里）：以中央目录的值为准。
      const local = Buffer.alloc(30)
      readExact(fd, local, 30, localOffset, name)
      if (local.readUInt32LE(0) !== LOCAL) throw new Error(`ZIP 本地文件头损坏：${name}`)
      // 数据段的起点按本地文件头自己的名字长度算（它和中央目录里的通常相同，但以它为准才符合规范）。
      const localNameLength = local.readUInt16LE(26)
      const localExtra = local.readUInt16LE(28)
      const dataStart = localOffset + 30 + localNameLength + localExtra
      // 条目大小以「文件大小 - 数据段起点」为上界（与中央目录的封顶同一道防线）：
      // 字段被伪造放大会静默读出带垃圾的缓冲，极端值还会尝试 4 GiB 的分配。
      if (compressedSize > size - dataStart) {
        throw new Error(
          `ZIP 条目数据不完整：${name} 声明的大小 ${compressedSize} 超过文件剩余的 ${size - dataStart} 字节`
        )
      }
      const compressed = Buffer.alloc(compressedSize)
      readExact(fd, compressed, compressedSize, dataStart, name)
      entries[name] = method === 0 ? compressed : inflateRawSync(compressed)
    }
    return entries
  } finally {
    closeSync(fd)
  }
}
