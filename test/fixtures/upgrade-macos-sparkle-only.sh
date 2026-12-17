#!/bin/bash
# macOS 真实升级测试——只用 Sparkle 的路径（Kit self-test 的 upgrade-macos-sparkle-only 任务）：
#   项目不走 kit 的发布流程：electron-builder 配置里直接挂 afterPack 钩子，release-kit.config 打开 sparkleOnly，
#   发布源是任意 provider（这里是 generic），不用 erk build / mac-artifacts，也不写构建清单；
#   构建示例应用 1.0.0 与 1.0.1，用 erk appcast 给 1.0.1 的更新包签名并生成 appcast；
#   安装 1.0.0，演练“发现 → 下载 → EdDSA 验签 → 替换重启”，断言重启后是新版本；
#   反例一：erk appcast 拒绝签名被改坏的更新包（不产出 appcast）；
#   反例二：erk appcast 拒绝版本对不上的发布说明；
#   反例三：Sparkle 拒绝被改坏一个字节的更新包，应用仍是旧版；
#   收尾时逐字节扫描本次构建产物，不含这次的一次性私钥。
# 用法：bash test/fixtures/upgrade-macos-sparkle-only.sh build-old | build-new | test
# 前置：仓库与 examples/plain 都已 npm ci；SPARKLE_PUBLIC_ED_KEY、SPARKLE_FEED_URL、
#       SPARKLE_DOWNLOAD_URL、CSC_FOR_PULL_REQUEST=true 已在环境里；test 阶段还需要 SPARKLE_PRIVATE_KEY。
# 架构：ERK_TARGET_ARCH=arm64（默认）或 x64，必须与所在机器一致——升级演练要真实启动应用，不能交叉跑。
# 本机复跑（arm64，约 3 分钟）：仓库根目录与 examples/plain 都 npm ci 之后，设 GITHUB_WORKSPACE=<仓库根>、
#       RUNNER_TEMP=<空目录>、ERK_CACHE_DIR=<已有 Sparkle SDK 与 headers 的缓存目录>，其余环境变量照
#       .github/workflows/selftest.yml 的同名任务设置，依次跑 build-old、build-new、test。构建阶段会弹出演示窗口。
# macOS 自带的 bash 是 3.2：变量后面紧跟中文会被并进变量名，所以一律写 ${变量}。
set -euo pipefail
APP="${GITHUB_WORKSPACE}/examples/plain"
WORK="${RUNNER_TEMP}/upgrade-sparkle-only"
PHASE="${1:-}"
# 环境变量名与 electron-updater 的升级测试（upgrade-electron-updater.mjs）共用。
ARCH="${ERK_TARGET_ARCH:-arm64}"
MACHINE="$(uname -m)"
case "${ARCH}:${MACHINE}" in
  arm64:arm64 | x64:x86_64) ;;
  *)
    echo "!!! ERK_TARGET_ARCH=${ARCH} 与本机架构 ${MACHINE} 不匹配：arm64 要在 Apple 芯片上跑，x64 要在 Intel 上跑"
    exit 2
    ;;
esac
# 应用主程序里应有的架构切片。
SLICE="${ARCH}"
[[ "${ARCH}" == x64 ]] && SLICE=x86_64
# erk appcast 按更新包的架构给 appcast 命名，与 SPARKLE_FEED_URL 里 <arch> 占位符的取值一致。
APPCAST_NAME="appcast-${ARCH}.xml"
OLD_VERSION=1.0.0
NEW_VERSION=1.0.1
NAME=erk-example-plain
BUNDLE='ERK Example.app'
MAIN="${BUNDLE}/Contents/MacOS/ERK Example"
# 更新包故意不用 kit 的约定命名（约定是 <包名>-<版本>-mac-<arch>.zip）：自托管项目的产物名由自己决定，
# appcast 里的附件地址必须用真实文件名。
# 产物名由 electron-builder.sparkle-only.yml 里的 mac.artifactName 决定：故意不用 kit 的约定命名。
zip_name() {
  echo "${NAME}-${1}-self-hosted.zip"
}
ZIP="$(zip_name "${NEW_VERSION}")"
OLD_ZIP="$(zip_name "${OLD_VERSION}")"
NOTES="changelogs/release-notes-v${NEW_VERSION}.md"
# 只借用 Sparkle 的 electron-builder 配置：afterPack 直接挂 kit 的钩子，publish 是 generic。
BUILDER_CONFIG="${GITHUB_WORKSPACE}/examples/plain/electron-builder.sparkle-only.yml"
# 只借用 Sparkle 的 kit 配置：sparkleOnly 打开，允许本地 HTTP 更新源。
KIT_CONFIG="${GITHUB_WORKSPACE}/examples/plain/release-kit.sparkle-only.json"

cd "${APP}"
# Sparkle SDK 与 headers 的缓存放在 runner 的临时目录：各次调用共享同一份。
export ERK_CACHE_DIR="${ERK_CACHE_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/erk-cache}"
export ERK_KIT_CONFIG="${KIT_CONFIG}"

version() {
  plutil -extract CFBundleShortVersionString raw "${1}/Contents/Info.plist"
}

# 断言 ${1} 指向的应用主程序是目标架构的切片：x64 的任务不能靠 arm64 的包蒙混过去。
assert_arch() {
  local got
  got="$(lipo -archs "${1}")"
  if [[ "${got}" != "${SLICE}" ]]; then
    echo "!!! ${1} 的架构是 ${got}，应为 ${SLICE}"
    exit 1
  fi
}

# 第一个匹配所在的行号；没有匹配时输出空。
line_of() {
  grep -n -m1 -- "${1}" "${2}" 2>/dev/null | cut -d: -f1 || true
}

cleanup() {
  (
    set +e
    pkill -f "${WORK}/install/${BUNDLE}" 2>/dev/null
    pkill -f "${WORK}/install2/${BUNDLE}" 2>/dev/null
    if [[ -n "${HTTP_PID:-}" ]]; then kill "${HTTP_PID}" 2>/dev/null; fi
    true
  )
}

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

start_server() {
  ( set +e; pkill -f 'http.server 8787' 2>/dev/null || true )
  sleep 1
  python3 -m http.server 8787 --directory "${WORK}/feed" >"${WORK}/logs/http.log" 2>&1 &
  HTTP_PID=$!
  trap 'cleanup' EXIT
  echo -n 'appcast 可达性（应 200）：'
  local code=000
  for _ in $(seq 1 15); do
    code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8787/${APPCAST_NAME}" || true)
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

# 启动一个已安装的旧版：先把备份的旧版应用装进 ${1}（每次都是干净的旧版），再自动检查更新，
# 无界面模式，事件写进 ${2} 指定的日志。输出主进程的 pid。
launch_old() {
  local dir="${1}"
  ( set +e; pkill -f "${dir}/${BUNDLE}" 2>/dev/null || true )
  sleep 1
  mkdir -p "${dir}"
  rm -rf "${dir:?}/${BUNDLE}"
  cp -R "${WORK}/old-app-backup/${BUNDLE}" "${dir}/${BUNDLE}"
  ERK_EXAMPLE_CHECK=1 ERK_EXAMPLE_HEADLESS=1 ERK_EXAMPLE_EVENT_LOG="${2}" \
    "${dir}/${MAIN}" >>"${3}" 2>&1 &
  echo $!
}

# 直接调 electron-builder：不走 erk build。只出目标架构（与所在机器一致）的更新 ZIP，输出目录按参数隔离。
build_with_hook() {
  local output="${1}" build_version="${2}"
  node node_modules/electron-builder/cli.js --config "${BUILDER_CONFIG}" \
    --config.electronVersion=45.3.0 --config.directories.output="${output}" \
    --mac zip "--${ARCH}" "-c.extraMetadata.version=${build_version}" --publish never
}

case "${PHASE}" in
  build-old)
    rm -rf "${WORK}"
    mkdir -p "${WORK}/install" "${WORK}/install2" "${WORK}/old-app-backup" "${WORK}/logs"
    npm run build
    build_with_hook old "${OLD_VERSION}"
    ls old/
    [[ -f "old/${OLD_ZIP}" ]] || { echo "!!! 没找到旧版更新包 old/${OLD_ZIP}"; exit 1; }
    ditto -x -k "old/${OLD_ZIP}" "${WORK}/old-app-backup"
    codesign --verify --deep --strict "${WORK}/old-app-backup/${BUNDLE}"
    [[ "$(version "${WORK}/old-app-backup/${BUNDLE}")" == "${OLD_VERSION}" ]]
    assert_arch "${WORK}/old-app-backup/${MAIN}"
    # 只借用 Sparkle：输出目录里只有 electron-builder 自己的产物，没有 kit 的构建清单与发布说明。
    if ls old/erk-manifest-*.json >/dev/null 2>&1 || ls old/release-notes-*.md >/dev/null 2>&1; then
      echo '!!! sparkleOnly 模式下 kit 不该往输出目录写构建清单或发布说明'
      ls old/
      exit 1
    fi
    echo 'sparkleOnly 构建通过：输出目录里只有 electron-builder 的产物'
    ls old/
    ;;

  build-new)
    build_with_hook new "${NEW_VERSION}"
    ;;

  test)
    # ---- erk appcast：校验更新包与发布说明，签名并生成 appcast（私钥只在本阶段使用）----
    # 更新包用配置里的真实文件名：自托管项目不改名，appcast 里的附件地址必须就是它。
    ls new/
    [[ -f "new/${ZIP}" ]] || { echo "!!! 没找到更新包 new/${ZIP}"; exit 1; }
    node node_modules/electron-release-kit/cli.mjs appcast "new/${ZIP}" \
      --notes "${NOTES}" --base "${SPARKLE_DOWNLOAD_URL}"
    APPCAST="new/${APPCAST_NAME}"
    [[ -f "${APPCAST}" ]]
    echo 'appcast 的版本字段与附件地址：'
    grep -o -E '<sparkle:(version|shortVersionString)>[^<]*</sparkle:[a-zA-Z]+>' "${APPCAST}"
    grep -o 'url="[^"]*"' "${APPCAST}"
    # 附件地址必须是「下载基址 / v版本 / 真实文件名」：不要求 kit 的约定命名。
    grep -q "url=\"${SPARKLE_DOWNLOAD_URL}/v${NEW_VERSION}/${ZIP}\"" "${APPCAST}"
    # 版本字段：直接调 electron-builder、不带构建号时 CFBundleVersion 就是版本号本身。
    grep -q "<sparkle:version>${NEW_VERSION}</sparkle:version>" "${APPCAST}"
    grep -q "<sparkle:shortVersionString>${NEW_VERSION}</sparkle:shortVersionString>" "${APPCAST}"
    # enclosure 必须带 EdDSA 签名与大小：签名由命令用包里嵌的公钥自校验过，这里只确认字段在。
    grep -qE ' length="[1-9][0-9]*" type="application/octet-stream" sparkle:edSignature="[A-Za-z0-9+/]{86}=="' "${APPCAST}"
    echo 'erk appcast 通过：appcast 已生成并自校验'

    # ---- 反例一：签名被改坏的更新包被拒绝，不产出 appcast ----
    # 造法：解包后往 .app 的 Resources 里放一个没被签名过的文件，再重打包。codesign --verify --deep --strict
    # 会因为多出一个未签名的文件而失败——和“打包后有人动过包”是同一种损坏。
    mkdir -p "${WORK}/tampered/unpacked"
    ditto -x -k "new/${ZIP}" "${WORK}/tampered/unpacked"
    echo 'tampered' > "${WORK}/tampered/unpacked/${BUNDLE}/Contents/Resources/tampered.txt"
    (cd "${WORK}/tampered/unpacked" && ditto -c -k --keepParent "${BUNDLE}" "${WORK}/tampered/${ZIP}")
    rm -f "${WORK}/tampered/${APPCAST_NAME}"
    set +e
    node node_modules/electron-release-kit/cli.mjs appcast "${WORK}/tampered/${ZIP}" \
      --notes "${NOTES}" --base "${SPARKLE_DOWNLOAD_URL}" >"${WORK}/logs/tampered.log" 2>&1
    TRC=$?
    set -e
    if [[ "${TRC}" == 0 ]]; then
      echo '!!! 签名被改坏的更新包不该通过 erk appcast'
      cat "${WORK}/logs/tampered.log"
      exit 1
    fi
    cat "${WORK}/logs/tampered.log"
    grep -q '签名校验失败' "${WORK}/logs/tampered.log" || { echo '!!! 拒绝原因不是签名校验失败'; exit 1; }
    if [[ -e "${WORK}/tampered/${APPCAST_NAME}" ]]; then
      echo '!!! 被拒绝的更新包旁边不该留下 appcast'
      exit 1
    fi
    echo 'erk appcast 反例通过：签名被改坏的更新包被拒绝，且没有产出 appcast'

    # ---- 反例二：版本对不上的发布说明被拒绝 ----
    mkdir -p "${WORK}/wrong-notes"
    echo "## 9.9.9" > "${WORK}/wrong-notes/release-notes-v9.9.9.md"
    cp "new/${ZIP}" "${WORK}/wrong-notes/${ZIP}"
    rm -f "${WORK}/wrong-notes/${APPCAST_NAME}"
    set +e
    node node_modules/electron-release-kit/cli.mjs appcast "${WORK}/wrong-notes/${ZIP}" \
      --notes "${WORK}/wrong-notes/release-notes-v9.9.9.md" --base "${SPARKLE_DOWNLOAD_URL}" \
      >"${WORK}/logs/wrong-notes.log" 2>&1
    NRC=$?
    set -e
    if [[ "${NRC}" == 0 ]]; then
      echo '!!! 版本对不上的发布说明不该通过 erk appcast'
      cat "${WORK}/logs/wrong-notes.log"
      exit 1
    fi
    grep -q '版本' "${WORK}/logs/wrong-notes.log" || { echo '!!! 拒绝原因不是版本对不上'; cat "${WORK}/logs/wrong-notes.log"; exit 1; }
    if [[ -e "${WORK}/wrong-notes/${APPCAST_NAME}" ]]; then
      echo '!!! 被拒绝的发布说明旁边不该留下 appcast'
      exit 1
    fi
    echo 'erk appcast 反例通过：版本对不上的发布说明被拒绝，且没有产出 appcast'

    # ---- 布置本地更新源（模拟自托管服务器）----
    rm -rf "${WORK}/feed"
    mkdir -p "${WORK}/feed/v${NEW_VERSION}"
    cp "${APPCAST}" "${WORK}/feed/${APPCAST_NAME}"
    cp "new/${ZIP}" "${NOTES}" "${WORK}/feed/v${NEW_VERSION}/"
    start_server

    # ---- 升级正例 ----
    OLD_PID=$(launch_old "${WORK}/install" "${WORK}/logs/upgrade.log" "${WORK}/logs/app-stdout.log")
    MAIN_EXE="${WORK}/install/${MAIN}"
    echo "旧版已启动（pid ${OLD_PID}），版本号 $(version "${WORK}/install/${BUNDLE}")，等待发现 → 下载 → 验签 → 安装 → 重启…"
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
    echo "安装目录的应用版本（应为 ${NEW_VERSION}）：$(version "${WORK}/install/${BUNDLE}")"
    if [[ "${STATUS}" != relaunched ]]; then
      echo '!!! 升级正例失败：没有等到应用重启成新版本'
      diagnose "${WORK}/logs/upgrade.log" "${WORK}/logs/app-stdout.log"
      exit 1
    fi
    if [[ "$(version "${WORK}/install/${BUNDLE}")" != "${NEW_VERSION}" ]]; then
      echo '!!! 升级正例失败：进程重启了，但安装目录里不是新版本'
      exit 1
    fi
    assert_arch "${MAIN_EXE}"
    L_FOUND=$(line_of '"type":"found"' "${WORK}/logs/upgrade.log")
    L_DOWNLOADED=$(line_of '"type":"downloaded"' "${WORK}/logs/upgrade.log")
    L_WILL_INSTALL=$(line_of '"type":"will-install"' "${WORK}/logs/upgrade.log")
    if [[ -z "${L_FOUND}" || -z "${L_DOWNLOADED}" || -z "${L_WILL_INSTALL}" ]] \
      || (( L_FOUND >= L_DOWNLOADED || L_DOWNLOADED >= L_WILL_INSTALL )); then
      echo '!!! 升级正例失败：事件日志里没有按顺序出现 found → downloaded → will-install'
      exit 1
    fi

    # ---- 反例三：Sparkle 拒绝被改坏一个字节的更新包，应用仍是旧版 ----
    TAMPERED="${WORK}/feed/v${NEW_VERSION}/${ZIP}"
    if (( $(stat -f%z "${TAMPERED}") <= 1000000 )); then
      echo '!!! 更新包比预期的小，没法在偏移 1000000 处改动'
      exit 1
    fi
    BEFORE=$(shasum -a 256 "${TAMPERED}" | cut -d' ' -f1)
    BYTE=$(dd if="${TAMPERED}" bs=1 skip=1000000 count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
    # shellcheck disable=SC2059 # Bash 3.2 printf needs the generated octal escape as its format.
    printf "$(printf '\\%03o' $(( (BYTE + 1) % 256 )))" | dd of="${TAMPERED}" bs=1 seek=1000000 conv=notrunc 2>/dev/null
    [[ "$(shasum -a 256 "${TAMPERED}" | cut -d' ' -f1)" != "${BEFORE}" ]]
    OLD_PID2=$(launch_old "${WORK}/install2" "${WORK}/logs/tamper.log" "${WORK}/logs/app-stdout2.log")
    TAMPER_STATUS=kept
    for _ in $(seq 1 40); do
      if ! kill -0 "${OLD_PID2}" 2>/dev/null; then
        TAMPER_STATUS=exited
        break
      fi
      if grep -q '"signature":true' "${WORK}/logs/tamper.log" 2>/dev/null; then
        TAMPER_STATUS=rejected
        break
      fi
      sleep 3
    done
    echo "篡改反例等待结束：${TAMPER_STATUS}"
    cat "${WORK}/logs/tamper.log" || true
    if [[ "${TAMPER_STATUS}" == rejected* ]]; then
      if [[ "$(version "${WORK}/install2/${BUNDLE}")" != "${OLD_VERSION}" ]]; then
        echo '!!! 篡改反例失败：更新包被拒绝了，但安装目录里的版本变了'
        exit 1
      fi
      echo '篡改反例通过：被改坏的更新包被拒绝，应用仍是旧版'
    else
      echo '!!! 篡改反例失败：被改坏一个字节的更新包没有被拒绝'
      diagnose "${WORK}/logs/tamper.log" "${WORK}/logs/app-stdout2.log"
      exit 1
    fi

    # ---- 收尾：构建产物里不含私钥 ----
    echo '收尾：扫描构建产物里有没有这次的私钥（应为 0）'
    ( set +e; pkill -f "${MAIN_EXE}" 2>/dev/null; pkill -f "${WORK}/install2/${BUNDLE}" 2>/dev/null )
    # grep 无命中时退出码是 1：那正是想要的结果，用 || true 吃掉，免得 pipefail + set -e 把成功路径杀掉。
    LEAKS=$( { grep -rlF -- "${SPARKLE_PRIVATE_KEY}" "${WORK}/feed" new old 2>/dev/null || true; } | wc -l | tr -d ' ')
    echo "含私钥的文件数：${LEAKS}"
    [[ "${LEAKS}" == 0 ]]
    echo 'sparkle-only 路径的真实升级测试全部通过'
    ;;

  *)
    echo "用法：bash $0 build-old | build-new | test" >&2
    exit 2
    ;;
esac
