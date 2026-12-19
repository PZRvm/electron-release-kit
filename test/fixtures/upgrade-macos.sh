#!/bin/bash
# macOS 真实升级测试（Kit self-test 的 upgrade-macos 任务）：
#   构建示例应用 1.0.0 与 1.0.1（一次性密钥、试用配置、本地 HTTP 服务），两个版本都带构建号
#   （CFBundleVersion 是「版本号.构建号」：appcast 的 sparkle:version 用它比较，shortVersionString 只用于展示），
#   安装 1.0.0，演练“发现 → 下载 → EdDSA 验签 → 替换重启”，断言重启后是新版本；
#   反例一：把更新包改坏一个字节必须被 Sparkle 拒绝，应用仍是旧版；
#   反例二：appcast 的 sparkle:version 不高于旧版的 CFBundleVersion 时 Sparkle 不提示更新，
#          哪怕 shortVersionString 是新版本——kit 的回退检查（erk collect）正是据此拒绝这类发布；
#   反例三：sparkle.signedFeed 打开时更新源自身带 EdDSA 签名，内容被改一个字节必须被拒绝
#          （应用带 SURequireSignedFeed，对照 Sparkle 2.10.1 的 SUAppcastDriver.m）；
#   正例（签名更新源）：未被篡改的签名更新源照常提供更新——打开 signedFeed 不影响升级链路；
#   正例（自绘更新界面）：ui:'custom' 下没有任何原生窗口，found 与 ready-to-install 停下来等宿主应答，
#          下载与解压的进度经事件到达 JavaScript，acceptUpdate() 之后照常替换重启；
#   收尾时逐字节扫描本次构建产物（更新 ZIP 与解包目录），不含这次的一次性私钥。
# 用法：bash test/fixtures/upgrade-macos.sh build-old | build-new | test
# 前置：仓库与 examples/plain 都已 npm ci；ERK_KIT_CONFIG、SPARKLE_PUBLIC_ED_KEY、
#       SPARKLE_FEED_URL、SPARKLE_DOWNLOAD_URL、CSC_FOR_PULL_REQUEST=true 已在环境里；
#       test 阶段还需要 SPARKLE_PRIVATE_KEY。
# macOS 自带的 bash 是 3.2：变量后面紧跟中文会被并进变量名，所以一律写 ${变量}。
set -euo pipefail
APP="${GITHUB_WORKSPACE}/examples/plain"
WORK="${RUNNER_TEMP}/upgrade"
PHASE="${1:-}"
OLD_VERSION=1.0.0
NEW_VERSION=1.0.1
# 新版的构建号比旧版小：sparkle:version 1.0.1.100 仍然高于 1.0.0.200（前三个分量先分出高下），照常升级。
OLD_BUILD_NUMBER=200
NEW_BUILD_NUMBER=100
OLD_BUILD_VERSION="${OLD_VERSION}.${OLD_BUILD_NUMBER}"
NEW_BUILD_VERSION="${NEW_VERSION}.${NEW_BUILD_NUMBER}"
NAME=erk-example-plain
BUNDLE='ERK Example.app'
MAIN="${BUNDLE}/Contents/MacOS/ERK Example"
ZIP="${NAME}-${NEW_VERSION}-mac-arm64.zip"
# signedFeed 试用配置：构建带 SURequireSignedFeed 的应用，收尾步骤签发更新源与发布说明。
SIGNED_KIT_CONFIG="${GITHUB_WORKSPACE}/examples/plain/release-kit.trial-signed-feed.json"

cd "${APP}"
# Sparkle SDK 与 headers 的缓存放在 runner 的临时目录：三次调用共享同一份。
export ERK_CACHE_DIR="${ERK_CACHE_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/erk-cache}"

version() {
  plutil -extract CFBundleShortVersionString raw "${1}/Contents/Info.plist"
}

# 构建版本（CFBundleVersion）：Sparkle 比较的就是它。
build_version() {
  plutil -extract CFBundleVersion raw "${1}/Contents/Info.plist"
}

# 应用是否要求签名更新源（SURequireSignedFeed）：signedFeed 打开的构建为 true。
requires_signed_feed() {
  plutil -extract SURequireSignedFeed raw "${1}/Contents/Info.plist" 2>/dev/null || echo false
}

# 第一个匹配所在的行号；没有匹配时输出空。
line_of() {
  grep -n -m1 -- "${1}" "${2}" 2>/dev/null | cut -d: -f1 || true
}

# 收尾：结束各安装目录下的应用进程与本地服务。脚本中途失败时也会执行。
cleanup() {
  (
    set +e
    pkill -f "${WORK}/install/${BUNDLE}" 2>/dev/null
    pkill -f "${WORK}/install2/${BUNDLE}" 2>/dev/null
    pkill -f "${WORK}/install3/${BUNDLE}" 2>/dev/null
    if [[ -n "${HTTP_PID:-}" ]]; then kill "${HTTP_PID}" 2>/dev/null; fi
    true
  )
}

# 失败时把“卡在哪一步”打出来：事件日志、应用的标准输出、本地服务的请求记录。
diagnose() {
  echo '--- 事件日志（发现更新 found → 下载完成 downloaded → 即将安装 will-install）---'
  if [[ -f "${1}" ]]; then
    cat "${1}"
  else
    echo '(还没有事件日志：应用没有启动成功，或还没开始检查更新)'
  fi
  echo '--- 应用的标准输出（最后 30 行）---'
  tail -30 "${2}" 2>/dev/null || true
  echo '--- 本地服务的请求记录（最后 10 行）---'
  tail -10 "${WORK}/logs/http.log" 2>/dev/null || true
}

# 起本地服务并等它就绪：提供 appcast 与更新包，根目录就是 appcast 里附件地址的基址。
start_server() {
  ( set +e; pkill -f 'http.server 8787' 2>/dev/null || true )
  sleep 1
  python3 -m http.server 8787 --directory "${WORK}/feed" >"${WORK}/logs/http.log" 2>&1 &
  HTTP_PID=$!
  trap 'cleanup' EXIT
  echo -n 'appcast 可达性（应 200）：'
  local code=000
  for _ in $(seq 1 15); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/appcast-arm64.xml || true)
    if [[ "${code}" == 200 ]]; then break; fi
    sleep 1
  done
  echo "${code}"
  if [[ "${code}" != 200 ]]; then
    echo '!!! 本地服务没有就绪'
    cat "${WORK}/logs/http.log" || true
    exit 1
  fi
}

# 启动一个已安装的旧版：自动检查更新，事件写进 ${2} 指定的日志。输出主进程的 pid。
# ${4} 是应用备份目录名（默认 old-app-backup，即不带 SURequireSignedFeed 的旧版）。
# ${5} 是更新界面：headless（默认）为无界面模式，所有询问自动应答；
# custom 是示例自绘的更新窗口（ui:'custom'，自动应答）。
launch_old() {
  local dir="${1}" backup="${4:-old-app-backup}" ui="${5:-headless}"
  local ui_env
  case "${ui}" in
    headless) ui_env=(ERK_EXAMPLE_HEADLESS=1) ;;
    custom) ui_env=(ERK_EXAMPLE_CUSTOM_UI=auto) ;;
    *)
      echo "未知的更新界面：${ui}" >&2
      return 64
      ;;
  esac
  ( set +e; pkill -f "${dir}/${BUNDLE}" 2>/dev/null || true )
  sleep 1
  rm -rf "${dir:?}/${BUNDLE}"
  cp -R "${WORK}/${backup}/${BUNDLE}" "${dir}/${BUNDLE}"
  env ERK_EXAMPLE_CHECK=1 ERK_EXAMPLE_EVENT_LOG="${2}" "${ui_env[@]}" \
    "${dir}/${MAIN}" >>"${3}" 2>&1 &
  echo $!
}

build_old_variant() {
  local output="${1}" backup="${2}"
  node node_modules/electron-release-kit/cli.mjs build --mac --arm64 --dir --build-id "${output}" \
    "-c.extraMetadata.version=${OLD_VERSION}" "-c.buildNumber=${OLD_BUILD_NUMBER}" --publish never
  cp -R "dist/${output}/mac-arm64/${BUNDLE}" "${backup}"
  codesign --verify --deep --strict "${backup}"
}

case "${PHASE}" in
  build-old)
    rm -rf "${WORK}"
    mkdir -p "${WORK}/install" "${WORK}/install2" "${WORK}/install3" \
      "${WORK}/old-app-backup" "${WORK}/old-app-signed-backup" "${WORK}/logs"
    # 发布说明：afterPack 钩子按实际打包的版本号读 changelog，写成 release-notes-v<版本>.md
    # （示例里 v1.0.0、v1.0.1 各有一份）。
    npm run build
    build_old_variant unsigned-feed "${WORK}/old-app-backup/${BUNDLE}" &
    unsigned_pid=$!
    ERK_KIT_CONFIG="${SIGNED_KIT_CONFIG}" \
      build_old_variant signed-feed "${WORK}/old-app-signed-backup/${BUNDLE}" &
    signed_pid=$!
    failed=0
    wait "${unsigned_pid}" || failed=1
    wait "${signed_pid}" || failed=1
    [[ "${failed}" == 0 ]]
    [[ "$(version "${WORK}/old-app-backup/${BUNDLE}")" == "${OLD_VERSION}" ]]
    [[ "$(build_version "${WORK}/old-app-backup/${BUNDLE}")" == "${OLD_BUILD_VERSION}" ]]
    [[ "$(requires_signed_feed "${WORK}/old-app-signed-backup/${BUNDLE}")" == true ]]
    ;;

  build-new)
    # 新版也按 signedFeed 构建：清单里记下 signedFeed，收尾步骤据此签发更新源与发布说明。
    ERK_KIT_CONFIG="${SIGNED_KIT_CONFIG}" \
      node node_modules/electron-release-kit/cli.mjs build --mac --arm64 \
      "-c.extraMetadata.version=${NEW_VERSION}" "-c.buildNumber=${NEW_BUILD_NUMBER}" --publish never
    ;;

  test)
    # ---- 签发 1.0.1 的更新包与 appcast（私钥只在本阶段使用）----
    # build-new 用 signedFeed 配置构建：清单里记了 signedFeed，这里签发更新源与发布说明。
    node node_modules/electron-release-kit/cli.mjs mac-artifacts arm64
    # appcast 用应用实际的 CFBundleVersion 做 Sparkle 的比较，发布版本只用于展示。
    echo "appcast 的版本字段（sparkle:version 应为 ${NEW_BUILD_VERSION}，shortVersionString 应为 ${NEW_VERSION}）："
    grep -o -E '<sparkle:(version|shortVersionString)>[^<]*</sparkle:[a-zA-Z]+>' dist/appcast-arm64.xml
    grep -q "<sparkle:version>${NEW_BUILD_VERSION}</sparkle:version>" dist/appcast-arm64.xml
    grep -q "<sparkle:shortVersionString>${NEW_VERSION}</sparkle:shortVersionString>" dist/appcast-arm64.xml
    # signedFeed：文件末尾必须有 Sparkle 的签名块，官方工具验签必须通过，发布说明必须保持原样。
    SIGN_UPDATE="${ERK_CACHE_DIR}/sparkle-sdk/2.10.1/bin/sign_update"
    grep -q '<!-- sparkle-signatures:' dist/appcast-arm64.xml
    printf '%s\n' "${SPARKLE_PRIVATE_KEY}" | "${SIGN_UPDATE}" --verify --ed-key-file - dist/appcast-arm64.xml
    grep -q 'sparkle-sign-warning' "dist/release-notes-v${NEW_VERSION}.md" && { echo '!!! 发布说明文件被塞进了警告注释'; exit 1; }
    echo '签名更新源已签发：官方工具验签通过'
    rm -rf "${WORK}/feed"
    mkdir -p "${WORK}/feed/v${NEW_VERSION}" "${WORK}/logs"
    cp dist/appcast-arm64.xml "${WORK}/feed/appcast-arm64.xml"
    cp "dist/${ZIP}" "dist/release-notes-v${NEW_VERSION}.md" "${WORK}/feed/v${NEW_VERSION}/"
    echo 'appcast 的附件地址（应指向 127.0.0.1:8787）：'
    grep -o 'url="[^"]*"' "${WORK}/feed/appcast-arm64.xml"
    start_server

    # ---- 升级正例 ----
    OLD_PID=$(launch_old "${WORK}/install" "${WORK}/logs/upgrade.log" "${WORK}/logs/app-stdout.log")
    MAIN_EXE="${WORK}/install/${MAIN}"
    echo "旧版已启动（pid ${OLD_PID}），版本号 $(version "${WORK}/install/${BUNDLE}")（构建版本 $(build_version "${WORK}/install/${BUNDLE}")），等待发现 → 下载 → 验签 → 安装 → 重启…"

    # Sparkle 重启应用时不传递环境变量，新进程不会再写事件日志；
    # 所以“重启完成”的依据是：旧进程已经退出，并且新版本的主程序正在运行。
    STATUS=timeout
    for _ in $(seq 1 100); do
      if ! kill -0 "${OLD_PID}" 2>/dev/null && pgrep -f "${MAIN_EXE}" >/dev/null; then
        STATUS=relaunched
        break
      fi
      sleep 3
    done
    echo "等待结束：${STATUS}"
    echo '--- 事件日志 ---'
    cat "${WORK}/logs/upgrade.log" || true
    echo "安装目录的应用版本（应为 ${NEW_VERSION}，构建版本 ${NEW_BUILD_VERSION}）：$(version "${WORK}/install/${BUNDLE}")（$(build_version "${WORK}/install/${BUNDLE}")）"
    if [[ "${STATUS}" != relaunched ]]; then
      echo '!!! 升级正例失败：没有等到应用重启成新版本'
      diagnose "${WORK}/logs/upgrade.log" "${WORK}/logs/app-stdout.log"
      exit 1
    fi
    if [[ "$(version "${WORK}/install/${BUNDLE}")" != "${NEW_VERSION}" ]]; then
      echo '!!! 升级正例失败：进程重启了，但安装目录里不是新版本'
      exit 1
    fi
    if [[ "$(build_version "${WORK}/install/${BUNDLE}")" != "${NEW_BUILD_VERSION}" ]]; then
      echo '!!! 升级正例失败：安装目录里的应用不是带构建号的新版本'
      exit 1
    fi
    L_FOUND=$(line_of '"type":"found"' "${WORK}/logs/upgrade.log")
    L_DOWNLOADED=$(line_of '"type":"downloaded"' "${WORK}/logs/upgrade.log")
    L_WILL_INSTALL=$(line_of '"type":"will-install"' "${WORK}/logs/upgrade.log")
    if [[ -z "${L_FOUND}" || -z "${L_DOWNLOADED}" || -z "${L_WILL_INSTALL}" ]] \
      || (( L_FOUND >= L_DOWNLOADED || L_DOWNLOADED >= L_WILL_INSTALL )); then
      echo '!!! 升级正例失败：事件日志里没有按顺序出现 found → downloaded → will-install'
      exit 1
    fi

    # ---- 正例（自绘更新界面）：ui:'custom' 下没有任何原生窗口，宿主自己画进度并应答 ----
    # 此时更新包与 appcast 都还没被动过。示例用 ERK_EXAMPLE_CUSTOM_UI=auto 自动应答“安装”；
    # ui-* 条目是示例的自绘界面自己记的：页面加载成功、每个阶段都画了出来、两个询问都被应答。
    CUSTOM_LOG="${WORK}/logs/custom-ui.log"
    rm -f "${CUSTOM_LOG}" "${WORK}/logs/custom-ui-stdout.log"
    OLD_PID=$(launch_old "${WORK}/install" "${CUSTOM_LOG}" "${WORK}/logs/custom-ui-stdout.log" \
      old-app-backup custom)
    echo "自绘更新界面的旧版已启动（pid ${OLD_PID}），等待 found → download-progress → extraction-progress → ready-to-install → will-install → 重启…"
    CSTATUS=timeout
    for _ in $(seq 1 100); do
      if ! kill -0 "${OLD_PID}" 2>/dev/null && pgrep -f "${MAIN_EXE}" >/dev/null; then
        CSTATUS=relaunched
        break
      fi
      sleep 3
    done
    echo "自绘更新界面等待结束：${CSTATUS}"
    echo '--- 自绘更新界面事件日志（进度条目很密，只列前 40 行）---'
    head -40 "${CUSTOM_LOG}" || true
    if [[ "${CSTATUS}" != relaunched ]]; then
      echo '!!! 自绘更新界面失败：没有等到应用重启成新版本'
      diagnose "${CUSTOM_LOG}" "${WORK}/logs/custom-ui-stdout.log"
      exit 1
    fi
    if [[ "$(version "${WORK}/install/${BUNDLE}")" != "${NEW_VERSION}" ]]; then
      echo '!!! 自绘更新界面失败：进程重启了，但安装目录里不是新版本'
      exit 1
    fi
    for needle in '"type":"ui-ready"' \
      '{"type":"ui-rendered","phase":"downloading"}' \
      '{"type":"ui-rendered","phase":"ready"}' \
      '{"type":"ui-answer","prompt":"found","answer":"accept","auto":true}' \
      '{"type":"ui-answer","prompt":"ready-to-install","answer":"accept","auto":true}' \
      '"type":"extraction-progress"'; do
      if ! grep -q -F -- "${needle}" "${CUSTOM_LOG}"; then
        echo "!!! 自绘更新界面失败：事件日志里没有 ${needle}"
        exit 1
      fi
    done
    # found 必须带 stage：宿主靠它区分“开始下载”和“已经在后台下载完”。
    if ! grep -m1 '"type":"found"' "${CUSTOM_LOG}" | grep -q '"stage":"not-downloaded"'; then
      echo '!!! 自绘更新界面失败：custom 模式的 found 事件没有带 stage'
      exit 1
    fi
    # auto 模式等窗口画出来才应答：页面就绪必须早于第一次自动应答，这样“正在下载”才来得及显示。
    L_C_READY_PAGE=$(line_of '"type":"ui-ready"' "${CUSTOM_LOG}")
    L_C_FOUND_ACCEPT=$(line_of '{"type":"ui-answer","prompt":"found","answer":"accept","auto":true}' "${CUSTOM_LOG}")
    if [[ -z "${L_C_READY_PAGE}" || -z "${L_C_FOUND_ACCEPT}" ]] || (( L_C_READY_PAGE >= L_C_FOUND_ACCEPT )); then
      echo '!!! 自绘更新界面失败：更新窗口的页面没有在自动应答之前就绪'
      exit 1
    fi
    # 下载进度要真的到过 JavaScript，并且走完（最后一块数据之后是 100%）。
    C_MAX_PERCENT=$(grep -o '"type":"download-progress"[^}]*' "${CUSTOM_LOG}" \
      | grep -o '"percent":[0-9.]*' | cut -d: -f2 | sort -g | tail -1)
    echo "下载进度的最大百分比：${C_MAX_PERCENT:-（没有 download-progress 事件）}"
    if [[ -z "${C_MAX_PERCENT}" ]] || ! awk -v percent="${C_MAX_PERCENT}" 'BEGIN { exit(percent >= 99 ? 0 : 1) }'; then
      echo '!!! 自绘更新界面失败：没有收到走完的下载进度'
      exit 1
    fi
    L_C_FOUND=$(line_of '"type":"found"' "${CUSTOM_LOG}")
    L_C_PROGRESS=$(line_of '"type":"download-progress"' "${CUSTOM_LOG}")
    L_C_DOWNLOADED=$(line_of '"type":"downloaded"' "${CUSTOM_LOG}")
    L_C_EXTRACT=$(line_of '"type":"extraction-progress"' "${CUSTOM_LOG}")
    L_C_READY=$(line_of '"type":"ready-to-install"' "${CUSTOM_LOG}")
    L_C_WILL_INSTALL=$(line_of '"type":"will-install"' "${CUSTOM_LOG}")
    if [[ -z "${L_C_FOUND}" || -z "${L_C_PROGRESS}" || -z "${L_C_DOWNLOADED}" || -z "${L_C_EXTRACT}" \
      || -z "${L_C_READY}" || -z "${L_C_WILL_INSTALL}" ]] \
      || ! (( L_C_FOUND < L_C_PROGRESS && L_C_PROGRESS < L_C_DOWNLOADED \
      && L_C_DOWNLOADED < L_C_EXTRACT && L_C_EXTRACT < L_C_READY && L_C_READY < L_C_WILL_INSTALL )); then
      echo '!!! 自绘更新界面失败：事件日志里没有按顺序出现 found → download-progress → downloaded → extraction-progress → ready-to-install → will-install'
      exit 1
    fi

    # ---- 篡改反例 ----
    TAMPERED="${WORK}/feed/v${NEW_VERSION}/${ZIP}"
    if (( $(stat -f%z "${TAMPERED}") <= 1000000 )); then
      echo '!!! 更新包比预期的小，没法在偏移 1000000 处改动'
      exit 1
    fi
    BEFORE=$(shasum -a 256 "${TAMPERED}" | cut -d' ' -f1)
    # 只改一个字节：把偏移 1000000 处的值加 1（模 256）。不用固定的字符，避免原值恰好相同、等于没改。
    BYTE=$(dd if="${TAMPERED}" bs=1 skip=1000000 count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
    # shellcheck disable=SC2059 # Bash 3.2 printf needs the generated octal escape as its format.
    printf "$(printf '\\%03o' $(( (BYTE + 1) % 256 )))" | dd of="${TAMPERED}" bs=1 seek=1000000 conv=notrunc 2>/dev/null
    AFTER=$(shasum -a 256 "${TAMPERED}" | cut -d' ' -f1)
    if [[ "${BEFORE}" == "${AFTER}" ]]; then
      echo '!!! 反例准备失败：更新包没有被改动'
      exit 1
    fi
    echo "更新包已改坏一个字节：sha256 ${BEFORE} → ${AFTER}"
    rm -f "${WORK}/logs/tamper.log" "${WORK}/logs/tamper-stdout.log"
    launch_old "${WORK}/install2" "${WORK}/logs/tamper.log" "${WORK}/logs/tamper-stdout.log" >/dev/null
    echo "反例已启动旧版，版本号 $(version "${WORK}/install2/${BUNDLE}")，等待验签失败…"

    TSTATUS=timeout
    for _ in $(seq 1 80); do
      if grep -q '"signature":true' "${WORK}/logs/tamper.log" 2>/dev/null; then
        TSTATUS=rejected
        break
      fi
      sleep 3
    done
    echo "反例等待结束：${TSTATUS}"
    echo '--- 反例事件日志 ---'
    cat "${WORK}/logs/tamper.log" || true
    TVERSION=$(version "${WORK}/install2/${BUNDLE}")
    echo "反例安装目录的应用版本（应仍为 ${OLD_VERSION}）：${TVERSION}"
    if [[ "${TSTATUS}" != rejected ]]; then
      echo '!!! 篡改反例失败：没有等到 Sparkle 拒绝更新包'
      diagnose "${WORK}/logs/tamper.log" "${WORK}/logs/tamper-stdout.log"
      exit 1
    fi
    if [[ "${TVERSION}" != "${OLD_VERSION}" ]] || grep -q '"type":"will-install"' "${WORK}/logs/tamper.log"; then
      echo '!!! 篡改反例失败：被改坏的更新包走到了安装这一步'
      exit 1
    fi

    # ---- 回退反例：sparkle:version 不高于旧版的 CFBundleVersion ----
    # kit 只签更新包、不签 appcast：归档与签名都不动，只把 sparkle:version 改成比旧版低的 1.0.0.150。
    # shortVersionString 仍是 1.0.1，Sparkle 却不会提示更新——它比较的是构建版本。
    cp "dist/${ZIP}" "${TAMPERED}"
    REGRESSED="${OLD_VERSION}.150"
    sed "s|<sparkle:version>${NEW_BUILD_VERSION}</sparkle:version>|<sparkle:version>${REGRESSED}</sparkle:version>|" \
      dist/appcast-arm64.xml > "${WORK}/feed/appcast-arm64.xml"
    grep -q "<sparkle:version>${REGRESSED}</sparkle:version>" "${WORK}/feed/appcast-arm64.xml"
    grep -q "<sparkle:shortVersionString>${NEW_VERSION}</sparkle:shortVersionString>" "${WORK}/feed/appcast-arm64.xml"
    rm -f "${WORK}/logs/regressed.log" "${WORK}/logs/regressed-stdout.log"
    launch_old "${WORK}/install2" "${WORK}/logs/regressed.log" "${WORK}/logs/regressed-stdout.log" >/dev/null
    echo "回退反例已启动旧版（构建版本 $(build_version "${WORK}/install2/${BUNDLE}")），appcast 的 sparkle:version 是 ${REGRESSED}、shortVersionString 是 ${NEW_VERSION}，等待 Sparkle 判定没有更新…"

    RSTATUS=timeout
    for _ in $(seq 1 40); do
      if grep -q '"type":"not-found"' "${WORK}/logs/regressed.log" 2>/dev/null; then
        RSTATUS=not-offered
        break
      fi
      sleep 3
    done
    echo "回退反例等待结束：${RSTATUS}"
    echo '--- 回退反例事件日志 ---'
    cat "${WORK}/logs/regressed.log" || true
    echo "回退反例安装目录的应用版本（应仍为 ${OLD_VERSION}）：$(version "${WORK}/install2/${BUNDLE}")"
    if [[ "${RSTATUS}" != not-offered ]]; then
      echo '!!! 回退反例失败：没有等到 Sparkle 报告“没有更新”'
      diagnose "${WORK}/logs/regressed.log" "${WORK}/logs/regressed-stdout.log"
      exit 1
    fi
    if grep -q -E '"type":"(found|downloaded|will-install)"' "${WORK}/logs/regressed.log" \
      || [[ "$(version "${WORK}/install2/${BUNDLE}")" != "${OLD_VERSION}" ]]; then
      echo '!!! 回退反例失败：sparkle:version 回退的更新包被当成了新版本'
      exit 1
    fi

    # ---- 反例三：签名更新源被篡改，带 SURequireSignedFeed 的旧版必须拒绝 ----
    # 内容改一个字节（版本号 1.0.1 → 1.0.2，长度不变），签名块的 EdDSA 签名不再覆盖改后的字节。
    cp "dist/appcast-arm64.xml" "${WORK}/feed/appcast-arm64.xml"
    sed -i '' 's|<title>1\.0\.1</title>|<title>1.0.2</title>|' "${WORK}/feed/appcast-arm64.xml"
    grep -q '<title>1.0.2</title>' "${WORK}/feed/appcast-arm64.xml"
    grep -q '<!-- sparkle-signatures:' "${WORK}/feed/appcast-arm64.xml"
    rm -f "${WORK}/logs/tampered-feed.log" "${WORK}/logs/tampered-feed-stdout.log"
    launch_old "${WORK}/install3" "${WORK}/logs/tampered-feed.log" \
      "${WORK}/logs/tampered-feed-stdout.log" old-app-signed-backup >/dev/null
    echo "反例三已启动带 SURequireSignedFeed 的旧版，更新源内容已被篡改，等待 Sparkle 拒绝…"

    FSTATUS=timeout
    for _ in $(seq 1 40); do
      if grep -q 'improperly signed' "${WORK}/logs/tampered-feed.log" 2>/dev/null; then
        FSTATUS=rejected
        break
      fi
      sleep 3
    done
    echo "反例三等待结束：${FSTATUS}"
    echo '--- 反例三事件日志 ---'
    cat "${WORK}/logs/tampered-feed.log" || true
    FVERSION=$(version "${WORK}/install3/${BUNDLE}")
    echo "反例三安装目录的应用版本（应仍为 ${OLD_VERSION}）：${FVERSION}"
    if [[ "${FSTATUS}" != rejected ]]; then
      echo '!!! 反例三失败：没有等到 Sparkle 拒绝被篡改的更新源'
      diagnose "${WORK}/logs/tampered-feed.log" "${WORK}/logs/tampered-feed-stdout.log"
      exit 1
    fi
    if grep -q -E '"type":"(found|downloaded|will-install)"' "${WORK}/logs/tampered-feed.log" \
      || [[ "${FVERSION}" != "${OLD_VERSION}" ]]; then
      echo '!!! 反例三失败：被篡改的更新源走到了下载或安装'
      exit 1
    fi

    # ---- 正例（签名更新源）：未篡改的签名更新源照常提供更新 ----
    cp "dist/appcast-arm64.xml" "${WORK}/feed/appcast-arm64.xml"
    rm -f "${WORK}/logs/signed-feed.log" "${WORK}/logs/signed-feed-stdout.log"
    launch_old "${WORK}/install3" "${WORK}/logs/signed-feed.log" \
      "${WORK}/logs/signed-feed-stdout.log" old-app-signed-backup >/dev/null
    echo "签名更新源正例已启动带 SURequireSignedFeed 的旧版，等待 Sparkle 报告发现更新…"

    GSTATUS=timeout
    for _ in $(seq 1 40); do
      if grep -q '"type":"found"' "${WORK}/logs/signed-feed.log" 2>/dev/null; then
        GSTATUS=found
        break
      fi
      sleep 3
    done
    echo "签名更新源正例等待结束：${GSTATUS}"
    echo '--- 签名更新源正例事件日志 ---'
    cat "${WORK}/logs/signed-feed.log" || true
    pkill -f "${WORK}/install3/${BUNDLE}" 2>/dev/null || true
    if [[ "${GSTATUS}" != found ]]; then
      echo '!!! 签名更新源正例失败：未篡改的签名更新源没有被接受'
      diagnose "${WORK}/logs/signed-feed.log" "${WORK}/logs/signed-feed-stdout.log"
      exit 1
    fi

    # ---- 反例四：提高最低系统版本后，旧系统上的客户端不会被推一个装不上的版本 ----
    # 主条目（1.0.1）的最低系统版本抬到 99.0（runner 的系统比它低，挑不到），
    # 保留一条上一版兼容的条目（1.0.0，最低系统版本 13.0，附件与签名都是真的）。
    # Sparkle 先按最低系统版本过滤再挑最高的（SUAppcastDriver.m）：旧系统上的客户端拿到的
    # 就是这条旧条目——版本与自己相同，报告“没有更新”，而不是去装一个装不上的新版本。
    RAISED="${WORK}/feed/appcast-raised.xml"
    cp "dist/appcast-arm64.xml" "${RAISED}"
    python3 - "${RAISED}" "${NEW_VERSION}" "${NEW_BUILD_VERSION}" "${OLD_VERSION}" "${OLD_BUILD_VERSION}" <<'PYRAISED'
import io, re, sys
p, new_v, new_b, old_v, old_b = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
s = io.open(p, encoding='utf-8').read()
item = re.search(r'    <item>[\s\S]*?    </item>', s).group(0)
raised = item.replace(
    '<sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion>',
    '<sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion>'
)
carried = item.replace(
    '<title>' + new_v + '</title>',
    '<title>' + old_v + '</title>'
).replace(
    '<sparkle:version>' + new_b + '</sparkle:version>',
    '<sparkle:version>' + old_b + '</sparkle:version>'
)
s = s.replace(item, raised + '\n' + carried)
io.open(p, "w", encoding="utf-8").write(s)
PYRAISED
    grep -q '<sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion>' "${RAISED}"
    grep -q "<sparkle:version>${OLD_BUILD_VERSION}</sparkle:version>" "${RAISED}"
    cp "${RAISED}" "${WORK}/feed/appcast-arm64.xml"
    rm -f "${WORK}/logs/raised.log" "${WORK}/logs/raised-stdout.log"
    launch_old "${WORK}/install2" "${WORK}/logs/raised.log" "${WORK}/logs/raised-stdout.log" >/dev/null
    echo "反例四已启动旧版（1.0.0），appcast 的主条目要求 99.0、保留 1.0.0 兼容条目，等待 Sparkle 报告没有更新…"

    USTATUS=timeout
    for _ in $(seq 1 40); do
      if grep -q '"type":"not-found"' "${WORK}/logs/raised.log" 2>/dev/null; then
        USTATUS=compatible
        break
      fi
      sleep 3
    done
    echo "反例四等待结束：${USTATUS}"
    echo '--- 反例四事件日志 ---'
    cat "${WORK}/logs/raised.log" || true
    UVERSION=$(version "${WORK}/install2/${BUNDLE}")
    echo "反例四安装目录的应用版本（应仍为 ${OLD_VERSION}）：${UVERSION}"
    if [[ "${USTATUS}" != compatible ]]; then
      echo '!!! 反例四失败：没有等到 Sparkle 报告“没有更新”'
      diagnose "${WORK}/logs/raised.log" "${WORK}/logs/raised-stdout.log"
      exit 1
    fi
    if grep -q -E '"type":"(found|downloaded|will-install)"' "${WORK}/logs/raised.log"       || [[ "${UVERSION}" != "${OLD_VERSION}" ]]; then
      echo '!!! 反例四失败：旧系统上的客户端被推了装不上的版本或兼容条目没有生效'
      exit 1
    fi

    # ---- 私钥逐字节扫描（R1 事项 9）：本次构建出的更新 ZIP 与解包目录不得含这次的一次性私钥 ----
    # 比对 32 字节原始种子与它的 Base64 文本，任一命中即失败；所有输出都只有文件路径与数量，不含密钥内容。
    if ! SCAN_ZIP="dist/${ZIP}" SCAN_DIR="dist/mac-arm64/${BUNDLE}" node - <<'ERKKEYSCAN'
const { lstatSync, readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const raw = process.env.SPARKLE_PRIVATE_KEY || ''
const key = Buffer.from(raw, 'base64')
if (key.length !== 32) {
  console.error('私钥扫描：环境里的 SPARKLE_PRIVATE_KEY 不是 32 字节种子')
  process.exit(2)
}
const needles = [key, Buffer.from(raw, 'utf8')]
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = lstatSync(p)
    if (st.isDirectory()) walk(p)
    else if (st.isFile()) files.push(p)
  }
}
walk(process.env.SCAN_DIR)
let hits = []
for (const p of [process.env.SCAN_ZIP, ...files]) {
  const bytes = readFileSync(p)
  if (needles.some((needle) => bytes.includes(needle))) hits.push(p)
}
if (hits.length) {
  console.error('私钥扫描失败：以下文件含有本次一次性私钥：')
  for (const p of hits) console.error('  ' + p)
  process.exit(1)
}
console.log(`私钥扫描：更新 ZIP 与解包目录共 ${files.length + 1} 个文件，未发现本次私钥`)
ERKKEYSCAN
    then
      echo '!!! 私钥扫描失败'
      exit 1
    fi

    cleanup
    echo 'macOS 真实升级测试全部通过（含带构建号的旧版升级、自绘更新界面下照常升级并收到进度事件、篡改更新包被拒、构建版本回退不提示更新、篡改的签名更新源被拒、签名更新源照常提供更新、提高最低系统版本时旧系统不被推装不上的版本、构建产物无本次私钥）'
    ;;

  *)
    echo "用法：upgrade-macos.sh build-old | build-new | test" >&2
    exit 64
    ;;
esac
