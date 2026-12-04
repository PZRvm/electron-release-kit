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

static SPUStandardUserDriver *userDriver;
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
      // 回调抛出的异常交给 JavaScript 的 uncaughtException，不在原生层吞掉。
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

static napi_value booleanValue(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

static napi_value initialize(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (updater) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥已经初始化");
    return NULL;
  }
  if (!NSThread.isMainThread) {
    napi_throw_error(env, NULL, "electron-release-kit: Sparkle 桥必须在主线程初始化");
    return NULL;
  }
  userDriver = [[SPUStandardUserDriver alloc] initWithHostBundle:NSBundle.mainBundle delegate:nil];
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
