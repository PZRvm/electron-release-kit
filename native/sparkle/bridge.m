// 主进程专用 Node-API 桥。更新窗口、下载、验签和替换全部交给官方 Sparkle，
// 这里只负责启动 SPUUpdater 并把几个关键节点告诉 JavaScript。
#import <Cocoa/Cocoa.h>
#import <Sparkle/Sparkle.h>
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

#ifndef ERK_BUILD_HEADERS
#define ERK_BUILD_HEADERS "unknown"
#endif
#ifndef ERK_BUILD_NAPI
#define ERK_BUILD_NAPI 0
#endif
#define ERK_STRINGIFY_(value) #value
#define ERK_STRINGIFY(value) ERK_STRINGIFY_(value)

// ui 选项三档：standard=原生更新窗口（默认）；none=无界面自动应答（interactive:false 语义）；
// custom=无任何原生窗口，询问暂存等 JS 应答，进度经 emit 外发。
typedef NS_ENUM(NSInteger, ERKBridgeUiMode) {
  ERKBridgeUiStandard,
  ERKBridgeUiCustom,
  ERKBridgeUiNone
};

static id<SPUUserDriver> userDriver;
static SPUUpdater *updater;
static id<SPUUpdaterDelegate> updaterDelegate;
static ERKBridgeUiMode uiMode;
// custom 模式的暂存槽：同一时刻 Sparkle 至多有一个待应答块（found / ready-to-install）
// 和一个可取消操作（下载取消块）。Sparkle 的流程是顺序的，槽位串行复用。
static void (^pendingReply)(SPUUserUpdateChoice);
static void (^pendingCancellation)(void);
// custom 模式下载进度累计：Sparkle 的 showDownloadDidReceiveDataOfLength 给的是
// 每个数据块的增量（同 SPUStandardUserDriver 的 _bytesDownloaded += length），这里同样累计。
static uint64_t downloadReceivedBytes;
static uint64_t downloadExpectedBytes;
// custom 模式记住最近发现的版本号，供 ready-to-install 事件带上。
static NSString *pendingFoundVersion;
// 事件回调由这里强引用，环境销毁时释放并置空。
static napi_env eventEnv;
// 强引用：消费方传入的函数即使没有其他地方持有，也要活到环境销毁。
static napi_ref eventCallback;
static BOOL callbackReleased;

// EdDSA 或归档校验失效时为 YES，便于宿主区分签名问题和普通网络错误。
static BOOL signatureError(NSError *error, NSUInteger depth) {
  if (!error || depth > 8) return NO;
  if ([error.domain isEqual:SUSparkleErrorDomain] &&
      (error.code == SUSignatureError || error.code == SUValidationError)) return YES;
  return signatureError(error.userInfo[NSUnderlyingErrorKey], depth + 1);
}

// custom 模式：清空暂存槽。会话结束（错误、未发现、安装收尾）时调用，
// 避免遗留的应答块在会话失效后仍被 acceptUpdate()/cancelUpdate() 触发。
static void clearPendingInteractions(void) {
  pendingReply = nil;
  pendingCancellation = nil;
}

static void emit(NSString *type, NSDictionary *fields) {
  if (callbackReleased || !eventCallback) return;
  napi_handle_scope scope;
  napi_open_handle_scope(eventEnv, &scope);
  napi_value callback, receiver, argument, error;
  bool pending = false;
  if (napi_get_reference_value(eventEnv, eventCallback, &callback) == napi_ok && callback != NULL) {
    NSMutableDictionary *value = [fields mutableCopy];
    value[@"type"] = type;
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:NULL];
    if (data != NULL && napi_create_string_utf8(eventEnv, (const char *)data.bytes, data.length, &argument) == napi_ok) {
      napi_get_undefined(eventEnv, &receiver);
      napi_call_function(eventEnv, receiver, callback, 1, &argument, NULL);
      // 回调抛出的异常不在原生层吞掉：隔离由包装层（src/main/index.cjs 的 dispatch）负责，
      // 绕过包装层直接加载本桥的调用方走 napi_fatal_exception → uncaughtException。
      if (napi_is_exception_pending(eventEnv, &pending) == napi_ok && pending &&
          napi_get_and_clear_last_exception(eventEnv, &error) == napi_ok) {
        napi_fatal_exception(eventEnv, error);
      }
    }
  }
  napi_close_handle_scope(eventEnv, scope);
}

// SPUUpdaterDelegate 的方法都在主线程回调。
@interface UpdaterDelegate : NSObject <SPUUpdaterDelegate>
@end

@implementation UpdaterDelegate
- (void)updater:(SPUUpdater *)current didFindValidUpdate:(SUAppcastItem *)item {
  // custom 模式的 found 由 CustomUserDriver 发（多带 stage 字段），这里跳过避免重复。
  if (uiMode == ERKBridgeUiCustom) return;
  emit(@"found", @{
    @"version" : item.versionString ?: @"",
    @"date" : item.date ? @([item.date timeIntervalSince1970] * 1000) : @0
  });
}
- (void)updaterDidNotFindUpdate:(SPUUpdater *)current error:(NSError *)error { emit(@"not-found", @{}); }
- (void)updater:(SPUUpdater *)current didDownloadUpdate:(SUAppcastItem *)item {
  emit(@"downloaded", @{@"version" : item.versionString ?: @""});
}
- (void)updater:(SPUUpdater *)current willInstallUpdate:(SUAppcastItem *)item {
  emit(@"will-install", @{@"version" : item.versionString ?: @""});
}
- (void)updater:(SPUUpdater *)current didFinishUpdateCycleForUpdateCheck:(SPUUpdateCheck)check error:(NSError *)error {
  // 会话结束：遗留的暂存槽不再可应答。
  clearPendingInteractions();
  if (error) {
    emit(@"cycle-finished", @{
      @"message" : error.localizedDescription ?: @"",
      @"signature" : @(signatureError(error, 0))
    });
  } else {
    emit(@"cycle-finished", @{});
  }
}
@end

static void releaseCallback(void *unused) {
  callbackReleased = YES;
  if (eventCallback) {
    napi_delete_reference(eventEnv, eventCallback);
    eventCallback = NULL;
  }
}

// 未初始化或不在主线程时抛错并返回 NO。
static BOOL ensureUpdater(napi_env env) {
  if (!NSThread.isMainThread) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥只能在主线程调用");
    return NO;
  }
  if (!updater) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥尚未初始化，请先调用 init()");
    return NO;
  }
  return YES;
}

// 无界面驱动：所有询问都自动选择“安装”，供自动化升级演练使用（init 的 interactive: false）。
// 只应答流程，不发任何 UI；事件照常经 UpdaterDelegate 发给 JavaScript。
@interface HeadlessUserDriver : NSObject <SPUUserDriver>
@end
@implementation HeadlessUserDriver
- (void)showUpdatePermissionRequest:(SPUUpdatePermissionRequest *)request
                              reply:(void (^)(SUUpdatePermissionResponse *))reply {
  reply([[SUUpdatePermissionResponse alloc] initWithAutomaticUpdateChecks:YES sendSystemProfile:NO]);
}
- (void)showUserInitiatedUpdateCheckWithCancellation:(void (^)(void))cancellation {}
- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)appcastItem
                                 state:(SPUUserUpdateState *)state
                                 reply:(void (^)(SPUUserUpdateChoice))reply {
  reply(SPUUserUpdateChoiceInstall);
}
- (void)showUpdateReleaseNotesWithDownloadData:(SPUDownloadData *)downloadData {}
- (void)showUpdateReleaseNotesFailedToDownloadWithError:(NSError *)error {}
- (void)showUpdateNotFoundWithError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)showUpdaterError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)showDownloadInitiatedWithCancellation:(void (^)(void))cancellation {}
- (void)showDownloadDidReceiveExpectedContentLength:(uint64_t)expectedContentLength {}
- (void)showDownloadDidReceiveDataOfLength:(uint64_t)length {}
- (void)showDownloadDidStartExtractingUpdate {}
- (void)showExtractionReceivedProgress:(double)progress {}
- (void)showReadyToInstallAndRelaunch:(void (^)(SPUUserUpdateChoice))reply {
  reply(SPUUserUpdateChoiceInstall);
}
- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)applicationTerminated
                           retryTerminatingApplication:(void (^)(void))retryTerminatingApplication {
  // 无界面模式没有 UI 停留：退出被应用延迟时（保存确认之类）立即重试一次退出请求。
  retryTerminatingApplication();
}
- (void)showUpdateInstalledAndRelaunched:(BOOL)relaunched
                          acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)dismissUpdateInstallation {}
@end

// custom 模式驱动：无任何原生窗口，宿主应用完全自绘更新 UI。
// found 与 ready-to-install 的应答块暂存，等 acceptUpdate()/cancelUpdate() 命令再继续；
// 下载与解压进度经 emit 外发为 download-progress / extraction-progress 事件。
@interface CustomUserDriver : NSObject <SPUUserDriver>
@end
@implementation CustomUserDriver
- (void)showUpdatePermissionRequest:(SPUUpdatePermissionRequest *)request
                              reply:(void (^)(SUUpdatePermissionResponse *))reply {
  // 无原生权限弹窗，也不替用户同意 Sparkle 的自动检查：custom 模式下何时检查由宿主决定
  // （调用 checkForUpdates()）。答“允许”会让 Sparkle 在后台定时检查并静默下载更新包，
  // 对自绘更新 UI 的应用是意外行为；确需自动检查的宿主在 Info.plist 里设 SUEnableAutomaticChecks。
  reply([[SUUpdatePermissionResponse alloc] initWithAutomaticUpdateChecks:NO sendSystemProfile:NO]);
}
- (void)showUserInitiatedUpdateCheckWithCancellation:(void (^)(void))cancellation {}
- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)appcastItem
                                 state:(SPUUserUpdateState *)state
                                 reply:(void (^)(SPUUserUpdateChoice))reply {
  // 不自动应答：暂存应答块并通知 JavaScript，等 acceptUpdate()/cancelUpdate()。
  pendingReply = reply;
  pendingFoundVersion = appcastItem.versionString ?: @"";
  // stage 三档（SPUUIBasedUpdateDriver）：not-downloaded=尚未下载，应答“安装”开始下载；
  // downloaded=已在后台下载完，应答“安装”直接解压；installing=上次安装在应用退出前没完成，
  // 应答“安装”会立即继续安装并退出应用，宿主应把它当作“已就绪”等用户确认。
  NSString *stage;
  switch (state.stage) {
    case SPUUserUpdateStageDownloaded: stage = @"downloaded"; break;
    case SPUUserUpdateStageInstalling: stage = @"installing"; break;
    default: stage = @"not-downloaded"; break;
  }
  emit(@"found", @{
    @"version" : pendingFoundVersion,
    @"date" : appcastItem.date ? @([appcastItem.date timeIntervalSince1970] * 1000) : @0,
    @"stage" : stage
  });
}
- (void)showUpdateReleaseNotesWithDownloadData:(SPUDownloadData *)downloadData {}
- (void)showUpdateReleaseNotesFailedToDownloadWithError:(NSError *)error {}
- (void)showUpdateNotFoundWithError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)showUpdaterError:(NSError *)error acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)showDownloadInitiatedWithCancellation:(void (^)(void))cancellation {
  // 下载开始：重置累计字节并记住取消块，cancelUpdate() 在下载中会调它中止下载。
  pendingCancellation = cancellation;
  downloadReceivedBytes = 0;
  downloadExpectedBytes = 0;
}
- (void)showDownloadDidReceiveExpectedContentLength:(uint64_t)expectedContentLength {
  downloadExpectedBytes = expectedContentLength;
  double percent = downloadExpectedBytes > 0
                       ? MIN((double)downloadReceivedBytes / (double)downloadExpectedBytes * 100.0, 100.0)
                       : 0.0;
  emit(@"download-progress", @{
    @"receivedBytes" : @(downloadReceivedBytes),
    @"expectedBytes" : @(downloadExpectedBytes),
    @"percent" : @(percent)
  });
}
- (void)showDownloadDidReceiveDataOfLength:(uint64_t)length {
  downloadReceivedBytes += length;
  double percent = downloadExpectedBytes > 0
                       ? MIN((double)downloadReceivedBytes / (double)downloadExpectedBytes * 100.0, 100.0)
                       : 0.0;
  emit(@"download-progress", @{
    @"receivedBytes" : @(downloadReceivedBytes),
    @"expectedBytes" : @(downloadExpectedBytes),
    @"percent" : @(percent)
  });
}
- (void)showDownloadDidStartExtractingUpdate {
  // 下载已结束：取消块失效，解压进度接棒。
  pendingCancellation = nil;
  emit(@"extraction-progress", @{@"percent" : @(0.0)});
}
- (void)showExtractionReceivedProgress:(double)progress {
  emit(@"extraction-progress", @{@"percent" : @(MIN(progress, 1.0) * 100.0)});
}
- (void)showReadyToInstallAndRelaunch:(void (^)(SPUUserUpdateChoice))reply {
  // 验签与解压完成：暂存应答块，等 JavaScript 的“安装并重启”。
  pendingReply = reply;
  emit(@"ready-to-install", @{@"version" : pendingFoundVersion ?: @""});
}
- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)applicationTerminated
                           retryTerminatingApplication:(void (^)(void))retryTerminatingApplication {
  // 按 SPUUserDriver.h：retryTerminatingApplication 只应在应用取消退出后再调用，
  // 应用没有延迟退出时无需调用。这里不再立即重试（否则会在安装刚开始时连发两次退出请求，
  // 干扰会拦截退出做保存确认的宿主）。应用取消或延迟退出时安装会一直等待，
  // 直到应用自行退出——何时再次退出由宿主自己决定。宿主的 installing 状态已由
  // will-install 事件通知。
}
- (void)showUpdateInstalledAndRelaunched:(BOOL)relaunched
                          acknowledgement:(void (^)(void))acknowledgement {
  acknowledgement();
}
- (void)dismissUpdateInstallation {
  clearPendingInteractions();
}
@end

static napi_value booleanValue(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

// 读取并校验 ui 选项字符串。存在时写入 mode/uiGiven 并返回 YES；值不合法时抛错返回 NO。
static BOOL parseUiOption(napi_env env, napi_value options, ERKBridgeUiMode *mode, BOOL *uiGiven) {
  napi_value key, value;
  if (napi_create_string_utf8(env, "ui", NAPI_AUTO_LENGTH, &key) != napi_ok) return NO;
  if (napi_get_property(env, options, key, &value) != napi_ok) return NO;
  if (value == NULL) return YES;
  napi_valuetype valueType;
  if (napi_typeof(env, value, &valueType) != napi_ok) return NO;
  if (valueType == napi_undefined) return YES;
  if (valueType != napi_string) {
    napi_throw_error(env, NULL, "electron-release-kit: init 选项 ui 必须是 \"standard\" / \"custom\" / \"none\"");
    return NO;
  }
  char buffer[16];
  size_t copied = 0;
  if (napi_get_value_string_utf8(env, value, buffer, sizeof(buffer), &copied) != napi_ok) return NO;
  if (strcmp(buffer, "standard") == 0) {
    *mode = ERKBridgeUiStandard;
  } else if (strcmp(buffer, "custom") == 0) {
    *mode = ERKBridgeUiCustom;
  } else if (strcmp(buffer, "none") == 0) {
    *mode = ERKBridgeUiNone;
  } else {
    napi_throw_error(env, NULL, "electron-release-kit: init 选项 ui 必须是 \"standard\" / \"custom\" / \"none\"");
    return NO;
  }
  *uiGiven = YES;
  return YES;
}

// 读取并校验 interactive 选项布尔值。存在时写入 flag 并返回 YES；非法时抛错返回 NO。
static BOOL parseInteractiveOption(napi_env env, napi_value options, BOOL *flag) {
  napi_value key, value;
  if (napi_create_string_utf8(env, "interactive", NAPI_AUTO_LENGTH, &key) != napi_ok) return NO;
  if (napi_get_property(env, options, key, &value) != napi_ok) return NO;
  if (value == NULL) return YES;
  napi_valuetype valueType;
  if (napi_typeof(env, value, &valueType) != napi_ok) return NO;
  if (valueType == napi_undefined) return YES;
  if (valueType != napi_boolean) {
    napi_throw_error(env, NULL, "electron-release-kit: init 选项 interactive 必须是布尔值");
    return NO;
  }
  bool parsed = false;
  if (napi_get_value_bool(env, value, &parsed) != napi_ok) return NO;
  *flag = parsed ? YES : NO;
  return YES;
}

static napi_value initialize(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {NULL, NULL};
  napi_value result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (updater) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥已经初始化");
    return NULL;
  }
  if (!NSThread.isMainThread) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥必须在主线程初始化");
    return NULL;
  }
  // 第二个参数是初始化选项（{ ui: "standard" | "custom" | "none" }，兼容旧选项 interactive）。
  // ui 决定用户驱动；ui 缺省时按 interactive 推导：false → none，否则 standard。
  // 选项解析全部放在 startUpdater 之前：解析失败就抛错返回，不能让更新器半启动。
  ERKBridgeUiMode mode = ERKBridgeUiStandard;
  BOOL interactive = YES;
  BOOL uiGiven = NO;
  if (argc > 1 && argv[1] != NULL) {
    napi_valuetype optionsType;
    if (napi_typeof(env, argv[1], &optionsType) != napi_ok) return NULL;
    if (optionsType == napi_undefined) {
      // init(callback, undefined) 当成没给选项。
    } else if (optionsType != napi_object) {
      napi_throw_error(env, NULL, "electron-release-kit: init 的第二个参数必须是选项对象或缺省");
      return NULL;
    } else {
      if (!parseUiOption(env, argv[1], &mode, &uiGiven)) return NULL;
      if (!parseInteractiveOption(env, argv[1], &interactive)) return NULL;
      // ui 缺省而 interactive:false 时保持旧语义：无界面自动应答驱动。
      if (!uiGiven && interactive == NO) mode = ERKBridgeUiNone;
    }
  }
  uiMode = mode;
  userDriver = mode == ERKBridgeUiCustom   ? [[CustomUserDriver alloc] init]
               : mode == ERKBridgeUiNone   ? [[HeadlessUserDriver alloc] init]
                                           : [[SPUStandardUserDriver alloc] initWithHostBundle:NSBundle.mainBundle delegate:nil];
  updaterDelegate = [UpdaterDelegate new];
  updater = [[SPUUpdater alloc] initWithHostBundle:NSBundle.mainBundle
                               applicationBundle:NSBundle.mainBundle
                                        userDriver:userDriver
                                         delegate:updaterDelegate];
  NSError *error;
  if (![updater startUpdater:&error]) {
    updater = nil;
    userDriver = nil;
    updaterDelegate = nil;
    napi_throw_error(env, NULL, error.localizedDescription.UTF8String);
    return NULL;
  }
  if (argc > 0) {
    napi_valuetype type;
    napi_typeof(env, argv[0], &type);
    if (type == napi_function) {
      napi_create_reference(env, argv[0], 1, &eventCallback);
      eventEnv = env;
      napi_add_env_cleanup_hook(env, releaseCallback, NULL);
    }
  }
  napi_get_undefined(env, &result);
  return result;
}

static napi_value checkForUpdates(napi_env env, napi_callback_info info) {
  (void)info;
  if (!ensureUpdater(env)) return NULL;
  // 上一个更新会话尚未结束时忽略本次请求；菜单可用 canCheckForUpdates() 决定是否置灰。
  if (!updater.canCheckForUpdates) return booleanValue(env, false);
  [updater checkForUpdates];
  return booleanValue(env, true);
}

static napi_value canCheckForUpdates(napi_env env, napi_callback_info info) {
  (void)info;
  if (!NSThread.isMainThread) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥只能在主线程调用");
    return NULL;
  }
  return booleanValue(env, updater != NULL && updater.canCheckForUpdates);
}

// custom 模式命令面：应答暂存块（found / ready-to-install），选择“安装”。
// 没有待应答块时返回 false，不抛错，便于宿主防御式调用。
static napi_value acceptUpdate(napi_env env, napi_callback_info info) {
  (void)info;
  if (!ensureUpdater(env)) return NULL;
  if (!pendingReply) return booleanValue(env, false);
  void (^reply)(SPUUserUpdateChoice) = pendingReply;
  pendingReply = nil;
  reply(SPUUserUpdateChoiceInstall);
  return booleanValue(env, true);
}

// custom 模式命令面：应答暂存块选择“暂不”（Dismiss），或中止进行中的下载。
// 两个槽都空时返回 false。found 阶段的 Dismiss 只是关掉本次提醒，不跳过该版本。
static napi_value cancelUpdate(napi_env env, napi_callback_info info) {
  (void)info;
  if (!ensureUpdater(env)) return NULL;
  if (pendingReply) {
    void (^reply)(SPUUserUpdateChoice) = pendingReply;
    pendingReply = nil;
    reply(SPUUserUpdateChoiceDismiss);
    return booleanValue(env, true);
  }
  if (pendingCancellation) {
    void (^cancellation)(void) = pendingCancellation;
    pendingCancellation = nil;
    cancellation();
    return booleanValue(env, true);
  }
  return booleanValue(env, false);
}

NAPI_MODULE_INIT() {
  napi_value function, buildInfo;
  napi_create_function(env, "init", NAPI_AUTO_LENGTH, initialize, NULL, &function);
  napi_set_named_property(env, exports, "init", function);
  napi_create_function(env, "checkForUpdates", NAPI_AUTO_LENGTH, checkForUpdates, NULL, &function);
  napi_set_named_property(env, exports, "checkForUpdates", function);
  napi_create_function(env, "canCheckForUpdates", NAPI_AUTO_LENGTH, canCheckForUpdates, NULL, &function);
  napi_set_named_property(env, exports, "canCheckForUpdates", function);
  napi_create_function(env, "acceptUpdate", NAPI_AUTO_LENGTH, acceptUpdate, NULL, &function);
  napi_set_named_property(env, exports, "acceptUpdate", function);
  napi_create_function(env, "cancelUpdate", NAPI_AUTO_LENGTH, cancelUpdate, NULL, &function);
  napi_set_named_property(env, exports, "cancelUpdate", function);
  napi_create_string_utf8(env,
                          "headers=" ERK_BUILD_HEADERS " napi=" ERK_STRINGIFY(ERK_BUILD_NAPI),
                          NAPI_AUTO_LENGTH, &buildInfo);
  napi_set_named_property(env, exports, "buildInfo", buildInfo);
  return exports;
}
