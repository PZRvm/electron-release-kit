export type SparkleEvent =
  | { type: 'found'; version: string; date: number }
  | { type: 'not-found' }
  /** 下载完成；此时尚未验签，验签失败不会进入 will-install。 */
  | { type: 'downloaded'; version: string }
  | { type: 'will-install'; version: string }
  | { type: 'cycle-finished'; message?: string; signature?: boolean }

export type SparkleEventType = SparkleEvent['type']

export interface Sparkle {
  /** 原生桥已就绪时为 true。 */
  readonly available: boolean
  /**
   * 不可用的原因：unsupported-platform（非 macOS）、bridge-missing（未打包的开发模式）、
   * bridge-invalid（桥的接口不完整）或 init-failed（桥加载或 Sparkle 启动失败，详见日志）。
   * 可用时为空字符串。
   */
  readonly reason: string
  /**
   * 启动 Sparkle。必须在 app.whenReady() 之后、主线程上调用；重复调用无副作用。
   * 返回是否可用，不可用时不会抛错。
   */
  init(onEvent?: (event: SparkleEvent) => void): boolean
  /** 弹出标准更新窗口。不可用，或上一个更新会话尚未结束时忽略本次请求并返回 false。 */
  checkForUpdates(): boolean
  /** 更新器已就绪且可以发起新的检查，用于决定「检查更新」菜单是否置灰。 */
  canCheckForUpdates(): boolean
  /**
   * 订阅事件，返回取消订阅的函数。
   * 监听器抛出的异常会被打印（console.error），其余监听器照常执行，不会中断更新流程或应用。
   */
  on<K extends SparkleEventType>(
    type: K,
    listener: (event: Extract<SparkleEvent, { type: K }>) => void
  ): () => void
  /**
   * 解除本实例的事件接收：之后 on 的订阅与 onEvent 都不再收到事件。
   * 不影响已启动的更新器与其他实例；重复调用无副作用。
   */
  dispose(): void
}

export interface SparkleOptions {
  /**
   * 每个更新事件都会调用；也可以之后用 sparkle.on 订阅。与 init 传入的回调互不替代，两个都会收到事件。
   * 监听器抛出的异常会被打印（console.error），其余监听器照常执行，不会中断更新流程或应用。
   */
  onEvent?: (event: SparkleEvent) => void
  /** 应用内桥文件的路径，默认 process.resourcesPath/sparkle/bridge.node。 */
  bridgePath?: () => string
  /** 加载原生模块的方式，默认经 createRequire 加载。 */
  load?: (bridgePath: string) => unknown
  /** 覆盖平台判断，仅用于测试。 */
  platform?: string
  /**
   * 无界面模式（默认 true）：为 false 时所有 Sparkle 询问自动应答“安装”，不发 UI。
   * 供 CI 升级测试与脚本化演练使用；事件照常发出。
   */
  interactive?: boolean
}

/** 创建并立即初始化。必须在 app.whenReady() 之后调用；不可用时不抛错，原因见 sparkle.reason。 */
export function initSparkle(options?: SparkleOptions): Sparkle
/** 只创建不初始化，需要自己控制初始化时机时使用，之后调用 sparkle.init(callback)。 */
export function createSparkle(options?: SparkleOptions): Sparkle
