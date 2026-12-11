# Run the portable Redis server in this terminal. Ctrl+C requests a clean shutdown.
$ErrorActionPreference = 'Stop'
$localDir = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
$binDir = Join-Path $localDir 'redis-runtime'
$redisExe = Get-ChildItem -LiteralPath $binDir -Filter 'redis-server.exe' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$redisExe) { throw 'Extract the portable Redis distribution under .local/redis-runtime, or start the Compose redis service.' }
$dataDir = Join-Path $localDir 'redis-data'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
Push-Location -LiteralPath $dataDir
try {
  & $redisExe.FullName --bind 127.0.0.1 --port 6379 --appendonly yes --appendfsync everysec --maxmemory-policy noeviction
  if ($LASTEXITCODE -ne 0) { throw 'Redis exited with an error.' }
} finally { Pop-Location }
