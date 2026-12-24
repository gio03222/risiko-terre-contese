# Fase 0 — Estrazione dati dai PDF (Windows, nessuna dipendenza esterna)
# Uso (da PowerShell, nella root del progetto):
#   & ([scriptblock]::Create((Get-Content -Raw tools\pdf-extract\run-extract.ps1)))
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path '.').Path
$tool = Join-Path $root 'tools\pdf-extract'
$work = Join-Path $tool 'work'
$out  = Join-Path $tool 'out'
New-Item -ItemType Directory -Force -Path $work, $out | Out-Null

$streams = [scriptblock]::Create((Get-Content -Raw (Join-Path $tool 'pdfstreams.ps1')))
& $streams -Pdf (Join-Path $root 'assets\Planisfero.pdf') -OutDir (Join-Path $work 'plan') | Out-Null
& $streams -Pdf (Join-Path $root 'assets\Mazzo Atlante.pdf') -OutDir (Join-Path $work 'cards') | Out-Null

$card = (Get-Content -Raw (Join-Path $tool 'CardExtract.cs')) -replace '(?m)^using [^;]+;\s*$', ''
Add-Type -TypeDefinition ((Get-Content -Raw (Join-Path $tool 'MapExtract.cs')) + "`n" + $card) -ReferencedAssemblies System.Drawing, System.Core

# Mappa: il content stream principale e' l'oggetto 4
$report = [MapExtract]::Run((Join-Path $work 'plan\obj4.bin'), $out)
$report | Set-Content -Encoding UTF8 (Join-Path $out 'map_report.txt')
[MapExtract]::Render((Join-Path $out 'preview_links.png'), 0.8, 0, 0, 1683.78, 1050, $true)

# Carte: content stream delle 5 pagine
$files = 4, 12, 19, 26, 34 | ForEach-Object { Join-Path $work "cards\obj$_.bin" }
[CardExtract]::Run($files) | Set-Content -Encoding UTF8 (Join-Path $out 'cards_report.txt')
Write-Output "OK -> $out"
