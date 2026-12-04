// electron-release-kit/sparkle：本地试用工具用的底层接口，通过 package.json 的 exports 对外暴露。
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('sparkle 子路径导出试用工具需要的底层函数', async () => {
  const sparkle = await import('electron-release-kit/sparkle')
  for (const name of [
    'prepareSparkleSdk',
    'releaseUrls',
    'renderAppcast',
    'signArchive',
    'validateAppcast',
    'validateArchive'
  ]) {
    assert.equal(typeof sparkle[name], 'function', name)
  }
  // 只读的渲染函数不依赖环境，可以直接验证输出形态。
  const text = sparkle.renderAppcast({
    baseName: 'demo-app',
    productName: 'Demo App',
    version: '1.2.3',
    arch: 'arm64',
    length: 1000,
    signature: 'A'.repeat(86) + '==',
    date: 'Fri, 04 Dec 2026 00:00:00 GMT',
    repository: { owner: 'octo', repo: 'app' },
    minimumSystemVersion: '13.0'
  })
  assert.match(text, /<sparkle:version>1\.2\.3<\/sparkle:version>/)
  assert.match(
    text,
    /https:\/\/github\.com\/octo\/app\/releases\/download\/v1\.2\.3\/demo-app-1\.2\.3-mac-arm64\.zip/
  )
  assert.equal(
    sparkle.releaseUrls({ owner: 'octo', repo: 'app' }).feed('x64'),
    'https://github.com/octo/app/releases/latest/download/appcast-x64.xml'
  )
})
