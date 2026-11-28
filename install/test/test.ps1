<#
.SYNOPSIS
    Tests for install.ps1 and uninstall.ps1. Plain PowerShell, no Pester.

.DESCRIPTION
    Builds fake game trees in a temp folder and runs the real scripts as child
    processes of the same PowerShell that runs this file (5.1 or 7).
    Prints one line per check. Exit code 0 when every check passed, 1 otherwise.

    The real game is never touched: every run gets -GameDir, and the discovery
    scenario sets EFIR_STEAM_ROOTS, which replaces the registry lookup.

.PARAMETER VpkPath
    The built pak77_dir.vpk. When omitted, a dummy file with the marker is generated.

.EXAMPLE
    ./install/test/test.ps1 -VpkPath dist/pak77_dir.vpk
#>
param(
    [string]$VpkPath
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$script:Checks = 0
$script:Failures = 0

$marker = 'efir_radio_marker'
$latin1 = [System.Text.Encoding]::GetEncoding(28591)
$ordinal = [System.StringComparison]::Ordinal
$installDir = Split-Path -Parent $PSScriptRoot
$installPs1 = Join-Path $installDir 'install.ps1'
$uninstallPs1 = Join-Path $installDir 'uninstall.ps1'
$fixtures = Join-Path $PSScriptRoot 'fixtures'
$script:PsExe = (Get-Process -Id $PID).Path

# ---------- helpers ----------

function Check {
    param([string]$Name, $Condition, [string]$Detail = '')
    $script:Checks++
    if (($Condition -is [bool]) -and $Condition) {
        Write-Host ('ok    ' + $Name)
        return
    }
    $script:Failures++
    Write-Host ('FAIL  ' + $Name)
    if ($Detail) {
        foreach ($line in ($Detail -split "`r?`n")) { Write-Host ('        | ' + $line) }
    }
}

function Scenario {
    param([string]$Title, [scriptblock]$Body)
    Write-Host ''
    Write-Host ('--- ' + $Title)
    try { & $Body } catch { Check ($Title + ': scenario ran without an unexpected error') $false ($_ | Out-String) }
}

function Join-Parts {
    param([string]$Base, [string[]]$Parts)
    $path = $Base
    foreach ($part in $Parts) { $path = Join-Path $path $part }
    return $path
}

function Read-FileBytes {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    return , ([System.IO.File]::ReadAllBytes($Path))
}

function Test-BytesEqual {
    param($A, $B)
    if ($null -eq $A -or $null -eq $B) { return $false }
    $textA = [System.Convert]::ToBase64String([byte[]]$A)
    $textB = [System.Convert]::ToBase64String([byte[]]$B)
    return [string]::Equals($textA, $textB, $ordinal)
}

function Get-Sha256 {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
    return [string](Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function Get-FileNames {
    # Sorted names in a folder joined with commas. Empty string for an empty or missing folder.
    param([string]$Dir)
    if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { return '' }
    $names = @(Get-ChildItem -LiteralPath $Dir -Force | ForEach-Object { $_.Name } | Sort-Object)
    return ($names -join ',')
}

function New-DummyVpk {
    # A small binary file. With -WithMarker it looks like our VPK to the installer.
    param([string]$Path, [string]$Tag, [bool]$WithMarker)
    $stream = New-Object System.IO.MemoryStream
    $head = [byte[]](0x34, 0x12, 0xAA, 0x55, 0x02, 0x00, 0x00, 0x00)
    $stream.Write($head, 0, $head.Length)
    $text = 'txt' + [char]0 + ' ' + [char]0
    if ($WithMarker) { $text += $marker + [char]0 }
    $text += $Tag
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($text)
    $stream.Write($bytes, 0, $bytes.Length)
    # Every byte value, CR and LF included, so a text-mode copy would change the hash.
    for ($i = 0; $i -lt 1024; $i++) { $stream.WriteByte([byte](($i * 7 + 3) % 256)) }
    [System.IO.File]::WriteAllBytes($Path, $stream.ToArray())
}

function New-GameTree {
    # <work root>/<Name> is a Steam library with a Deadlock folder that has only gameinfo.gi.
    param([string]$Name, [byte[]]$GameInfoBytes)
    $library = Join-Path $script:WorkRoot $Name
    $game = Join-Parts $library @('steamapps', 'common', 'Deadlock')
    $citadel = Join-Parts $game @('game', 'citadel')
    [void][System.IO.Directory]::CreateDirectory($citadel)
    $gameInfo = Join-Path $citadel 'gameinfo.gi'
    [System.IO.File]::WriteAllBytes($gameInfo, $GameInfoBytes)
    return New-Object PSObject -Property @{
        Library  = $library
        Game     = $game
        Citadel  = $citadel
        GameInfo = $gameInfo
        Backup   = (Join-Path $citadel 'gameinfo.gi.efir-backup')
        Addons   = (Join-Path $citadel 'addons')
    }
}

function Invoke-Script {
    # Runs a script in a child process, the way install.bat does.
    param([string]$Script, [string[]]$Arguments)
    $all = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $Script) + @($Arguments)
    $output = & $script:PsExe @all
    $code = $LASTEXITCODE
    return New-Object PSObject -Property @{
        ExitCode = $code
        Output   = ('exit code ' + $code + "`n" + (@($output) -join "`n"))
    }
}

function Get-FixtureText {
    # Fixture as text with LF line endings, one char per byte.
    param([string]$Name)
    $bytes = [System.IO.File]::ReadAllBytes((Join-Path $fixtures $Name))
    return $latin1.GetString($bytes).Replace("`r`n", "`n")
}

function Get-AddonsLineIndexes {
    param([string[]]$Lines)
    $found = @()
    for ($i = 0; $i -lt $Lines.Length; $i++) {
        if ($Lines[$i] -cmatch '^[ \t]*Game[ \t]+citadel/addons\r?$') { $found += $i }
    }
    return $found
}

function Remove-LineAt {
    # The text without line number $Index (lines are split by LF, a CR stays with its line).
    param([string[]]$Lines, [int]$Index)
    $rest = @()
    for ($i = 0; $i -lt $Lines.Length; $i++) {
        if ($i -ne $Index) { $rest += $Lines[$i] }
    }
    return [string]::Join("`n", $rest)
}

function Get-Indent {
    param([string]$Line)
    return [regex]::Match($Line, '^[ \t]*').Value
}

function Test-LineEndings {
    # True when the text uses only the given line ending.
    param([string]$Text, [string]$Eol)
    if ($Eol -eq "`r`n") {
        $rest = $Text.Replace("`r`n", '')
        return (($rest.IndexOf("`r", $ordinal) -lt 0) -and ($rest.IndexOf("`n", $ordinal) -lt 0))
    }
    return ($Text.IndexOf("`r", $ordinal) -lt 0)
}

# ---------- setup ----------

if (-not (Test-Path -LiteralPath $installPs1 -PathType Leaf)) { Write-Host ('install.ps1 not found: ' + $installPs1); exit 1 }
if (-not (Test-Path -LiteralPath $uninstallPs1 -PathType Leaf)) { Write-Host ('uninstall.ps1 not found: ' + $uninstallPs1); exit 1 }

# A folder name with a space, parentheses and four Cyrillic letters (the Russian word
# for "games", written with char codes to keep this file ASCII), like real library paths.
$cyrillic = [string][char]0x0418 + [char]0x0433 + [char]0x0440 + [char]0x044B
$tempBase = Join-Path ([System.IO.Path]::GetTempPath()) ('efir-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$script:WorkRoot = Join-Path $tempBase ('Steam (x86) ' + $cyrillic)
[void][System.IO.Directory]::CreateDirectory($script:WorkRoot)

$savedSkip = $env:EFIR_SKIP_PROCESS_CHECK
$savedRoots = $env:EFIR_STEAM_ROOTS
$env:EFIR_SKIP_PROCESS_CHECK = '1'
$env:EFIR_STEAM_ROOTS = $null

Write-Host ('PowerShell ' + $PSVersionTable.PSVersion.ToString() + ' (' + $script:PsExe + ')')
Write-Host ('Work folder: ' + $script:WorkRoot)

if ($VpkPath) {
    $script:Vpk = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($VpkPath)
    if (-not (Test-Path -LiteralPath $script:Vpk -PathType Leaf)) { Write-Host ('VPK not found: ' + $VpkPath); exit 1 }
    Write-Host ('VPK under test: ' + $script:Vpk)
} else {
    $script:Vpk = Join-Path $tempBase 'pak77_dir.vpk'
    New-DummyVpk $script:Vpk 'dummy build for tests' $true
    Write-Host 'VPK under test: generated dummy file with the marker'
}
$script:VpkHash = Get-Sha256 $script:Vpk

$stockLf = Get-FixtureText 'gameinfo.stock.gi'
$stockCrLf = $stockLf.Replace("`n", "`r`n")
$communityLf = Get-FixtureText 'gameinfo.community.gi'
$communityCrLf = $communityLf.Replace("`n", "`r`n")
$quotedLf = Get-FixtureText 'gameinfo.quoted.gi'
$stockGameLine = "`t`t`tGame`t`t`t`tcitadel"

try {

    Scenario '0. preconditions' {
        $head = New-Object byte[] 65536
        $stream = [System.IO.File]::OpenRead($script:Vpk)
        try { $count = $stream.Read($head, 0, $head.Length) } finally { $stream.Dispose() }
        $headText = [System.Text.Encoding]::ASCII.GetString($head, 0, $count)
        Check 'the VPK under test has the marker in its first 65536 bytes' ($headText.IndexOf($marker, $ordinal) -ge 0)
        Check 'stock fixture has the line "Game<4 tabs>citadel" inside SearchPaths' ($stockLf.Contains("`n" + $stockGameLine + "`n"))
        Check 'stock fixture has no addons line of its own' (@(Get-AddonsLineIndexes ($stockLf.Split([char]10))).Count -eq 0)
        Check 'community fixture already has the addons line' (@(Get-AddonsLineIndexes ($communityLf.Split([char]10))).Count -eq 1)
    }

    # Scenarios 1 and 2 for one line-ending flavour of the stock file.
    function Test-FreshInstall {
        param([string]$Label, [string]$Original, [string]$Eol)
        $p = $Label + ': '
        $originalBytes = $latin1.GetBytes($Original)
        $tree = New-GameTree ('fresh-' + $Label) $originalBytes
        $pak01 = Join-Path $tree.Addons 'pak01_dir.vpk'

        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check ($p + 'install exits with code 0') ($run.ExitCode -eq 0) $run.Output
        Check ($p + 'addons folder was created and holds only pak01_dir.vpk') ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk') (Get-FileNames $tree.Addons)
        Check ($p + 'pak01_dir.vpk has the same SHA256 as the source VPK') ((Get-Sha256 $pak01) -eq $script:VpkHash)

        $afterBytes = Read-FileBytes $tree.GameInfo
        $after = $latin1.GetString($afterBytes)
        $lines = $after.Split([char]10)
        $indexes = @(Get-AddonsLineIndexes $lines)
        Check ($p + 'gameinfo.gi has exactly one addons line') ($indexes.Count -eq 1) ('found: ' + $indexes.Count)
        if ($indexes.Count -eq 1) {
            $at = $indexes[0]
            $next = [string]$lines[$at + 1]
            Check ($p + 'the addons line stands right before "Game citadel"') ($next -cmatch '^[ \t]*Game[ \t]+citadel\r?$') $next
            Check ($p + 'the addons line is "Game<4 tabs>citadel/addons"') ($lines[$at].Trim() -ceq "Game`t`t`t`tcitadel/addons") $lines[$at]
            Check ($p + 'the addons line reuses the indentation of "Game citadel"') ([string]::Equals((Get-Indent $lines[$at]), (Get-Indent $next), $ordinal))
            Check ($p + 'removing that one line gives back the original bytes') ([string]::Equals((Remove-LineAt $lines $at), $Original, $ordinal))
        }
        Check ($p + 'gameinfo.gi keeps its line endings everywhere') (Test-LineEndings $after $Eol)
        Check ($p + 'gameinfo.gi has no UTF-8 BOM') (-not (($afterBytes[0] -eq 0xEF) -and ($afterBytes[1] -eq 0xBB) -and ($afterBytes[2] -eq 0xBF)))
        Check ($p + 'gameinfo.gi.efir-backup equals the original file') (Test-BytesEqual (Read-FileBytes $tree.Backup) $originalBytes)

        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check ($p + 'second install exits with code 0') ($run.ExitCode -eq 0) $run.Output
        Check ($p + 'second install leaves gameinfo.gi byte-identical') (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $afterBytes)
        Check ($p + 'second install keeps the single pak01_dir.vpk') ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk') (Get-FileNames $tree.Addons)
        Check ($p + 'second install keeps the VPK hash') ((Get-Sha256 $pak01) -eq $script:VpkHash)
        Check ($p + 'second install keeps the backup of the original file') (Test-BytesEqual (Read-FileBytes $tree.Backup) $originalBytes)
    }

    Scenario '1-2. stock gameinfo.gi with CRLF, no addons folder; then a second run' {
        Test-FreshInstall 'crlf' $stockCrLf "`r`n"
    }

    Scenario '1-2. stock gameinfo.gi with LF, no addons folder; then a second run' {
        Test-FreshInstall 'lf' $stockLf "`n"
    }

    Scenario '3 and 6. other mods in pak01 and pak02 stay untouched, ours goes to pak03; uninstall removes only ours' {
        $tree = New-GameTree 'others' ($latin1.GetBytes($stockCrLf))
        [void][System.IO.Directory]::CreateDirectory($tree.Addons)
        $other1 = Join-Path $tree.Addons 'pak01_dir.vpk'
        $other2 = Join-Path $tree.Addons 'pak02_dir.vpk'
        $ours = Join-Path $tree.Addons 'pak03_dir.vpk'
        New-DummyVpk $other1 'some other mod' $false
        New-DummyVpk $other2 'one more mod' $false
        $hash1 = Get-Sha256 $other1
        $hash2 = Get-Sha256 $other2

        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'addons holds pak01, pak02 and pak03' ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk,pak02_dir.vpk,pak03_dir.vpk') (Get-FileNames $tree.Addons)
        Check 'pak03_dir.vpk is our VPK' ((Get-Sha256 $ours) -eq $script:VpkHash)
        Check 'pak01_dir.vpk of the other mod is untouched' ((Get-Sha256 $other1) -eq $hash1)
        Check 'pak02_dir.vpk of the other mod is untouched' ((Get-Sha256 $other2) -eq $hash2)

        $gameInfoBefore = Read-FileBytes $tree.GameInfo
        $run = Invoke-Script $uninstallPs1 @('-GameDir', $tree.Game)
        Check 'uninstall exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'uninstall removed only pak03_dir.vpk' ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk,pak02_dir.vpk') (Get-FileNames $tree.Addons)
        Check 'uninstall left pak01_dir.vpk untouched' ((Get-Sha256 $other1) -eq $hash1)
        Check 'uninstall left pak02_dir.vpk untouched' ((Get-Sha256 $other2) -eq $hash2)
        Check 'uninstall left gameinfo.gi byte-identical' (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $gameInfoBefore)
        Check 'gameinfo.gi still has the addons line after uninstall' (@(Get-AddonsLineIndexes ($latin1.GetString($gameInfoBefore).Split([char]10))).Count -eq 1)

        $run = Invoke-Script $uninstallPs1 @('-GameDir', $tree.Game)
        Check 'uninstall with nothing to remove exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'uninstall with nothing to remove changes nothing' ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk,pak02_dir.vpk') (Get-FileNames $tree.Addons)
    }

    Scenario '4. community-patched gameinfo.gi stays byte-identical' {
        foreach ($flavour in @(@('crlf', $communityCrLf), @('lf', $communityLf))) {
            $p = $flavour[0] + ': '
            $originalBytes = $latin1.GetBytes($flavour[1])
            $tree = New-GameTree ('community-' + $flavour[0]) $originalBytes
            $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
            Check ($p + 'install exits with code 0') ($run.ExitCode -eq 0) $run.Output
            Check ($p + 'gameinfo.gi is byte-identical') (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $originalBytes)
            Check ($p + 'no backup is written when nothing changes') (-not (Test-Path -LiteralPath $tree.Backup))
            Check ($p + 'VPK is installed as pak01_dir.vpk') ((Get-Sha256 (Join-Path $tree.Addons 'pak01_dir.vpk')) -eq $script:VpkHash)
        }
    }

    Scenario '5. our older VPK at pak05 is replaced in place' {
        $tree = New-GameTree 'update' ($latin1.GetBytes($stockCrLf))
        [void][System.IO.Directory]::CreateDirectory($tree.Addons)
        $other = Join-Path $tree.Addons 'pak01_dir.vpk'
        $old = Join-Path $tree.Addons 'pak05_dir.vpk'
        New-DummyVpk $other 'some other mod' $false
        New-DummyVpk $old 'older build of ours' $true
        $otherHash = Get-Sha256 $other
        Check 'the older VPK differs from the new one before the run' ((Get-Sha256 $old) -ne $script:VpkHash)

        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'no new slot is taken' ((Get-FileNames $tree.Addons) -ceq 'pak01_dir.vpk,pak05_dir.vpk') (Get-FileNames $tree.Addons)
        Check 'pak05_dir.vpk now equals the new VPK' ((Get-Sha256 $old) -eq $script:VpkHash)
        Check 'pak01_dir.vpk of the other mod is untouched' ((Get-Sha256 $other) -eq $otherHash)
    }

    Scenario '5b. several copies of ours: the lowest is updated, the rest are deleted' {
        $tree = New-GameTree 'copies' ($latin1.GetBytes($stockLf))
        [void][System.IO.Directory]::CreateDirectory($tree.Addons)
        $other = Join-Path $tree.Addons 'pak07_dir.vpk'
        New-DummyVpk $other 'some other mod' $false
        New-DummyVpk (Join-Path $tree.Addons 'pak05_dir.vpk') 'older build of ours' $true
        New-DummyVpk (Join-Path $tree.Addons 'pak09_dir.vpk') 'even older build of ours' $true
        $otherHash = Get-Sha256 $other

        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'pak09 copy is deleted, pak05 and the other mod remain' ((Get-FileNames $tree.Addons) -ceq 'pak05_dir.vpk,pak07_dir.vpk') (Get-FileNames $tree.Addons)
        Check 'pak05_dir.vpk now equals the new VPK' ((Get-Sha256 (Join-Path $tree.Addons 'pak05_dir.vpk')) -eq $script:VpkHash)
        Check 'pak07_dir.vpk of the other mod is untouched' ((Get-Sha256 $other) -eq $otherHash)
    }

    Scenario '7. missing game folder gives exit code 1' {
        $missing = Join-Parts $script:WorkRoot @('no-such-library', 'steamapps', 'common', 'Deadlock')
        $run = Invoke-Script $installPs1 @('-GameDir', $missing, '-VpkPath', $script:Vpk)
        Check 'install with a missing folder exits with code 1' ($run.ExitCode -eq 1) $run.Output
        $run = Invoke-Script $uninstallPs1 @('-GameDir', $missing)
        Check 'uninstall with a missing folder exits with code 1' ($run.ExitCode -eq 1) $run.Output

        $empty = Join-Path $script:WorkRoot 'not-a-game'
        [void][System.IO.Directory]::CreateDirectory($empty)
        $run = Invoke-Script $installPs1 @('-GameDir', $empty, '-VpkPath', $script:Vpk)
        Check 'install with a folder that is not the game exits with code 1' ($run.ExitCode -eq 1) $run.Output
        Check 'nothing is created in that folder' ((Get-FileNames $empty) -ceq '') (Get-FileNames $empty)
    }

    Scenario '8. game is found through libraryfolders.vdf when -GameDir is not given' {
        $steam = Join-Path $script:WorkRoot 'discover-steam'
        $steamApps = Join-Path $steam 'steamapps'
        [void][System.IO.Directory]::CreateDirectory($steamApps)
        $tree = New-GameTree 'discover-library' ($latin1.GetBytes($stockCrLf))
        $unplugged = Join-Path $script:WorkRoot 'unplugged-library'
        # Same shape as Steam writes it: tabs, quoted keys, backslashes doubled.
        $vdf = @'
"libraryfolders"
{
	"0"
	{
		"path"		"<STEAM>"
		"label"		""
		"contentid"		"1234567890123456789"
		"apps"
		{
			"228980"		"0"
		}
	}
	"1"
	{
		"path"		"<UNPLUGGED>"
		"label"		""
	}
	"2"
	{
		"path"		"<LIBRARY>"
		"label"		""
		"apps"
		{
			"1422450"		"0"
		}
	}
}
'@
        $vdf = $vdf.Replace('<STEAM>', $steam.Replace('\', '\\'))
        $vdf = $vdf.Replace('<UNPLUGGED>', $unplugged.Replace('\', '\\'))
        $vdf = $vdf.Replace('<LIBRARY>', $tree.Library.Replace('\', '\\'))
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $steamApps 'libraryfolders.vdf'), $vdf, $utf8)
        $pak01 = Join-Path $tree.Addons 'pak01_dir.vpk'

        try {
            $env:EFIR_STEAM_ROOTS = $steam
            $run = Invoke-Script $installPs1 @('-VpkPath', $script:Vpk)
            Check 'install without -GameDir exits with code 0' ($run.ExitCode -eq 0) $run.Output
            Check 'VPK lands in the library listed in libraryfolders.vdf' ((Get-Sha256 $pak01) -eq $script:VpkHash)
            Check 'gameinfo.gi of that library got the addons line' (@(Get-AddonsLineIndexes ($latin1.GetString((Read-FileBytes $tree.GameInfo)).Split([char]10))).Count -eq 1)

            $run = Invoke-Script $uninstallPs1 @()
            Check 'uninstall without -GameDir exits with code 0' ($run.ExitCode -eq 0) $run.Output
            Check 'uninstall without -GameDir removed the VPK' (-not (Test-Path -LiteralPath $pak01))

            $env:EFIR_STEAM_ROOTS = (Join-Path $script:WorkRoot 'steam-without-the-game')
            $run = Invoke-Script $installPs1 @('-VpkPath', $script:Vpk)
            Check 'install exits with code 1 when no library has the game' ($run.ExitCode -eq 1) $run.Output
            $run = Invoke-Script $uninstallPs1 @()
            Check 'uninstall exits with code 1 when no library has the game' ($run.ExitCode -eq 1) $run.Output
        } finally {
            $env:EFIR_STEAM_ROOTS = $null
        }
    }

    Scenario '9. missing or foreign VPK gives exit code 2 and changes nothing' {
        $originalBytes = $latin1.GetBytes($stockCrLf)
        $tree = New-GameTree 'bad-vpk' $originalBytes
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', (Join-Path $tempBase 'no-such-file.vpk'))
        Check 'install with a missing VPK exits with code 2' ($run.ExitCode -eq 2) $run.Output

        $foreign = Join-Path $tempBase 'foreign.vpk'
        New-DummyVpk $foreign 'not our mod' $false
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $foreign)
        Check 'install with a VPK that has no marker exits with code 2' ($run.ExitCode -eq 2) $run.Output
        Check 'gameinfo.gi is byte-identical' (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $originalBytes)
        Check 'addons folder is not created' (-not (Test-Path -LiteralPath $tree.Addons))
    }

    Scenario '10. gameinfo.gi without a SearchPaths block gives exit code 3 and changes nothing' {
        $originalBytes = $latin1.GetBytes($stockCrLf.Replace('SearchPaths', 'SomethingElse'))
        $tree = New-GameTree 'no-searchpaths' $originalBytes
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 3' ($run.ExitCode -eq 3) $run.Output
        Check 'gameinfo.gi is byte-identical' (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $originalBytes)
        Check 'no backup is written' (-not (Test-Path -LiteralPath $tree.Backup))
        Check 'no VPK is copied' ((Get-FileNames $tree.Addons) -ceq '') (Get-FileNames $tree.Addons)
    }

    Scenario '11. all slots pak01..pak99 taken gives exit code 4 and changes nothing' {
        $originalBytes = $latin1.GetBytes($stockCrLf)
        $tree = New-GameTree 'full' $originalBytes
        [void][System.IO.Directory]::CreateDirectory($tree.Addons)
        for ($n = 1; $n -le 99; $n++) {
            [System.IO.File]::WriteAllBytes((Join-Path $tree.Addons ('pak{0:D2}_dir.vpk' -f $n)), [byte[]](0x34, 0x12, 0xAA, 0x55, $n))
        }
        $before = Get-FileNames $tree.Addons
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 4' ($run.ExitCode -eq 4) $run.Output
        Check 'addons folder is unchanged' ((Get-FileNames $tree.Addons) -ceq $before)
        Check 'gameinfo.gi is byte-identical' (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $originalBytes)
    }

    Scenario '12. SearchPaths without a "Game citadel" line: the addons line goes right after "{"' {
        $original = $stockCrLf.Replace($stockGameLine + "`r`n", '')
        Check 'the test input really lost its "Game citadel" line' ($original.Length -eq ($stockCrLf.Length - $stockGameLine.Length - 2))
        $tree = New-GameTree 'no-game-line' ($latin1.GetBytes($original))
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
        $lines = $latin1.GetString((Read-FileBytes $tree.GameInfo)).Split([char]10)
        $indexes = @(Get-AddonsLineIndexes $lines)
        Check 'gameinfo.gi has exactly one addons line' ($indexes.Count -eq 1) ('found: ' + $indexes.Count)
        if ($indexes.Count -eq 1) {
            $at = $indexes[0]
            Check 'the line before it is the "{" of the block' ([string]$lines[$at - 1] -cmatch '^\t\t\{\r$') ([string]$lines[$at - 1])
            Check 'the line two above is SearchPaths' ([string]$lines[$at - 2] -cmatch '^\t\tSearchPaths\r$') ([string]$lines[$at - 2])
            Check 'removing that one line gives back the original bytes' ([string]::Equals((Remove-LineAt $lines $at), $original, $ordinal))
        }
    }

    Scenario '13. quoted keys, comment after the value, LF' {
        $tree = New-GameTree 'quoted' ($latin1.GetBytes($quotedLf))
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
        $afterBytes = Read-FileBytes $tree.GameInfo
        $lines = $latin1.GetString($afterBytes).Split([char]10)
        $indexes = @(Get-AddonsLineIndexes $lines)
        Check 'gameinfo.gi has exactly one addons line' ($indexes.Count -eq 1) ('found: ' + $indexes.Count)
        if ($indexes.Count -eq 1) {
            $at = $indexes[0]
            $next = [string]$lines[$at + 1]
            Check 'the addons line stands right before the quoted "Game" "citadel" line' ($next -cmatch '^[ \t]*"Game"[ \t]+"citadel" // main content$') $next
            Check 'the addons line reuses its indentation' ([string]::Equals((Get-Indent $lines[$at]), (Get-Indent $next), $ordinal))
            Check 'removing that one line gives back the original bytes' ([string]::Equals((Remove-LineAt $lines $at), $quotedLf, $ordinal))
        }
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
        Check 'second install leaves gameinfo.gi byte-identical' (Test-BytesEqual (Read-FileBytes $tree.GameInfo) $afterBytes) $run.Output
    }

    Scenario '14. read-only gameinfo.gi is patched and stays read-only' {
        $originalBytes = $latin1.GetBytes($stockCrLf)
        $tree = New-GameTree 'read-only' $originalBytes
        $readOnly = [System.IO.FileAttributes]::ReadOnly
        [System.IO.File]::SetAttributes($tree.GameInfo, $readOnly)
        try {
            $run = Invoke-Script $installPs1 @('-GameDir', $tree.Game, '-VpkPath', $script:Vpk)
            Check 'install exits with code 0' ($run.ExitCode -eq 0) $run.Output
            $lines = $latin1.GetString((Read-FileBytes $tree.GameInfo)).Split([char]10)
            Check 'gameinfo.gi has exactly one addons line' (@(Get-AddonsLineIndexes $lines).Count -eq 1)
            Check 'gameinfo.gi is still read-only' (([int][System.IO.File]::GetAttributes($tree.GameInfo) -band [int]$readOnly) -ne 0)
            Check 'gameinfo.gi.efir-backup equals the original file' (Test-BytesEqual (Read-FileBytes $tree.Backup) $originalBytes)
        } finally {
            [System.IO.File]::SetAttributes($tree.GameInfo, [System.IO.FileAttributes]::Normal)
        }
    }

    Scenario '15. -GameDir may point at a subfolder of the game' {
        $tree = New-GameTree 'subfolder' ($latin1.GetBytes($stockCrLf))
        $run = Invoke-Script $installPs1 @('-GameDir', $tree.Citadel, '-VpkPath', $script:Vpk)
        Check 'install with -GameDir <game>\game\citadel exits with code 0' ($run.ExitCode -eq 0) $run.Output
        Check 'VPK is installed as pak01_dir.vpk' ((Get-Sha256 (Join-Path $tree.Addons 'pak01_dir.vpk')) -eq $script:VpkHash)
    }

} finally {
    $env:EFIR_SKIP_PROCESS_CHECK = $savedSkip
    $env:EFIR_STEAM_ROOTS = $savedRoots
}

Write-Host ''
if ($script:Failures -gt 0) {
    Write-Host ('{0} of {1} checks FAILED. Work folder kept: {2}' -f $script:Failures, $script:Checks, $tempBase)
    exit 1
}
try { Remove-Item -LiteralPath $tempBase -Recurse -Force } catch { Write-Host ('Could not remove ' + $tempBase) }
Write-Host ('All {0} checks passed.' -f $script:Checks)
exit 0
