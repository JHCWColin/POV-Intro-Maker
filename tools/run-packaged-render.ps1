# 用打包后的 exe（PATH 里没有 FFmpeg）重新渲染已认可的成片工程，输出到 _work\test_out\film_repro.mp4
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$work = Join-Path (Split-Path -Parent $root) '_work'
$exe = Join-Path $root 'dist\POV-Intro-Maker-win32-x64\POV-Intro-Maker.exe'
$job = Join-Path $work 'film_repro_job.json'
$log = Join-Path $work 'film_repro_log.txt'

$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Write-Output 'FFMPEG ON PATH - abort'; exit 2 }
if (Test-Path $log) { Remove-Item $log }
$p = Start-Process -FilePath $exe -ArgumentList @('--render', $job, '--log', $log) -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(900000)) { $p.Kill(); Write-Output 'TIMEOUT' }
Write-Output ("exit code: " + $p.ExitCode)
Get-Content $log | Select-Object -Last 3
