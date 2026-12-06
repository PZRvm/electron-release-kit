# CI 启动冒烟的 Windows 部分：静默安装刚构建出的安装包，启动一次，等应用自己正常退出。
# 由 scripts/smoke.mjs 调用：-Installer 是安装包路径，-QuitAfterMs 与环境变量 ERK_EXAMPLE_QUIT_AFTER_MS 一致。
param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [int]$QuitAfterMs = 8000
)
$ErrorActionPreference = 'Stop'

$target = Join-Path $env:RUNNER_TEMP 'erk-smoke'
# electron-builder 的 NSIS 安装包支持静默安装；/D 指定安装目录，它必须是最后一个参数且不能加引号。
# 用 Start-Process -Wait 等整个安装过程结束（包括安装程序拉起的子进程）：
# 直接启动安装程序并只等它自己退出时，arm64 的安装包不会返回。
Start-Process -Wait -FilePath $Installer -ArgumentList "/S /D=$target"
$app = Get-ChildItem $target -Filter 'ERK Example.exe' -Recurse | Select-Object -First 1
if (-not $app) { throw "安装目录里没有找到应用：$target" }

# 应用带着 ERK_EXPECT_ARCH / ERK_EXAMPLE_QUIT_AFTER_MS 启动（从本进程的环境继承）：
# 架构不符或页面加载失败时以非零码退出，页面加载成功后到点自动正常退出。
$process = Start-Process -FilePath $app.FullName -PassThru
if (-not $process.WaitForExit($QuitAfterMs + 90000)) {
  Stop-Process -Id $process.Id -Force
  throw '应用没有在限定时间内退出'
}
if ($process.ExitCode -ne 0) { throw "应用退出码：$($process.ExitCode)" }
