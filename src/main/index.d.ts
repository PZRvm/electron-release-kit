export type SparkleEvent =
  | { type: 'found'; version: string; date: number }
  | { type: 'not-found' }
  | { type: 'downloaded'; version: string }
  | { type: 'will-install'; version: string }
  | { type: 'cycle-finished'; message?: string; signature?: boolean }

export type SparkleEventType = SparkleEvent['type']

export interface Sparkle {
  /** 原生桥已就绪时为 true。 */
  readonly available: boolean
  /** 不可用的原因：unsupported-platform（非 macOS）或 bridge-missing（未打包的开发模式）。 */
  readonly reason: string
  /**
   * 启动 Sparkle。必须在 app.whenReady() 之后、主线程上调用；重复调用无副作用。
   * 返回是否可用。
   */
  init(onEvent?: (event: SparkleEvent) => void): boolean
  /** 弹出标准更新窗口。上一个更新会话未结束时忽略本次请求并返回 false。 */
  checkForUpdates(): boolean
  /** 是否可以发起新的检查，用于决定「检查更新」菜单是否置灰。 */
  canCheckForUpdates(): boolean
  /** 订阅事件，返回取消订阅的函数。 */
  on<K extends SparkleEventType>(
    type: K,
    listener: (event: Extract<SparkleEvent, { type: K }>) => void
  ): () => void
}

export interface SparkleOptions {
  /** 应用内桥文件的路径，默认 process.resourcesPath/sparkle/bridge.node。 */
  bridgePath?: () => string
  /** 加载原生模块的方式，默认经 createRequire 加载。 */
  load?: (bridgePath: string) => unknown
  /** 覆盖平台判断，仅用于测试。 */
  platform?: string
}

export function initSparkle(options?: SparkleOptions): Sparkle
export function createSparkle(options?: SparkleOptions): Sparkle
