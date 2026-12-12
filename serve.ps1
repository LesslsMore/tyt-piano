# 卡林巴练习器 · 本地静态服务器
#
# 用法：
#   pwsh -File serve.ps1              # 默认 8080
#   pwsh -File serve.ps1 -Port 8099   # 指定端口
#
# 手机访问的两种方式见下方输出。

param([int]$Port = 8080)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# ---- 找 python ----
$py = $null
foreach ($c in @('python','python3','py')) {
  $cmd = Get-Command $c -ErrorAction SilentlyContinue
  if ($cmd) { $py = $cmd.Source; break }
}
if (-not $py) {
  Write-Host "未找到 Python。请安装 Python，或改用 npx serve 之类。" -ForegroundColor Red
  exit 1
}

# ---- 本机局域网 IP ----
$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
         Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
         Select-Object -ExpandProperty IPAddress -Unique)

$lanIp = $ips | Where-Object {
  $p = Get-NetIPAddress -IPAddress $_ -ErrorAction SilentlyContinue | Select-Object -First 1
  $p -and $p.InterfaceAlias -match 'WLAN|Wi-Fi|以太网|Ethernet'
} | Select-Object -First 1
if (-not $lanIp) { $lanIp = $ips | Select-Object -First 1 }

# ---- 端口占用检查 ----
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  $addr = ($busy | Select-Object -First 1).LocalAddress
  Write-Host "端口 $Port 已被占用（绑定在 $addr）。" -ForegroundColor Yellow
  if ($addr -eq '127.0.0.1' -or $addr -eq '::1') {
    Write-Host "  ↑ 只绑了本机地址，手机访问不到！先结束该进程再运行本脚本。" -ForegroundColor Yellow
  }
  Write-Host "  占用进程 PID: $((($busy | Select-Object -First 1).OwningProcess))"
  exit 1
}

Write-Host ""
Write-Host "  卡林巴练习器 · 本地预览" -ForegroundColor Cyan
Write-Host "  ──────────────────────────────────────────────"
Write-Host "  电脑：   http://localhost:$Port/"
if ($lanIp) {
  Write-Host "  手机：   http://${lanIp}:$Port/" -ForegroundColor Green
}
Write-Host "  ──────────────────────────────────────────────"
Write-Host "  手机打不开？两个常见原因：" -ForegroundColor DarkGray
Write-Host "   1. 服务只绑了 127.0.0.1 —— 本脚本已绑 0.0.0.0，正常不会发生"
Write-Host "   2. Windows 防火墙拦了入站 —— 弹窗时选「允许访问」"
Write-Host ""
Write-Host "  绕开防火墙的办法（手机已开无线 ADB 时）：" -ForegroundColor DarkGray
Write-Host "     adb -s <序列号> reverse tcp:$Port tcp:$Port"
Write-Host "     然后手机浏览器打开  http://127.0.0.1:$Port/"
Write-Host "     ↑ 这条走 ADB 隧道，不经过防火墙；而且手机上的 localhost"
Write-Host "       属于安全上下文，PWA / Service Worker 也能正常注册。"
Write-Host ""
Write-Host "  按 Ctrl+C 停止。"
Write-Host ""

Set-Location $root
& $py -m http.server $Port --bind 0.0.0.0
