// 下载测试用的本地 HTTP 服务器，单独一个进程：下载是同步 API，服务器不能和它跑在同一个事件循环里。
// 用法：node download-server.js <scenario.json> <requests.log>
//   scenario: { content（Base64）, drop, ignoreRange, fail: { "第几次请求": 状态码 } }
// 每个请求的 Range 头追加写进 requests.log（没有则写 -），就绪时把端口写到标准输出。
const { appendFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')

const [scenarioFile, logFile] = process.argv.slice(2)
const {
  content,
  drop = 0,
  ignoreRange = false,
  fail = {}
} = JSON.parse(require('node:fs').readFileSync(scenarioFile, 'utf8'))
const body = Buffer.from(content, 'base64')
const CHUNK = 64 * 1024
let count = 0
writeFileSync(logFile, '')
createServer((request, response) => {
  // 日志记下客户端实际发来的 Range；ignoreRange 只是让服务器装作不支持它。
  const requested = request.headers.range || null
  const range = ignoreRange ? null : requested
  const start = range ? Number(/bytes=(\d+)-/.exec(range)[1]) : 0
  count += 1
  appendFileSync(logFile, `${requested || '-'}\n`)
  if (fail[count]) {
    response.writeHead(fail[count], { 'Content-Length': 0 })
    response.end()
    return
  }
  if (count <= drop) {
    response.writeHead(range ? 206 : 200, {
      'Content-Length': body.length - start,
      ...(range ? { 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` } : {})
    })
    // 发了一段就断线：等这一段真正交给系统之后再断，否则一个字节都发不出去。
    response.write(body.subarray(start, start + CHUNK), () => response.socket.destroy())
    return
  }
  response.writeHead(range ? 206 : 200, {
    'Content-Length': body.length - start,
    ...(range ? { 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}),
    'Accept-Ranges': ignoreRange ? 'none' : 'bytes'
  })
  response.end(body.subarray(start))
}).listen(0, '127.0.0.1', function () {
  process.stdout.write(`${this.address().port}\n`)
})
