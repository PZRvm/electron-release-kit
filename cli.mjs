#!/usr/bin/env node
// electron-release-kit 命令行入口。version 等门禁命令只依赖 Node 内置模块，可在 npm ci 之前运行。
import {
  artifactListCommand,
  buildCommand,
  macArtifactsCommand,
  workflowCheckCommand
} from './src/lib/flow-build.mjs'
import {
  checksumsCommand,
  collectCommand,
  publishCommand,
  versionCommand
} from './src/lib/flow-release.mjs'
import { option, parseCommandLine } from './src/lib/cli-args.mjs'
import { getCliMessages, promptLocale, resolveLocale } from './src/lib/i18n.mjs'
import { kitVersion } from './src/lib/sparkle-sdk.mjs'
import {
  headersCommand,
  initCommand,
  keysCheckCommand,
  keysGenerateCommand,
  nativeSmokeCommand
} from './src/lib/tools.mjs'

const PLATFORMS = { mac: 'darwin', win: 'win32', linux: 'linux' }

function requireValue(value, message) {
  if (!value) throw new Error(message)
  return value
}

async function main() {
  const argv = process.argv.slice(2)
  const { command, args } = parseCommandLine(argv)
  const lang = option(argv, '--lang')
  switch (command) {
    case 'init': {
      const print = args.includes('--print')
      const interactive =
        !lang && !process.env.ERK_LANG && !print && process.stdin.isTTY && process.stdout.isTTY
      const initLang = interactive ? await promptLocale() : lang
      return initCommand({
        branch: option(args, '--branch') || 'main',
        buildCommand: option(args, '--build-command') || 'npm run build',
        workingDirectory: option(args, '--working-directory') || '.',
        headBranch: option(args, '--head-branch') || '',
        print,
        lang: initLang
      })
    }
    case 'version':
      return versionCommand({ dryRun: args.includes('--dry-run') })
    case 'build':
      return buildCommand(args)
    case 'mac-artifacts':
      return macArtifactsCommand(requireValue(args[0], '用法：erk mac-artifacts <arm64|x64>'))
    case 'artifact-list': {
      const platform = PLATFORMS[args[0]]
      if (!platform || !args[1]) throw new Error('用法：erk artifact-list <mac|win|linux> <arch>')
      return artifactListCommand(platform, args[1])
    }
    case 'workflow-check':
      return workflowCheckCommand()
    case 'collect':
      return collectCommand(
        requireValue(args[0], '用法：erk collect <产物目录> <输出目录>'),
        requireValue(args[1], '用法：erk collect <产物目录> <输出目录>')
      )
    case 'checksums':
      return checksumsCommand(
        requireValue(args[0], '用法：erk checksums <附件目录> [产物目录]'),
        args[1]
      )
    case 'publish':
      return publishCommand(
        requireValue(args[0], '用法：erk publish <附件目录> [产物目录]'),
        args[1]
      )
    case 'keys':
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
    case 'headers':
      return headersCommand(requireValue(args[0], '用法：erk headers <Electron 版本>'))
    case 'native-smoke':
      return nativeSmokeCommand({
        arch: option(args, '--arch') || process.arch,
        electron: requireValue(
          option(args, '--electron'),
          '请用 --electron 指定 Electron 可执行文件'
        ),
        bridge: option(args, '--bridge')
      })
    // 不带命令，或显式求帮助：打印用法，正常退出。
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(getCliMessages(resolveLocale(lang)).help(kitVersion))
      return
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
