<#
.SYNOPSIS
    Эфир: установка радио-мода для Deadlock.

.DESCRIPTION
    Копирует VPK мода в game\citadel\addons и при необходимости добавляет строку
    "Game citadel/addons" в блок SearchPaths файла game\citadel\gameinfo.gi.
    Работает в Windows PowerShell 5.1 и в PowerShell 7.

    Коды выхода:
      0  готово
      1  игра не найдена
      2  не найден VPK мода
      3  не удалось обработать gameinfo.gi
      4  в addons нет свободного номера pakNN
      5  игра запущена
      6  не удалось скопировать или удалить файл мода

    Переменные окружения (нужны тестам):
      EFIR_SKIP_PROCESS_CHECK=1  не проверять, запущена ли игра
      EFIR_STEAM_ROOTS           список папок Steam, который заменяет поиск в реестре

.EXAMPLE
    install.bat

.EXAMPLE
    install.bat "D:\SteamLibrary\steamapps\common\Deadlock"
#>
[CmdletBinding()]
param(
    # Папка Deadlock. Если не указана, игра ищется через Steam.
    [Parameter(Position = 0, ValueFromRemainingArguments = $true)]
    [string[]]$GameDir,

    # VPK мода. Если не указан, берётся файл рядом со скриптом или ..\dist\pak77_dir.vpk.
    [string]$VpkPath
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$script:Marker = 'efir_radio_marker'
# Как в исходном файле игры: Game, четыре табуляции, значение.
$script:AddonsLine = "Game`t`t`t`tcitadel/addons"
# Latin-1 переводит каждый байт в один символ и обратно, поэтому файл сохраняется байт в байт.
$script:Latin1 = [System.Text.Encoding]::GetEncoding(28591)
$script:IgnoreCase = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
$script:ManualHint = 'install.bat "D:\SteamLibrary\steamapps\common\Deadlock"'

function Stop-Script {
    param([int]$Code, [string[]]$Lines)
    Write-Host ''
    Write-Host ('Ошибка: ' + $Lines[0])
    for ($i = 1; $i -lt $Lines.Count; $i++) { Write-Host $Lines[$i] }
    exit $Code
}

function Join-Parts {
    param([string]$Base, [string[]]$Parts)
    $path = $Base
    foreach ($part in $Parts) { $path = Join-Path $path $part }
    return $path
}

function Get-FullPath {
    # Абсолютный путь относительно текущей папки PowerShell. Пустая строка, если путь разобрать нельзя.
    param([string]$Path)
    try { return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path) } catch { return '' }
}

function Test-SamePath {
    param([string]$A, [string]$B)
    try {
        $fullA = [System.IO.Path]::GetFullPath($A)
        $fullB = [System.IO.Path]::GetFullPath($B)
        return [string]::Equals($fullA, $fullB, [System.StringComparison]::OrdinalIgnoreCase)
    } catch { return $false }
}

function Clear-ReadOnly {
    # Снимает атрибут "только чтение". Возвращает $true, если атрибут был.
    param([string]$Path)
    try {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
        $value = [int][System.IO.File]::GetAttributes($Path)
        $flag = [int][System.IO.FileAttributes]::ReadOnly
        if (($value -band $flag) -ne 0) {
            [System.IO.File]::SetAttributes($Path, [System.IO.FileAttributes]($value -band (-bnot $flag)))
            return $true
        }
    } catch { }
    return $false
}

function Set-ReadOnly {
    param([string]$Path)
    $value = [int][System.IO.File]::GetAttributes($Path)
    $flag = [int][System.IO.FileAttributes]::ReadOnly
    [System.IO.File]::SetAttributes($Path, [System.IO.FileAttributes]($value -bor $flag))
}

# ---------- поиск игры ----------

function Test-GameRoot {
    param([string]$Root)
    if ([string]::IsNullOrWhiteSpace($Root)) { return $false }
    try {
        $gameInfo = Join-Parts $Root @('game', 'citadel', 'gameinfo.gi')
        return [bool](Test-Path -LiteralPath $gameInfo -PathType Leaf)
    } catch { return $false }
}

function Resolve-GameRoot {
    # Принимает папку Deadlock, её подпапки (game, game\citadel, game\citadel\addons)
    # и папку библиотеки Steam.
    param([string]$Dir)
    $full = Get-FullPath $Dir
    if (-not $full) { return $null }
    $candidates = @($full)
    $up = $full
    for ($i = 0; $i -lt 3; $i++) {
        try { $up = [System.IO.Path]::GetDirectoryName($up) } catch { $up = '' }
        if (-not $up) { break }
        $candidates += $up
    }
    try { $candidates += (Join-Parts $full @('steamapps', 'common', 'Deadlock')) } catch { }
    foreach ($candidate in $candidates) {
        if (Test-GameRoot $candidate) { return $candidate }
    }
    return $null
}

function Get-SteamRoots {
    if ($env:EFIR_STEAM_ROOTS) {
        $separator = [regex]::Escape([string][System.IO.Path]::PathSeparator)
        return @($env:EFIR_STEAM_ROOTS -split $separator | Where-Object { $_ })
    }
    $roots = @()
    $sources = @(
        @('HKCU:\Software\Valve\Steam', 'SteamPath'),
        @('HKLM:\SOFTWARE\WOW6432Node\Valve\Steam', 'InstallPath'),
        @('HKLM:\SOFTWARE\Valve\Steam', 'InstallPath')
    )
    foreach ($source in $sources) {
        # На системах без реестра (Linux, macOS) обращение бросает ошибку, её пропускаем.
        try {
            $item = Get-ItemProperty -Path $source[0] -Name $source[1] -ErrorAction Stop
            $value = [string]$item.($source[1])
            if ($value) { $roots += $value }
        } catch { }
    }
    return $roots
}

function Get-SteamLibraries {
    # Библиотеки Steam: сама папка Steam и все значения "path" из steamapps\libraryfolders.vdf.
    param([string]$Root)
    $libraries = @($Root)
    try {
        $vdf = Join-Parts $Root @('steamapps', 'libraryfolders.vdf')
        if (Test-Path -LiteralPath $vdf -PathType Leaf) {
            $text = [System.IO.File]::ReadAllText($vdf, [System.Text.Encoding]::UTF8)
            foreach ($match in [regex]::Matches($text, '"path"\s+"((?:[^"\\]|\\.)*)"', $script:IgnoreCase)) {
                $libraries += $match.Groups[1].Value.Replace('\\', '\')
            }
        }
    } catch { }
    return $libraries
}

function Find-Game {
    foreach ($root in @(Get-SteamRoots)) {
        foreach ($library in @(Get-SteamLibraries $root)) {
            $candidate = ''
            try { $candidate = Join-Parts $library @('steamapps', 'common', 'Deadlock') } catch { }
            if ($candidate -and (Test-GameRoot $candidate)) {
                try { return [System.IO.Path]::GetFullPath($candidate) } catch { return $candidate }
            }
        }
    }
    return $null
}

# ---------- VPK ----------

function Test-EfirVpk {
    # Наш VPK узнаётся по имени файла-метки в его оглавлении (первые 65536 байт).
    param([string]$Path)
    try {
        $buffer = New-Object byte[] 65536
        $total = 0
        $stream = [System.IO.File]::OpenRead($Path)
        try {
            while ($total -lt $buffer.Length) {
                $read = $stream.Read($buffer, $total, $buffer.Length - $total)
                if ($read -le 0) { break }
                $total += $read
            }
        } finally { $stream.Dispose() }
        $text = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $total)
        return ($text.IndexOf($script:Marker, [System.StringComparison]::Ordinal) -ge 0)
    } catch { return $false }
}

function Find-SourceVpk {
    param([string]$Explicit)
    if ($Explicit) {
        $full = Get-FullPath $Explicit
        if ($full -and (Test-Path -LiteralPath $full -PathType Leaf)) { return $full }
        return $null
    }
    $here = $PSScriptRoot
    $candidate = Join-Path $here 'pak77_dir.vpk'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    $nearby = @(Get-ChildItem -LiteralPath $here -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -ieq '.vpk' } | Sort-Object Name)
    if ($nearby.Count -gt 0) { return $nearby[0].FullName }
    try {
        $candidate = Join-Parts (Split-Path -Parent $here) @('dist', 'pak77_dir.vpk')
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    } catch { }
    return $null
}

function Get-AddonItems {
    param([string]$Addons)
    if (-not (Test-Path -LiteralPath $Addons -PathType Container)) { return @() }
    return @(Get-ChildItem -LiteralPath $Addons -Force -ErrorAction SilentlyContinue)
}

function Get-InstalledEfir {
    # Наши VPK в addons: файлы pakNN_dir.vpk с меткой, по возрастанию номера.
    param([string]$Addons)
    $found = @()
    foreach ($item in @(Get-AddonItems $Addons)) {
        if ($item.PSIsContainer) { continue }
        $match = [regex]::Match($item.Name, '^pak([0-9][0-9])_dir\.vpk$', $script:IgnoreCase)
        if ($match.Success -and (Test-EfirVpk $item.FullName)) {
            $found += New-Object PSObject -Property @{
                Number = [int]$match.Groups[1].Value
                Name   = $item.Name
                Path   = $item.FullName
            }
        }
    }
    return @($found | Sort-Object Number)
}

function Get-FreePakName {
    # Наименьший свободный номер от 01 до 99. Номер занят, если в addons есть любой файл pakNN_* или pakNN.*
    param([string]$Addons)
    $used = @{}
    foreach ($item in @(Get-AddonItems $Addons)) {
        $match = [regex]::Match($item.Name, '^pak([0-9][0-9])[_.]', $script:IgnoreCase)
        if ($match.Success) { $used[[int]$match.Groups[1].Value] = $true }
    }
    for ($number = 1; $number -le 99; $number++) {
        if (-not $used.ContainsKey($number)) { return ('pak{0:D2}_dir.vpk' -f $number) }
    }
    return $null
}

# ---------- gameinfo.gi ----------

function Get-KvCode {
    # Строка без значений в кавычках и без комментария. Нужна только для подсчёта скобок.
    param([string]$Line)
    $code = [regex]::Replace($Line, '"[^"]*"', '""')
    $cut = $code.IndexOf('//', [System.StringComparison]::Ordinal)
    if ($cut -ge 0) { $code = $code.Substring(0, $cut) }
    return $code
}

function Get-GameInfoPatch {
    # Возвращает @{ Status = 'present' }               строка уже есть, менять нечего
    #            @{ Status = 'patched'; Text = ... }   новый текст файла
    #            @{ Status = 'unknown' }               блок SearchPaths не найден
    param([string]$Text)

    # Строки вместе с их окончаниями, чтобы собрать файл обратно без потерь.
    $lines = New-Object System.Collections.ArrayList
    foreach ($match in [regex]::Matches($Text, '([^\r\n]*)(\r\n|\n|\r|\z)')) {
        if ($match.Length -eq 0) { continue }
        [void]$lines.Add(@{ Body = $match.Groups[1].Value; Eol = $match.Groups[2].Value })
    }

    # Ключ SearchPaths, затем "{" на той же строке или на следующей значимой.
    $open = -1
    for ($i = 0; $i -lt $lines.Count -and $open -lt 0; $i++) {
        $match = [regex]::Match($lines[$i].Body, '^[ \t]*"?SearchPaths"?[ \t]*(\{)?[ \t]*(//.*)?$', $script:IgnoreCase)
        if (-not $match.Success) { continue }
        if ($match.Groups[1].Success) { $open = $i; break }
        for ($j = $i + 1; $j -lt $lines.Count; $j++) {
            $code = (Get-KvCode $lines[$j].Body).Trim()
            if ($code -eq '') { continue }
            if ($code -eq '{') { $open = $j }
            break
        }
    }
    if ($open -lt 0) { return @{ Status = 'unknown' } }

    # Закрывающая скобка блока.
    $close = -1
    $depth = 1
    for ($i = $open + 1; $i -lt $lines.Count -and $close -lt 0; $i++) {
        foreach ($char in (Get-KvCode $lines[$i].Body).ToCharArray()) {
            if ($char -eq '{') { $depth++ }
            elseif ($char -eq '}') {
                $depth--
                if ($depth -eq 0) { $close = $i; break }
            }
        }
    }
    if ($close -lt 0) { return @{ Status = 'unknown' } }

    # Внутри блока: есть ли уже строка с addons и где первая строка "Game citadel".
    $anchor = -1
    for ($i = $open + 1; $i -lt $close; $i++) {
        $body = $lines[$i].Body
        if ([regex]::IsMatch($body, '^[ \t]*"?Game"?[ \t]+"?citadel[/\\]addons"?[ \t]*(//.*)?$', $script:IgnoreCase)) {
            return @{ Status = 'present' }
        }
        if ($anchor -lt 0 -and [regex]::IsMatch($body, '^[ \t]*"?Game"?[ \t]+"?citadel"?[ \t]*(//.*)?$', $script:IgnoreCase)) {
            $anchor = $i
        }
    }

    if ($anchor -ge 0) {
        # Перед "Game citadel": раньше стоящие пути имеют приоритет.
        $insertAt = $anchor
        $indent = [regex]::Match($lines[$anchor].Body, '^[ \t]*').Value
        $eol = $lines[$anchor].Eol
    } else {
        # Строки "Game citadel" нет: ставим сразу после "{".
        $insertAt = $open + 1
        $indent = [regex]::Match($lines[$open].Body, '^[ \t]*').Value + "`t"
        $eol = $lines[$open].Eol
    }
    if ($eol -eq '') {
        if ($Text.Contains("`r`n")) { $eol = "`r`n" } else { $eol = "`n" }
    }

    $builder = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($i -eq $insertAt) { [void]$builder.Append($indent + $script:AddonsLine + $eol) }
        [void]$builder.Append($lines[$i].Body + $lines[$i].Eol)
    }
    return @{ Status = 'patched'; Text = $builder.ToString() }
}

# ---------- установка ----------

Write-Host 'DL Radio: установка радио для Deadlock'
Write-Host ''

# 1. Папка игры.
$gameDirText = ''
if ($GameDir) { $gameDirText = ($GameDir -join ' ').Trim().Trim('"').Trim() }

if ($gameDirText) {
    $root = Resolve-GameRoot $gameDirText
    if (-not $root) {
        Stop-Script 1 @(
            ('в папке "' + $gameDirText + '" нет файла game\citadel\gameinfo.gi. Похоже, это не папка Deadlock.'),
            'Укажите папку игры так:',
            ('  ' + $script:ManualHint)
        )
    }
} else {
    $root = Find-Game
    if (-not $root) {
        Stop-Script 1 @(
            'Deadlock не найден в библиотеках Steam.',
            'Укажите папку игры при запуске:',
            ('  ' + $script:ManualHint)
        )
    }
}
Write-Host ('Игра найдена: ' + $root)

$citadel = Join-Parts $root @('game', 'citadel')
$gameInfo = Join-Path $citadel 'gameinfo.gi'
$backup = Join-Path $citadel 'gameinfo.gi.efir-backup'
$addons = Join-Path $citadel 'addons'

# 2. VPK мода.
$source = Find-SourceVpk $VpkPath
if (-not $source) {
    if ($VpkPath) {
        Stop-Script 2 @(('файл мода не найден: ' + $VpkPath))
    }
    Stop-Script 2 @(
        'рядом с установщиком нет файла pak77_dir.vpk.',
        'Распакуйте архив целиком в одну папку и запустите install.bat ещё раз.'
    )
}
if (-not (Test-EfirVpk $source)) {
    Stop-Script 2 @(
        ('файл ' + $source + ' не похож на мод «Эфир»: в нём нет метки ' + $script:Marker + '.'),
        'Скачайте архив заново со страницы релизов.'
    )
}

# 3. Игра не должна быть запущена: она держит VPK открытыми.
if ($env:EFIR_SKIP_PROCESS_CHECK -ne '1') {
    $running = @(Get-Process -Name 'deadlock', 'project8' -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        Stop-Script 5 @('Deadlock запущен. Закройте игру и запустите установку ещё раз.')
    }
}

# 4. gameinfo.gi: читаем и готовим правку. На диск пока ничего не пишем.
$originalBytes = $null
try {
    $originalBytes = [System.IO.File]::ReadAllBytes($gameInfo)
} catch {
    Stop-Script 3 @(('не удалось прочитать ' + $gameInfo + ': ' + $_.Exception.Message))
}
$patch = Get-GameInfoPatch ($script:Latin1.GetString($originalBytes))
if ($patch.Status -eq 'unknown') {
    Stop-Script 3 @(
        ('в файле ' + $gameInfo + ' не найден блок SearchPaths. Файл не изменён, мод не установлен.'),
        'Проверьте целостность файлов игры в Steam и запустите установку ещё раз.'
    )
}

# 5. Имя файла в addons: обновляем свою копию или берём наименьший свободный номер.
$installed = @(Get-InstalledEfir $addons)
$isUpdate = ($installed.Count -gt 0)
if ($isUpdate) {
    $targetName = $installed[0].Name
} else {
    $targetName = Get-FreePakName $addons
    if (-not $targetName) {
        Stop-Script 4 @(
            ('в папке ' + $addons + ' заняты все номера от pak01 до pak99.'),
            'Удалите ненужный мод и запустите установку ещё раз.'
        )
    }
}
$target = Join-Path $addons $targetName

# 6. Копируем VPK. Чужие файлы не трогаем, лишние копии своего удаляем.
$removedCopies = @()
try {
    [void][System.IO.Directory]::CreateDirectory($addons)
    if (-not (Test-SamePath $source $target)) {
        [void](Clear-ReadOnly $target)
        [System.IO.File]::Copy($source, $target, $true)
    }
    for ($i = 1; $i -lt $installed.Count; $i++) {
        [void](Clear-ReadOnly $installed[$i].Path)
        [System.IO.File]::Delete($installed[$i].Path)
        $removedCopies += $installed[$i].Name
    }
} catch {
    Stop-Script 6 @(
        ('не удалось записать файл мода в ' + $addons + ': ' + $_.Exception.Message),
        'Проверьте, что игра закрыта и что у вас есть права на запись в папку игры.'
    )
}
if ($isUpdate) {
    Write-Host ('Файл мода обновлён: ' + $targetName)
} else {
    Write-Host ('Файл мода установлен: ' + $targetName)
}
Write-Host ('Папка модов: ' + $addons)
foreach ($name in $removedCopies) { Write-Host ('Удалена лишняя копия мода: ' + $name) }

# 7. gameinfo.gi: сначала копия исходного файла, потом правка.
if ($patch.Status -eq 'patched') {
    try {
        [void](Clear-ReadOnly $backup)
        [System.IO.File]::WriteAllBytes($backup, $originalBytes)
        $wasReadOnly = Clear-ReadOnly $gameInfo
        [System.IO.File]::WriteAllBytes($gameInfo, $script:Latin1.GetBytes($patch.Text))
        if ($wasReadOnly) { Set-ReadOnly $gameInfo }
        $check = Get-GameInfoPatch ($script:Latin1.GetString([System.IO.File]::ReadAllBytes($gameInfo)))
        if ($check.Status -ne 'present') { throw 'после записи строка не найдена' }
    } catch {
        Stop-Script 3 @(
            ('не удалось изменить ' + $gameInfo + ': ' + $_.Exception.Message),
            'Файл мода уже скопирован. Добавьте строку "Game citadel/addons" в блок SearchPaths вручную,',
            'перед строкой "Game citadel". Копия исходного файла: gameinfo.gi.efir-backup.'
        )
    }
    Write-Host 'gameinfo.gi изменён: добавлена строка "Game citadel/addons".'
    Write-Host 'Исходный файл сохранён рядом как gameinfo.gi.efir-backup.'
} else {
    Write-Host 'gameinfo.gi не изменён: строка "Game citadel/addons" в нём уже есть.'
}

Write-Host ''
Write-Host 'Готово. В игре: Esc → DL Radio'
Write-Host 'После обновления игры Steam может вернуть исходный gameinfo.gi.'
Write-Host 'Если пункт «DL Radio» пропал, запустите install.bat ещё раз.'
exit 0
