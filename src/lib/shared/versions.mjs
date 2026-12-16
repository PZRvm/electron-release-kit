// 发布版本格式与版本号比较。

export const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

// 传进比较器的也可能是不受控来源（上一版 appcast 抓出的最低系统版本、Info.plist 里的
// LSMinimumSystemVersion）。这些值只按「一到三段以点分隔的数字」要求；不是这个形状时
// 报带原值的业务错误，不再把 BigInt 的 SyntaxError 裸露给用户。分量允许前导零：比较按数值。
const COMPARABLE_VERSION = /^\d+(\.\d+){0,2}$/

function comparableVersion(value) {
  const text = String(value)
  if (!COMPARABLE_VERSION.test(text)) {
    throw new Error(
      `不能比较版本号 "${text}"：应为以点分隔的数字版本号（一到三段，例如 10.13 或 1.2.3）`
    )
  }
  return text
}

/** 用 BigInt 比较点分版本号的前三段，避免大整数丢失精度。返回 -1、0、1。 */
export function compareVersions(a, b) {
  const left = comparableVersion(a).split('.')
  const right = comparableVersion(b).split('.')
  for (let index = 0; index < 3; index++) {
    const difference = BigInt(left[index] || 0) - BigInt(right[index] || 0)
    if (difference !== 0n) return difference > 0n ? 1 : -1
  }
  return 0
}
