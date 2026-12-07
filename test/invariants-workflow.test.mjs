// 可复用工作流声明的 CLI 能力（release.yml 的 ERK_WORKFLOW_REQUIRES）与 CLI 认识的能力
// （src/lib/build/flow-build.mjs 的 WORKFLOW_CAPABILITIES）是两处各写一次的登记，必须同步：
// 漏了前一处，新能力没被要求；漏了后一处，项目装着新版 CLI 也会在打包前停下。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { WORKFLOW_CAPABILITIES, WORKFLOW_CAPABILITIES_OK } from '../src/lib/build/flow-build.mjs'
import { kitRoot } from '../src/lib/sparkle/sparkle-sdk.mjs'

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
