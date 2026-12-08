# 升级测试在 Windows 上的两件事：把旧版静默安装到指定目录；报告已安装主程序的路径、版本与运行状态。
# 由 test/fixtures/upgrade-electron-updater.mjs 调用，结果以一行 JSON 输出到标准输出。
#   -Action install：静默安装 -Installer 指定的安装包到 -Target，装完必须找得到主程序
#   -Action query ：只报告 -Target 里已安装应用的状态。更新进行中安装目录会短暂没有主程序，此时各字段为空，不算错误
param(
  [Parameter(Mandatory = $true)][ValidateSet('install', 'query')][string]$Action,
  [string]$Installer,
  [Parameter(Mandatory = $true)][string]$Target
)
$ErrorActionPreference = 'Stop'

if ($Action -eq 'install') {
  if (-not $Installer) { throw 'install 需要用 -Installer 指定安装包' }
  # electron-builder 的 NSIS 安装包支持静默安装；/D 指定安装目录，它必须是最后一个参数且不能加引号。
  # Start-Process -Wait 等整个安装过程结束（包括安装程序拉起的子进程）：直接启动安装程序并只等它自己退出时，arm64 的安装包不会返回。
  Start-Process -Wait -FilePath $Installer -ArgumentList "/S /D=$Target"
}

$app = Get-ChildItem $Target -Filter 'ERK Example.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $app -and $Action -eq 'install') { throw "安装目录里没有找到应用：$Target" }
$running = @()
if ($app) {
  $running = @(Get-Process -Name 'ERK Example' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app.FullName })
}
@{
  exe = if ($app) { $app.FullName } else { $null }
  productVersion = if ($app) { $app.VersionInfo.ProductVersion } else { $null }
  running = ($running.Count -gt 0)
} | ConvertTo-Json -Compress
