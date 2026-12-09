// 命令行入口的退出码与参数解析：拼错命令不能返回成功，否则脚本会把失败当成已完成。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { option, parseCommandLine } from '../../../src/lib/cli/cli-args.mjs'
import { getCliMessages } from '../../../src/lib/cli/i18n.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'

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

test('用法与参数错误按 ERK_LANG 输出对应语言，且在分发命令前就拦下', () => {
  // mac-artifacts 的 arch 在入口就校验：漏写、写错、或把选项写在第一个位置，都不会把它当成 arch。
  for (const args of [
    ['mac-artifacts'],
    ['mac-artifacts', 'x86'],
    ['mac-artifacts', '--build-id', 'build-1']
  ]) {
    const { code, output } = erk(...args)
    assert.equal(code, 1, args.join(' '))
    assert.match(output, /Usage: erk mac-artifacts/, args.join(' '))
  }
  const withArch = erk('mac-artifacts', 'x86')
  assert.match(withArch.output, /unrecognized "x86"/)
  // 全局选项写在命令前面时不算位置参数：不会把它当成 arch 或目录。
  const leadingLang = erk('--lang', 'en', 'mac-artifacts')
  assert.equal(leadingLang.code, 1)
  assert.match(leadingLang.output, /Usage: erk mac-artifacts/)
  const collect = erk('collect')
  assert.equal(collect.code, 1)
  assert.match(collect.output, /Usage: erk collect/)
  const artifactList = erk('artifact-list', 'mac')
  assert.match(artifactList.output, /Usage: erk artifact-list/)
  const checksums = erk('checksums')
  assert.match(checksums.output, /Usage: erk checksums/)
  const publish = erk('publish')
  assert.match(publish.output, /Usage: erk publish/)
  const keys = erk('keys', 'list')
  assert.match(keys.output, /Usage: erk keys/)
  const headers = erk('headers')
  assert.match(headers.output, /Usage: erk headers/)
  const smoke = erk('native-smoke')
  assert.match(smoke.output, /Specify the Electron executable with --electron/)
})

test('三语的用法与 --config / --build-id 文案键齐全', () => {
  for (const locale of ['zh-CN', 'zh-TW', 'en']) {
    const messages = getCliMessages(locale)
    assert.match(messages.usage.macArtifacts(), /erk mac-artifacts/)
    assert.match(messages.usage.macArtifacts('x86'), /x86/)
    assert.match(messages.usage.artifactList(), /erk artifact-list/)
    assert.match(messages.usage.collect(), /erk collect/)
    assert.match(messages.usage.checksums(), /erk checksums/)
    assert.match(messages.usage.publish(), /erk publish/)
    assert.match(messages.usage.keys(), /erk keys/)
    assert.match(messages.usage.headers(), /erk headers/)
    assert.match(messages.usage.nativeSmokeElectron(), /--electron/)
    assert.match(messages.build.configMissing(), /--config/)
    assert.match(messages.build.buildIdMissing(), /--build-id/)
    assert.match(messages.build.buildIdInvalid('con'), /--build-id/)
  }
})
