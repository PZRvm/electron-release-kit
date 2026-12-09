// 用法：node test/bench/release-notes.mjs [基线检出的 src/lib/update/release-notes.mjs]
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { findReleaseNotesFile } from '../../src/lib/update/release-notes.mjs'

const baselinePath = process.argv[2]
const baseline = baselinePath && (await import(pathToFileURL(resolve(baselinePath))))
const root = mkdtempSync(join(tmpdir(), 'erk-bench-notes-'))
const expected = join(root, 'pkg-desktop', 'notes-v1.0.0.md')
const runs = 11

try {
  mkdirSync(join(root, 'pkg-desktop'))
  writeFileSync(expected, 'notes')
  for (let project = 0; project < 1200; project++) {
    for (const type of ['build', 'assets', 'generated']) {
      const dir = join(root, `service-${project}`, type, 'output', 'nested')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'data.txt'), 'example')
    }
  }
  console.log(`1,201 个顶层目录，每个模板热缓存重复 ${runs} 次`)
  for (const [name, pattern] of [
    ['按包名前缀和深度限定', 'pkg-*/notes-v<version>.md'],
    ['递归搜索所有目录', '**/notes-v<version>.md']
  ]) {
    const variants = [
      ...(baseline ? [{ label: '基线', find: baseline.findReleaseNotesFile, samples: [] }] : []),
      { label: '当前', find: findReleaseNotesFile, samples: [] }
    ]
    for (const { find } of variants) assert.equal(find(pattern, '1.0.0', root), expected)
    for (let i = 0; i < runs; i++) {
      for (const { find, samples } of variants) {
        const start = performance.now()
        const result = find(pattern, '1.0.0', root)
        samples.push(performance.now() - start)
        assert.equal(result, expected)
      }
    }
    for (const { label, samples } of variants) {
      samples.sort((a, b) => a - b)
      console.log(`${name} ${label} ${samples[Math.floor(runs / 2)].toFixed(3)} ms`)
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
