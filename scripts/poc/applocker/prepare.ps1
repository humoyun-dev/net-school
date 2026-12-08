#Requires -RunAsAdministrator
#Requires -PSEdition Desktop
# P2h spike tayyorlovi (runbook 1-qadam): tekshiruv, tiklash nuqtasi, o'quvchi hisobi, skriptlarni joylash.
# AppLocker siyosatini QO'LLAMAYDI. Bitta o'zi yetarli: qolgan skriptlarni GitHub'dan shu commit bo'yicha yuklaydi.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$commit = "e96da6d8ff2fa4dfb0a221d0d0c065adc065c5f8"
$student = "oquvchi"
$spike = Join-Path $env:ProgramFiles "NetSchool-spike"
$log = Join-Path $env:USERPROFILE "Downloads\netschool-prepare.log"
Start-Transcript -Path $log -Append | Out-Null

try {
    # 1. Tekshiruvlar: bu bosqichda hech narsa o'zgarmaydi.
    $os = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion"
    Write-Host "Nashr: $($os.EditionID), build $($os.CurrentBuild).$($os.UBR), $env:PROCESSOR_ARCHITECTURE, paket commit $commit"
    if (-not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne "AMD64") { throw "Faqat x64 Windows va 64-bitli PowerShell." }
    if ((Get-CimInstance Win32_ComputerSystem).PartOfDomain) { throw "Kompyuter domenga qo'shilgan. Bu sinovni domendan tashqari zaxira kompyuterda o'tkazing." }
    if ((dsregcmd.exe /status) -match "(AzureAdJoined|EnterpriseJoined|WorkplaceJoined)\s*:\s*YES") { throw "Ish yoki o'quv hisobi ulangan (dsregcmd). Boshqariladigan kompyuterda sinamaymiz." }
    if (Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Enrollments" -ErrorAction SilentlyContinue | Where-Object { $_.GetValue("DiscoveryServiceFullURL") }) {
        throw "Kompyuter MDM (Intune va h.k.) boshqaruvida. Boshqariladigan kompyuterda sinamaymiz."
    }
    if (Test-Path $spike) { throw "'$spike' allaqachon bor. Ichida state.json bo'lsa avval restore.ps1, keyin papkani o'chirib qayta ishga tushiring." }
    if (Get-Command manage-bde.exe -ErrorAction SilentlyContinue) { manage-bde.exe -status $env:SystemDrive }
    else { Write-Host "manage-bde yo'q: disk shifrlanganini Sozlamalardan tekshiring." }

    # 2. Skriptlarni yuklash va sintaksisini tekshirish.
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $work = Join-Path $env:TEMP "ns-prepare-$([guid]::NewGuid())"
    New-Item -ItemType Directory -Path $work | Out-Null
    $zip = Join-Path $work "ns.zip"
    Invoke-WebRequest "https://github.com/humoyun-dev/net-school/archive/$commit.zip" -OutFile $zip -UseBasicParsing
    Expand-Archive $zip -DestinationPath (Join-Path $work "src")
    $source = Join-Path $work "src\net-school-$commit\scripts\poc\applocker"
    foreach ($name in "apply.ps1", "verify.ps1", "restore.ps1") {
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $source $name), [ref]$null, [ref]$errors)
        if ($errors.Count) { $errors | ForEach-Object { Write-Host $_.Message }; throw "$name sintaksis xatosi bilan." }
    }
    Write-Host "Skriptlar yuklandi, sintaksis xatosi yo'q."

    Write-Host ""
    Write-Host "Tasdiqlang: bu ZAXIRA kompyuter (kundalik ish kompyuteri emas); shu admin hisobining parolini bilasiz;" -ForegroundColor Yellow
    Write-Host "yuqorida BitLocker himoyasi yoqilgan bo'lsa, tiklash kaliti qo'lingizda." -ForegroundColor Yellow
    if ((Read-Host "Davom etish uchun HA deb yozing") -ne "HA") { throw "Tasdiqlanmadi. Hech narsa o'zgartirilmadi." }

    # 3. Tiklash nuqtasi. Windows 24 soatda bittadan ko'p yaratmaydi (faqat ogohlantiradi), shuning uchun borligi tekshiriladi.
    Enable-ComputerRestore -Drive "$env:SystemDrive\"
    Checkpoint-Computer -Description "NetSchool AppLocker spike" -RestorePointType MODIFY_SETTINGS
    $point = Get-ComputerRestorePoint |
        Where-Object { [Management.ManagementDateTimeConverter]::ToDateTime($_.CreationTime) -gt (Get-Date).AddHours(-24) } |
        Select-Object -Last 1
    if (-not $point) { throw "Tiklash nuqtasi yaratilmadi. Usiz davom etmaymiz." }
    Write-Host "Tiklash nuqtasi: #$($point.SequenceNumber) $($point.Description)"

    # 4. Standart o'quvchi hisobi.
    $user = Get-LocalUser -Name $student -ErrorAction SilentlyContinue
    if (-not $user) {
        $password = Read-Host -AsSecureString "'$student' hisobi uchun yangi parol"
        $user = New-LocalUser -Name $student -Password $password
        Add-LocalGroupMember -SID "S-1-5-32-545" -Member $student
        Write-Host "'$student' yaratildi."
    }
    if (@(Get-LocalGroupMember -SID "S-1-5-32-544" | ForEach-Object { $_.SID.Value }) -contains $user.SID.Value) {
        throw "'$student' administratorlar guruhida. U standart hisob bo'lishi shart."
    }

    # 5. Skriptlarni joylash va dastlabki holatni yozish.
    New-Item -ItemType Directory -Path $spike | Out-Null
    Copy-Item (Join-Path $source "*") $spike
    $qc = sc.exe qc appidsvc
    $qc
    $qc | Set-Content -Path (Join-Path $spike "appidsvc-before.txt")

    # 6. Runbook 18-qatori. Yiqilsa sinov davom etaveradi.
    try {
        $accesschk = Join-Path $work "accesschk64.exe"
        Invoke-WebRequest "https://live.sysinternals.com/accesschk64.exe" -OutFile $accesschk -UseBasicParsing
        $signature = Get-AuthenticodeSignature $accesschk
        if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.Subject -notlike "*O=Microsoft Corporation*") { throw "accesschk64.exe imzosi yaroqsiz." }
        Write-Host "Windows papkasidagi yoziladigan joylar tekshirilmoqda (bir necha daqiqa)..."
        & $accesschk -accepteula -nobanner -w -s -d Users $env:windir > (Join-Path $spike "writable-windir.txt")
        Write-Host "writable-windir.txt yozildi."
    }
    catch { Write-Warning "18-qator o'tkazib yuborildi: $($_.Exception.Message)" }

    $next = @"
TAYYOR. Endi (hammasi Windows PowerShell'da):

A) Win+L, '$student' hisobiga kiring. Oddiy PowerShell:
     cd "$spike"
     powershell -ExecutionPolicy Bypass -File .\verify.ps1
     powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Watch      (oynani yopmang)
B) '$student'dan CHIQMASDAN (Win+L) admin hisobiga qayting. PowerShell'ni administrator sifatida oching:
     cd "$spike"
     powershell -ExecutionPolicy Bypass -File .\apply.ps1
C) '$student'ga qayting: bloklangan vaqtni yozing, ikkinchi oynada verify.ps1.
D) Admin hisobida:
     powershell -ExecutionPolicy Bypass -File .\restore.ps1

Biror narsa buzilsa: admin PowerShell'da D buyrug'i, keyin kompyuterni qayta yuklang.
"@
    $next | Set-Content -Path (Join-Path $spike "KEYINGI-QADAMLAR.txt")
    Write-Host $next -ForegroundColor Green
}
catch {
    Write-Host "TO'XTADI: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host $_.InvocationInfo.PositionMessage
    exit 1
}
finally {
    Write-Host "Jurnal: $log"
    Stop-Transcript | Out-Null
}
