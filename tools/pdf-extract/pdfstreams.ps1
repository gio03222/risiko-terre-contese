param([string]$Pdf, [string]$OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$b = [IO.File]::ReadAllBytes($Pdf)
$enc = [Text.Encoding]::GetEncoding(28591)
$s = $enc.GetString($b)
$rx = [regex]'(?s)(\d+)\s+0\s+obj\s*(<<.*?>>)\s*stream\r?\n'
$i = 0
foreach ($m in $rx.Matches($s)) {
  $objNum = $m.Groups[1].Value
  $dict = $m.Groups[2].Value
  $start = $m.Index + $m.Length
  $lenM = [regex]::Match($dict, '/Length\s+(\d+)(\s+0\s+R)?')
  $len = 0
  if ($lenM.Success -and -not $lenM.Groups[2].Success) { $len = [int]$lenM.Groups[1].Value }
  else { $len = $s.IndexOf('endstream', $start) - $start }
  $raw = New-Object byte[] $len
  [Array]::Copy($b, $start, $raw, 0, $len)
  $outBytes = $raw
  if ($dict -match '/FlateDecode') {
    try {
      $ms = New-Object IO.MemoryStream(,$raw)
      $ms.Position = 2
      $ds = New-Object IO.Compression.DeflateStream($ms, [IO.Compression.CompressionMode]::Decompress)
      $o = New-Object IO.MemoryStream
      $ds.CopyTo($o)
      $outBytes = $o.ToArray()
    } catch { Write-Output "obj $objNum decompress fail: $_" }
  }
  $fn = Join-Path $OutDir ("obj{0}.bin" -f $objNum)
  [IO.File]::WriteAllBytes($fn, $outBytes)
  $d = $dict -replace '\s+', ' '
  if ($d.Length -gt 160) { $d = $d.Substring(0,160) }
  Write-Output ("obj {0}: raw={1} out={2} dict={3}" -f $objNum, $len, $outBytes.Length, $d)
  $i++
}
# non-stream objects summary
foreach ($m in ([regex]'(?s)(\d+)\s+0\s+obj\s*(<<(?:(?!stream).){0,300}?>>)\s*endobj').Matches($s)) {
  $d = $m.Groups[2].Value -replace '\s+', ' '
  if ($d.Length -gt 200) { $d = $d.Substring(0,200) }
  Write-Output ("plain obj {0}: {1}" -f $m.Groups[1].Value, $d)
}

