#!/usr/bin/env node
// electron-release-kit 命令行入口。version 等门禁命令只依赖 Node 内置模块，可在 npm ci 之前运行。
import { parseArgs } from 'node:util'
import { VALUE_OPTIONS, option, parseCommandLine } from './src/lib/cli/cli-args.mjs'
import { getCliMessages, promptLocale, resolveLocale } from './src/lib/cli/i18n.mjs'
import { ARCHS } from './src/lib/macos/sparkle-pin.mjs'
import { kitVersion } from './src/lib/shared/kit.mjs'

const PLATFORMS = { mac: 'darwin', win: 'win32', linux: 'linux' }

function requireValue(value, message) {
  if (!value) throw new Error(message)
  return value
}

// 用法/参数错误这类面向用户的文案按当前语言取：--lang > ERK_LANG > 系统区域 > 默认简体中文。
function cliMessages(lang) {
  return getCliMessages(resolveLocale(lang))
}

// electron-builder 配置文件：--config <文件> 或 -c <文件>。
function configOption(args) {
  return option(args, '--config') ?? option(args, '-c')
}

// 位置参数：跳过选项以及选项的值。全局选项可以写在命令前面（或命令后面），都不占位置参数。
function positionals(args) {
  const values = []
  for (let index = 0; index < args.length; index++) {
    if (args[index].startsWith('-')) {
      if (VALUE_OPTIONS.includes(args[index])) index += 1
      continue
    }
    values.push(args[index])
  }
  return values
}

async function main() {
  const argv = process.argv.slice(2)
  const { command, args } = parseCommandLine(argv)
  const lang = option(argv, '--lang')
  // 子命令带上 --help / -h 时只打印帮助，不执行命令：求帮助不能触发写文件这类副作用。
  // erk build 例外：它的 --help 照旧透传给 electron-builder（裁决 6）。
  if (
    command !== undefined &&
    command !== 'build' &&
    args.some((arg) => /^-{1,2}h(elp)?$/.test(arg))
  ) {
    process.stdout.write(cliMessages(lang).help(kitVersion))
    return
  }
  switch (command) {
    case 'init': {
      const { initCommand } = await import('./src/lib/cli/tools.mjs')
      const print = args.includes('--print')
      const interactive =
        !lang && !process.env.ERK_LANG && !print && process.stdin.isTTY && process.stdout.isTTY
      const initLang = interactive ? await promptLocale() : lang
      return initCommand({
        branch: option(args, '--branch') || 'main',
        buildCommand: option(args, '--build-command') || 'npm run build',
        workingDirectory: option(args, '--working-directory') || '.',
        headBranch: option(args, '--head-branch') || '',
        workflowRef: option(args, '--workflow-ref') || '',
        print,
        lang: initLang
      })
    }
    case 'prepare-release': {
      const { values } = parseArgs({
        args,
        options: {
          help: { type: 'boolean', short: 'h' },
          print: { type: 'boolean' },
          lang: { type: 'string' }
        }
      })
      const messages = cliMessages(values.lang).prepareRelease
      if (values.help) {
        process.stdout.write(`${messages.help}\n`)
        return
      }
      const { prepareReleaseCommand } = await import('./src/lib/release/prepare-release.mjs')
      return prepareReleaseCommand({ print: values.print, messages })
    }
    case 'version': {
      const { versionCommand } = await import('./src/lib/release/version-gate.mjs')
      return versionCommand({ dryRun: args.includes('--dry-run') })
    }
    case 'build': {
      const { buildCommand } = await import('./src/lib/build/build-command.mjs')
      // --config / --build-id 的报错文案跟随当前语言；三语表在 src/lib/cli/i18n.mjs 的 MESSAGES.build。
      return buildCommand(args, { messages: cliMessages(lang).build })
    }
    // --config / -c 沿用 erk build 指定的 electron-builder 配置；不写时取 ERK_BUILDER_CONFIG 或默认配置。
    case 'mac-artifacts': {
      const { macArtifactsCommand } = await import('./src/lib/build/mac-artifacts.mjs')
      const { buildIdOption } = await import('./src/lib/build/build-options.mjs')
      const messages = cliMessages(lang)
      // arch 是第一个位置参数：漏写或不认识时立刻报错，不能把 --build-id（或全局选项）当成 arch 拿去找产物。
      const arch = positionals(args)[0]
      if (!ARCHS.includes(arch)) throw new Error(messages.usage.macArtifacts(arch))
      return macArtifactsCommand(
        arch,
        configOption(args),
        buildIdOption(args, messages.build),
        messages.build
      )
    }
    case 'artifact-list': {
      const { artifactListCommand } = await import('./src/lib/build/artifact-list.mjs')
      const { buildIdOption } = await import('./src/lib/build/build-options.mjs')
      const messages = cliMessages(lang)
      const [platformName, arch] = positionals(args)
      const platform = PLATFORMS[platformName]
      if (!platform || !arch) throw new Error(messages.usage.artifactList())
      return artifactListCommand(
        platform,
        arch,
        configOption(args),
        buildIdOption(args, messages.build),
        messages.build
      )
    }
    // 自托管发布：验证更新包与发布说明后签名并生成 appcast，不依赖 GitHub，也不依赖构建清单。
    case 'appcast': {
      const { appcastCommand } = await import('./src/lib/build/appcast-command.mjs')
      const messages = cliMessages(lang)
      // 更新包是第一个位置参数；--notes 必填，缺了就报用法错误。
      const [zip] = positionals(args)
      const notes = option(args, '--notes')
      if (!zip || !notes) throw new Error(messages.usage.appcast())
      return appcastCommand(zip, {
        notes,
        base: option(args, '--base'),
        releases: option(args, '--releases'),
        out: option(args, '--out')
      })
    }
    case 'workflow-check': {
      const { workflowCheckCommand } = await import('./src/lib/cli/workflow-check.mjs')
      return workflowCheckCommand()
    }
    // --plan <文件>：汇总时写出发布计划；演练时回读核对；发布时只认计划与校验过的附件。
    case 'collect': {
      const { collectCommand } = await import('./src/lib/release/release-commands.mjs')
      const messages = cliMessages(lang)
      const [artifactsDir, outputDir] = positionals(args)
      return collectCommand(
        requireValue(artifactsDir, messages.usage.collect()),
        requireValue(outputDir, messages.usage.collect()),
        { planFile: option(args, '--plan') }
      )
    }
    case 'checksums': {
      const { checksumsCommand } = await import('./src/lib/release/release-commands.mjs')
      const messages = cliMessages(lang)
      const [assetsDir, artifactsDir] = positionals(args)
      return checksumsCommand(requireValue(assetsDir, messages.usage.checksums()), artifactsDir, {
        planFile: option(args, '--plan')
      })
    }
    case 'publish': {
      const { publishCommand } = await import('./src/lib/release/release-commands.mjs')
      const messages = cliMessages(lang)
      const [assetsDir, artifactsDir] = positionals(args)
      return publishCommand(requireValue(assetsDir, messages.usage.publish()), artifactsDir, {
        planFile: option(args, '--plan')
      })
    }
    case 'keys': {
      const { keysCheckCommand, keysGenerateCommand } = await import('./src/lib/cli/tools.mjs')
      // 子动词按第一个位置参数判断：全局选项（--lang 等）写在动词前后都不占位置。
      const subcommand = positionals(args)[0]
      if (subcommand === 'generate') {
        return keysGenerateCommand({
          out: option(args, '--out'),
          stdout: args.includes('--stdout'),
          force: args.includes('--force'),
          lang
        })
      }
      if (subcommand === 'check') return keysCheckCommand({ lang })
      throw new Error(cliMessages(lang).usage.keys())
    }
    case 'headers': {
      const { headersCommand } = await import('./src/lib/cli/tools.mjs')
      return headersCommand(requireValue(args[0], cliMessages(lang).usage.headers()))
    }
    case 'native-smoke': {
      const { nativeSmokeCommand } = await import('./src/lib/cli/tools.mjs')
      return nativeSmokeCommand({
        arch: option(args, '--arch') || process.arch,
        electron: requireValue(
          option(args, '--electron'),
          cliMessages(lang).usage.nativeSmokeElectron()
        ),
        bridge: option(args, '--bridge')
      })
    }
    // 不带命令，或显式求帮助：打印用法，正常退出。
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(cliMessages(lang).help(kitVersion))
      return
    default:
      // 拼错命令不能返回成功，否则脚本会把“什么都没做”当成已完成。
      throw new Error(cliMessages(lang).unknownCommand(command))
  }
}

try {
  await main()
} catch (error) {
  console.error(`[erk] ${error.message}`)
  if (process.env.ERK_DEBUG) console.error(error.stack)
  process.exitCode = 1
}
