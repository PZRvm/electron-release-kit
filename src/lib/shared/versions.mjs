// 发布版本格式与版本号比较。

export const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

/** 用 BigInt 比较点分版本号的前三段，避免大整数丢失精度。返回 -1、0、1。 */
export function compareVersions(a, b) {
  const left = String(a).split('.')
  const right = String(b).split('.')
  for (let index = 0; index < 3; index++) {
    const difference = BigInt(left[index] || 0) - BigInt(right[index] || 0)
    if (difference !== 0n) return difference > 0n ? 1 : -1
  }
  return 0
}
