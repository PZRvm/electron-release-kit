import { appendFileSync, existsSync, realpathSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { manifestPath } from '../plan/manifest.mjs'
import { installerOf, loadBuiltPlan, loadPlan, targetArtifacts } from '../plan/plan.mjs'
import { assertUpdateSource } from '../update/update-source.mjs'
import { DEFAULT_BUILD_MESSAGES, withBuildId } from './build-options.mjs'

/** 列出需要上传的构建产物，每行一个相对 GitHub 工作区根目录的路径。 */
export async function artifactListCommand(
  platform,
  arch,
  configPath,
  buildId,
  messages = DEFAULT_BUILD_MESSAGES
) {
  const { projectDir, builder, plan } = await loadPlan(configPath)
  // --build-id 与 erk build 用的是同一个：产物在输出目录下的独占子目录里。
  const scoped = withBuildId(plan, buildId, messages)
  // Windows / Linux 的成品里带着实际写进应用的更新源（app-update.yml）：与发布计划比对，不一致就失败。
  if (platform !== 'darwin') {
    assertUpdateSource({
      outDir: scoped.outDir,
      platform,
      arch,
      repository: plan.repository,
      config: builder.config
    })
  }
  const { plan: built } = loadBuiltPlan(scoped, platform, arch)
  const artifacts = targetArtifacts(built.artifacts, { platform, arch })
  const installer = installerOf(artifacts)
  // 发布说明由 afterPack 钩子在每个平台的输出目录里写出，每个目标都要上传。
  const files = [
    ...(platform === 'darwin'
      ? [artifacts.zip, artifacts.dmg, artifacts.appcast]
      : [
          installer,
          artifacts.latest,
          ...(existsSync(join(built.outDir, artifacts.blockmap)) ? [artifacts.blockmap] : [])
        ]),
    built.artifacts.notes
  ]
  files.push(relative(built.outDir, manifestPath(built.outDir, platform, arch)))
  for (const file of files) {
    if (!statSync(join(built.outDir, file)).isFile()) throw new Error(`缺少构建产物：${file}`)
  }
  // 工作区可能位于符号链接路径下（如 macOS 的 /var），按真实路径求相对路径。
  const root = realpathSync(resolve(process.env.GITHUB_WORKSPACE || projectDir))
  const output = `${files.map((file) => relative(root, join(built.outDir, file))).join('\n')}\n`
  // 工作流里通过 GITHUB_OUTPUT 取值；本地运行时直接打印。
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `files<<ERK_ARTIFACTS\n${output}ERK_ARTIFACTS\n`)
  }
  process.stdout.write(output)
}
