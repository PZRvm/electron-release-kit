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

static id<SPUUserDriver> userDriver;
static SPUUpdater *updater;
static id<SPUUpdaterDelegate> updaterDelegate;
// 事件回调由这里强引用，环境销毁时释放并置空。
static napi_env eventEnv;
// 强引用：消费方传入的函数即使没有其他地方持有，也要活到环境销毁。
static napi_ref eventCallback;
static BOOL callbackReleased;

// EdDSA 或归档校验失败时为 YES，便于宿主区分签名问题和普通网络错误。
static BOOL signatureError(NSError *error, NSUInteger depth) {
  if (!error || depth > 8) return NO;
  if ([error.domain isEqual:SUSparkleErrorDomain] &&
      (error.code == SUSignatureError || error.code == SUValidationError)) return YES;
  return signatureError(error.userInfo[NSUnderlyingErrorKey], depth + 1);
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

static napi_value booleanValue(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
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
  // 第二个参数是初始化选项（{ interactive: boolean }，缺省为 true）。
  // interactive 为 false 时用无界面驱动：流程自动应答“安装”，供 CI 升级测试与自动化演练。
  // 选项解析全部放在 startUpdater 之前：解析失败就抛错返回，不能让更新器半启动。
  BOOL interactive = YES;
  if (argc > 1 && argv[1] != NULL) {
    napi_valuetype optionsType;
    if (napi_typeof(env, argv[1], &optionsType) != napi_ok) return NULL;
    if (optionsType == napi_undefined) {
      // init(callback, undefined) 当成没给选项。
    } else if (optionsType != napi_object) {
      napi_throw_error(env, NULL, "electron-release-kit: init 的第二个参数必须是选项对象或缺省");
      return NULL;
    } else {
      napi_value key, value;
      if (napi_create_string_utf8(env, "interactive", NAPI_AUTO_LENGTH, &key) != napi_ok) return NULL;
      if (napi_get_property(env, argv[1], key, &value) != napi_ok) return NULL;
      if (value != NULL) {
        napi_valuetype valueType;
        if (napi_typeof(env, value, &valueType) != napi_ok) return NULL;
        if (valueType != napi_boolean && valueType != napi_undefined) {
          napi_throw_error(env, NULL, "electron-release-kit: init 选项 interactive 必须是布尔值");
          return NULL;
        }
        if (valueType == napi_boolean) {
          bool flag = false;
          if (napi_get_value_bool(env, value, &flag) != napi_ok) return NULL;
          interactive = flag;
        }
      }
    }
  }
  userDriver = interactive ? [[SPUStandardUserDriver alloc] initWithHostBundle:NSBundle.mainBundle delegate:nil]
                           : [[HeadlessUserDriver alloc] init];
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

NAPI_MODULE_INIT() {
  napi_value function, buildInfo;
  napi_create_function(env, "init", NAPI_AUTO_LENGTH, initialize, NULL, &function);
  napi_set_named_property(env, exports, "init", function);
  napi_create_function(env, "checkForUpdates", NAPI_AUTO_LENGTH, checkForUpdates, NULL, &function);
  napi_set_named_property(env, exports, "checkForUpdates", function);
  napi_create_function(env, "canCheckForUpdates", NAPI_AUTO_LENGTH, canCheckForUpdates, NULL, &function);
  napi_set_named_property(env, exports, "canCheckForUpdates", function);
  napi_create_string_utf8(env,
                          "headers=" ERK_BUILD_HEADERS " napi=" ERK_STRINGIFY(ERK_BUILD_NAPI),
                          NAPI_AUTO_LENGTH, &buildInfo);
  napi_set_named_property(env, exports, "buildInfo", buildInfo);
  return exports;
}
