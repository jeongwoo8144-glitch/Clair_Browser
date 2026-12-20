# Clair 바탕화면 바로가기 만들기
# 사용법: npm run dist 후, 이 폴더에서  powershell -ExecutionPolicy Bypass -File .\make-shortcut.ps1
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'dist\Clair-win32-x64\Clair.exe'
if (-not (Test-Path $exe)) { throw "exe가 없습니다: $exe  (먼저 npm run dist 실행)" }
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'Clair.lnk'
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnk)
$sc.TargetPath = $exe
$sc.WorkingDirectory = Split-Path $exe
$sc.IconLocation = "$exe,0"
$sc.Description = 'Clair'
$sc.Save()
Write-Host "바로가기 생성 완료: $lnk"
foreach ($scope in 'User','Machine') {
  if ([Environment]::GetEnvironmentVariable('ELECTRON_RUN_AS_NODE', $scope)) {
    Write-Warning "ELECTRON_RUN_AS_NODE 환경변수가 $scope 범위에 설정돼 있어 더블클릭 실행이 안 될 수 있습니다. 삭제하세요."
  }
}
