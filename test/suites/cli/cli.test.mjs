// 命令行入口的退出码与参数解析：拼错命令不能返回成功，否则脚本会把失败当成已完成。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { option, parseCommandLine, VALUE_OPTIONS } from '../../../src/lib/cli/cli-args.mjs'
import { getCliMessages } from '../../../src/lib/cli/i18n.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'
import { tempDir } from '../../helpers.mjs'

function erk(...args) {
  const result = spawnSync(process.execPath, [join(kitRoot, 'cli.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ERK_LANG: 'en' }
  })
  return { code: result.status, output: `${result.stdout}${result.stderr}` }
}

// erk build 的 --help 照旧透传给 electron-builder（裁决 6）；其余子命令带 --help / -h 时只打印帮助。
test('子命令带 --help 或 -h 时打印顶层帮助，不执行命令也不产生文件', () => {
  assert.equal(
    erk('--help', 'init').output.includes('Usage: erk <command>'),
    true,
    ' erk --help init'
  )
  for (const args of [
    ['init', '--help'],
    ['init', '-h'],
    ['--help', 'init']
  ]) {
    const dir = tempDir('erk-help-')
    const result = spawnSync(process.execPath, [join(kitRoot, 'cli.mjs'), ...args], {
      encoding: 'utf8',
      cwd: dir,
      env: { ...process.env, ERK_LANG: 'en' }
    })
    const output = `${result.stdout}${result.stderr}`
    assert.equal(result.status, 0, `${args.join(' ')}: ${output}`)
    assert.match(output, /Usage: erk <command>/, args.join(' '))
    assert.deepEqual(readdirSync(dir), [], `${args.join(' ')} 不应在空目录里产生文件`)
  }
  // erk build 的 --help 保持现状：透传给 electron-builder（electron-builder 未安装时会报模块缺失，
  // 而不是打印 erk 的帮助）。
  const build = erk('build', '--help')
  assert.ok(!/Usage: erk <command>/.test(build.output), build.output)
})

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

// 02-B2 / 06-B4：-c 是带值选项，它的值不能被当成位置参数（否则配置文件名会被当成 arch 点名）。
test('-c 的值不被当成位置参数', () => {
  assert.ok(VALUE_OPTIONS.includes('-c'), 'VALUE_OPTIONS 应包含 -c')
  // 配置文件名此前被当成 arch：报错点名 "unrecognized "electron-builder.json""。
  const mac = erk('mac-artifacts', '-c', 'electron-builder.json')
  assert.equal(mac.code, 1)
  assert.match(mac.output, /Usage: erk mac-artifacts/)
  assert.doesNotMatch(mac.output, /unrecognized "electron-builder\.json"/)
  // 位置参数仍按顺序解析：arch 在前、-c 在后时照常通过 arch 校验（这里 arch 非法，看报错点名的是 arch）。
  const badArch = erk('mac-artifacts', 'x86', '-c', 'electron-builder.json')
  assert.match(badArch.output, /unrecognized "x86"/)
})

// 02-B3：keys 的子动词按第一个位置参数判断，全局选项写在动词前不再挤掉它。
test('keys 的子动词用位置参数判断：--lang 写在 generate 前面也能执行', () => {
  assert.deepEqual(parseCommandLine(['--lang=en', 'keys', 'generate', '--stdout']).command, 'keys')
  const generated = erk('--lang', 'en', 'keys', 'generate', '--stdout')
  assert.equal(generated.code, 0, generated.output)
  assert.match(generated.output, /Public key/i)
  // 子动词缺省时照旧报用法错误。
  const missing = erk('--lang', 'en', 'keys')
  assert.match(missing.output, /Usage: erk keys/)
})
