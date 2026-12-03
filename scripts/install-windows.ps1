# ERD Studio 최신 버전을 내려받아 설치한다 (관리자 권한 필요 없음, 사용자 계정에 설치).
#   irm https://raw.githubusercontent.com/toughmon/red-studio/main/scripts/install-windows.ps1 | iex
#
# PowerShell로 받은 파일에는 "인터넷에서 받은 파일" 표시가 붙지 않아 SmartScreen 경고가 뜨지 않는다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$url = 'https://github.com/toughmon/red-studio/releases/download/latest/ERD-Studio-windows-setup.exe'
$setup = Join-Path $env:TEMP 'ERD-Studio-setup.exe'

Write-Host 'ERD Studio 내려받는 중…'
Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing
try {
  Write-Host '설치하는 중…'
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "설치 실패 (코드 $($p.ExitCode))" }
  Write-Host '설치했습니다. 시작 메뉴에서 ERD Studio를 여세요.'
} finally {
  Remove-Item $setup -ErrorAction SilentlyContinue
}
