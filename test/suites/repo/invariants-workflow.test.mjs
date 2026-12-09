// 可复用工作流声明的 CLI 能力（release.yml 的 ERK_WORKFLOW_REQUIRES）与 CLI 认识的能力
// （src/lib/cli/workflow-check.mjs 的 WORKFLOW_CAPABILITIES）是两处各写一次的登记，必须同步：
// 漏了前一处，新能力没被要求；漏了后一处，项目装着新版 CLI 也会在打包前停下。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  WORKFLOW_CAPABILITIES,
  WORKFLOW_CAPABILITIES_OK
} from '../../../src/lib/cli/workflow-check.mjs'
import { kitRoot } from '../../../src/lib/shared/kit.mjs'

const yaml = createRequire(import.meta.url)('js-yaml')

/** 工作流各个步骤里声明的能力，形如“名字@最低版本”。 */
function declaredCapabilities(file) {
  const workflow = yaml.load(readFileSync(file, 'utf8'))
  const declared = []
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps || []) {
      const value = step.env?.ERK_WORKFLOW_REQUIRES
      if (value)
        declared.push(
          ...String(value)
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        )
    }
  }
  return declared
}

test('release.yml 声明的能力 CLI 都认识，CLI 认识的能力 release.yml 都用到了', () => {
  const declared = declaredCapabilities(join(kitRoot, '.github', 'workflows', 'release.yml'))
  assert.ok(declared.length > 0, '工作流没有声明任何能力')
  for (const item of declared) {
    assert.match(item, /^[\w-]+@\d+\.\d+\.\d+$/, item)
    assert.ok(WORKFLOW_CAPABILITIES.has(item.split('@')[0]), `工作流要求 ${item}，CLI 不认识`)
  }
  for (const name of WORKFLOW_CAPABILITIES) {
    assert.ok(
      declared.some((item) => item.split('@')[0] === name),
      `CLI 认识 ${name}，工作流没有声明`
    )
  }
})

test('确认行是一行固定的文本，工作流按它判断 CLI 是否配套', () => {
  assert.equal(WORKFLOW_CAPABILITIES_OK, 'erk-workflow-capabilities: ok')
  assert.equal(WORKFLOW_CAPABILITIES_OK.includes('\n'), false)
})

// 工具下载缓存目录的计算逻辑只有一份实现在 .github/scripts/electron-cache-dirs.mjs：
// selftest-cache 复合动作直接调用它；release.yml 在消费方仓库上引用不到本仓库的 .github/
// （那一步在 npm ci 之前运行，磁盘上只有 node_modules 里已发布的 kit，包里没有 .github/），
// 只能内联一份逐字一致的 ESM 副本。这里的测试守护两处不同步。
const cacheScript = join(kitRoot, '.github', 'scripts', 'electron-cache-dirs.mjs')
const releaseWorkflow = () =>
  yaml.load(readFileSync(join(kitRoot, '.github', 'workflows', 'release.yml'), 'utf8'))
const cacheAction = () =>
  yaml.load(
    readFileSync(join(kitRoot, '.github', 'actions', 'selftest-cache', 'action.yml'), 'utf8')
  )

/** run 步骤里 node <<'NODE' … NODE 的脚本体（保留结尾换行，方便与文件内容直接比较）。 */
function heredocBody(command) {
  // 块标量在终止行之后还带一个结尾换行，先去掉再按行切。
  const lines = String(command).replace(/\n$/, '').split('\n')
  assert.match(lines[0], /<<'NODE'$/, '内联脚本必须用带引号的 NODE heredoc')
  assert.equal(lines.at(-1), 'NODE', 'heredoc 必须独占一行收尾')
  return lines.slice(1, -1).join('\n') + '\n'
}

test('release.yml 内联的缓存目录脚本与共享脚本逐字一致', () => {
  const step = releaseWorkflow().jobs.build.steps.find((item) => item.id === 'download-cache')
  assert.match(
    step.run,
    /--input-type=module/,
    '内联脚本是 ESM，要用 --input-type=module 跑 heredoc'
  )
  assert.equal(heredocBody(step.run), readFileSync(cacheScript, 'utf8'))
})

test('selftest-cache 复合动作调用共享脚本，不内联自己的副本', () => {
  const step = cacheAction().runs.steps.find((item) => item.id === 'download-cache')
  assert.match(step.run, /\.github\/scripts\/electron-cache-dirs\.mjs/)
})

test('共享脚本真的把缓存目录写进 GITHUB_ENV / GITHUB_OUTPUT', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'erk-cache-dirs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const envFile = join(dir, 'env')
  const outputFile = join(dir, 'output')
  const result = spawnSync(process.execPath, [cacheScript], {
    env: { ...process.env, GITHUB_ENV: envFile, GITHUB_OUTPUT: outputFile },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  const output = readFileSync(outputFile, 'utf8')
  assert.match(output, /^electron=.+/m)
  const env = readFileSync(envFile, 'utf8')
  for (const name of [
    'ELECTRON_CACHE',
    'electron_config_cache',
    'ELECTRON_BUILDER_CACHE',
    'ERK_CACHE_DIR'
  ]) {
    assert.match(env, new RegExp(`^${name}=.+`, 'm'))
  }
})

test('release.yml 与 selftest-cache 动作的两组缓存路径一致', () => {
  const pathOf = (steps, marker) => {
    const step = steps.find(
      (item) => item.uses?.startsWith('actions/cache') && String(item.with?.path).includes(marker)
    )
    assert.ok(step, `找不到包含 ${marker} 的缓存步骤`)
    return String(step.with.path)
  }
  const workflowSteps = releaseWorkflow().jobs.build.steps
  const actionSteps = cacheAction().runs.steps
  assert.equal(
    pathOf(workflowSteps, 'erk-electron-builder'),
    pathOf(actionSteps, 'erk-electron-builder')
  )
  assert.equal(pathOf(workflowSteps, 'sparkle-sdk'), pathOf(actionSteps, 'sparkle-sdk'))
})
