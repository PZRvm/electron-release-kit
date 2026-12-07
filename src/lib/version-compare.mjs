// 版本号比较，只使用 Node 内置模块。
// 发布流程里有三处要比较版本（Latest 是否前进、与上一版比较兼容性、工作流能力声明的最低版本），
// 版本门禁也有一份同样的比较。各段按整数比较：很大的段也不丢精度，门禁能分辨的两个版本，这里同样分得清。

/** 比较点分版本号的前三段，返回 -1、0、1。 */
export function compareVersions(a, b) {
  const left = String(a).split('.')
  const right = String(b).split('.')
  for (let index = 0; index < 3; index++) {
    const difference = BigInt(left[index] || 0) - BigInt(right[index] || 0)
    if (difference !== 0n) return difference > 0n ? 1 : -1
  }
  return 0
}
