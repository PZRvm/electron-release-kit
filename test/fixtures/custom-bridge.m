// 自定义桥夹具：故意不导出 kit 的接口，用来验证“项目自己的桥只加载、不按 kit 的接口检查”。
// 返回 Sparkle 框架的版本号，证明自定义桥同样能链接到 kit 嵌入的官方框架。
#import <Cocoa/Cocoa.h>
#import <Sparkle/Sparkle.h>
#include <node_api.h>

static napi_value sparkleVersion(napi_env env, napi_callback_info info) {
  (void)info;
  NSString *version = [NSBundle bundleForClass:SPUStandardUserDriver.class].infoDictionary[@"CFBundleVersion"];
  napi_value result;
  napi_create_string_utf8(env, version.UTF8String ?: "", NAPI_AUTO_LENGTH, &result);
  return result;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "sparkleVersion", NAPI_AUTO_LENGTH, sparkleVersion, NULL, &function);
  napi_set_named_property(env, exports, "sparkleVersion", function);
  return exports;
}
