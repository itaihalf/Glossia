@echo off
setlocal
cd /d "%~dp0"
title Glossia - Local Netlify Dev
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $bins=@((Get-Command node.exe -ErrorAction SilentlyContinue).Source); $bins+=@(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }); foreach($bin in $bins) { if ($bin -and [IO.File]::Exists($bin) -and (& $bin -p 'Number(process.versions.node.split(String.fromCharCode(46))[0])') -ge 22) { & $bin dev/netlify-setup.mjs; exit $LASTEXITCODE } }; throw 'Node.js 22.13 or later is required.'"
if errorlevel 1 pause
