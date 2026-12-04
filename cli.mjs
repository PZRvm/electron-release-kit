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
import { kitVersion } from './src/lib/sparkle-sdk.mjs'
import {
  headersCommand,
  initCommand,
  keysCheckCommand,
  keysGenerateCommand,
  nativeSmokeCommand
} from './src/lib/tools.mjs'

const HELP = `electron-release-kit ${kitVersion}

用法：erk <命令> [参数]

  init [选项]
      写入调用发布工作流的 .github/workflows/release.yml
      --branch main  --build-command "npm run build"  --working-directory .
      --head-branch dev  --print（只打印不写入）
  version [--dry-run]
      版本门禁，输出 version / publish（不需要 node_modules）
  build [electron-builder 参数]
      用生成的发布配置打包，例如 erk build --mac --arm64
  mac-artifacts <arm64|x64>
      macOS 收尾：验签、冒烟加载原生桥、生成 appcast、校验 DMG
  artifact-list <mac|win> <arch>
      列出需要上传的构建产物
  workflow-check
      校验安装的 kit 与调用它的工作流 major 一致
  collect <产物目录> <输出目录>
      汇总并校验三个构建的更新附件
  checksums <附件目录> [产物目录]
      只生成 SHA256SUMS.txt
  publish <附件目录> [产物目录]
      原子发布 GitHub Release
  keys generate (--stdout | --out <项目外的文件>)
      生成 Sparkle EdDSA 密钥对
  keys check
      校验环境里的 Sparkle 公钥与私钥是否匹配
  headers <Electron 版本>
      下载 headers 并打印 SHA-256，供 sparkle.headers.sha256 录入参考
  native-smoke --arch <arch> --electron <可执行文件> [--bridge <源文件>]
      编译原生桥并用指定 Electron 加载（kit 自测用）；--bridge 指定自定义桥源码
`

const PLATFORMS = { mac: 'darwin', win: 'win32' }

function option(args, name) {
  const index = args.indexOf(name)
  if (index !== -1 && args[index + 1] !== undefined) return args[index + 1]
  const inline = args.find((arg) => arg.startsWith(`${name}=`))
  return inline ? inline.slice(name.length + 1) : undefined
}

function requireValue(value, message) {
  if (!value) throw new Error(message)
  return value
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  switch (command) {
    case 'init':
      return initCommand({
        branch: option(args, '--branch') || 'main',
        buildCommand: option(args, '--build-command') || 'npm run build',
        workingDirectory: option(args, '--working-directory') || '.',
        headBranch: option(args, '--head-branch') || '',
        print: args.includes('--print')
      })
    case 'version':
      return versionCommand({ dryRun: args.includes('--dry-run') })
    case 'build':
      return buildCommand(args)
    case 'mac-artifacts':
      return macArtifactsCommand(requireValue(args[0], '用法：erk mac-artifacts <arm64|x64>'))
    case 'artifact-list': {
      const platform = PLATFORMS[args[0]]
      if (!platform || !args[1]) throw new Error('用法：erk artifact-list <mac|win> <arch>')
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
          stdout: args.includes('--stdout')
        })
      }
      if (args[0] === 'check') return keysCheckCommand()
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
    default:
      process.stdout.write(HELP)
  }
}

try {
  await main()
} catch (error) {
  console.error(`[erk] ${error.message}`)
  if (process.env.ERK_DEBUG) console.error(error.stack)
  process.exitCode = 1
}
