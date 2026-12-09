import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadKitConfig } from '../../../src/lib/config/config.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'
import { readReleaseNotes } from '../../../src/lib/update/release-notes.mjs'
import { commitAll, gitIn, initRepo, json, tempDir, write } from '../../helpers.mjs'

const cli = join(kitRoot, 'cli.mjs')
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

function project({ file, strict = true, lock = true, version = '1.2.3' } = {}) {
  const dir = initRepo(tempDir('erk-prepare-release-test-'))
  const manifest = json(join(dir, 'package.json'), {
    name: 'test-browser',
    version,
    scripts: { version: 'node -e "process.exit(45)"' }
  })
  const lockfile = join(dir, 'package-lock.json')
  if (lock) {
    json(lockfile, {
      name: 'test-browser',
      version,
      lockfileVersion: 3,
      packages: { '': { name: 'test-browser', version } }
    })
  }
  json(join(dir, 'release-kit.config.json'), { releaseNotes: { strict, ...(file && { file }) } })
  const head = commitAll(dir, 'app')
  return { dir, manifest, lockfile, head }
}

const run = (cwd, args, input) =>
  spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8' })

const prepare = (cwd, input, ...args) => run(cwd, ['prepare-release', '--lang=en', ...args], input)

test('生成符合月度路径的同版说明，更新 npm 锁文件且通过版本门禁', async () => {
  const { dir, manifest, lockfile, head } = project({
    file: 'book/changelogs/*/release-notes-v<version>.md'
  })
  const localChange = 'keep this local change'
  write(join(dir, 'README.md'), localChange)
  const path = 'book/changelogs/2026-12/release-notes-v1.2.4.md'
  const result = prepare(dir, `1\ny\n${path}\nRestore sessions\nFix navigation\n\ny\n`)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Preparing 1\.2\.3 → 1\.2\.4/)
  assert.match(result.stdout, /Prepared app version 1\.2\.4/)
  assert.equal(readJson(manifest).version, '1.2.4')
  assert.equal(readJson(lockfile).version, '1.2.4')
  assert.equal(readJson(lockfile).packages[''].version, '1.2.4')
  const notes = readReleaseNotes('1.2.4', (await loadKitConfig(dir)).config.releaseNotes, {
    root: dir
  })
  assert.equal(notes.file, join(dir, path))
  assert.equal(notes.body, "## What's new\n\n- Restore sessions\n- Fix navigation")
  assert.match(readFileSync(notes.file, 'utf8'), /^---\ndescription: "Restore sessions"\n---/)
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), localChange)
  assert.equal(gitIn(dir, 'diff', '--cached', '--name-only'), '')
  assert.equal(gitIn(dir, 'rev-parse', 'HEAD'), head)
  assert.equal(gitIn(dir, 'tag', '--list'), '')
  const gate = run(dir, ['version', '--dry-run'])
  assert.equal(gate.status, 0, gate.stderr)
})

test('非严格模式可跳过说明，严格模式缺失说明时版本文件保持原样', () => {
  const optional = project({ strict: false })
  const skipped = prepare(optional.dir, 'minor\nn\ny\n')
  assert.equal(skipped.status, 0, skipped.stderr)
  assert.match(skipped.stdout, /default notes/)
  assert.equal(readJson(optional.manifest).version, '1.3.0')
  assert.equal(existsSync(join(optional.dir, 'changelogs')), false)
  const gate = run(optional.dir, ['version', '--dry-run'])
  assert.equal(gate.status, 0, gate.stderr)

  const required = project()
  const declined = prepare(required.dir, 'patch\nn\ny\n')
  assert.equal(declined.status, 1)
  assert.match(declined.stderr, /requires release notes/)
  assert.equal(gitIn(required.dir, 'status', '--porcelain'), '')
})

test('预览、取消和终端 EOF 不修改应用文件', () => {
  const { dir } = project({ file: 'notes-v<version>.md' })
  const answers = 'major\ny\nBreaking change\n\n'
  const preview = prepare(dir, answers, '--print')
  assert.equal(preview.status, 0, preview.stderr)
  assert.match(preview.stdout, /notes-v2\.0\.0\.md/)
  assert.match(preview.stdout, /Breaking change/)
  assert.doesNotMatch(preview.stdout, /Write these files\?/)
  for (const input of [answers, `${answers}n\n`]) {
    const cancelled = prepare(dir, input)
    assert.equal(cancelled.status, 0, cancelled.stderr)
    assert.match(cancelled.stdout, /preparation cancelled/)
  }
  assert.equal(gitIn(dir, 'status', '--porcelain'), '')
})

test('已写好的说明原样复用，显式版本可从预发布升为稳定版', () => {
  const { dir, manifest } = project({ version: '1.2.3-rc.1', lock: false })
  const file = write(join(dir, 'changelogs', 'release-notes-v1.2.3.md'), '# Existing notes\r\n')
  const result = prepare(dir, '1.2.2\n1.2.3\ny\n')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /stable version/)
  assert.match(result.stdout, /Using existing release notes/)
  assert.equal(readFileSync(file, 'utf8'), '# Existing notes\r\n')
  assert.equal(readJson(manifest).version, '1.2.3')
})

test('共享工作区锁文件只更新目标应用版本', () => {
  const root = tempDir('erk-prepare-workspace-')
  const dir = join(root, 'apps', 'browser')
  json(join(root, 'package.json'), {
    name: 'workspace',
    version: '9.0.0',
    workspaces: ['apps/*']
  })
  json(join(dir, 'package.json'), { name: 'browser', version: '1.2.3' })
  json(join(dir, 'release-kit.config.json'), { releaseNotes: { strict: false } })
  const lock = {
    name: 'workspace',
    version: '9.0.0',
    lockfileVersion: 3,
    packages: {
      '': { version: '9.0.0', workspaces: ['apps/*'] },
      'apps/browser': { version: '1.2.3' },
      'apps/other': { version: '5.0.0' },
      'node_modules/browser': { resolved: 'apps/browser', link: true }
    }
  }
  const lockfile = json(join(root, 'package-lock.json'), lock)
  const result = prepare(dir, 'patch\nn\ny\n')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readJson(join(dir, 'package.json')).version, '1.2.4')
  assert.equal(readJson(join(root, 'package.json')).version, '9.0.0')
  lock.packages['apps/browser'].version = '1.2.4'
  assert.deepEqual(readJson(lockfile), lock)
})

test('说明路径冲突或 npm 无法同步锁文件时保留原版本和说明目录', () => {
  const { dir, manifest, lockfile } = project()
  const escaped = prepare(dir, '1\ny\n../release-notes-v1.2.4.md\n')
  assert.equal(escaped.status, 1)
  assert.match(escaped.stderr, /inside the app directory/)
  assert.equal(gitIn(dir, 'status', '--porcelain'), '')

  write(lockfile, 'corrupt lock file')
  const failed = prepare(dir, '1\ny\n\nFixed login\n\ny\n')
  assert.equal(failed.status, 1)
  assert.equal(readJson(manifest).version, '1.2.3')
  assert.equal(readFileSync(lockfile, 'utf8'), 'corrupt lock file')
  assert.equal(existsSync(join(dir, 'changelogs')), false)
})

test('预览后的编辑不会被覆盖', async (t) => {
  const { dir, manifest, lockfile } = project({ strict: false })
  const child = spawn(process.execPath, [cli, 'prepare-release', '--lang=en'], { cwd: dir })
  t.after(() => child.kill())
  const result = once(child, 'close')
  let output = ''
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', (data) => (errors += data))
  child.stdout.setEncoding('utf8').on('data', (data) => {
    output += data
    if (output.includes('Write these files?') && !child.stdin.writableEnded) {
      json(manifest, { ...readJson(manifest), description: 'local edit during preview' })
      child.stdin.end('y\n')
    }
  })
  child.stdin.write('patch\nn\n')
  const [code] = await result
  assert.equal(code, 1)
  assert.match(errors, /changed after the preview/)
  assert.equal(readJson(manifest).description, 'local edit during preview')
  assert.equal(readJson(manifest).version, '1.2.3')
  assert.equal(readJson(lockfile).version, '1.2.3')
})
