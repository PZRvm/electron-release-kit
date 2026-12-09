// 文档与实现同步：工作流的每个输入与机密、release-kit.config 的每个配置项、每个发布目标，
// 都要在三语的配置指南与三份 README 里有说明，避免改了实现漏改文档。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { defaultConfig, TARGETS } from '../../../src/lib/config/config.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const read = (file) => readFileSync(file, 'utf8')
const workflow = yaml.load(read(join('.github', 'workflows', 'release.yml')))
const inputs = Object.keys(workflow.on.workflow_call.inputs)
const secrets = Object.keys(workflow.on.workflow_call.secrets || {})
const DOCS = [
  ['简体', 'docs/configuration.md', 'README.zh-CN.md'],
  ['English', 'docs/en/configuration.md', 'README.md'],
  ['繁體', 'docs/zh-TW/configuration.md', 'README.zh-TW.md']
]

// 配置里的每个叶子键（sparkle.headers 是 "kit" 或对象，按叶子算）。
function leafKeys(object, prefix = '') {
  return Object.entries(object).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      path !== 'sparkle.headers' &&
      path !== 'sparkle.infoPlist'
    ) {
      return leafKeys(value, path)
    }
    return [path]
  })
}

test('工作流的每个输入与机密都在三语配置指南里有说明', () => {
  assert.ok(inputs.length > 10)
  for (const [, configuration] of DOCS) {
    const doc = read(configuration)
    for (const input of [...inputs, ...secrets]) {
      assert.ok(doc.includes(`\`${input}\``), `${configuration} 没有提到 \`${input}\``)
    }
  }
})

test('release-kit.config 的每个配置项都在三语配置指南里有说明', () => {
  const keys = leafKeys(defaultConfig())
  assert.deepEqual(keys.slice(0, 4), [
    'targets',
    'releaseNotes.file',
    'releaseNotes.strict',
    'releaseNotes.maxLength'
  ])
  for (const [, configuration] of DOCS) {
    const doc = read(configuration)
    for (const key of keys) {
      const name = key.split('.').at(-1)
      const mentioned = [`\`${name}\``, `\`${key}\``].some((form) => doc.includes(form))
      assert.ok(mentioned, `${configuration} 没有提到配置项 ${key}`)
    }
  }
})

test('六个发布目标在三语配置指南与三份 README 里都有说明', () => {
  const ids = TARGETS.map((target) => target.id)
  for (const [, ...files] of DOCS) {
    for (const file of files) {
      for (const id of ids) assert.ok(read(file).includes(id), `${file} 没有提到 ${id}`)
    }
  }
})

test('只发 macOS 或只发 Windows 是受支持的组合，三份 README 不再把它写成不支持', () => {
  for (const [, , readme] of DOCS) {
    assert.doesNotMatch(read(readme), /❌ (both are required|两者都是必选项|兩者都是必選項)/)
    assert.doesNotMatch(
      read(readme),
      /(Windows only, or macOS only|只发 Windows，或只发 macOS|只發 Windows，或只發 macOS)[^\n]*❌/
    )
  }
})
