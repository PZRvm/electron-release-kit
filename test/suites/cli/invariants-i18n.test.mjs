// 不变量 24 的缺口回归：三种语言的 CLI 消息键集合必须完全相同，某语言漏译一个键就要被发现。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCliMessages, SUPPORTED_LOCALES } from '../../../src/lib/cli/i18n.mjs'

test('三种语言的消息键集合完全相同', () => {
  const [reference, ...others] = SUPPORTED_LOCALES.map((locale) => ({
    locale,
    keys: Object.keys(getCliMessages(locale)).sort()
  }))
  for (const other of others) {
    assert.deepEqual(
      other.keys,
      reference.keys,
      `${other.locale} 与 ${reference.locale} 的键集合不一致`
    )
  }
})
