#!/usr/bin/env node
// electron-release-kit 命令行入口。version 等门禁命令只依赖 Node 内置模块，可在 npm ci 之前运行。
import { readFileSync } from 'node:fs'
import { VALUE_OPTIONS, option, parseCommandLine } from './src/lib/cli/cli-args.mjs'
import { getCliMessages, promptLocale, resolveLocale } from './src/lib/cli/i18n.mjs'

const PLATFORMS = { mac: 'darwin', win: 'win32', linux: 'linux' }

function requireValue(value, message) {
  if (!value) throw new Error(message)
  return value
}

// electron-builder 配置文件：--config <文件> 或 -c <文件>。
function configOption(args) {
  return option(args, '--config') ?? option(args, '-c')
}

// 除第一个之外的位置参数：跳过选项以及选项的值。
function restPositional(args) {
  const values = []
  for (let index = 1; index < args.length; index++) {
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
    case 'version': {
      const { versionCommand } = await import('./src/lib/release/version-gate.mjs')
      return versionCommand({ dryRun: args.includes('--dry-run') })
    }
    case 'build': {
      const { buildCommand } = await import('./src/lib/build/flow-build.mjs')
      return buildCommand(args)
    }
    // --config / -c 沿用 erk build 指定的 electron-builder 配置；不写时取 ERK_BUILDER_CONFIG 或默认配置。
    case 'mac-artifacts': {
      const { macArtifactsCommand, buildIdOption } = await import('./src/lib/build/flow-build.mjs')
      return macArtifactsCommand(
        requireValue(args[0], '用法：erk mac-artifacts <arm64|x64> [--config <文件>]'),
        configOption(args),
        buildIdOption(args)
      )
    }
    case 'artifact-list': {
      const platform = PLATFORMS[args[0]]
      if (!platform || !args[1] || args[1].startsWith('-')) {
        throw new Error('用法：erk artifact-list <mac|win|linux> <arch> [--config <文件>]')
      }
      const { artifactListCommand, buildIdOption } = await import('./src/lib/build/flow-build.mjs')
      return artifactListCommand(platform, args[1], configOption(args), buildIdOption(args))
    }
    case 'workflow-check': {
      const { workflowCheckCommand } = await import('./src/lib/build/flow-build.mjs')
      return workflowCheckCommand()
    }
    // --plan <文件>：汇总时写出发布计划；演练时回读核对；发布时只认计划与校验过的附件。
    case 'collect': {
      const { collectCommand } = await import('./src/lib/release/flow-release.mjs')
      return collectCommand(
        requireValue(args[0], '用法：erk collect <产物目录> <输出目录> [--plan <文件>]'),
        requireValue(args[1], '用法：erk collect <产物目录> <输出目录> [--plan <文件>]'),
        { planFile: option(args, '--plan') }
      )
    }
    case 'checksums':
    case 'publish': {
      const { checksumsCommand, publishCommand } =
        await import('./src/lib/release/flow-release.mjs')
      const run = command === 'checksums' ? checksumsCommand : publishCommand
      return run(
        requireValue(args[0], `用法：erk ${command} <附件目录> [产物目录] [--plan <文件>]`),
        restPositional(args)[0],
        { planFile: option(args, '--plan') }
      )
    }
    case 'keys': {
      const { keysCheckCommand, keysGenerateCommand } = await import('./src/lib/cli/tools.mjs')
      if (args[0] === 'generate') {
        return keysGenerateCommand({
          out: option(args, '--out'),
          stdout: args.includes('--stdout'),
          force: args.includes('--force'),
          lang
        })
      }
      if (args[0] === 'check') return keysCheckCommand({ lang })
      throw new Error('用法：erk keys generate | check')
    }
    case 'headers': {
      const { headersCommand } = await import('./src/lib/cli/tools.mjs')
      return headersCommand(requireValue(args[0], '用法：erk headers <Electron 版本>'))
    }
    case 'native-smoke': {
      const { nativeSmokeCommand } = await import('./src/lib/cli/tools.mjs')
      return nativeSmokeCommand({
        arch: option(args, '--arch') || process.arch,
        electron: requireValue(
          option(args, '--electron'),
          '请用 --electron 指定 Electron 可执行文件'
        ),
        bridge: option(args, '--bridge')
      })
    }
    // 不带命令，或显式求帮助：打印用法，正常退出。
    case undefined:
    case 'help':
    case '--help':
    case '-h': {
      const { version } = JSON.parse(
        readFileSync(new URL('./package.json', import.meta.url), 'utf8')
      )
      process.stdout.write(getCliMessages(resolveLocale(lang)).help(version))
      return
    }
    default:
      // 拼错命令不能返回成功，否则脚本会把“什么都没做”当成已完成。
      throw new Error(getCliMessages(resolveLocale(lang)).unknownCommand(command))
  }
}

try {
  await main()
} catch (error) {
  console.error(`[erk] ${error.message}`)
  if (process.env.ERK_DEBUG) console.error(error.stack)
  process.exitCode = 1
}
