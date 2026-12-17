/**
 * Low-level Sparkle SDK, EdDSA signing, and appcast verification helpers for local trial tools.
 * For Electron main-process updates inside your app, import `electron-release-kit/main` instead.
 */
export interface SparkleRepository {
  owner: string
  repo: string
}

export type SparkleArch = 'arm64' | 'x64'

export interface AppcastInput {
  /**
   * Base filename used only to derive default archive/notes filenames (see `archiveName` / `notesName`).
   * Optional when both explicit filenames are supplied (e.g. self-hosted feeds).
   */
  baseName?: string
  productName: string
  version: string
  /**
   * Actual macOS `CFBundleVersion` used by Sparkle to compare builds (`sparkle:version`),
   * while `version` maps to `sparkle:shortVersionString`. Defaults to `version`.
   * Must be dot-separated non-negative integers without leading zeros (e.g. `1.2.3.7`).
   */
  buildVersion?: string
  arch: SparkleArch
  /** Update ZIP byte size. */
  length: number
  /** Base64 EdDSA signature returned by `signArchive()`. */
  signature: string
  /** RFC 1123 publication timestamp. */
  date: string
  /** GitHub repository used to derive default feed/release/asset URLs. */
  repository?: SparkleRepository
  minimumSystemVersion: string
  /**
   * Download base URL for update archives and notes (defaults to GitHub Releases;
   * point to a local HTTP server for trial runs).
   */
  downloadBase?: string
  /** `sparkle:fullReleaseNotesLink` URL (defaults to the GitHub Releases page). */
  releasesUrl?: string
  /** Release notes filename (defaults to `release-notes-v<version>.md`). */
  notesName?: string
  /** Update archive filename (defaults to `<baseName>-<version>-mac-<arch>.zip`). */
  archiveName?: string
  /** EdDSA signature and byte length for `sparkle:releaseNotesLink` when `sparkle.signedFeed` is enabled. */
  notesSignature?: string
  notesLength?: number
  /** Trailing EdDSA signature comment block for the appcast feed when `sparkle.signedFeed` is enabled. */
  feedSignature?: string
}

/** Target descriptor shared by `generateAppcast` and `validateArchive`, sourced from the build manifest. */
export interface AppcastTarget {
  baseName: string
  productName: string
  version: string
  arch: SparkleArch
  repository: SparkleRepository
  minimumSystemVersion: string
  /** App `CFBundleIdentifier` from the build manifest; verified when present. */
  appId?: string
  /** App `CFBundleVersion` from the build manifest; must equal `version` when omitted. */
  buildVersion?: string
  /** Update configuration written into the app's `Info.plist`. */
  sparkle: { feedUrl: string; publicKey: string; policy: Record<string, boolean | number | string> }
}

/** Expected metadata verified by `validateAppcast()` against the rendered feed and archive. */
export type AppcastExpectation = Omit<AppcastInput, 'length' | 'signature' | 'date'> & {
  /** Build timestamp from the manifest; checked verbatim when provided. */
  date?: string
}

/** Download and SHA-256 verify the pinned Sparkle SDK from `sdk/sparkle.json`, returning the unpacked path. */
export function prepareSparkleSdk(options: {
  projectDir: string
  log?: (message: string) => void
}): string

/** Compute GitHub Release feed, download, and release-page URLs (or local HTTP URLs with `downloadBase`). */
export function releaseUrls(
  repository: SparkleRepository,
  options?: { downloadBase?: string }
): {
  feed: (arch: string) => string
  download: (version: string) => string
  releases: string
}

/** Render a single-version Sparkle appcast XML string. */
export function renderAppcast(input: AppcastInput): string

/**
 * Sign an update ZIP using Sparkle's official `sign_update` binary.
 * Reads the private key from `options.privateKey` or `SPARKLE_PRIVATE_KEY`, passed only via stdin.
 */
export function signArchive(
  file: string,
  sdkRoot: string,
  options?: { privateKey?: string }
): string

/** Verify `Info.plist` and main executable inside an update ZIP against `expected`; throws on mismatch. */
export function validateArchive(file: string, expected: AppcastTarget): void

/** Verify appcast XML, archive byte size, and EdDSA signature in `directory`; throws on mismatch. */
export function validateAppcast(
  directory: string,
  expected: AppcastExpectation,
  options?: { key?: string }
): void
