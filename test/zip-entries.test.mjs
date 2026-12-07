import { deepStrictEqual, ok, throws } from 'node:assert'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readZipEntries } from '../src/lib/update/zip-entries.mjs'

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
