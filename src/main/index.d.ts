export type SparkleEvent =
  | { type: 'found'; version: string; date: number }
  | { type: 'not-found' }
  /** Download completed; EdDSA signature is NOT verified yet until `will-install` fires. */
  | { type: 'downloaded'; version: string }
  /** EdDSA verification succeeded and Sparkle is about to replace the app and relaunch. */
  | { type: 'will-install'; version: string }
  | { type: 'cycle-finished'; message?: string; signature?: boolean }

export type SparkleEventType = SparkleEvent['type']

export type SparkleUnavailableReason =
  | ''
  | 'unsupported-platform'
  | 'bridge-missing'
  | 'bridge-invalid'
  | 'init-failed'

export interface Sparkle {
  /** True when the native Sparkle bridge is loaded and initialized. */
  readonly available: boolean
  /**
   * Reason the bridge is unavailable (`''` when `available` is `true`):
   * - `unsupported-platform`: non-macOS (`win32` / `linux`) — use `electron-updater`
   * - `bridge-missing`: unpackaged dev mode (`electron .`)
   * - `bridge-invalid`: native bridge exports are incomplete
   * - `init-failed`: native bridge load or Sparkle startup failed (check logs)
   */
  readonly reason: SparkleUnavailableReason
  /**
   * Start Sparkle on the main thread after `app.whenReady()`. Idempotent on repeated calls.
   * Returns `available` and never throws when unavailable.
   */
  init(onEvent?: (event: SparkleEvent) => void): boolean
  /** Open Sparkle's native macOS update dialog. Returns `false` if unavailable or already active. */
  checkForUpdates(): boolean
  /** Whether the updater is ready for a new check (useful to enable/disable menu items). */
  canCheckForUpdates(): boolean
  /**
   * Subscribe to Sparkle update events; returns an unsubscribe function.
   * Listener exceptions are logged with `console.error` without interrupting updates or the app.
   */
  on<K extends SparkleEventType>(
    type: K,
    listener: (event: Extract<SparkleEvent, { type: K }>) => void
  ): () => void
  /**
   * Detach event listeners on this instance without affecting other instances or running updaters.
   * Safe to call multiple times.
   */
  dispose(): void
}

export interface SparkleOptions {
  /**
   * Called for every update event (works alongside `sparkle.on()`).
   * Listener exceptions are logged with `console.error` without interrupting updates.
   */
  onEvent?: (event: SparkleEvent) => void
  /** Override native bridge path (defaults to `process.resourcesPath/sparkle/bridge.node`). */
  bridgePath?: () => string
  /** Custom loader for the native addon (defaults to `createRequire`). */
  load?: (bridgePath: string) => unknown
  /** Override `process.platform` check (for tests only). */
  platform?: string
  /**
   * Interactive UI mode (default `true`). When `false`, automatically confirms install prompts
   * without showing UI (used for automated upgrade tests while still emitting events).
   */
  interactive?: boolean
}

/**
 * Create and initialize the macOS Sparkle updater after `app.whenReady()`.
 * Never throws on Windows, Linux, or unpackaged local dev mode (`sparkle.available === false`).
 *
 * @example
 * ```js
 * import { app } from 'electron'
 * import { initSparkle } from 'electron-release-kit/main'
 *
 * app.whenReady().then(() => {
 *   const sparkle = initSparkle()
 *   sparkle.on('will-install', () => flushStateSync()) // avoid blocking before-quit
 *   if (sparkle.available) sparkle.checkForUpdates()
 * })
 * ```
 */
export function initSparkle(options?: SparkleOptions): Sparkle

/**
 * Create a Sparkle handle without initializing it yet; call `sparkle.init(onEvent)` later.
 */
export function createSparkle(options?: SparkleOptions): Sparkle
