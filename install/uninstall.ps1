<#
.SYNOPSIS
    Эфир: удаление радио-мода для Deadlock.

.DESCRIPTION
    Удаляет из game\citadel\addons только VPK мода «Эфир» (узнаёт его по метке внутри файла).
    Файл gameinfo.gi не меняет: строка "Game citadel/addons" нужна другим модам.
    Работает в Windows PowerShell 5.1 и в PowerShell 7.

    Коды выхода:
      0  готово (в том числе если мод не был установлен)
      1  игра не найдена
      5  игра запущена
      6  не удалось удалить файл мода

    Переменные окружения (нужны тестам):
      EFIR_SKIP_PROCESS_CHECK=1  не проверять, запущена ли игра
      EFIR_STEAM_ROOTS           список папок Steam, который заменяет поиск в реестре

.EXAMPLE
    uninstall.bat

.EXAMPLE
    uninstall.bat "D:\SteamLibrary\steamapps\common\Deadlock"
#>
[CmdletBinding()]
param(
    # Папка Deadlock. Если не указана, игра ищется через Steam.
    [Parameter(Position = 0, ValueFromRemainingArguments = $true)]
    [string[]]$GameDir
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$script:Marker = 'efir_radio_marker'
$script:IgnoreCase = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
$script:ManualHint = 'uninstall.bat "D:\SteamLibrary\steamapps\common\Deadlock"'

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

function Clear-ReadOnly {
    param([string]$Path)
    try {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
        $value = [int][System.IO.File]::GetAttributes($Path)
        $flag = [int][System.IO.FileAttributes]::ReadOnly
        if (($value -band $flag) -ne 0) {
            [System.IO.File]::SetAttributes($Path, [System.IO.FileAttributes]($value -band (-bnot $flag)))
        }
    } catch { }
}

# ---------- поиск игры (так же, как в install.ps1) ----------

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

function Get-InstalledEfir {
    # Наши VPK в addons: файлы pakNN_dir.vpk с меткой, по возрастанию номера.
    param([string]$Addons)
    $found = @()
    if (-not (Test-Path -LiteralPath $Addons -PathType Container)) { return $found }
    foreach ($item in @(Get-ChildItem -LiteralPath $Addons -Force -ErrorAction SilentlyContinue)) {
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

# ---------- удаление ----------

Write-Host 'DL Radio: удаление радио для Deadlock'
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

$addons = Join-Parts $root @('game', 'citadel', 'addons')

# 2. Игра не должна быть запущена: она держит VPK открытыми.
if ($env:EFIR_SKIP_PROCESS_CHECK -ne '1') {
    $running = @(Get-Process -Name 'deadlock', 'project8' -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        Stop-Script 5 @('Deadlock запущен. Закройте игру и запустите удаление ещё раз.')
    }
}

# 3. Удаляем только свои VPK. Чужие моды не трогаем.
$installed = @(Get-InstalledEfir $addons)
if ($installed.Count -eq 0) {
    Write-Host ('В папке ' + $addons + ' нет файлов мода «Эфир». Удалять нечего.')
} else {
    foreach ($item in $installed) {
        try {
            Clear-ReadOnly $item.Path
            [System.IO.File]::Delete($item.Path)
        } catch {
            Stop-Script 6 @(
                ('не удалось удалить ' + $item.Path + ': ' + $_.Exception.Message),
                'Проверьте, что игра закрыта и что у вас есть права на запись в папку игры.'
            )
        }
        Write-Host ('Удалён файл мода: ' + $item.Name)
    }
    Write-Host ('Папка модов: ' + $addons)
}

Write-Host ''
Write-Host 'Файл gameinfo.gi не менялся: строка "Game citadel/addons" нужна другим модам.'
Write-Host 'Готово.'
exit 0
