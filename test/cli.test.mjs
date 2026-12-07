// 命令行入口的退出码与参数解析：拼错命令不能返回成功，否则脚本会把失败当成已完成。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { option, parseCommandLine } from '../src/lib/cli/cli-args.mjs'
import { kitRoot } from '../src/lib/sparkle/sparkle-sdk.mjs'

function erk(...args) {
  const result = spawnSync(process.execPath, [join(kitRoot, 'cli.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ERK_LANG: 'en' }
  })
  return { code: result.status, output: `${result.stdout}${result.stderr}` }
}

test('拼错子命令时非零退出并指出命令名，不再静默打印帮助', () => {
  for (const command of ['verison', 'pulbish', 'buildx', 'keies', 'artifact-lists']) {
    const { code, output } = erk(command)
    assert.equal(code, 1, command)
    assert.match(output, new RegExp(`Unknown command "${command}"`))
  }
})

test('全局选项可以写在命令前面，选项的值不会被当成命令', () => {
  assert.deepEqual(parseCommandLine(['build', '--mac', '--arm64']), {
    command: 'build',
    args: ['--mac', '--arm64']
  })
  assert.deepEqual(parseCommandLine(['--lang', 'en', 'init', '--print']), {
    command: 'init',
    args: ['--lang', 'en', '--print']
  })
  assert.deepEqual(parseCommandLine(['--lang=en', 'keys', 'generate', '--stdout']), {
    command: 'keys',
    args: ['--lang=en', 'generate', '--stdout']
  })
  assert.deepEqual(parseCommandLine(['collect', 'a b', 'c']), {
    command: 'collect',
    args: ['a b', 'c']
  })
  assert.deepEqual(parseCommandLine(['--lang', 'en']), {
    command: undefined,
    args: ['--lang', 'en']
  })
  assert.deepEqual(parseCommandLine([]), { command: undefined, args: [] })
  // 选项写在命令前面时，拼错的命令同样非零退出。
  const { code, output } = erk('--lang', 'en', 'verison')
  assert.equal(code, 1)
  assert.match(output, /Unknown command "verison"/)
  const init = erk('--lang', 'en', 'init', '--print')
  assert.equal(init.code, 0)
  assert.match(init.output, /branches: \["main"\]/)
})

test('不带参数、help 或 --help 时打印帮助并以 0 退出', () => {
  for (const args of [[], ['--help'], ['-h'], ['help']]) {
    const { code, output } = erk(...args)
    assert.equal(code, 0, args.join(' '))
    assert.match(output, /Usage: erk <command>/)
  }
})

test('选项后面漏写值时按缺失处理，不会被下一个选项顶替', () => {
  // --branch 没有值：按默认的 main 处理，--print 仍然生效，而不是把分支名写成 "--print"。
  const { code, output } = erk('init', '--branch', '--print')
  assert.equal(code, 0)
  assert.match(output, /branches: \["main"\]/)
  const inline = erk('init', '--branch=release', '--print')
  assert.match(inline.output, /branches: \["release"\]/)
})
