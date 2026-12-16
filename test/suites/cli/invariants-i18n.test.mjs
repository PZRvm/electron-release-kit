// 不变量 24 的缺口回归：三种语言的 CLI 消息键集合必须完全相同，某语言漏译一个键就要被发现。
// MESSAGES 是两层结构：只比顶层会漏掉嵌套键的缺失（运行时表现为 undefined 调用报错），
// 这里深遍历到叶子键再比。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCliMessages, SUPPORTED_LOCALES } from '../../../src/lib/cli/i18n.mjs'

function leafKeys(value, prefix = '') {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return child !== null && typeof child === 'object' ? leafKeys(child, path) : [path]
  })
}

test('三种语言的消息键集合完全相同（深遍历嵌套键）', () => {
  const [reference, ...others] = SUPPORTED_LOCALES.map((locale) => ({
    locale,
    keys: leafKeys(getCliMessages(locale)).sort()
  }))
  // 叶子键远多于顶层键（顶层只有 prepareRelease/keys/usage/build 几组）：
  // 这个断言守着「深遍历真的在下探」，防止守卫悄悄退化成只比顶层。
  assert.ok(reference.keys.length > 20, `叶子键应远多于顶层键，实际只有 ${reference.keys.length}`)
  for (const other of others) {
    assert.deepEqual(
      other.keys,
      reference.keys,
      `${other.locale} 与 ${reference.locale} 的键集合不一致`
    )
  }
})
