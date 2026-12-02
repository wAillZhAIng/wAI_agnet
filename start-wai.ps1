param(
  [switch]$Dev
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (!(Test-Path (Join-Path $Root ".env")) -and (Test-Path (Join-Path $Root ".env.example"))) {
  Copy-Item (Join-Path $Root ".env.example") (Join-Path $Root ".env")
  Write-Host "[wAi] 已自动从 .env.example 生成 .env 配置文件" -ForegroundColor Cyan
}

if ($Dev) {
  Write-Host "[wAi] 正在以开发模式启动 wAi 后端 (3800) 与前端 (5178)..." -ForegroundColor Cyan
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\server'; npm run dev"
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\web'; npm run dev"
  Write-Host "[wAi] 开发界面地址: http://127.0.0.1:5178" -ForegroundColor Green
} else {
  if (!(Test-Path (Join-Path $Root "server\dist\index.js")) -or !(Test-Path (Join-Path $Root "web\dist\index.html"))) {
    Write-Host "[wAi] 首次运行，正在构建后端与前端..." -ForegroundColor Yellow
    npm --prefix "$Root\server" run build
    npm --prefix "$Root\web" run build
  }
  Write-Host "[wAi] 启动一体化服务: http://127.0.0.1:3800" -ForegroundColor Green
  Set-Location "$Root\server"
  node dist/index.js
}
