// 在本地准备消费方应用版本和发布说明。正式发布仍由消费方的工作流执行。
import { execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fill, loadKitConfig, resolveBaseName } from '../config/config.mjs'
import { compareVersions } from '../plan/version-compare.mjs'
import { STABLE_VERSION } from '../sparkle/sparkle-sdk.mjs'
import {
  findReleaseNotesFile,
  matchesReleaseNotesPath,
  readReleaseNotes,
  validateReleaseNotesBody
} from '../update/release-notes.mjs'

const LOCK_FILES = ['package-lock.json', 'npm-shrinkwrap.json']
const CANCELLED = Symbol('prepare-release cancelled')
const slashPath = (root, file) => relative(root, file).split(sep).join('/')

function readVersionFile(path, messages) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile()) throw new Error(messages.notRegularFile(path))
  const original = readFileSync(path)
  return { path, original, mode: stat.mode & 0o777 }
}

// npm workspaces 的共享锁文件记录应用相对路径。同一仓库的普通子项目仍用自己的锁文件。
function workspaceLocks(root, messages) {
  for (let parent = dirname(root); parent !== root; parent = dirname(parent)) {
    const workspace = slashPath(parent, root)
    const locks = LOCK_FILES.map((name) => readVersionFile(join(parent, name), messages))
      .filter(Boolean)
      .flatMap((file) => {
        const lock = JSON.parse(file.original)
        const packages = lock.packages
        const linked =
          packages &&
          Object.values(packages).some((entry) => entry?.link && entry.resolved === workspace)
        return linked && packages[workspace] ? [{ ...file, lock, workspace }] : []
      })
    if (locks.length) return locks
    if (parent === dirname(parent)) break
  }
  return []
}

function versionChoices(current) {
  const [major, minor, patch] = current.split('.').map(BigInt)
  return [`${major}.${minor}.${patch + 1n}`, `${major}.${minor + 1n}.0`, `${major + 1n}.0.0`]
}

function notePath(root, template, version, path, messages) {
  const target = resolve(root, path)
  const name = slashPath(root, target)
  if (
    !name ||
    isAbsolute(path) ||
    name === '..' ||
    name.startsWith('../') ||
    /[*?]/.test(name) ||
    !matchesReleaseNotesPath(template, version, name)
  ) {
    throw new Error(messages.notePathInvalid(path, template))
  }
  // glob 不沿符号链接目录查找。逐段检查也避免把说明写到应用目录之外。
  let directory = root
  for (const segment of name.split('/').slice(0, -1)) {
    directory = join(directory, segment)
    const stat = lstatSync(directory, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new Error(messages.notDirectory(directory))
  }
  if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(messages.noteExists(name))
  return target
}

async function planNotes({ root, releaseNotes, version, messages, ask, confirm, say }) {
  const template = releaseNotes.file
  const existing = findReleaseNotesFile(template, version, root)
  if (existing) {
    readReleaseNotes(version, releaseNotes, { root })
    say(messages.notesExisting(slashPath(root, existing)))
    return { existing }
  }

  const generate = await confirm(messages.generateNotes, releaseNotes.strict)
  if (!generate) {
    if (releaseNotes.strict) throw new Error(messages.notesRequired)
    return {}
  }

  const expanded = fill(template, { version })
  let path = expanded
  if (/[*?]/.test(expanded)) {
    const now = new Date()
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const suggested = expanded
      .split('/')
      .map((segment) => (segment === '*' || segment === '**' ? month : segment))
      .join('/')
    const fallback = /[*?]/.test(suggested) ? '' : suggested
    path = (await ask(messages.notesPath(fallback, expanded))) || fallback
  }
  const file = notePath(root, template, version, path, messages)
  say(messages.notesInput)
  const entries = []
  for (;;) {
    const entry = (await ask('> ')).replace(/^[-*]\s+/, '')
    if (entry) entries.push(entry)
    else if (entries.length) break
    else say(messages.notesEmpty)
  }
  const content = [
    '---',
    `description: ${JSON.stringify(entries[0])}`,
    '---',
    '',
    `## ${messages.notesHeading}`,
    '',
    ...entries.map((entry) => `- ${entry}`),
    ''
  ].join('\n')
  validateReleaseNotesBody(content, version, releaseNotes, file)
  return { file, content, path }
}

// 在隔离目录运行 npm：npm 会忽略某些锁文件写入错误，这里先验证输出再落到应用仓库。
function stageVersions(localFiles, sharedLocks, version, messages) {
  const stage = mkdtempSync(join(tmpdir(), 'erk-prepare-release-'))
  try {
    for (const file of localFiles) writeFileSync(join(stage, basename(file.path)), file.original)
    // version 已严格校验为三个十进制字段。用 shell 也支持 Windows PATH 里的 npm.cmd。
    execSync(`npm version ${version} --no-git-tag-version --ignore-scripts --workspaces=false`, {
      cwd: stage,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const staged = localFiles.map((file) => {
      const name = basename(file.path)
      const updated = readFileSync(join(stage, name))
      const data = JSON.parse(updated)
      const rootVersion = data.packages?.['']?.version
      if (
        data.version !== version ||
        (name === 'package-lock.json' && rootVersion !== version) ||
        (name === 'npm-shrinkwrap.json' && data.packages && rootVersion !== version)
      ) {
        throw new Error(messages.versionWriteFailed(file.path))
      }
      return { ...file, updated }
    })
    return staged.concat(
      sharedLocks.map((file) => {
        file.lock.packages[file.workspace].version = version
        const original = file.original.toString()
        const indent = original.match(/\r?\n([ \t]+)"/)?.[1] || 2
        const eol = original.includes('\r\n') ? '\r\n' : '\n'
        const updated = JSON.stringify(file.lock, null, indent).replaceAll('\n', eol)
        return { ...file, updated: original.endsWith('\n') ? updated + eol : updated }
      })
    )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

function replaceVersionFile(file, contents) {
  const pending = join(dirname(file.path), `.erk-version-${randomUUID()}`)
  try {
    writeFileSync(pending, contents, { flag: 'wx', mode: file.mode })
    chmodSync(pending, file.mode)
    renameSync(pending, file.path)
  } finally {
    rmSync(pending, { force: true })
  }
}

function applyPlan({ root, version, releaseNotes, files, notes, lockDirectory, messages }) {
  const lock = join(lockDirectory, '.erk-prepare-release.lock')
  const fd = openSync(lock, 'wx')
  const written = []
  let noteCreated = false
  try {
    for (const file of files) {
      if (!readVersionFile(file.path, messages)?.original.equals(file.original)) {
        throw new Error(messages.changedSincePreview(file.path))
      }
    }
    for (const name of LOCK_FILES) {
      const path = join(root, name)
      if (!files.some((file) => file.path === path) && lstatSync(path, { throwIfNoEntry: false })) {
        throw new Error(messages.changedSincePreview(path))
      }
    }
    const found = findReleaseNotesFile(releaseNotes.file, version, root)
    if (found !== (notes.existing ?? null)) {
      throw new Error(messages.changedSincePreview(releaseNotes.file))
    }
    if (found) readReleaseNotes(version, releaseNotes, { root })
    if (notes.file) notePath(root, releaseNotes.file, version, notes.path, messages)
    for (const file of files) {
      replaceVersionFile(file, file.updated)
      written.push(file)
    }
    if (notes.file) {
      mkdirSync(dirname(notes.file), { recursive: true })
      const note = openSync(notes.file, 'wx')
      noteCreated = true
      try {
        writeFileSync(note, notes.content)
      } finally {
        closeSync(note)
      }
    }
  } catch (error) {
    const failures = []
    if (noteCreated) {
      try {
        rmSync(notes.file)
      } catch (failure) {
        failures.push(failure.message)
      }
    }
    for (const file of written.reverse()) {
      try {
        replaceVersionFile(file, file.original)
      } catch (failure) {
        failures.push(failure.message)
      }
    }
    if (failures.length) throw new Error([error.message, ...failures].join('\n'))
    throw error
  } finally {
    closeSync(fd)
    rmSync(lock)
  }
}

export async function prepareReleaseCommand({
  print = false,
  messages,
  root = process.cwd(),
  input = process.stdin,
  output = process.stdout
}) {
  const manifest = readVersionFile(join(root, 'package.json'), messages)
  if (!manifest) throw new Error(messages.packageMissing)
  const pkg = JSON.parse(manifest.original)
  const current = typeof pkg.version === 'string' ? pkg.version : ''
  const baseVersion = current.split(/[-+]/, 1)[0]
  if (!STABLE_VERSION.test(baseVersion)) throw new Error(messages.currentInvalid(current))
  const { config } = await loadKitConfig(root)
  resolveBaseName(config, pkg)
  const { releaseNotes } = config
  const localFiles = [
    manifest,
    ...LOCK_FILES.map((name) => readVersionFile(join(root, name), messages)).filter(Boolean)
  ]
  const sharedLocks = workspaceLocks(root, messages)

  const terminal = createInterface({ input, output, crlfDelay: Infinity })
  const lines = terminal[Symbol.asyncIterator]()
  const say = (message) => output.write(`${message}\n`)
  const ask = async (message) => {
    terminal.setPrompt(message)
    terminal.prompt()
    const { value, done } = await lines.next()
    if (done) throw CANCELLED
    return value.trim()
  }
  const confirm = async (message, defaultYes = false) => {
    for (;;) {
      const answer = (await ask(`${message} ${defaultYes ? '[Y/n]' : '[y/N]'} `)).toLowerCase()
      if (!answer) return defaultYes
      if (answer === 'y' || answer === 'yes') return true
      if (answer === 'n' || answer === 'no') return false
      say(messages.invalidConfirmation)
    }
  }

  try {
    say(messages.currentVersion(current))
    const choices = current === baseVersion ? versionChoices(current) : []
    if (choices.length) say(messages.versionChoices(...choices))
    let version
    for (;;) {
      const selection = await ask(
        choices.length ? messages.versionSelect : messages.versionExplicit
      )
      const index = ['patch', 'minor', 'major'].indexOf(selection)
      const numbered = /^[1-3]$/.test(selection) ? Number(selection) - 1 : index
      version = choices[numbered] || selection
      if (
        STABLE_VERSION.test(version) &&
        (compareVersions(version, baseVersion) > 0 ||
          (version === baseVersion && current.startsWith(`${baseVersion}-`)))
      )
        break
      say(messages.versionInvalid(current))
    }
    const notes = await planNotes({ root, releaseNotes, version, messages, ask, confirm, say })
    const files = localFiles.concat(sharedLocks).map((file) => slashPath(root, file.path))
    if (notes.file) files.push(slashPath(root, notes.file))
    say(messages.preview(current, version, files.join(', ')))
    if (notes.content) say(notes.content)
    if (!notes.file && !notes.existing) say(messages.notesFallback)
    if (print) return
    if (!(await confirm(messages.apply))) throw CANCELLED

    const staged = stageVersions(localFiles, sharedLocks, version, messages)
    applyPlan({
      root,
      version,
      releaseNotes,
      files: staged,
      notes,
      lockDirectory: sharedLocks.length ? dirname(sharedLocks[0].path) : root,
      messages
    })
    say(messages.done(version))
  } catch (error) {
    if (error !== CANCELLED) throw error
    say(messages.cancelled)
  } finally {
    terminal.close()
  }
}
