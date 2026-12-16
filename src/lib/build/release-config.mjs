import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertSerializableConfig } from '../config/builder-config.mjs'
import { artifactTemplates } from '../plan/plan.mjs'

const requireFromKit = createRequire(import.meta.url)
const KIT_HOOK = realpathSync(requireFromKit.resolve('../../hooks/after-pack.cjs'))
export const KIT_HOOK_SPECIFIER = 'electron-release-kit/after-pack'

// electron-builder 的 target 可以写成字符串，也可以写成 { target, arch } 对象。
const targetNames = (target) =>
  target === undefined
    ? []
    : (Array.isArray(target) ? target : [target]).map((item) =>
        typeof item === 'string' ? item : item?.target
      )

function withTarget(target, required) {
  const list = target === undefined ? [] : Array.isArray(target) ? [...target] : [target]
  const names = targetNames(target)
  for (const name of required) {
    if (!names.includes(name)) list.push(name)
  }
  return list
}

// electron-builder 的平台级 releaseInfo 会整体取代顶层配置：消费方设了它时，更新日志要写进去。
const withNotes = (info, notes) => ({ ...info, releaseNotes: notes })

// 各配置段属于哪个平台：告警只针对这次要打包的平台。
const PLATFORM_OF_SECTION = {
  mac: 'darwin',
  dmg: 'darwin',
  nsis: 'win32',
  linux: 'linux',
  appImage: 'linux'
}

/**
 * 正式发布所需的配置补全：ad-hoc 签名、dmg + zip / nsis / AppImage 目标、安装包命名、更新日志与 afterPack 钩子。
 * macOS 的 zip 目标没有自己的配置段（electron-builder 的 schema 里没有顶层 zip），它的文件名取自 mac.artifactName。
 * platforms 是这次要打包的平台（erk build 按参数解析出的 darwin / win32 / linux）：告警只针对它们，
 * 不给时每一段都提示。发布配置本身不随之变化，各平台一律按约定补全。
 */
export function applyReleaseDefaults(config, plan, notes, { platforms } = {}) {
  const mac = { ...(config.mac || {}) }
  const win = { ...(config.win || {}) }
  const nsis = { ...(config.nsis || {}) }
  const dmg = { ...(config.dmg || {}) }
  const linux = { ...(config.linux || {}) }
  const appImage = { ...(config.appImage || {}) }
  const releaseInfo = withNotes(config.releaseInfo || {}, notes)
  for (const platform of [mac, win, linux]) {
    if (platform.releaseInfo) platform.releaseInfo = withNotes(platform.releaseInfo, notes)
  }
  const templates = artifactTemplates(plan.baseName)
  // 只提示这次构建用得到的平台。配置里留着别的平台的 Linux 目标或自定义文件名很常见（平时用
  // electron-builder 本地打 Linux 包，只用 erk 发 macOS 与 Windows），打 macOS / Windows 时不为它们告警。
  const built = (platform) => !platforms || platforms.includes(platform)
  // kit 只发布 DMG 本身，不发布它的 blockmap（Sparkle 读 appcast，用不到）：不算 blockmap，
  // 省掉打包里最耗时的一步（Intel runner 上约 70 秒）。DMG 文件本身不受影响。
  dmg.writeUpdateInfo = false
  // 没有证书材料时默认做 ad-hoc 签名；提供了证书则交给 electron-builder 自动发现。
  // 只看 macOS 自己的证书材料：Windows 的证书（WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD）与 macOS 无关，
  // 把它算进来会让只签 Windows 的项目丢掉 macOS 的 ad-hoc 签名。
  const macSigningMaterial = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME'].some(
    (key) => process.env[key]
  )
  if ((mac.identity === undefined || mac.identity === null) && !macSigningMaterial) {
    mac.identity = '-'
  }
  if (mac.identity === '-' && mac.hardenedRuntime === undefined) mac.hardenedRuntime = false
  mac.target = withTarget(mac.target, ['dmg', 'zip'])
  win.target = withTarget(win.target, ['nsis'])
  // Linux 只发 AppImage：它是 electron-updater 在 Linux 上能自动更新的格式，也是唯一跨发行版的单文件。
  // 其它 Linux 目标进不了发布附件，还会一起写进更新清单，所以直接按约定覆盖，不留给后面的汇总去报错。
  const others = targetNames(linux.target).filter((name) => name !== 'AppImage')
  if (others.length && built('linux')) {
    console.warn(
      `[erk] Linux 只发布 AppImage，已忽略 electron-builder 配置里的其它目标：${others.join('、')}`
    )
  }
  linux.target = ['AppImage']
  // 消费方常用 ${name} 写模板，它与 kit 用具体包名写出的模板展开后完全相同，不算不一致。
  const sameNaming = (template, expected) =>
    template === expected || template.replaceAll('${name}', plan.baseName) === expected
  const sections = { mac, dmg, nsis, linux, appImage }
  for (const [section, expected] of [
    ['mac', templates.mac],
    ['dmg', templates.mac],
    ['nsis', templates.win],
    ['linux', templates.linux],
    // 目标级配置的优先级高于平台级：不覆盖的话，消费方给 appImage 设的名字会盖过约定。
    ['appImage', templates.linux]
  ]) {
    const object = sections[section]
    if (object.artifactName !== undefined && !sameNaming(object.artifactName, expected)) {
      if (built(PLATFORM_OF_SECTION[section])) {
        console.warn(`[erk] artifactName 与 kit 的文件名约定不一致，已按约定覆盖：${expected}`)
      }
    }
    object.artifactName = expected
  }
  return {
    config: {
      ...config,
      mac,
      win,
      nsis,
      dmg,
      linux,
      appImage,
      releaseInfo,
      afterPack: KIT_HOOK_SPECIFIER
    },
    chain: config.afterPack
  }
}

const overrideExpression = (base, release, output) =>
  [
    '{',
    `  ...${base},`,
    ...['mac', 'win', 'nsis', 'dmg', 'linux', 'appImage', 'releaseInfo'].map(
      (key) => `  ${key}: ${JSON.stringify(release[key])},`
    ),
    // 对象字面量允许尾逗号：output 行插在这一行后面，这一行的逗号不能省。
    `  afterPack: ${JSON.stringify(KIT_HOOK_SPECIFIER)},`,
    ...(output
      ? [
          `  directories: { ...(consumerConfig.directories || {}), output: ${JSON.stringify(output)} }`
        ]
      : []),
    '}'
  ].join('\n')

// 生成文件里的 settle 规则与读取侧（config/builder-config.mjs 的 settle）完全一致：
// 函数就调用并 await（传 projectDir），结果仍是函数就再调用一次，最后 Promise.resolve。
const settleFunction = [
  'async function settle(value, projectDir) {',
  "  let config = typeof value === 'function' ? await value({ projectDir }) : value",
  "  if (typeof config === 'function') config = await config({ projectDir })",
  '  return await Promise.resolve(config)',
  '}'
].join('\n')

// 消费方的 JS 配置通过 require / import 引入，保留其中的函数；
// 其它格式（YAML、JSON、JSON5、TOML、TypeScript、package.json#build）内嵌委托加载器
// 合并后的有效配置字面量——含 extends 合并结果。release 是补全后的 electron-builder 配置对象本身。
export function writeGeneratedConfig({ dir, loaded, release, output }) {
  // 字面量内嵌保不住函数值（比如 extends 的 JS 父配置里的钩子）：先明确报错。
  assertSerializableConfig(loaded.config, loaded)
  const esm = loaded.format === 'js' && loaded.file.endsWith('.mjs')
  const file = join(dir, `electron-builder.release.config.${esm ? 'mjs' : 'cjs'}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (loaded.factory) {
    // 消费方的 JS 配置导出的是工厂函数：直接展开它得到的是空对象，appId、files 等会全部丢失。
    // 生成的配置文件因此导出一个函数——electron-builder 读到函数会以 request 调用并 await 结果
    // （app-builder-lib out/util/config/load.js 的 readConfig），函数体里先按读取侧同样的规则
    // settle 消费方配置，再展开、叠加 kit 的覆盖键。
    const projectDir = JSON.stringify(loaded.projectDir ?? dirname(loaded.file))
    if (esm) {
      writeFileSync(
        file,
        `import consumerRaw from ${JSON.stringify(pathToFileURL(loaded.file).href)}\n` +
          `${settleFunction}\n` +
          `export default async () => {\n` +
          `  const consumerConfig = await settle(consumerRaw, ${projectDir})\n` +
          `  return ${overrideExpression('consumerConfig', release, output)}\n` +
          `}\n`
      )
    } else {
      writeFileSync(
        file,
        `'use strict'\n${settleFunction}\n` +
          `module.exports = async () => {\n` +
          `  const consumerConfig = await settle(require(${JSON.stringify(loaded.file)}), ${projectDir})\n` +
          `  return ${overrideExpression('consumerConfig', release, output)}\n` +
          `}\n`
      )
    }
    return file
  }
  if (esm) {
    const imported = `consumerConfig`
    writeFileSync(
      file,
      `import ${imported} from ${JSON.stringify(pathToFileURL(loaded.file).href)}\n` +
        `export default ${overrideExpression(imported, release, output)}\n`
    )
  } else {
    // 数据格式（YAML / JSON / JSON5 / TOML / package.json#build）内嵌委托加载器合并后的有效配置。
    // extends 要去掉：父配置的值已经在合并结果里，保留它会让 electron-builder 再合并一遍，
    // files 这类按集合合并的键会被翻倍。
    const base =
      loaded.format === 'js'
        ? `require(${JSON.stringify(loaded.file)})`
        : JSON.stringify({ ...loaded.config, extends: undefined }, null, 2)
    writeFileSync(
      file,
      `'use strict'\nconst consumerConfig = ${base}\nmodule.exports = ${overrideExpression('consumerConfig', release, output)}\n`
    )
  }
  return file
}

// 消费方原有的 afterPack 由 kit 的钩子代为调用，路径通过环境变量传给打包进程。
export function writeChain(dir, loaded, projectDir) {
  const original = loaded.config.afterPack
  if (!original) return null
  const esm = loaded.format === 'js' && loaded.file.endsWith('.mjs')
  const file = join(dir, `after-pack-chain.${esm ? 'mjs' : 'cjs'}`)
  if (typeof original === 'string') {
    const resolved = original.startsWith('.')
      ? resolve(projectDir, original)
      : createRequire(join(projectDir, 'package.json')).resolve(original)
    if (realpathSync(resolved) === KIT_HOOK) return null
    return resolved
  }
  if (loaded.format !== 'js')
    throw new Error(
      'afterPack 为函数时，electron-builder 配置必须是 JS 模块（.js/.cjs/.mjs）：' +
        'TypeScript、JSON5、TOML 等格式经 kit 生成的发布配置无法保留函数，请把钩子写成模块路径字符串'
    )
  writeFileSync(
    file,
    esm
      ? `import consumerConfig from ${JSON.stringify(pathToFileURL(loaded.file).href)}\nexport default consumerConfig.afterPack\n`
      : `'use strict'\nconst consumerConfig = require(${JSON.stringify(loaded.file)})\nmodule.exports.default = consumerConfig.afterPack\n`
  )
  return file
}
