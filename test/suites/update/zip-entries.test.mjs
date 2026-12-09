import { deepStrictEqual, ok, throws } from 'node:assert'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readZipEntries } from '../../../src/lib/update/zip-entries.mjs'

const require = createRequire(import.meta.url)
const AdmZip = require('adm-zip')
const { randomBytes } = require('node:crypto')

// zip-entries.mjs 的部分读取：不整包入内存，只碰 EOCD、中央目录与命中的条目。
// 用 adm-zip 生成的 ZIP 做基准：可压缩条目走 deflate，随机数据走 store。
test('readZipEntries：读取单个条目，与 adm-zip 的解压结果一致', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-'))
  try {
    const zip = new AdmZip()
    const plist = '<?xml version="1.0"?><plist><dict><key>A</key><string>1</string></dict></plist>'
    const binary = randomBytes(4096)
    zip.addFile('Demo.app/Contents/Info.plist', Buffer.from(plist))
    zip.addFile('Demo.app/Contents/MacOS/demo-app', binary)
    const file = join(dir, 'a.zip')
    zip.writeZip(file)
    const entries = readZipEntries(file, (name) => name.endsWith('.plist'))
    deepStrictEqual(Object.keys(entries), ['Demo.app/Contents/Info.plist'])
    ok(entries['Demo.app/Contents/Info.plist'].equals(Buffer.from(plist)))
    const all = readZipEntries(file, () => true)
    deepStrictEqual(Object.keys(all).sort(), [
      'Demo.app/Contents/Info.plist',
      'Demo.app/Contents/MacOS/demo-app'
    ])
    ok(all['Demo.app/Contents/MacOS/demo-app'].equals(binary))
    ok(
      readZipEntries(file, () => false) &&
        Object.keys(readZipEntries(file, () => false)).length === 0
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readZipEntries：非 ZIP 文件与损坏的中央目录要报错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-'))
  try {
    const file = join(dir, 'bad.zip')
    writeFileSync(file, Buffer.alloc(1024, 1))
    throws(() => readZipEntries(file, () => true), /不是 ZIP 文件/)
    const zip = new AdmZip()
    zip.addFile('a.txt', Buffer.from('hello'))
    const good = join(dir, 'good.zip')
    zip.writeZip(good)
    const bytes = readFileSync(good)
    bytes[bytes.length - 22] ^= 0xff // EOCD 签名破坏
    writeFileSync(file, bytes)
    throws(() => readZipEntries(file, () => true), /不是 ZIP 文件/)
    // EOCD 里的中央目录偏移指向文件外：中央目录损坏
    const bytes2 = readFileSync(good)
    bytes2.writeUInt32LE(bytes2.length + 100, bytes2.length - 6)
    writeFileSync(file, bytes2)
    throws(() => readZipEntries(file, () => true), /中央目录损坏/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readZipEntries：本地文件头里的名字比中央目录的长时，数据段仍按本地文件头的算', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-local-'))
  try {
    const zip = new AdmZip()
    zip.addFile('a.txt', Buffer.from('hello'))
    const good = join(dir, 'good.zip')
    zip.writeZip(good)
    const bytes = readFileSync(good)
    // 本地文件头（30 字节）里偏移 26 是名字长度：给本地文件头的名字多加一个字符，中央目录不动
    // （它整体后移了一个字节，EOCD 里的偏移跟着改）。
    const patched = Buffer.concat([bytes.subarray(0, 30), Buffer.from('x'), bytes.subarray(30)])
    patched.writeUInt16LE(bytes.readUInt16LE(26) + 1, 26)
    patched.writeUInt32LE(bytes.readUInt32LE(bytes.length - 6) + 1, patched.length - 6)
    const file = join(dir, 'patched.zip')
    writeFileSync(file, patched)
    deepStrictEqual(
      readZipEntries(file, () => true),
      { 'a.txt': Buffer.from('hello') }
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// EOCD（22 字节头）位于文件末尾：偏移 12 是中央目录大小、16 是中央目录偏移、20 是注释长度。
test('readZipEntries：EOCD 注释长度与实际剩余字节数不符时报中央目录损坏', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-comment-'))
  try {
    const zip = new AdmZip()
    zip.addFile('a.txt', Buffer.from('hello'))
    const good = join(dir, 'good.zip')
    zip.writeZip(good)
    const file = join(dir, 'bad.zip')
    // 注释长度字段声称有 4 字节注释，文件末尾却一个字节都没有。
    const claimed = readFileSync(good)
    claimed.writeUInt16LE(4, claimed.length - 2)
    writeFileSync(file, claimed)
    throws(() => readZipEntries(file, () => true), /中央目录损坏/)
    // 反过来：真的追加了注释字节，字段却还停在 0。
    const appended = Buffer.concat([readFileSync(good), Buffer.from('cmt!')])
    writeFileSync(file, appended)
    throws(() => readZipEntries(file, () => true), /中央目录损坏/)
    // 带真实注释的 ZIP（字段与字节一致）照常解析：EOCD 头从注释前的 22 字节开始。
    const commented = Buffer.concat([readFileSync(good), Buffer.from('cmt!')])
    commented.writeUInt16LE(4, commented.length - 6)
    writeFileSync(file, commented)
    deepStrictEqual(
      readZipEntries(file, () => true),
      { 'a.txt': Buffer.from('hello') }
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readZipEntries：中央目录大小超过文件大小时拒绝，不再按伪造字段做超大分配', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-cdsize-'))
  try {
    const zip = new AdmZip()
    zip.addFile('a.txt', Buffer.from('hello'))
    const good = join(dir, 'good.zip')
    zip.writeZip(good)
    const bytes = readFileSync(good)
    bytes.writeUInt32LE(0x10000000, bytes.length - 22 + 12) // 256 MiB，远超这个几 KB 的文件
    const file = join(dir, 'bad.zip')
    writeFileSync(file, bytes)
    throws(() => readZipEntries(file, () => true), /中央目录损坏.*超过文件大小/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readZipEntries：EOCD 字段带 zip64 标记（0xFFFFFFFF）时明确拒绝', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-zip-entries-zip64-'))
  try {
    const zip = new AdmZip()
    zip.addFile('a.txt', Buffer.from('hello'))
    const good = join(dir, 'good.zip')
    zip.writeZip(good)
    const file = join(dir, 'bad.zip')
    // 中央目录大小与中央目录偏移分别标成 0xFFFFFFFF：都是 zip64 的信号。
    const bytes = readFileSync(good)
    const eocd = bytes.length - 22
    for (const offset of [eocd + 12, eocd + 16]) {
      const marked = readFileSync(good)
      marked.writeUInt32LE(0xffffffff, offset)
      writeFileSync(file, marked)
      throws(() => readZipEntries(file, () => true), /不支持 zip64/)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
