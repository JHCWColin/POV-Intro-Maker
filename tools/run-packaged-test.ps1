# 打包版验收（模拟“没有安装 FFmpeg 的用户电脑”）：
# 把 PATH 精简为 Windows 系统目录，先确认 ffmpeg 不可被找到，再运行打包后的 exe 的 UI 测试脚本。
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'dist\POV-Intro-Maker-win32-x64\POV-Intro-Maker.exe'
$script = Join-Path $root 'tools\uitest\packaged.js'
$work = Join-Path (Split-Path -Parent $root) '_work'
$log = Join-Path $work 'packaged_log.txt'

$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
$found = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($found) { Write-Output ("FFMPEG STILL ON PATH: " + $found.Source); exit 2 }
Write-Output 'PATH check: ffmpeg is NOT resolvable (good)'
if (Test-Path (Join-Path $work 'test_out\packaged_export.mp4')) { Remove-Item (Join-Path $work 'test_out\packaged_export.mp4') }

$p = Start-Process -FilePath $exe -ArgumentList @('--ui-test', $script, '--out', (Join-Path $work 'ui_out'), '--verbose') -RedirectStandardOutput $log -RedirectStandardError (Join-Path $work 'packaged_err.txt') -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(540000)) { $p.Kill(); Write-Output 'TIMEOUT' }
Write-Output ("exit code: " + $p.ExitCode)
Get-Content $log | Select-String -Pattern '\[packaged\]|ui-test result' | ForEach-Object { $_.Line.Substring(0, [Math]::Min(1000, $_.Line.Length)) }
