# Fetch a pinned portable Node.js into .tools\node (no admin rights needed).
# Called by install.bat. Idempotent: does nothing when the pinned version is already there.
param(
  [string]$Version = '26.14.0',
  [string]$Dest = (Join-Path $PSScriptRoot '..\.tools\node')
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Dest = [IO.Path]::GetFullPath($Dest)
$nodeExe = Join-Path $Dest 'node.exe'
if (Test-Path $nodeExe) {
  $have = (& $nodeExe --version).Trim()
  if ($have -eq "v$Version") { Write-Host "    node $have already in $Dest"; exit 0 }
  Write-Host "    replacing node $have with v$Version"
}

$name = "node-v$Version-win-x64"
$base = "https://nodejs.org/dist/v$Version"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("vthink-node-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  $zip = Join-Path $tmp "$name.zip"
  Write-Host "    downloading $base/$name.zip"
  Invoke-WebRequest -UseBasicParsing -Uri "$base/$name.zip" -OutFile $zip
  $sums = (Invoke-WebRequest -UseBasicParsing -Uri "$base/SHASUMS256.txt").Content
  $line = ($sums -split "`n") | Where-Object { $_ -match "\s$name\.zip\s*$" } | Select-Object -First 1
  if (-not $line) { throw "checksum for $name.zip not found" }
  $expected = ($line -split '\s+')[0].ToLower()
  $actual = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
  if ($expected -ne $actual) { throw "checksum mismatch: $actual != $expected" }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  New-Item -ItemType Directory -Path (Split-Path $Dest) -Force | Out-Null
  Move-Item (Join-Path $tmp $name) $Dest
  Write-Host "    node $((& $nodeExe --version).Trim()) installed in $Dest"
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
