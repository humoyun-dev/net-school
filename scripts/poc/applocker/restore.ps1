#Requires -RunAsAdministrator
#Requires -PSEdition Desktop
# P2h spike: apply.ps1 o'zgarishlarini qaytaradi. apply.ps1 yarmida yiqilgan bo'lsa ham, qayta-qayta ham ishlatish mumkin.
$ErrorActionPreference = "Stop"

$statePath = Join-Path $PSScriptRoot "state.json"
# state.json yo'q: apply.ps1 hech narsa o'zgartirmagan, demak mavjud siyosat bizniki emas va unga tegilmaydi.
if (-not (Test-Path $statePath)) { Write-Host "state.json yo'q: qaytaradigan narsa yo'q, hech narsa o'zgartirilmadi."; exit 0 }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json

$clearPath = Join-Path $PSScriptRoot "clear.xml"
Set-Content -Path $clearPath -Encoding UTF8 -Value @"
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Msi" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Script" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Dll" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Appx" EnforcementMode="NotConfigured" />
</AppLockerPolicy>
"@

# Tozalash xizmat ISHLAB TURGANDA qo'llanishi kerak, aks holda eski qoidalar amalda qolishi mumkin.
sc.exe start appidsvc
if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1056) { Write-Warning "sc.exe start appidsvc: kod $LASTEXITCODE" }

try {
    Set-AppLockerPolicy -XmlPolicy $clearPath
    Write-Host "Siyosat tozalandi: $(Get-Date -Format 'HH:mm:ss')"
}
catch {
    Write-Warning "Set-AppLockerPolicy: $($_.Exception.ToString())"
}

$local = [xml]((Get-AppLockerPolicy -Local -Xml) -join "`n")
if (@($local.SelectNodes("//RuleCollection/*") | Where-Object { $_.LocalName -like "*Rule" }).Count -gt 0) {
    Write-Host "XATO: lokal siyosatda qoidalar qoldi. Xizmat sozlamasiga tegilmadi, state.json saqlandi. Qayta ishga tushiring." -ForegroundColor Red
    exit 1
}

Read-Host "O'quvchi oynasida dastur ochilishini kuting (kamida 60 soniya), keyin Enter bosing" | Out-Null

sc.exe config appidsvc start= $($state.appIdStartType)
if ($LASTEXITCODE -ne 0) {
    Write-Host "XATO: AppIDSvc start turi qaytmadi (kod $LASTEXITCODE, kerak: $($state.appIdStartType)). state.json saqlandi." -ForegroundColor Red
    exit 1
}
if (-not $state.appIdWasRunning) {
    sc.exe stop appidsvc
    # AppIDSvc himoyalangan xizmat: to'xtatish rad etilishi mumkin. Start turi qaytgan, reboot'dan keyin avvalgidek.
    if ($LASTEXITCODE -ne 0) { Write-Warning "sc.exe stop appidsvc: kod $LASTEXITCODE (runbook'ga yozing)" }
}

(Get-AppLockerPolicy -Effective -Xml) -join "`n" | Set-Content -Path (Join-Path $PSScriptRoot "effective-after.xml") -Encoding UTF8
Remove-Item (Join-Path $PSScriptRoot "whoami.exe") -Force -ErrorAction SilentlyContinue
Move-Item $statePath (Join-Path $PSScriptRoot "state.restored.json") -Force
Get-Service AppIDSvc | Format-Table Name, Status, StartType -AutoSize
Write-Host "Qaytarildi."
