import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { patchExecutableUuid, patchMacAppUuid } from '../src/lib/mac-uuid.mjs'
import { tempDir } from './helpers.mjs'

// 构造最小的 64 位 Mach-O：32 字节头 + 一条 LC_UUID。
function thin({
  cputype = 0x0100000c,
  cpusubtype = 0,
  uuid = Buffer.alloc(16, 1),
  commands = 1
} = {}) {
  const buffer = Buffer.alloc(32 + 24)
  buffer.writeUInt32LE(0xfeedfacf, 0)
  buffer.writeUInt32LE(cputype, 4)
  buffer.writeUInt32LE(cpusubtype, 8)
  buffer.writeUInt32LE(6, 12)
  buffer.writeUInt32LE(commands, 16)
  buffer.writeUInt32LE(24, 20)
  buffer.writeUInt32LE(0x1b, 32)
  buffer.writeUInt32LE(24, 36)
  uuid.copy(buffer, 40)
  return buffer
}

function fat(slices) {
  const header = 8 + slices.length * 20
  const body = slices.reduce((size, slice) => size + slice.length, 0)
  const buffer = Buffer.alloc(header + body)
  buffer.writeUInt32BE(0xcafebabe, 0)
  buffer.writeUInt32BE(slices.length, 4)
  let offset = header
  slices.forEach((slice, index) => {
    const entry = 8 + index * 20
    buffer.writeUInt32BE(slice.readUInt32LE(4), entry)
    buffer.writeUInt32BE(0, entry + 4)
    buffer.writeUInt32BE(offset, entry + 8)
    buffer.writeUInt32BE(slice.length, entry + 12)
    buffer.writeUInt32BE(3, entry + 16)
    slice.copy(buffer, offset)
    offset += slice.length
  })
  return buffer
}

const uuidOf = (buffer, offset = 40) => buffer.subarray(offset, offset + 16).toString('hex')
const patched = (appId, options) => {
  const buffer = thin(options)
  patchMacAppUuid(buffer, appId, createHash)
  return uuidOf(buffer)
}

test('同应用同架构的 UUID 稳定，异应用或异架构不共用', () => {
  const first = patched('com.example.app')
  assert.equal(first, patched('com.example.app'))
  assert.notEqual(first, uuidOf(thin()))
  assert.notEqual(first, patched('com.example.other'))
  assert.notEqual(first, patched('com.example.app', { cputype: 0x01000007 }))
  assert.notEqual(first, patched('com.example.app', { cpusubtype: 2 }))
  // 原始 UUID 不影响结果。
  assert.equal(first, patched('com.example.app', { uuid: Buffer.alloc(16, 9) }))
})

test('Universal 文件的每个切片都会改写', () => {
  // 头部 8 字节加两条 20 字节的架构表；每个切片 56 字节，UUID 位于切片内偏移 40。
  const buffer = fat([thin({ cputype: 0x0100000c }), thin({ cputype: 0x01000007 })])
  const table = buffer.subarray(0, 48)
  assert.equal(patchMacAppUuid(buffer, 'com.example.app', createHash), 2)
  assert.notEqual(uuidOf(buffer, 48 + 40), uuidOf(buffer, 48 + 56 + 40))
  assert.deepEqual(buffer.subarray(0, 48), table)
})

test('非法文件直接报错且不会被部分修改', () => {
  const cases = [thin({ commands: 0 }), Buffer.alloc(10), thin().subarray(0, 50)]
  for (const original of cases) {
    const buffer = Buffer.from(original)
    assert.throws(() => patchMacAppUuid(buffer, 'com.example.app', createHash))
    assert.deepEqual(buffer, original)
  }
  assert.throws(() => patchMacAppUuid(thin(), '', createHash), /appId/)
})

test('patchExecutableUuid 读出、改写并写回文件', () => {
  const file = join(tempDir(), 'App')
  writeFileSync(file, thin())
  assert.equal(patchExecutableUuid(file, 'com.example.app'), 1)
  assert.notEqual(uuidOf(readFileSync(file)), uuidOf(thin()))
})
