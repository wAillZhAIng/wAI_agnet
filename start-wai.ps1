param(
  [switch]$Dev
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $Root ".env"
$EnvExample = Join-Path $Root ".env.example"

if (!(Test-Path $EnvFile) -and (Test-Path $EnvExample)) {
  Copy-Item $EnvExample $EnvFile
  Write-Host "[wAi] 已自动从 .env.example 生成 .env 配置文件" -ForegroundColor Cyan
}

function New-WaiRandomSecret {
  return (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))").Trim()
}

function Test-WeakSecret([string]$val) {
  if ([string]::IsNullOrWhiteSpace($val)) { return $true }
  $v = $val.Trim()
  if ($v.Length -lt 24) { return $true }
  $placeholders = @(
    "change-me-to-a-strong-random-secret",
    "change-me-to-a-different-strong-kms-key",
    "wai-local-hmac-secret-2026",
    "wai-local-kms-key-2026",
    "secret",
    "password"
  )
  return $placeholders -contains $v
}

function Ensure-WaiEnvSecrets([string]$Path) {
  if (!(Test-Path $Path)) {
    Set-Content -Path $Path -Value "" -Encoding UTF8
  }
  $lines = [System.Collections.Generic.List[string]]::new()
  foreach ($l in (Get-Content -Path $Path -Encoding UTF8)) { $lines.Add($l) }

  $authIdx = -1; $authVal = ""
  $kmsIdx = -1; $kmsVal = ""
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^\s*WAI_AUTH_SECRET=(.*)$') { $authIdx = $i; $authVal = $Matches[1].Trim() }
    if ($lines[$i] -match '^\s*WAI_KMS_KEY=(.*)$') { $kmsIdx = $i; $kmsVal = $Matches[1].Trim() }
  }

  $changed = $false
  if (Test-WeakSecret $authVal) {
    $authVal = New-WaiRandomSecret
    if ($authIdx -ge 0) { $lines[$authIdx] = "WAI_AUTH_SECRET=$authVal" } else { $lines.Add("WAI_AUTH_SECRET=$authVal") }
    $changed = $true
  }
  if ((Test-WeakSecret $kmsVal) -or ($kmsVal -eq $authVal)) {
    do { $kmsVal = New-WaiRandomSecret } while ($kmsVal -eq $authVal)
    if ($kmsIdx -ge 0) { $lines[$kmsIdx] = "WAI_KMS_KEY=$kmsVal" } else { $lines.Add("WAI_KMS_KEY=$kmsVal") }
    $changed = $true
  }

  if ($changed) {
    Set-Content -Path $Path -Value $lines -Encoding UTF8
    Write-Host "[wAi] 已为本机自动生成独立安全密钥并保存至 .env（无需手动记忆）" -ForegroundColor Cyan
  }
}

Ensure-WaiEnvSecrets -Path $EnvFile

# Load .env values into current process only if not already explicitly provided by OS/ops env
foreach ($line in (Get-Content -Path $EnvFile -Encoding UTF8)) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    $k = $Matches[1]
    $v = $Matches[2].Trim()
    if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
      $v = $v.Substring(1, $v.Length - 2)
    }
    if (-not [string]::IsNullOrEmpty($v) -and [string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable($k))) {
      [Environment]::SetEnvironmentVariable($k, $v, "Process")
    }
  }
}

$Port = if ($env:WAI_PORT) { $env:WAI_PORT } else { "3800" }

if ($Dev) {
  Write-Host "[wAi] 正在以开发模式启动 wAi 后端 ($Port) 与前端 (5178)..." -ForegroundColor Cyan
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\server'; npm run dev"
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\web'; npm run dev"
  Write-Host "[wAi] 开发界面地址: http://127.0.0.1:5178" -ForegroundColor Green
} else {
  if (!(Test-Path (Join-Path $Root "server\dist\index.js")) -or !(Test-Path (Join-Path $Root "web\dist\index.html"))) {
    Write-Host "[wAi] 首次运行，正在构建后端与前端..." -ForegroundColor Yellow
    npm --prefix "$Root\server" run build
    npm --prefix "$Root\web" run build
  }
  Write-Host "[wAi] 启动一体化服务: http://127.0.0.1:$Port" -ForegroundColor Green
  Set-Location "$Root\server"
  node dist/index.js
}
