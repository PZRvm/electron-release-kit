// 示例的“生产构建”：把 kit 的主进程包装复制进 out/。
// 真实项目直接 import 'electron-release-kit/main'，由打包器处理；这里避免示例在打包时带上整个 kit 仓库。
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

mkdirSync('out', { recursive: true })
copyFileSync(require.resolve('electron-release-kit/main'), 'out/release-kit-main.cjs')
console.log('已生成 out/release-kit-main.cjs')
