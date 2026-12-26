param([switch]$Release)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Version = if ($env:VERSION) { $env:VERSION } else { '0.1.0' }
$SkipNative = $env:SKIP_NATIVE -eq '1'

$Blood = $null
if (-not $SkipNative) {
  $cmd = Get-Command blood -ErrorAction SilentlyContinue
  if ($cmd) {
    $Blood = $cmd.Source
  } elseif (Test-Path "$env:USERPROFILE\.blood\bin\blood.exe") {
    $Blood = "$env:USERPROFILE\.blood\bin\blood.exe"
  } else {
    throw 'Missing prerequisite: blood (on PATH or %USERPROFILE%\.blood\bin\blood.exe). Set SKIP_NATIVE=1 for a placeholder package.'
  }
  $clang = Get-Command clang -ErrorAction SilentlyContinue
  if (-not $clang) {
    throw 'Missing prerequisite: clang >= 19. Set SKIP_NATIVE=1 for a placeholder package.'
  }
  $ver = (& clang --version 2>&1 | Select-Object -First 1) -join ' '
  if ($ver -notmatch 'version\s+(\d+)') {
    throw "Missing prerequisite: clang >= 19 (could not parse: $ver)"
  }
  if ([int]$Matches[1] -lt 19) {
    throw "Missing prerequisite: clang >= 19 (found: $ver)"
  }
}

Push-Location (Join-Path $Root 'blood-app')
try {
  $dist = Join-Path $Root 'dist'
  New-Item -ItemType Directory -Force -Path $dist | Out-Null
  $stage = Join-Path (Get-Location) 'dist'
  New-Item -ItemType Directory -Force -Path $stage | Out-Null

  $installPs1 = @'
$ErrorActionPreference = 'Stop'
$targetDir = Join-Path $env:LOCALAPPDATA 'Programs\BloodConduit'
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
$exe = Join-Path $PSScriptRoot 'blood-conduit.exe'
if (-not (Test-Path $exe)) { throw 'blood-conduit.exe not found next to install.ps1' }
$dest = Join-Path $targetDir 'blood-conduit.exe'
Copy-Item -Force $exe $dest
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
$lnk = Join-Path $startMenu 'Blood Conduit.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnk)
$shortcut.TargetPath = $dest
$shortcut.WorkingDirectory = $targetDir
$shortcut.Save()
Write-Host "Installed to $dest"
Write-Host "Run: $dest"
'@
  Set-Content -Path (Join-Path $stage 'install.ps1') -Value $installPs1 -Encoding UTF8

  $files = @((Join-Path $stage 'install.ps1'))
  if ($SkipNative) {
    $readme = @"
# Blood Conduit $Version (placeholder package)

Native binary was not built (SKIP_NATIVE=1 or prerequisites unavailable).
Required to build natively: blood (v0.0.23) and clang >= 19 (plus Vulkan / D3D12 toolchain).

Once built, run .\install.ps1 to install into `%LOCALAPPDATA%\Programs\BloodConduit`.
"@
    $files += (Join-Path $stage 'README.md')
    Set-Content -Path (Join-Path $stage 'README.md') -Value $readme -Encoding UTF8
  } else {
    $buildArgs = @('build', 'bloodconduit.main', '-o', 'dist\blood-conduit.exe')
    if ($Release -or $env:RELEASE -eq '1') { $buildArgs += '--release' }
    & $Blood @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "blood build failed with exit code $LASTEXITCODE" }
    $exePath = Join-Path $stage 'blood-conduit.exe'
    if (-not (Test-Path $exePath)) { throw 'blood build did not produce dist\blood-conduit.exe' }
    $readme = @"
# Blood Conduit $Version

Native Blood Conduit client for Hermes Agent dashboards.

Run .\install.ps1 to install to `%LOCALAPPDATA%\Programs\BloodConduit` and create a Start Menu shortcut, then run:

  `%LOCALAPPDATA%\Programs\BloodConduit\blood-conduit.exe`
"@
    $files += $exePath, (Join-Path $stage 'README.md')
    Set-Content -Path (Join-Path $stage 'README.md') -Value $readme -Encoding UTF8
  }

  $zip = Join-Path $dist "blood-conduit-$Version-windows-x86_64.zip"
  Compress-Archive -Path $files -DestinationPath $zip -Force
  Write-Host "Packaged: $zip"
} finally {
  Pop-Location
}
