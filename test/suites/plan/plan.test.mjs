import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  artifactNames,
  artifactTemplates,
  readPackage,
  resolvePlan,
  targetArtifacts
} from '../../../src/lib/plan/plan.mjs'
import { manifestPath, writeManifest } from '../../../src/lib/plan/manifest.mjs'
import { defaultConfig } from '../../../src/lib/config/config.mjs'
import { json, tempDir } from '../../helpers.mjs'

test('artifactNames 与 artifactTemplates 展开后一致', () => {
  const names = artifactNames('demo-app', '1.2.3')
  const expand = (template, values) => template.replace(/\$\{(\w+)\}/g, (_, key) => values[key])
  const templates = artifactTemplates('demo-app')
  assert.equal(
    expand(templates.mac, { version: '1.2.3', arch: 'arm64', ext: 'zip' }),
    names.mac('arm64').zip
  )
  assert.equal(
    expand(templates.mac, { version: '1.2.3', arch: 'x64', ext: 'dmg' }),
    names.mac('x64').dmg
  )
  assert.equal(
    expand(templates.win, { version: '1.2.3', arch: 'x64', ext: 'exe' }),
    names.win('x64').exe
  )
  assert.equal(
    expand(templates.win, { version: '1.2.3', arch: 'arm64', ext: 'exe' }),
    names.win('arm64').exe
  )
  assert.equal(
    expand(templates.linux, { version: '1.2.3', arch: 'arm64', ext: 'AppImage' }),
    names.linux('arm64').appImage
  )
  // electron-builder 在 Linux x64 上把 ${arch} 展开为 x86_64。
  assert.equal(
    expand(templates.linux, { version: '1.2.3', arch: 'x86_64', ext: 'AppImage' }),
    names.linux('x64').appImage
  )
  assert.equal(names.notes, 'release-notes-v1.2.3.md')
})

test('更新清单的文件名：Windows 各架构共用一份，Linux 各架构各有一份', () => {
  const names = artifactNames('demo-app', '1.2.3')
  assert.equal(names.win('x64').latest, 'latest.yml')
  assert.equal(names.win('arm64').latest, 'latest.yml')
  // electron-updater 在 Linux 上按架构读清单，x64 的文件名不带架构。
  assert.equal(names.linux('x64').latest, 'latest-linux.yml')
  assert.equal(names.linux('arm64').latest, 'latest-linux-arm64.yml')
})

test('targetArtifacts 按目标给出对应平台的文件名', () => {
  const names = artifactNames('demo-app', '1.2.3')
  assert.equal(
    targetArtifacts(names, { platform: 'win32', arch: 'arm64' }).exe,
    names.win('arm64').exe
  )
  assert.equal(
    targetArtifacts(names, { platform: 'linux', arch: 'x64' }).appImage,
    names.linux('x64').appImage
  )
  assert.equal(
    targetArtifacts(names, { platform: 'darwin', arch: 'x64' }).zip,
    names.mac('x64').zip
  )
})

test('resolvePlan 汇总发布计划并拒绝不能用作文件名的包名', () => {
  const projectDir = tempDir()
  const plan = resolvePlan({
    builderConfig: {
      productName: 'Demo App',
      publish: { provider: 'github', owner: 'octo', repo: 'app' },
      directories: { output: 'out' }
    },
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env: {}
  })
  assert.equal(plan.productName, 'Demo App')
  assert.equal(plan.outDir, join(projectDir, 'out'))
  assert.equal(plan.repository.repo, 'app')
  assert.equal(plan.headers.source, 'kit')
  assert.equal(plan.deploymentTarget, defaultConfig().sparkle.deploymentTarget)
  assert.throws(
    () =>
      resolvePlan({
        builderConfig: {},
        pkg: { name: '@scope/app', version: '1.0.0' },
        kitConfig: defaultConfig(),
        projectDir,
        env: {}
      }),
    /baseName/
  )
})

test('某个平台的 publish 指向别的仓库时拒绝：那个平台的安装包会去别处查更新', () => {
  const projectDir = tempDir()
  const env = { GITHUB_REPOSITORY: 'octo/app' }
  const builderConfig = {
    publish: { provider: 'github', owner: 'octo', repo: 'app' },
    // electron-builder 的平台级 publish 会整体取代顶层配置。
    win: { publish: { provider: 'github', owner: 'someone', repo: 'else' } }
  }
  assert.throws(
    () =>
      resolvePlan({
        builderConfig,
        pkg: { name: 'demo-app', version: '1.2.3' },
        kitConfig: defaultConfig(),
        projectDir,
        env
      }),
    /win\.publish 指向 someone\/else，与这次发布的 octo\/app 不一致/
  )
  // 与发布目标是同一个仓库时没有问题。
  const same = resolvePlan({
    builderConfig: {
      ...builderConfig,
      win: { publish: { provider: 'github', owner: 'octo', repo: 'app' } }
    },
    pkg: { name: 'demo-app', version: '1.2.3' },
    kitConfig: defaultConfig(),
    projectDir,
    env
  })
  assert.equal(same.repository.repo, 'app')
})

test('readPackage 要求稳定版本号与 name', () => {
  const dir = tempDir()
  assert.throws(
    () => readPackage(dir),
    (error) => error.code === 'ENOENT'
  )
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0-rc.1' })
  assert.throws(() => readPackage(dir), /稳定版本号/)
  json(join(dir, 'package.json'), { version: '1.0.0' })
  assert.throws(() => readPackage(dir), /缺少 name/)
  json(join(dir, 'package.json'), { name: 'app', version: '1.0.0' })
  assert.equal(readPackage(dir).version, '1.0.0')
})

test('writeManifest 原子替换：覆盖旧清单且不留临时文件', () => {
  const dir = tempDir()
  const file = manifestPath(dir, 'darwin', 'arm64')
  writeManifest(dir, 'darwin', 'arm64', { version: '1.0.0' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, '1.0.0')
  // 再写一次是原子替换（临时文件 + rename），不是报错；临时文件用完即走，不会混进产物目录。
  writeManifest(dir, 'darwin', 'arm64', { version: '2.0.0' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, '2.0.0')
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.endsWith('.tmp')),
    []
  )
})
