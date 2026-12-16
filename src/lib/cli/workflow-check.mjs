import { kitVersion } from '../shared/kit.mjs'
import { compareVersions, STABLE_VERSION } from '../shared/versions.mjs'

// 这份 CLI 认识的工作流能力。可复用工作流声明它用到了哪些（以及各自从哪个版本开始有），
// 项目安装的版本不认识其中任何一项，就说明它比工作流旧。
//   release-plan    erk collect --plan 写出发布计划，erk publish --plan 只认计划与核对过的附件。
//   resume-release  版本门禁区分 Release 的三种状态，没公开时补发，并给出要构建的提交（erk version 的 ref 输出）。
//   plan-only-checksums  演练时像正式发布一样，只核对已有计划及其附件。
export const WORKFLOW_CAPABILITIES = new Set([
  'release-plan',
  'resume-release',
  'plan-only-checksums'
])

// 逐一确认过工作流声明的能力后打印的确认行，工作流以它为准。能力检查本身是后来才加的：更早的 CLI 不认识
// ERK_WORKFLOW_REQUIRES，不报错、也不打印这一行——工作流不能把“没有报错”当成“配套”。
export const WORKFLOW_CAPABILITIES_OK = 'erk-workflow-capabilities: ok'

/**
 * 核对调用方工作流与项目安装的 kit 是否配套。
 *   ERK_WORKFLOW_MAJOR     工作流来自哪个大版本：项目安装的必须与它相同。
 *   ERK_WORKFLOW_REQUIRES  工作流用到的能力，形如 “名字@最低版本”，逗号分隔：
 *                          只比较主版本号挡不住协议上的不兼容（工作流更新了，项目还装着旧版 CLI），
 *                          所以让工作流明说自己需要什么，由 CLI 判断认不认识。
 */
export function workflowCheckCommand() {
  const expected = process.env.ERK_WORKFLOW_MAJOR
  if (!expected) return
  const major = kitVersion.split('.')[0]
  if (major !== expected) {
    throw new Error(
      `工作流来自 electron-release-kit v${expected}.x，而项目安装的是 ${kitVersion}：请把依赖升到 ${expected}.x，或把工作流引用改为 @v${major}`
    )
  }
  const required = (process.env.ERK_WORKFLOW_REQUIRES || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const unknown = required.filter((item) => !WORKFLOW_CAPABILITIES.has(item.split('@')[0]))
  if (unknown.length) {
    // 版本段只接受 X.Y.Z：v1.2.0 这类写法不参与比较（compareVersions 只认数字），
    // 与「不带版本」一样按未声明处理，走同一条友好报错，不让裸 SyntaxError 冒出来。
    const atLeast = unknown
      .map((item) => item.split('@')[1])
      .filter((version) => version && STABLE_VERSION.test(version))
      .sort(compareVersions)
      .at(-1)
    const names = unknown.map((item) => item.split('@')[0]).join('、')
    throw new Error(
      atLeast
        ? `调用它的发布工作流需要 electron-release-kit ${atLeast} 起才有的能力（${names}），而项目安装的是 ${kitVersion}：请把依赖升到 ${atLeast} 或更高版本`
        : `调用它的发布工作流需要的能力（${names}）未声明最低版本，而项目安装的是 ${kitVersion}：请升级到最新版 electron-release-kit`
    )
  }
  console.log(`[erk] 工作流 v${expected} 与 electron-release-kit ${kitVersion} 匹配`)
  if (required.length) console.log(WORKFLOW_CAPABILITIES_OK)
}
