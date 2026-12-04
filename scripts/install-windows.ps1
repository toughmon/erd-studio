# ERD Studio 최신 버전을 내려받아 설치한다 (관리자 권한 필요 없음, 사용자 계정에 설치).
#   irm https://raw.githubusercontent.com/toughmon/red-studio/main/scripts/install-windows.ps1 | iex
#
# PowerShell로 받은 파일에는 "인터넷에서 받은 파일" 표시가 붙지 않아 SmartScreen 경고가 뜨지 않는다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$url = 'https://github.com/toughmon/red-studio/releases/download/latest/ERD-Studio-windows-setup.exe'
$setup = Join-Path $env:TEMP 'ERD-Studio-setup.exe'
$exe = Join-Path $env:LOCALAPPDATA 'ERD Studio\erd-studio.exe'

# 실패는 눈에 띄게 알린다 (조용히 끝나면 예전 앱을 새 버전으로 착각한다)
function Fail($message) {
  Write-Host ''
  Write-Host '==================================================' -ForegroundColor Red
  Write-Host " 설치하지 못했습니다: $message" -ForegroundColor Red
  Write-Host ' 지금 쓰는 ERD Studio는 예전 버전 그대로입니다.' -ForegroundColor Red
  Write-Host '==================================================' -ForegroundColor Red
  throw $message
}

function VersionOf($path) {
  if (Test-Path $path) { return (Get-Item $path).VersionInfo.ProductVersion }
  return $null
}

Write-Host 'ERD Studio 내려받는 중…'
try {
  Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing
} catch {
  Fail "내려받기 실패 ($($_.Exception.Message))"
}
try {
  $new = VersionOf $setup
  $old = VersionOf $exe
  if ($old) { Write-Host "설치된 버전: $old → 새 버전: $new" } else { Write-Host "새 버전: $new" }

  # 실행 중이면 먼저 닫는다 (저장하지 않은 내용이 있으면 앱이 물어본다)
  $running = Get-Process -Name 'erd-studio' -ErrorAction SilentlyContinue
  if ($running) {
    Write-Host '실행 중인 ERD Studio를 닫는 중…'
    $running | ForEach-Object { [void]$_.CloseMainWindow() }
    for ($i = 1; $i -le 120; $i++) {
      if (-not (Get-Process -Name 'erd-studio' -ErrorAction SilentlyContinue)) { break }
      if ($i -eq 5) { Write-Host 'ERD Studio에 저장 확인 창이 떠 있으면 답해 주세요 (2분까지 기다립니다)…' }
      Start-Sleep -Seconds 1
    }
    if (Get-Process -Name 'erd-studio' -ErrorAction SilentlyContinue) {
      Fail 'ERD Studio가 아직 실행 중입니다. 앱을 닫은 뒤 설치 명령을 다시 실행하세요'
    }
  }

  Write-Host '설치하는 중…'
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { Fail "설치 프로그램이 실패했습니다 (코드 $($p.ExitCode))" }

  $installed = VersionOf $exe
  if (-not $installed) { Fail "설치 위치에서 앱을 찾지 못했습니다 ($exe)" }
  # 설치 파일과 앱의 버전 표기 형식이 조금 다를 수 있으므로, 예전 버전이 그대로 남았는지만 본다
  if ($old -and $new -and $old -ne $new -and $installed -eq $old) {
    Fail "설치 뒤에도 예전 버전($old)이 그대로입니다"
  }
  Write-Host ''
  Write-Host "설치했습니다: ERD Studio $installed" -ForegroundColor Green
  Write-Host '시작 메뉴에서 ERD Studio를 여세요. 앱 아래 상태 표시줄 오른쪽에서 버전을 확인할 수 있습니다.'
} finally {
  Remove-Item $setup -ErrorAction SilentlyContinue
}
