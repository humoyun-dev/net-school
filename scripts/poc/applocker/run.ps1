#Requires -RunAsAdministrator
#Requires -PSEdition Desktop
# P2h spike, bitta o'tishda: qo'llash -> o'quvchi qo'lda tekshiradi -> jurnal -> qaytarish. Hisob almashtirilmaydi:
# shu ish stolidagi standart (admin emas) foydalanuvchi sinov fayllarini o'zi ochadi. prepare.ps1 oldin bajarilgan
# bo'lsin (apply.ps1 va restore.ps1 %ProgramFiles%\NetSchool-spike ichida, tiklash nuqtasi bor).
$ErrorActionPreference = "Stop"
$spike = Join-Path $env:ProgramFiles "NetSchool-spike"
$log = Join-Path $env:USERPROFILE "Downloads\netschool-applocker.log"
$system = Join-Path $env:ProgramData "ns-sinov"
$files = @()
Start-Transcript -Path $log | Out-Null

try {
    foreach ($name in "apply.ps1", "restore.ps1") {
        if (-not (Test-Path (Join-Path $spike $name))) { throw "$name topilmadi: avval prepare.ps1 bajarilishi kerak." }
    }
    $user = (Get-CimInstance Win32_ComputerSystem).UserName
    if (-not $user) { throw "Konsolda foydalanuvchi aniqlanmadi." }
    $sid = (New-Object System.Security.Principal.NTAccount $user).Translate([System.Security.Principal.SecurityIdentifier]).Value
    if (@(Get-LocalGroupMember -SID "S-1-5-32-544" | ForEach-Object { $_.SID.Value }) -contains $sid) {
        throw "$user administrator: taqiq unga ta'sir qilmaydi. Standart hisobning ish stolidan ishga tushiring."
    }
    $downloads = Join-Path (Get-CimInstance Win32_UserProfile -Filter "SID='$sid'").LocalPath "Downloads"

    # Sinov fayllari: cmd.exe nusxasi (ochilsa qora oyna turadi) va bitta .cmd skript.
    $exe = Join-Path $downloads "ns-sinov.exe"
    $cmd = Join-Path $downloads "ns-sinov.cmd"
    Copy-Item "$env:windir\System32\cmd.exe" $exe -Force
    Set-Content -Path $cmd -Value "@echo off`r`necho SKRIPT ISHLADI`r`npause" -Encoding ASCII
    $files = @($exe, $cmd)

    $started = Get-Date
    powershell.exe -ExecutionPolicy Bypass -File (Join-Path $spike "apply.ps1")
    if ($LASTEXITCODE -ne 0) { throw "apply.ps1 yiqildi (yuqoridagi matn)." }
    Write-Host "Qoidalar kuchga kirishi uchun 30 soniya kutilmoqda..."
    Start-Sleep -Seconds 30

    # SYSTEM jarayonlari (Helper yangilanishi, markaziy o'rnatish) taqiqqa tushmasligi kerak.
    New-Item -ItemType Directory -Path $system -Force | Out-Null
    Copy-Item "$env:windir\System32\cmd.exe" (Join-Path $system "s.exe") -Force
    $action = New-ScheduledTaskAction -Execute (Join-Path $system "s.exe") -Argument "/c echo ok > `"$system\ran.txt`""
    Register-ScheduledTask -TaskName "ns-sinov" -Action $action -User "SYSTEM" -Force | Out-Null
    Start-ScheduledTask -TaskName "ns-sinov"
    Start-Sleep -Seconds 5
    $asSystem = if (Test-Path (Join-Path $system "ran.txt")) { "ISHLADI" } else { "BLOKLANDI" }
    Write-Host "SYSTEM nomidan ProgramData'dagi dastur: $asSystem (kutilgan: ISHLADI)" -ForegroundColor Cyan
    Unregister-ScheduledTask -TaskName "ns-sinov" -Confirm:$false

    Write-Host ""
    Write-Host "ENDI SHU OYNANI YOPMASDAN, o'zingiz tekshiring:" -ForegroundColor Yellow
    Write-Host "  1) Downloads -> ns-sinov.exe ni ikki marta bosing   (kutilgan: bloklandi)" -ForegroundColor Yellow
    Write-Host "  2) Downloads -> ns-sinov.cmd ni ikki marta bosing   (kutilgan: bloklandi)" -ForegroundColor Yellow
    Write-Host "  3) Pusk menyusi va Kalkulyator                      (kutilgan: ochiladi)" -ForegroundColor Yellow
    Read-Host "Tekshirib bo'lgach Enter bosing" | Out-Null

    Write-Host "Bloklangan narsalar (AppLocker jurnali):" -ForegroundColor Cyan
    $found = foreach ($name in "EXE and DLL", "MSI and Script", "Packaged app-Execution") {
        Get-WinEvent -FilterHashtable @{ LogName = "Microsoft-Windows-AppLocker/$name"; Id = 8004, 8007, 8022; StartTime = $started } -ErrorAction SilentlyContinue
    }
    if ($found) { $found | Sort-Object TimeCreated | ForEach-Object { Write-Host "  $($_.TimeCreated.ToString('HH:mm:ss')) $($_.Id) $($_.Message)" } }
    else { Write-Host "  hech narsa bloklanmagan" }
}
catch {
    Write-Host "TO'XTADI: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    # Har holda qaytariladi (apply.ps1 hech narsa o'zgartirmagan bo'lsa restore.ps1 ham tegmaydi).
    if (Test-Path (Join-Path $spike "restore.ps1")) {
        Write-Host ""
        Write-Host "Taqiq olib tashlanadi. So'ralganda ns-sinov.exe ni YANA oching (endi ochilishi kerak), keyin Enter." -ForegroundColor Yellow
        powershell.exe -ExecutionPolicy Bypass -File (Join-Path $spike "restore.ps1")
    }
    Unregister-ScheduledTask -TaskName "ns-sinov" -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item $system -Recurse -Force -ErrorAction SilentlyContinue
    $files | ForEach-Object { Remove-Item $_ -Force -ErrorAction SilentlyContinue }
    Write-Host "Tugadi. Shu oynadagi matnning hammasini yuboring (nusxasi: $log)."
    Stop-Transcript | Out-Null
}
