import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const formattingFiles = new Set(['.prettierrc', '.prettierignore'])

function isDocumentation(file) {
  // 发布说明会进入更新附件，工作流及测试 fixture 下的 Markdown 也可能是构建输入。
  if (/^(?:\.github|examples|test|src|native|sdk|changelogs)\//.test(file)) return false
  return (
    file.startsWith('docs/') ||
    (!file.includes('/') && file.endsWith('.md')) ||
    file === 'LICENSE' ||
    formattingFiles.has(file)
  )
}

export function needsHeavyTests(files, complete) {
  return (
    !complete ||
    !files?.length ||
    files.some(
      ({ filename, previous_filename: previous, status }) =>
        !filename ||
        (status === 'renamed' && !previous) ||
        !isDocumentation(filename) ||
        (previous && !isDocumentation(previous))
    )
  )
}

function api(path, paginate = false) {
  const options = paginate ? ['--paginate', '--slurp'] : []
  return JSON.parse(execFileSync('gh', ['api', ...options, path], { maxBuffer: 32 * 1024 * 1024 }))
}

function changedFiles(event, repo, name) {
  if (name === 'pull_request') {
    const pr = event.pull_request
    const current = api(`repos/${repo}/pulls/${pr.number}`)
    if (current.head.sha !== pr.head.sha || current.base.sha !== pr.base.sha) return {}
    const files = api(`repos/${repo}/pulls/${pr.number}/files?per_page=100`, true).flat()
    const after = api(`repos/${repo}/pulls/${pr.number}`)
    return {
      files,
      complete:
        files.length === current.changed_files &&
        after.head.sha === current.head.sha &&
        after.base.sha === current.base.sha
    }
  }

  if (name === 'push' && /^[a-f0-9]{40}$/.test(event.before) && !/^0+$/.test(event.before)) {
    const comparison = api(`repos/${repo}/compare/${event.before}...${event.after}`)
    return {
      files: comparison.files,
      complete: comparison.status === 'ahead' && comparison.files?.length < 300
    }
  }

  return {}
}

function main() {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_OUTPUT } = process.env
  let heavy = true
  try {
    const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'))
    const { files, complete } = changedFiles(event, GITHUB_REPOSITORY, GITHUB_EVENT_NAME)
    heavy = needsHeavyTests(files, complete)
  } catch {
    console.log('::warning::无法确认变更文件，继续运行全量自测')
  }
  appendFileSync(GITHUB_OUTPUT, `heavy=${heavy}\n`)
  console.log(heavy ? '运行全量自测' : '仅文档或格式配置变更，保留轻量检查')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
