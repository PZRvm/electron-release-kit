// 第 5 批：把修过的 bug 变成属性测试。
// 本文件覆盖"字节与下载"一类的修复：
//   隐患 6 / 不变量 17  下载要么完整且摘要正确，要么失败——磁盘上绝不留下内容不对却顶着正式名字的文件
//   隐患 6              中断后从断点续传（--continue-at），最终内容与原始字节一致
//   隐患 14             流式哈希与一次性哈希结果一致（曾经把整个文件读进内存）
// download() 是同步 API（spawnSync + Atomics.wait），会阻塞本进程事件循环：同进程里的
// HTTP 服务器永远等不到事件循环，curl 就会永远等待——所以两次尝试在假 spawn 里完整模拟
// （中断 + 按 curl 语义追加补齐）。真实 curl + Range 的行为由 invariants-download.test.mjs 覆盖。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import fc from 'fast-check'
import { download } from '../../../src/lib/shared/download.mjs'
import { hashFile } from '../../../src/lib/shared/file-hash.mjs'
import { tempDir } from '../../helpers.mjs'

test('属性（隐患 6）：任意内容、任意中断点——续传完成后文件与原始字节一致，且必须带续传标志', () => {
  fc.assert(
    fc.property(
      fc.uint8Array({ minLength: 1, maxLength: 40_000 }),
      fc.integer({ min: 1, max: 30_000 }),
      (bytes, cut) => {
        const dir = tempDir('erk-prop-dl-')
        const file = join(dir, 'payload.bin')
        let attempts = 0
        let sawResume = false
        let delivered = Buffer.alloc(0)
        const digest = createHash('sha256').update(bytes).digest('hex')
        const spawn = (command, args, options) => {
          void command
          void options
          attempts += 1
          const pendingArg = args[args.indexOf('-o') + 1]
          if (attempts === 1) {
            // 第一次尝试：curl 写了一段前缀，然后"超时中断"。
            const prefix = bytes.subarray(0, Math.min(cut, bytes.length))
            writeFileSync(pendingArg, prefix)
            delivered = prefix
            return { status: 28, stdout: '000', stderr: 'curl: (28) Operation timed out' }
          }
          // 第二次尝试：download 必须带 --continue-at；"服务器"按 curl 语义把剩余字节追加进 pending。
          sawResume = args.includes('--continue-at')
          const rest = bytes.subarray(delivered.length)
          if (rest.length)
            writeFileSync(pendingArg, Buffer.concat([readFileSync(pendingArg), rest]))
          return { status: 0, stdout: '200', stderr: '' }
        }
        download('http://127.0.0.1:1/simulated', file, {
          sha256: digest,
          budgetMs: 60_000,
          delay: () => 0,
          spawn
        })
        assert.ok(sawResume, '第二次尝试必须带 --continue-at')
        assert.ok(readFileSync(file).equals(bytes), '最终文件与原始字节一致')
      }
    ),
    { numRuns: 25 }
  )
})

test('属性（隐患 6 / 不变量 17）：一直失败时，磁盘上绝不留下顶着正式名字的半成品', () => {
  fc.assert(
    fc.property(
      fc.webUrl().map((url) => `http://127.0.0.1:9/unreachable`),
      fc.integer({ min: 1, max: 5 }),
      (_url, seed) => {
        const dir = tempDir('erk-prop-dl-fail-')
        const file = join(dir, `payload-${seed}.bin`)
        assert.throws(
          () =>
            download(`http://127.0.0.1:9/unreachable`, file, {
              budgetMs: 3000,
              delay: () => 0,
              spawn: () => ({ status: 7, stdout: '000', stderr: 'curl: (7) Failed to connect' })
            }),
          /下载失败|预算/
        )
        assert.ok(!existsSync(file))
        // 中途删掉 pending：目录里没有别的残留。
        assert.deepEqual(
          readdirSync(dir).filter((name) => name.endsWith('.download')),
          []
        )
      }
    ),
    { numRuns: 10 }
  )
})

test('属性（隐患 14）：流式哈希与一次性哈希一致（sha256 / sha512、hex / base64）', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uint8Array({ minLength: 0, maxLength: 60_000 }),
      fc.constantFrom('sha256', 'sha512'),
      fc.constantFrom('hex', 'base64'),
      async (bytes, algorithm, encoding) => {
        const dir = tempDir('erk-prop-hash-')
        const file = join(dir, 'blob')
        if (bytes.length) writeFileSync(file, bytes)
        else writeFileSync(file, Buffer.alloc(0))
        const streamed = await hashFile(file, algorithm, encoding)
        const oneshot = createHash(algorithm).update(readFileSync(file)).digest(encoding)
        assert.equal(streamed, oneshot)
      }
    ),
    { numRuns: 60 }
  )
})
