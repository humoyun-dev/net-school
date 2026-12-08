#Requires -RunAsAdministrator
#Requires -PSEdition Desktop
# P2h spike, MDM bridge usuli (runbook 17-qator): Home'da AppLocker cmdlet'lari yo'q. Faqat EXE qoidalari qo'llanadi,
# o'quvchi qo'lda tekshiradi, keyin har holda olib tashlanadi. CIM yozuvlari SYSTEM vazifasi bilan; uning skripti
# faqat administratorlar yozadigan %ProgramFiles%\NetSchool-spike ichida.
$ErrorActionPreference = "Stop"
$spike = Join-Path $env:ProgramFiles "NetSchool-spike"
$log = Join-Path $env:USERPROFILE "Downloads\netschool-applocker-mdm.log"
$ns = "root\cimv2\mdm\dmmap"
$class = "MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03"
$files = @()
$changed = $false
$service = $null
Start-Transcript -Path $log | Out-Null

function Invoke-AsSystem([string]$mode) {
    $out = Join-Path $spike "mdm-$mode.txt"
    Remove-Item $out -Force -ErrorAction SilentlyContinue
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$spike\mdm-step.ps1`" -Mode $mode"
    Register-ScheduledTask -TaskName "ns-sinov" -Action $action -User "SYSTEM" -Force | Out-Null
    Start-ScheduledTask -TaskName "ns-sinov"
    for ($i = 0; $i -lt 90 -and -not (Test-Path $out); $i++) { Start-Sleep -Seconds 1 }
    Start-Sleep -Seconds 1
    Unregister-ScheduledTask -TaskName "ns-sinov" -Confirm:$false
    if (-not (Test-Path $out)) { return "XATO: SYSTEM vazifasi javob bermadi" }
    return (Get-Content $out -Raw).Trim()
}

try {
    if (-not (Test-Path (Join-Path $spike "rules.xml"))) { throw "rules.xml topilmadi: avval prepare.ps1 bajarilishi kerak." }
    $os = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion"
    Write-Host "Nashr: $($os.EditionID), build $($os.CurrentBuild).$($os.UBR)"
    Write-Host "AppLocker CIM klasslari:"
    $classes = @(Get-CimClass -Namespace $ns -ClassName "*AppLocker*" -ErrorAction SilentlyContinue | ForEach-Object { $_.CimClassName })
    $classes | ForEach-Object { Write-Host "  $_" }
    if ($classes -notcontains $class) { throw "$class klassi yo'q. Hech narsa o'zgartirilmadi." }
    if (Get-ChildItem "$env:windir\System32\AppLocker\MDM" -Recurse -File -ErrorAction SilentlyContinue) {
        throw "MDM siyosati allaqachon bor. Hech narsa o'zgartirilmadi."
    }
    $user = (Get-CimInstance Win32_ComputerSystem).UserName
    $sid = (New-Object System.Security.Principal.NTAccount $user).Translate([System.Security.Principal.SecurityIdentifier]).Value
    if (@(Get-LocalGroupMember -SID "S-1-5-32-544" | ForEach-Object { $_.SID.Value }) -contains $sid) {
        throw "$user administrator: taqiq unga ta'sir qilmaydi."
    }
    $downloads = Join-Path (Get-CimInstance Win32_UserProfile -Filter "SID='$sid'").LocalPath "Downloads"
    $exe = Join-Path $downloads "ns-sinov.exe"
    Copy-Item "$env:windir\System32\cmd.exe" $exe -Force
    $files = @($exe)

    Set-Content -Path (Join-Path $spike "mdm-step.ps1") -Encoding UTF8 -Value @'
param([ValidateSet("apply", "remove")][string]$Mode)
$ErrorActionPreference = "Stop"
$ns = "root\cimv2\mdm\dmmap"
$class = "MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03"
try {
    if ($Mode -eq "apply") {
        [xml]$rules = Get-Content (Join-Path $PSScriptRoot "rules.xml") -Raw -Encoding UTF8
        $policy = [System.Net.WebUtility]::HtmlEncode($rules.SelectSingleNode("//RuleCollection[@Type='Exe']").OuterXml)
        New-CimInstance -Namespace $ns -ClassName $class -Property @{
            ParentID = "./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchoolSpike"; InstanceID = "EXE"; Policy = $policy } | Out-Null
    }
    else {
        Get-CimInstance -Namespace $ns -ClassName $class | Where-Object { $_.ParentID -like "*NetSchoolSpike" } | Remove-CimInstance
    }
    "OK" | Set-Content (Join-Path $PSScriptRoot "mdm-$Mode.txt")
}
catch { "XATO: $($_.Exception.Message)" | Set-Content (Join-Path $PSScriptRoot "mdm-$Mode.txt") -Encoding UTF8 }
'@

    $service = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\AppIDSvc"
    $started = Get-Date
    $changed = $true
    $result = Invoke-AsSystem "apply"
    Write-Host "Qo'llash: $result" -ForegroundColor Cyan
    if ($result -ne "OK") { throw "Qoida yozilmadi." }
    sc.exe config appidsvc start= auto
    sc.exe start appidsvc
    Write-Host "30 soniya kutilmoqda..."
    Start-Sleep -Seconds 30
    Write-Host "MDM siyosat fayllari: $(@(Get-ChildItem "$env:windir\System32\AppLocker\MDM" -Recurse -File -ErrorAction SilentlyContinue).Count)"

    Write-Host ""
    Write-Host "ENDI SHU OYNANI YOPMASDAN: Downloads -> ns-sinov.exe ni ikki marta bosing (kutilgan: bloklandi)." -ForegroundColor Yellow
    Write-Host "Pusk menyusi va Chrome/Edge ham ochilishini tekshiring." -ForegroundColor Yellow
    Read-Host "Tekshirib bo'lgach Enter bosing" | Out-Null

    $found = Get-WinEvent -FilterHashtable @{ LogName = "Microsoft-Windows-AppLocker/EXE and DLL"; Id = 8004; StartTime = $started } -ErrorAction SilentlyContinue
    Write-Host "Bloklanganlar (jurnal):" -ForegroundColor Cyan
    if ($found) { $found | Sort-Object TimeCreated | ForEach-Object { Write-Host "  $($_.TimeCreated.ToString('HH:mm:ss')) $($_.Message)" } }
    else { Write-Host "  hech narsa bloklanmagan" }
}
catch {
    Write-Host "TO'XTADI: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    if ($changed) {
        $result = Invoke-AsSystem "remove"
        Write-Host "Olib tashlash: $result" -ForegroundColor Cyan
        Read-Host "ns-sinov.exe ni YANA oching (1 daqiqagacha kutish mumkin; endi ochilishi kerak), keyin Enter bosing" | Out-Null
        $start = switch ($service.Start) { 2 { "auto" } 3 { "demand" } 4 { "disabled" } default { "demand" } }
        sc.exe config appidsvc start= $start
        Write-Host "Qolgan MDM fayllari: $(@(Get-ChildItem "$env:windir\System32\AppLocker\MDM" -Recurse -File -ErrorAction SilentlyContinue).Count)"
    }
    $files | ForEach-Object { Remove-Item $_ -Force -ErrorAction SilentlyContinue }
    Write-Host "Tugadi. Shu oynadagi matnning hammasini yuboring."
    Stop-Transcript | Out-Null
}
