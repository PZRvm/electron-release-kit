#!/usr/bin/env node
// 测试用的假 gh：只实现发布用到的几个调用。远端状态存在 FAKE_GH_STATE 指向的文件里，
// 不访问 GitHub；每次调用的参数追加到同目录的 gh.log。
// 测试把它复制到一个没有 package.json 的临时目录、命名为 gh 并放在 PATH 最前面，由 shebang 启动；
// 在仓库里不直接运行它。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const stateFile = process.env.FAKE_GH_STATE
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const args = process.argv.slice(2)
fs.appendFileSync(path.join(path.dirname(stateFile), 'gh.log'), `${args.join(' ')}\n`)
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state))
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const notFound = () => {
  process.stderr.write('gh: Not Found (HTTP 404)\n')
  process.exit(1)
}

if (args[0] === 'release') {
  // gh release create <tag> … / gh release upload <tag> <file> …
  if (args[1] === 'create') {
    state.releases.push({
      id: state.releases.length + 7,
      draft: true,
      tag_name: args[2],
      html_url: `https://github.com/octo/app/releases/tag/${args[2]}`,
      assets: []
    })
  }
  if (args[1] === 'upload') {
    const draft = state.releases.find((release) => release.draft)
    const bytes = fs.readFileSync(args[3])
    const name = path.basename(args[3])
    const kept = draft.assets.filter((asset) => asset.name !== name)
    kept.push({
      id: state.nextAssetId++,
      name,
      state: 'uploaded',
      size: bytes.length,
      digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`
    })
    draft.assets = kept
  }
  save()
  process.exit(0)
}

const target = args.find((arg) => arg.includes('repos/')) || ''
const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET'
if (method === 'GET') {
  if (target.includes('/git/ref/tags/')) {
    if (!state.tagExists) notFound()
    send({ object: { type: 'commit', sha: state.commit } })
  } else if (target.includes('/releases?')) {
    send(state.releases)
  } else if (target.endsWith('/releases/latest')) {
    if (!state.latest) notFound()
    send(state.latest)
  } else {
    notFound()
  }
} else if (method === 'POST') {
  state.tagExists = true
  save()
  send({ ref: 'refs/tags/created' })
} else if (method === 'PATCH') {
  const draft = state.releases.find((release) => release.draft)
  if (draft) {
    draft.draft = false
    state.latest = draft
  }
  save()
  send(draft)
} else {
  notFound()
}
