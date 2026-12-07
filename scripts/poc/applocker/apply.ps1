#Requires -RunAsAdministrator
#Requires -PSEdition Desktop
# P2h spike: rules.xml ni lokal AppLocker siyosatiga qo'llaydi. Runbook: docs/poc/results/windows-x64-applocker-spike.md
# Bu papka %ProgramFiles% ichida bo'lishi shart: verify.ps1 standart hisobda faqat ruxsat etilgan yo'ldan ishlaydi,
# state.json ni esa o'quvchi o'zgartira olmaydi.
$ErrorActionPreference = "Stop"

$statePath = Join-Path $PSScriptRoot "state.json"
$beforePath = Join-Path $PSScriptRoot "effective-before.xml"
$appliedPath = Join-Path $PSScriptRoot "applied.xml"

try {
    $os = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion"
    $build = "$($os.CurrentBuild).$($os.UBR)"
    Write-Host "Nashr: $($os.EditionID) ($($os.ProductName)), build: $build"

    if ($PSScriptRoot -notlike "$env:ProgramFiles\*") { throw "Papkani '$env:ProgramFiles\NetSchool-spike' ga nusxalab, o'sha yerdan ishga tushiring." }
    if (Test-Path $statePath) { throw "state.json bor: oldingi urinish qaytarilmagan. Avval restore.ps1 ni ishga tushiring." }

    # Mavjud siyosat ustidan yozilmaydi. Cmdlet yo'q yoki ishlamasa shu yerda, hech narsa o'zgarmasdan to'xtaydi.
    $before = (Get-AppLockerPolicy -Effective -Xml) -join "`n"
    Set-Content -Path $beforePath -Value $before -Encoding UTF8
    Write-Host "Effective siyosat (qo'llashdan oldin), $beforePath :"
    Write-Host $before
    $configured = ([xml]$before).SelectNodes("//RuleCollection") | Where-Object {
        $_.EnforcementMode -ne "NotConfigured" -or @($_.ChildNodes | Where-Object { $_.LocalName -like "*Rule" }).Count -gt 0
    }
    if ($configured) { throw "Effective AppLocker siyosati bo'sh emas (existing_policy). Hech narsa o'zgartirilmadi." }
    # MDM (CSP) orqali kelgan siyosat Get-AppLockerPolicy natijasida ko'rinmaydi.
    if (Get-ChildItem "$env:windir\System32\AppLocker\MDM" -Recurse -File -ErrorAction SilentlyContinue) {
        throw "System32\AppLocker\MDM ichida MDM siyosati bor (existing_policy). Hech narsa o'zgartirilmadi."
    }

    [xml]$rules = Get-Content -Path (Join-Path $PSScriptRoot "rules.xml") -Raw -Encoding UTF8
    $appx = $rules.SelectSingleNode("//RuleCollection[@Type='Appx']")
    $packages = @(Get-AppxPackage -AllUsers | Where-Object { $_.Publisher -and $_.Name } | Sort-Object Publisher, Name -Unique)
    # Ro'yxat bo'sh bo'lsa Appx kolleksiyasi standart foydalanuvchi uchun Windows ilovalarini ham yopadi.
    if ($packages.Count -eq 0) { throw "Get-AppxPackage -AllUsers bo'sh qaytdi. Hech narsa o'zgartirilmadi." }
    foreach ($package in $packages) {
        $rule = $rules.CreateElement("FilePublisherRule")
        $rule.SetAttribute("Id", [guid]::NewGuid().ToString())
        $rule.SetAttribute("Name", "NetSchool: $($package.Name)")
        $rule.SetAttribute("Description", "")
        $rule.SetAttribute("UserOrGroupSid", "S-1-1-0")
        $rule.SetAttribute("Action", "Allow")
        $condition = $rules.CreateElement("FilePublisherCondition")
        $condition.SetAttribute("PublisherName", $package.Publisher)
        $condition.SetAttribute("ProductName", $package.Name)
        $condition.SetAttribute("BinaryName", "*")
        $range = $rules.CreateElement("BinaryVersionRange")
        $range.SetAttribute("LowSection", "*")
        $range.SetAttribute("HighSection", "*")
        [void]$condition.AppendChild($range)
        $conditions = $rules.CreateElement("Conditions")
        [void]$conditions.AppendChild($condition)
        [void]$rule.AppendChild($conditions)
        [void]$appx.AppendChild($rule)
    }
    # Himoya tekshiruvi: har kolleksiyada administratorlar uchun ruxsat qoidasi bo'lishi shart.
    foreach ($collection in $rules.SelectNodes("//RuleCollection")) {
        if (-not $collection.SelectSingleNode("*[@UserOrGroupSid='S-1-5-32-544' and @Action='Allow']")) {
            throw "rules.xml: $($collection.Type) kolleksiyasida administrator qoidasi yo'q. Hech narsa o'zgartirilmadi."
        }
    }
    $rules.Save($appliedPath)
    Write-Host "Appx paket qoidalari: $($packages.Count)"

    # Holat birinchi o'zgarishdan OLDIN diskka tushadi: skript yarmida yiqilsa ham restore.ps1 ishlaydi.
    $service = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\AppIDSvc"
    $startType = switch ($service.Start) {
        2 { if ($service.DelayedAutostart -eq 1) { "delayed-auto" } else { "auto" } }
        3 { "demand" }
        4 { "disabled" }
        default { throw "AppIDSvc start turi kutilmagan: $($service.Start)" }
    }
    $wasRunning = (Get-Service AppIDSvc).Status -eq "Running"
    @{ edition = $os.EditionID; build = $build; appIdStartType = $startType; appIdWasRunning = $wasRunning } |
        ConvertTo-Json | Set-Content -Path $statePath -Encoding UTF8
    Write-Host "AppIDSvc avval: start=$startType, ishlayapti=$wasRunning"

    # verify.ps1 uchun nazorat dasturi: Program Files ichidan ishga tushishi kerak.
    Copy-Item "$env:windir\System32\whoami.exe" (Join-Path $PSScriptRoot "whoami.exe") -Force

    Set-AppLockerPolicy -XmlPolicy $appliedPath
    Write-Host "Siyosat yozildi: $(Get-Date -Format 'HH:mm:ss')"

    sc.exe config appidsvc start= auto
    if ($LASTEXITCODE -ne 0) { throw "sc.exe config appidsvc: kod $LASTEXITCODE" }
    sc.exe start appidsvc
    # 1056: xizmat allaqachon ishlayapti.
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1056) { throw "sc.exe start appidsvc: kod $LASTEXITCODE" }
    Write-Host "Xizmat ishga tushirildi: $(Get-Date -Format 'HH:mm:ss')"

    Start-Sleep -Seconds 3
    Get-Service AppIDSvc | Format-Table Name, Status, StartType -AutoSize
    $effective = [xml]((Get-AppLockerPolicy -Effective -Xml) -join "`n")
    foreach ($collection in $effective.SelectNodes("//RuleCollection")) {
        Write-Host "Effective $($collection.Type): $($collection.EnforcementMode), qoidalar: $(@($collection.ChildNodes | Where-Object { $_.LocalName -like '*Rule' }).Count)"
    }
}
catch {
    Write-Host "XATO (to'liq):" -ForegroundColor Red
    $_ | Format-List * -Force | Out-String | Write-Host
    Write-Host $_.Exception.ToString()
    if (Test-Path $statePath) { Write-Host "state.json bor: restore.ps1 ni ishga tushiring." -ForegroundColor Yellow }
    exit 1
}
