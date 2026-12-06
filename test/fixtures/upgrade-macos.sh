#!/bin/bash
# macOS 真实升级测试（Kit self-test 的 upgrade-macos 任务）：
#   构建示例应用 1.0.0 与 1.0.1（一次性密钥、试用配置、本地 HTTP 服务），
#   安装 1.0.0，演练“发现 → 下载 → EdDSA 验签 → 替换重启”，断言重启后是新版本；
#   反例：把更新包改坏一个字节必须被 Sparkle 拒绝，应用仍是旧版。
# 用法：bash test/fixtures/upgrade-macos.sh build-old | build-new | test
# 前置：仓库与 examples/plain 都已 npm ci；ERK_KIT_CONFIG、SPARKLE_PUBLIC_ED_KEY、
#       SPARKLE_FEED_URL、SPARKLE_DOWNLOAD_URL 已在环境里；test 阶段还需要 SPARKLE_PRIVATE_KEY。
set -euo pipefail
APP="$GITHUB_WORKSPACE/examples/plain"
WORK="$RUNNER_TEMP/upgrade"
PHASE="${1:-}"

cd "$APP"
# Sparkle SDK 与 headers 的缓存放在 runner 的临时目录：三次调用共享同一份。
export ERK_CACHE_DIR="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/erk-cache"

case "$PHASE" in
  build-old)
    rm -rf "$WORK"
    mkdir -p "$WORK/install" "$WORK/install2" "$WORK/old-app-backup" "$WORK/logs"
    # 一次性版本的发布说明：测试自己生成，不进仓库（mac-artifacts 按 changelogs 模板读取）。
    mkdir -p changelogs
    printf '# 1.0.0\n\n升级测试的旧版：演练已安装用户的自动升级。\n' > changelogs/release-notes-v1.0.0.md
    printf '# 1.0.1\n\n升级测试的新版：appcast 与更新包由本地服务提供。\n' > changelogs/release-notes-v1.0.1.md
    npm run build
    node node_modules/electron-release-kit/cli.mjs build --mac --arm64 -c.extraMetadata.version=1.0.0 --publish never
    cp -R "dist/mac-arm64/ERK Example.app" "$WORK/old-app-backup/ERK Example.app"
    echo -n '旧版构建完成，安装到备份目录的版本号：'
    plutil -extract CFBundleShortVersionString raw "$WORK/old-app-backup/ERK Example.app/Contents/Info.plist"
    ;;

  build-new)
    node node_modules/electron-release-kit/cli.mjs build --mac --arm64 -c.extraMetadata.version=1.0.1 --publish never
    ;;

  test)
    # ---- 签发 1.0.1 的更新包与 appcast（私钥只在本阶段使用）----
    node node_modules/electron-release-kit/cli.mjs mac-artifacts arm64
    cp "dist/appcast-arm64.xml" "$WORK/feed/appcast-arm64.xml"
    cp "dist/erk-example-plain-1.0.1-mac-arm64.zip" "$WORK/feed/v1.0.1/"
    cp "dist/release-notes-v1.0.1.md" "$WORK/feed/v1.0.1/"
    echo 'appcast 的附件地址（应指向 127.0.0.1:8787）：'
    grep -o 'url="[^"]*"' "$WORK/feed/appcast-arm64.xml"

    # ---- 本地服务 ----
    ( set +e; pkill -f 'http.server 8787' 2>/dev/null || true ) 
    sleep 1
    python3 -m http.server 8787 --directory "$WORK/feed" >"$WORK/logs/http.log" 2>&1 &
    HTTP_PID=$!
    echo -n 'appcast 可达性（应 200）：'
    CODE=000
    for _ in $(seq 1 10); do
      CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/appcast-arm64.xml || echo 000)
      [[ "$CODE" == 200 ]] && break
      sleep 1
    done
    echo "$CODE"
    trap 'kill "$HTTP_PID" 2>/dev/null || true' EXIT

    # ---- 升级正例 ----
    ( set +e; pkill -f "$WORK/install/" 2>/dev/null || true )
    sleep 1
    cp -R "$WORK/old-app-backup/ERK Example.app" "$WORK/install/ERK Example.app"
    echo -n '已安装的旧版版本号：'
    plutil -extract CFBundleShortVersionString raw "$WORK/install/ERK Example.app/Contents/Info.plist"
    rm -f "$WORK/logs/upgrade.log" "$WORK/logs/app-stdout.log"
    ERK_EXAMPLE_CHECK=1 ERK_EXAMPLE_HEADLESS=1 ERK_EXAMPLE_EVENT_LOG="$WORK/logs/upgrade.log" \
      "$WORK/install/ERK Example.app/Contents/MacOS/ERK Example" >>"$WORK/logs/app-stdout.log" 2>&1 &
    echo '旧版已启动，等待发现 → 下载 → 验签 → 安装 → 重启…'

    STATUS=timeout
    for _ in $(seq 1 100); do
      if grep -q '"type":"app-start","version":"1.0.1"' "$WORK/logs/upgrade.log" 2>/dev/null; then
        STATUS=success-log; break
      fi
      BV=$(plutil -extract CFBundleShortVersionString raw "$WORK/install/ERK Example.app/Contents/Info.plist" 2>/dev/null || echo '?')
      if [[ "$BV" == '1.0.1' ]] && pgrep -f "$WORK/install/ERK Example" >/dev/null; then STATUS=success-bundle; break; fi
      sleep 3
    done
    echo "等待结束：$STATUS"
    echo '--- 事件日志 ---'
    cat "$WORK/logs/upgrade.log" || true
    echo -n '安装目录的应用版本（应 1.0.1）：'
    plutil -extract CFBundleShortVersionString raw "$WORK/install/ERK Example.app/Contents/Info.plist"
    if [[ "$STATUS" == timeout ]]; then
      echo '!!! 升级正例失败：超时未等到新版本'
      tail -30 "$WORK/logs/app-stdout.log" || true
      exit 1
    fi

    # ---- 篡改反例 ----
    ( set +e; pkill -f "$WORK/install/" 2>/dev/null || true )
    sleep 1
    Z="$WORK/feed/v1.0.1/erk-example-plain-1.0.1-mac-arm64.zip"
    printf 'X' | dd of="$Z" bs=1 seek=1000000 conv=notrunc status=none
    cp -R "$WORK/old-app-backup/ERK Example.app" "$WORK/install2/ERK Example.app"
    echo -n '反例安装的版本号（应 1.0.0）：'
    plutil -extract CFBundleShortVersionString raw "$WORK/install2/ERK Example.app/Contents/Info.plist"
    rm -f "$WORK/logs/tamper.log" "$WORK/logs/tamper-stdout.log"
    ERK_EXAMPLE_CHECK=1 ERK_EXAMPLE_HEADLESS=1 ERK_EXAMPLE_EVENT_LOG="$WORK/logs/tamper.log" \
      "$WORK/install2/ERK Example.app/Contents/MacOS/ERK Example" >>"$WORK/logs/tamper-stdout.log" 2>&1 &
    echo '反例已启动，等待验签失败…'
    TSTATUS=timeout
    for _ in $(seq 1 80); do
      if grep -q '"signature":true' "$WORK/logs/tamper.log" 2>/dev/null; then
        TSTATUS=rejected; break
      fi
      sleep 3
    done
    echo "反例等待结束：$TSTATUS"
    echo '--- 反例事件日志 ---'
    cat "$WORK/logs/tamper.log" || true
    echo -n '反例安装目录的应用版本（应仍 1.0.0）：'
    plutil -extract CFBundleShortVersionString raw "$WORK/install2/ERK Example.app/Contents/Info.plist"
    if [[ "$TSTATUS" != rejected ]]; then
      echo '!!! 篡改反例失败：未等到验签失败的证据'
      tail -30 "$WORK/logs/tamper-stdout.log" || true
      exit 1
    fi

    ( set +e; pkill -f "$WORK/install" 2>/dev/null || true )
    echo 'macOS 真实升级测试全部通过'
    ;;

  *)
    echo "用法：upgrade-macos.sh build-old | build-new | test" >&2
    exit 64
    ;;
esac
