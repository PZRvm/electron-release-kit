// 命令行的参数解析：只使用 Node 内置模块，任何阶段都能安全加载。

/** 读取 --name value 或 --name=value 形式的选项值。 */
export function option(args, name) {
  const index = args.indexOf(name)
  const value = args[index + 1]
  // 选项的值不会是另一个选项：漏写值时按缺失处理，不去读下一个参数。
  if (index !== -1 && value !== undefined && !/^-{1,2}[A-Za-z]/.test(value)) return value
  const inline = args.find((arg) => arg.startsWith(`${name}=`))
  return inline ? inline.slice(name.length + 1) : undefined
}

// 后面跟一个值的选项；其余选项都是开关。
export const VALUE_OPTIONS = [
  '--lang',
  '--branch',
  '--build-command',
  '--working-directory',
  '--head-branch',
  '--workflow-ref',
  '--out',
  '--arch',
  '--electron',
  '--bridge',
  '--config',
  '-c',
  '--plan',
  '--build-id',
  '--notes',
  '--base',
  '--releases'
]

/** 命令是第一个既不是选项、也不是选项值的参数：全局选项可以写在命令前面。 */
export function parseCommandLine(argv) {
  let index = 0
  while (index < argv.length) {
    if (argv[index].startsWith('-')) {
      index += VALUE_OPTIONS.includes(argv[index]) ? 2 : 1
      continue
    }
    return { command: argv[index], args: [...argv.slice(0, index), ...argv.slice(index + 1)] }
  }
  return { command: undefined, args: argv }
}
