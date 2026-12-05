#Requires -PSEdition Desktop
# P2h spike: STANDART (admin emas) o'quvchi hisobida ishga tushiriladi.
# -Watch: Downloads'dagi nusxani har soniyada sinaydi va holat o'zgargan vaqtni yozadi (Ctrl+C bilan to'xtaydi).
param([switch]$Watch)
$ErrorActionPreference = "Stop"

# whoami /groups admin hisobning UAC bilan cheklangan tokenida ham Administrators SID'ini ko'rsatadi.
if ((whoami.exe /groups) -match "S-1-5-32-544") { throw "Bu hisob administrator. Standart o'quvchi hisobida ishga tushiring." }

function Test-Run([string]$path) {
    $info = New-Object System.Diagnostics.ProcessStartInfo $path
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    try {
        $process = [System.Diagnostics.Process]::Start($info)
        [void]$process.StandardOutput.ReadToEnd()
        $process.WaitForExit()
        "ishga tushdi"
    }
    catch {
        $cause = $_.Exception.GetBaseException()
        # 1260: ERROR_ACCESS_DISABLED_BY_POLICY.
        if ($cause.NativeErrorCode -eq 1260) { "bloklandi" } else { "xato: $($cause.Message)" }
    }
}

function Copy-Probe([string]$directory, [string]$name = "ns-spike-whoami.exe") {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $target = Join-Path $directory $name
    Copy-Item "$env:windir\System32\whoami.exe" $target -Force
    $target
}

$downloads = Join-Path $env:USERPROFILE "Downloads"

if ($Watch) {
    # Alohida nom: parallel ishga tushirilgan oddiy verify.ps1 o'z nusxasini ustidan yozadi va o'chiradi.
    $probe = Copy-Probe $downloads "ns-spike-watch.exe"
    $last = ""
    while ($true) {
        $now = Test-Run $probe
        if ($now -ne $last) { Write-Host "$(Get-Date -Format 'HH:mm:ss')  Downloads nusxasi: $now"; $last = $now }
        Start-Sleep -Seconds 1
    }
}

Write-Host "Vaqt: $(Get-Date -Format 'HH:mm:ss'), foydalanuvchi: $env:USERNAME"
foreach ($directory in @($env:TEMP, $downloads)) {
    $probe = Copy-Probe $directory
    Write-Host "$probe : $(Test-Run $probe)  (qo'llangan holatda kutilgan: bloklandi)"
    Remove-Item $probe -Force
}

$control = Join-Path $PSScriptRoot "whoami.exe"
if (Test-Path $control) { Write-Host "$control : $(Test-Run $control)  (kutilgan: ishga tushdi)" }
else { Write-Host "$control yo'q (apply.ps1 ishlamagan yoki restore.ps1 o'chirgan)" }

# Oldindan o'rnatilgan paketli ilova. Jarayon nomi Windows versiyasiga qarab farq qiladi.
$session = (Get-Process -Id $PID).SessionId
function Get-Calculator { Get-Process -Name CalculatorApp, Calculator -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } }
if (-not (Get-AppxPackage -Name Microsoft.WindowsCalculator)) { Write-Host "Kalkulyator: bu hisobda o'rnatilmagan" }
else {
    Get-Calculator | Stop-Process -Force
    Start-Process explorer.exe "shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"
    Start-Sleep -Seconds 8
    $state = if (Get-Calculator) { "ochildi" } else { "ochilmadi" }
    Write-Host "Kalkulyator: $state  (kutilgan: ochildi; ekranda ham tekshiring)"
}
