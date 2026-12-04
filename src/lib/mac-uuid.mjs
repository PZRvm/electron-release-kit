// macOS 本地网络权限按主程序的 LC_UUID 反查应用。Electron 预编译启动器的 UUID 被同版本的所有
// 应用共用，可能导致权限串用；这里按 appId + CPU 类型派生稳定 UUID，同应用同架构跨构建不变。
// 依据：https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

/** 就地改写 Mach-O 的 LC_UUID，返回改写的架构切片数。全部校验通过才会写入。 */
export function patchMacAppUuid(binary, appId, createHash) {
  if (typeof appId !== 'string' || !appId.trim()) throw new Error('应用 appId 不能为空')
  const patches = []

  function inspectSlice(start, size) {
    if (start < 0 || size < 32 || start + size > binary.length) {
      throw new Error('Mach-O 切片越界或头部不完整')
    }
    const magic = binary.readUInt32LE(start)
    if (magic !== 0xfeedfacf && magic !== 0xcffaedfe) {
      throw new Error('不支持的 Mach-O 头部，预期 64 位启动器')
    }
    const read = (offset) =>
      magic === 0xfeedfacf ? binary.readUInt32LE(offset) : binary.readUInt32BE(offset)
    const commandsEnd = start + 32 + read(start + 20)
    const count = read(start + 16)
    if (commandsEnd > start + size || count > (commandsEnd - start - 32) / 8) {
      throw new Error('Mach-O 加载命令越界')
    }
    let cursor = start + 32
    let uuidOffset
    for (let i = 0; i < count; i++) {
      if (cursor + 8 > commandsEnd) throw new Error('Mach-O 加载命令头部不完整')
      const command = read(cursor)
      const commandSize = read(cursor + 4)
      if (commandSize < 8 || cursor + commandSize > commandsEnd) {
        throw new Error('Mach-O 加载命令长度非法')
      }
      if (command === 0x1b) {
        if (commandSize !== 24 || uuidOffset !== undefined) {
          throw new Error('Mach-O LC_UUID 长度非法或重复')
        }
        uuidOffset = cursor + 8
      }
      cursor += commandSize
    }
    if (uuidOffset === undefined || cursor !== commandsEnd) {
      throw new Error('Mach-O 缺少 LC_UUID 或加载命令长度不一致')
    }
    // UUID v5（DNS 命名空间）：同应用同架构跨构建保持稳定，异应用不共用。
    const uuid = createHash('sha1')
      .update(Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex'))
      .update(`${appId}:${read(start + 4)}:${read(start + 8)}`)
      .digest()
      .subarray(0, 16)
    uuid[6] = (uuid[6] & 0x0f) | 0x50
    uuid[8] = (uuid[8] & 0x3f) | 0x80
    patches.push({ offset: uuidOffset, uuid })
  }

  if (binary.length < 4) throw new Error('Mach-O 文件不完整')
  const magic = binary.readUInt32BE(0)
  if ([0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)) {
    const littleEndian = magic === 0xbebafeca || magic === 0xbfbafeca
    const fat64 = magic === 0xcafebabf || magic === 0xbfbafeca
    const read = (offset) =>
      littleEndian ? binary.readUInt32LE(offset) : binary.readUInt32BE(offset)
    if (binary.length < 8) throw new Error('Universal Mach-O 头部不完整')
    const count = read(4)
    const entrySize = fat64 ? 32 : 20
    const tableEnd = 8 + count * entrySize
    if (count === 0 || tableEnd > binary.length) throw new Error('Universal Mach-O 架构表非法')
    const ranges = []
    for (let i = 0; i < count; i++) {
      const entry = 8 + i * entrySize
      const readSize = (offset) => {
        if (!fat64) return read(offset)
        const value = littleEndian ? binary.readBigUInt64LE(offset) : binary.readBigUInt64BE(offset)
        if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Mach-O 切片长度超限')
        return Number(value)
      }
      const start = readSize(entry + 8)
      const size = readSize(entry + (fat64 ? 16 : 12))
      if (start < tableEnd || ranges.some(([a, b]) => start < b && start + size > a)) {
        throw new Error('Mach-O 切片与架构表或其他切片重叠')
      }
      inspectSlice(start, size)
      ranges.push([start, start + size])
    }
  } else {
    inspectSlice(0, binary.length)
  }
  // 全部校验通过才改写，避免非法 Universal 文件被部分修改。
  for (const { offset, uuid } of patches) uuid.copy(binary, offset)
  return patches.length
}

/** 读取可执行文件、改写 LC_UUID 并写回，返回改写的架构切片数。 */
export function patchExecutableUuid(executable, appId) {
  const binary = readFileSync(executable)
  const slices = patchMacAppUuid(binary, appId, createHash)
  writeFileSync(executable, binary)
  return slices
}
