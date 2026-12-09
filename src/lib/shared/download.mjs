import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { sha256 } from './file-hash.mjs'

// 同步等待：下载是同步 API，重试之间的退避不能靠事件循环。
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const DEFAULT_BUDGET_MS = 12 * 60 * 1000
const MAX_ATTEMPTS = 8

/**
 * 把一次失败的 curl 归类：
 *   complete           服务器回 416：本地已有的部分就是完整文件
 *   resume-unsupported 服务器不支持 Range，带续传参数的请求被拒：丢掉已下载部分，从头再来
 *   retry              网络抖动、超时、限流、5xx：保留已下载部分，从断点重试
 *   fatal              其它 4xx、证书问题等：重试也没有用
 */
export function classifyDownloadFailure({ status, httpCode, stderr }) {
  const text = String(stderr || '')
  if (httpCode === '416') return 'complete'
  if (status === 33 || /support byte ranges|Cannot resume/i.test(text)) {
    return 'resume-unsupported'
  }
  if (['408', '429'].includes(httpCode) || /^5\d\d$/.test(httpCode || '')) return 'retry'
  if (/^4\d\d$/.test(httpCode || '')) return 'fatal'
  // curl 的退出码：6 解析主机、7 连接失败、28 超时、35 TLS 握手、52 空响应、56 连接中断。
  // 18 是传输中断（已下载的部分可以保留）；0 是 curl 被信号终止。
  if ([0, 6, 7, 18, 28, 35, 52, 56].includes(status)) return 'retry'
  return 'fatal'
}

/**
 * 下载到 file，校验 SHA-256 后才原子改名。给 sha256 时校验，不给时只下载。
 * 失败不丢进度：保留已下载的部分，下一次从断点继续（HTTP Range）；服务器不支持续传时才从头再来。
 * 按错误类型决定是否重试，重试次数与总时长（budgetMs）都有上限。
 */
export function download(
  url,
  file,
  {
    sha256: expected,
    log = console.log,
    budgetMs = DEFAULT_BUDGET_MS,
    // 重试前的等待；测试里换成不等待。
    delay = (attempt) => Math.min(2000 * 2 ** (attempt - 2), 15000),
    spawn = spawnSync
  } = {}
) {
  mkdirSync(dirname(file), { recursive: true })
  // 临时文件名带随机后缀：共用缓存目录的多个构建各下各的，谁也不会覆盖别人下了一半的内容。
  const pending = `${file}.${randomBytes(6).toString('hex')}.download`
  const started = Date.now()
  let resumable = true
  try {
    for (let attempt = 1; ; attempt++) {
      const remaining = budgetMs - (Date.now() - started)
      if (remaining <= 0) {
        throw new Error(`下载超过总时长预算（${Math.round(budgetMs / 1000)} 秒）：${url}`)
      }
      if (attempt > 1) sleep(delay(attempt))
      const args = [
        '-fLsS',
        '--connect-timeout',
        '20',
        '--speed-limit',
        '1024',
        '--speed-time',
        '30',
        '--max-time',
        String(Math.max(1, Math.ceil(remaining / 1000))),
        '--write-out',
        '%{http_code}',
        '-o',
        pending,
        url
      ]
      const resume = resumable && existsSync(pending) && statSync(pending).size > 0
      if (resume) args.push('--continue-at', '-')
      const result = spawn('curl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      if (result.status === 0) break
      const kind = classifyDownloadFailure({
        status: result.status,
        httpCode: result.stdout?.trim(),
        stderr: result.stderr
      })
      if (kind === 'complete') break
      if (kind === 'resume-unsupported') {
        if (!resumable) throw new Error(`下载失败，且无法续传：${result.stderr}`)
        log(`[sparkle] 服务器不支持断点续传，从头下载：${basename(file)}`)
        resumable = false
        rmSync(pending, { force: true })
        continue
      }
      if (kind === 'fatal' || attempt >= MAX_ATTEMPTS) {
        throw new Error(
          `下载失败（curl 退出码 ${result.status}，HTTP ${result.stdout?.trim() || '-'}）：${result.stderr?.trim() || result.error?.message || url}`
        )
      }
      const done = existsSync(pending) ? statSync(pending).size : 0
      log(
        `[sparkle] 第 ${attempt} 次下载中断（curl 退出码 ${result.status}，HTTP ${result.stdout?.trim() || '-'}），已下载 ${(done / 1048576).toFixed(1)} MB，从断点重试：${basename(file)}`
      )
    }
    if (expected && sha256(pending) !== expected) {
      throw new Error(`SHA-256 不匹配，已删除下载内容：${basename(file)}`)
    }
    renameSync(pending, file)
  } finally {
    rmSync(pending, { force: true })
  }
}
