// 架构守护：src/lib 按功能分了 8 个目录，目录之间只能往下依赖（见 docs/architecture.md）。
// 有人把依赖绕回去、在 src/lib 根下放散落的文件、或移动文件后留下指向不存在文件的引用时，这里会失败。
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const LIB = join(ROOT, 'src', 'lib')

// 每个目录可以依赖哪些目录，没列出来的都不允许。
const ALLOWED = {
  cli: ['macos', 'shared'],
  config: ['macos', 'shared'],
  plan: ['config', 'macos', 'shared'],
  update: ['plan', 'config', 'macos', 'shared'],
  build: ['update', 'plan', 'config', 'macos', 'shared'],
  release: ['update', 'plan', 'config', 'macos', 'shared'],
  macos: ['shared'],
  shared: []
}

// import、export … from、import()、require() 里引号包着的相对路径。
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g
// 引号包着的相对路径，不管用在哪里。
const PATH_STRING = /['"](\.{1,2}\/[^'"\n]+\.(?:mjs|cjs|json))['"]/g

/** directory 下扩展名在 extensions 里的所有文件。 */
function walk(directory, extensions) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) return walk(file, extensions)
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [file] : []
  })
}

const matches = (file, pattern) =>
  [...readFileSync(file, 'utf8').matchAll(pattern)].map((match) => match[1])

/** 相对路径解析之后是否落在 src/lib 里。 */
function insideLib(target) {
  const path = relative(LIB, target)
  return path !== '' && !path.startsWith('..') && !isAbsolute(path)
}

/** entries（每项是 { file, specifiers }）里违反依赖方向的引用，每条是 { file, dir, specifier }。 */
function directionViolations(entries) {
  const violations = []
  for (const { file, specifiers } of entries) {
    const own = relative(LIB, dirname(file)).split(sep)[0]
    for (const specifier of specifiers) {
      const target = resolve(dirname(file), specifier)
      if (!insideLib(target)) continue
      const dir = relative(LIB, target).split(sep)[0]
      if (dir !== own && !ALLOWED[own]?.includes(dir)) violations.push({ file, dir, specifier })
    }
  }
  return violations
}

test('src/lib 根下只有约定的目录，没有散落的文件', () => {
  const entries = readdirSync(LIB, { withFileTypes: true })
  assert.deepEqual(
    entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name),
    []
  )
  assert.deepEqual(entries.map((entry) => entry.name).sort(), Object.keys(ALLOWED).sort())
})

test('目录之间只按允许的方向依赖', () => {
  const entries = walk(LIB, ['.mjs']).map((file) => ({ file, specifiers: matches(file, IMPORT) }))
  assert.ok(entries.length >= 24, 'src/lib 下的模块数量不对，是不是有文件没被走到')
  assert.deepEqual(directionViolations(entries), [])
})

test('依赖被绕回去时，上面的检查报得出来', () => {
  const inside = (dir, specifier) => ({ file: join(LIB, dir, 'x.mjs'), specifiers: [specifier] })
  assert.deepEqual(
    directionViolations([inside('macos', '../config/config.mjs')]).map(({ dir }) => dir),
    ['config']
  )
  assert.deepEqual(
    directionViolations([inside('plan', '../update/appcast.mjs')]).map(({ dir }) => dir),
    ['update']
  )
  // 同目录、往下依赖、指向 src/lib 之外的，都不算违规。
  assert.deepEqual(
    directionViolations([
      inside('release', './release-commands.mjs'),
      inside('release', '../update/update-assets.mjs'),
      inside('build', '../../../package.json')
    ]),
    []
  )
})

test('仓库里写死的 src/lib 相对路径都指向存在的文件', () => {
  const files = [
    join(ROOT, 'cli.mjs'),
    ...walk(join(ROOT, 'src'), ['.mjs', '.cjs']),
    ...walk(join(ROOT, 'test'), ['.mjs', '.cjs'])
  ]
  const missing = files.flatMap((file) =>
    matches(file, PATH_STRING)
      .map((specifier) => ({
        file: relative(ROOT, file),
        specifier,
        target: resolve(dirname(file), specifier)
      }))
      .filter(({ target }) => insideLib(target) && !existsSync(target))
  )
  assert.deepEqual(missing, [])
})

test('入口里按名字动态取的模块也都还在', () => {
  // after-pack 钩子按 `../lib/<名字>` 取模块，升级测试的夹具按 `../../src/lib/<名字>` 取，静态搜索看不到。
  const names = [
    ...matches(join(ROOT, 'src', 'hooks', 'after-pack.cjs'), /\blib\('([^']+)'\)/g),
    ...matches(
      join(ROOT, 'test', 'fixtures', 'upgrade-electron-updater.mjs'),
      /'((?:[a-z-]+\/)+[a-z-]+\.mjs)'/g
    )
  ]
  assert.ok(names.length >= 7, '没取到动态引用的模块名')
  for (const name of names) assert.ok(existsSync(join(LIB, name)), `${name} 不存在`)
})
