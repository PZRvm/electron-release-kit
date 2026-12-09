import { readFileSync } from 'node:fs'

export const sparklePin = JSON.parse(
  readFileSync(new URL('../../../sdk/sparkle.json', import.meta.url), 'utf8')
)

export const ARCHS = ['arm64', 'x64']
