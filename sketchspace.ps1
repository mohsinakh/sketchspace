[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet('start', 'stop', 'status', 'restart')]
  [string]$Action = 'start',

  [ValidateRange(1, 65535)]
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

$projectRoot = $PSScriptRoot
$runtimeDirectory = Join-Path $projectRoot '.sketchspace-runtime'
$stateFile = Join-Path $runtimeDirectory 'server.json'
$outputLog = Join-Path $runtimeDirectory 'server.log'
$errorLog = Join-Path $runtimeDirectory 'server-error.log'
$runnerFile = Join-Path $runtimeDirectory 'run-server.cmd'
$listenAddress = 'localhost'
$browserHost = 'localhost'

function Read-ServerState {
  if (-not (Test-Path -LiteralPath $stateFile)) {
    return $null
  }

  try {
    return Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
  }
  catch {
    Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    return $null
  }
}

function Get-ManagedProcess {
  $state = Read-ServerState
  if (-not $state -or -not $state.processId) {
    return $null
  }

  return Get-Process -Id ([int]$state.processId) -ErrorAction SilentlyContinue
}

function Test-SketchspaceEndpoint {
  param([int]$TargetPort)

  $client = [System.Net.Http.HttpClient]::new()
  $client.Timeout = [TimeSpan]::FromSeconds(3)
  try {
    $response = $client.GetAsync("http://$($browserHost):$TargetPort/").GetAwaiter().GetResult()
    return [int]$response.StatusCode -ge 200 -and [int]$response.StatusCode -lt 500
  }
  catch {
    return $false
  }
  finally {
    $client.Dispose()
  }
}

function Stop-Sketchspace {
  $state = Read-ServerState
  $process = Get-ManagedProcess

  if ($process) {
    & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
    try {
      Wait-Process -Id $process.Id -Timeout 10 -ErrorAction SilentlyContinue
    }
    catch {
      # The process has already exited.
    }
    Write-Host "Sketchspace stopped."
  }
  elseif ($state -and (Test-SketchspaceEndpoint -TargetPort ([int]$state.port))) {
    Write-Host "Sketchspace is running, but it was not started by this controller."
  }
  else {
    Write-Host "Sketchspace is not running."
  }

  Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
}

function Start-Sketchspace {
  New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null

  $state = Read-ServerState
  $process = Get-ManagedProcess
  if ($process) {
    $runningPort = [int]$state.port
    Write-Host "Sketchspace is already running at http://$($browserHost):$runningPort/ (PID $($process.Id))."
    return
  }

  if (Test-SketchspaceEndpoint -TargetPort $Port) {
    Write-Host "Sketchspace is already available at http://$($browserHost):$Port/."
    Write-Host "It was not started by this controller, so use its original terminal to stop it."
    return
  }

  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $nodeCommand) {
    throw 'Node.js was not found. Install Node.js or add node.exe to PATH.'
  }

  $vinextCli = Join-Path $projectRoot 'node_modules\vinext\dist\cli.js'
  if (-not (Test-Path -LiteralPath $vinextCli)) {
    throw 'Sketchspace dependencies are missing. Run npm install in the project folder first.'
  }

  @(
    '@echo off'
    'cd /d "' + $projectRoot + '"'
    '"' + $nodeCommand.Source + '" "' + $vinextCli + '" dev --host ' + $listenAddress + ' --port ' + $Port + ' 1>>"' + $outputLog + '" 2>>"' + $errorLog + '"'
  ) | Set-Content -LiteralPath $runnerFile -Encoding ASCII

  $commandLine = '"' + $env:ComSpec + '" /d /s /c ""' + $runnerFile + '""'
  $createResult = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = $commandLine
    CurrentDirectory = $projectRoot
  }
  if ($createResult.ReturnValue -ne 0) {
    throw "Windows could not start Sketchspace. Process creation returned code $($createResult.ReturnValue)."
  }
  $process = Get-Process -Id ([int]$createResult.ProcessId)

  @{
    processId = $process.Id
    port = $Port
    startedAt = (Get-Date).ToString('o')
    projectRoot = $projectRoot
  } | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8

  for ($attempt = 0; $attempt -lt 10; $attempt++) {
    Start-Sleep -Milliseconds 500
    $process.Refresh()
    if ($process.HasExited) {
      $details = if (Test-Path -LiteralPath $errorLog) {
        (Get-Content -LiteralPath $errorLog -Tail 20) -join [Environment]::NewLine
      }
      else {
        'No error log was produced.'
      }
      Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
      throw "Sketchspace stopped during startup.$([Environment]::NewLine)$details"
    }

    if (Test-SketchspaceEndpoint -TargetPort $Port) {
      Write-Host "Sketchspace is running in the background."
      Write-Host "Open: http://$($browserHost):$Port/"
      Write-Host "PID: $($process.Id)"
      Write-Host "Logs: $outputLog"
      return
    }
  }

  Write-Host "Sketchspace is starting in the background."
  Write-Host "Open in about a minute: http://$($browserHost):$Port/"
  Write-Host "PID: $($process.Id)"
  Write-Host "Logs: $outputLog"
}

switch ($Action) {
  'start' {
    Start-Sketchspace
  }
  'stop' {
    Stop-Sketchspace
  }
  'status' {
    $state = Read-ServerState
    $process = Get-ManagedProcess
    if ($process) {
      $runningPort = [int]$state.port
      $endpointStatus = if (Test-SketchspaceEndpoint -TargetPort $runningPort) { 'ready' } else { 'starting' }
      Write-Host "Sketchspace is $endpointStatus at http://$($browserHost):$runningPort/ (PID $($process.Id))."
    }
    elseif (Test-SketchspaceEndpoint -TargetPort $Port) {
      Write-Host "Sketchspace is available at http://$($browserHost):$Port/, but it was not started by this controller."
    }
    else {
      Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
      Write-Host "Sketchspace is not running."
    }
  }
  'restart' {
    Stop-Sketchspace
    Start-Sketchspace
  }
}
