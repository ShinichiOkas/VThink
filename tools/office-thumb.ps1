# Make a PNG thumbnail of an Office file with the Microsoft Office installed on this PC (COM automation).
#
#   powershell -NoProfile -NonInteractive -File tools\office-thumb.ps1 -Kind ppt|word|excel -In <file> -Out <png> [-Width 640]
#
# Safety (the file may come from a guest of an invitation):
#  - opened ReadOnly, no window, no recent-files entry, no prompts (DisplayAlerts off)
#  - macros never run: AutomationSecurity = msoAutomationSecurityForceDisable (3)
#  - an Office program that was already running (the user's own work) is used as it is and is NEVER quit or killed;
#    only a program this script started is quit at the end
#  - the clipboard is never touched
# Protocol with the caller (server/thumbs.js): <Out>.pid gets "<pid of the Office program we started>" as soon as we know it,
# so the caller can kill it when the time limit is over. Exit code 0 = <Out> written; anything else = no thumbnail.
param(
  [Parameter(Mandatory = $true)][ValidateSet('ppt', 'word', 'excel')][string]$Kind,
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Width = 640
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$procName = @{ ppt = 'POWERPNT'; word = 'WINWORD'; excel = 'EXCEL' }[$Kind]
$progId = @{ ppt = 'PowerPoint.Application'; word = 'Word.Application'; excel = 'Excel.Application' }[$Kind]
$before = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$app = $null
$owned = $false

function Save-Png([System.Drawing.Image]$img, [string]$path) {
  $img.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
}

function Fit-Bitmap([System.Drawing.Image]$src, [int]$w) {
  # draw `src` (any metafile / bitmap) on a white bitmap of width $w, height by aspect (at most 2 x width)
  $h = [int][Math]::Round($w * $src.Height / [double]$src.Width)
  if ($h -lt 8) { $h = 8 }
  if ($h -gt $w * 2) { $h = $w * 2 }
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.DrawImage($src, 0, 0, $w, [int]([Math]::Round($w * $src.Height / [double]$src.Width)))
  $g.Dispose()
  return $bmp
}

try {
  $app = New-Object -ComObject $progId
  $new = @()
  # PowerPoint is one instance for everybody (a running one is reused, no new process); Word / Excel start a NEW process per
  # New-Object even when the user's own is running. A process that is new since $before is ours: only that one is ever quit / killed.
  $wait = if ($Kind -eq 'ppt') { $before.Count -eq 0 } else { $true }
  for ($i = 0; $wait -and $i -lt 40 -and $new.Count -eq 0; $i++) {   # the process may take a moment to show up
    $new = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
    if ($new.Count -eq 0) { Start-Sleep -Milliseconds 250 }
  }
  if ($new.Count -ge 1) {
    $owned = $true
    Set-Content -LiteralPath ($Out + '.pid') -Value ([string]$new[0].Id) -Encoding ASCII
  }
  $app.AutomationSecurity = 3   # msoAutomationSecurityForceDisable: no macros
  try { $app.DisplayAlerts = $(if ($Kind -eq 'ppt') { 1 } else { 0 }) } catch { }   # ppAlertsNone = 1 ; wdAlertsNone / false = 0

  if ($Kind -eq 'ppt') {
    # Open(FileName, ReadOnly, Untitled, WithWindow): ReadOnly, not Untitled(msoFalse), no window
    $pres = $app.Presentations.Open($In, -1, 0, 0)
    try {
      $sw = [double]$pres.PageSetup.SlideWidth; $sh = [double]$pres.PageSetup.SlideHeight
      $pres.Slides.Item(1).Export($Out, 'PNG', $Width, [int][Math]::Round($Width * $sh / $sw))
    } finally { $pres.Close() }
  }
  elseif ($Kind -eq 'word') {
    $app.Visible = $false
    $doc = $app.Documents.Open($In, $false, $true, $false)   # (FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)
    try {
      $win = $doc.ActiveWindow
      $win.View.Type = 3   # wdPrintView: needed for Pages()
      $emf = $win.Panes.Item(1).Pages.Item(1).EnhMetaFileBits
      $ms = New-Object System.IO.MemoryStream(, [byte[]]$emf)
      $img = [System.Drawing.Image]::FromStream($ms)
      $bmp = Fit-Bitmap $img $Width
      Save-Png $bmp $Out
      $bmp.Dispose(); $img.Dispose(); $ms.Dispose()
    } finally { $doc.Close(0) }   # wdDoNotSaveChanges
  }
  else {
    $app.Visible = $false
    $wb = $app.Workbooks.Open($In, 0, $true)   # (FileName, UpdateLinks = never, ReadOnly)
    try {
      # Draw the first rows / columns of the first sheet ourselves (values + cell fill): no clipboard, no window
      $ws = $wb.Worksheets.Item(1)
      $used = $ws.UsedRange
      $rows = [Math]::Min([int]$used.Rows.Count, 14); $cols = [Math]::Min([int]$used.Columns.Count, 8)
      $cw = [int]($Width / $cols); if ($cw -gt 110) { $cw = 110 }; if ($cw -lt 40) { $cw = 40 }
      $rh = 26; $hdr = 24
      $bmp = New-Object System.Drawing.Bitmap(($cw * $cols + 1), ($rh * $rows + 1))
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.Clear([System.Drawing.Color]::White)
      $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
      $font = New-Object System.Drawing.Font('Segoe UI', 10)
      $bold = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)
      $grid = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(205, 210, 218))
      $fmt = New-Object System.Drawing.StringFormat
      $fmt.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter; $fmt.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
      $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
      for ($r = 1; $r -le $rows; $r++) {
        for ($c = 1; $c -le $cols; $c++) {
          $cell = $used.Cells.Item($r, $c)
          $rect = [System.Drawing.RectangleF]::new([single](($c - 1) * $cw), [single](($r - 1) * $rh), [single]$cw, [single]$rh)
          $ci = [int]$cell.Interior.ColorIndex
          if ($ci -ne -4142) {   # xlColorIndexNone
            $bgr = [int]$cell.Interior.Color
            $col = [System.Drawing.Color]::FromArgb($bgr -band 255, ($bgr -shr 8) -band 255, ($bgr -shr 16) -band 255)
            $br = New-Object System.Drawing.SolidBrush($col); $g.FillRectangle($br, $rect); $br.Dispose()
          }
          $g.DrawRectangle($grid, [int]$rect.X, [int]$rect.Y, $cw, $rh)
          $txt = [string]$cell.Text
          if ($txt -ne '') {
            $tr = [System.Drawing.RectangleF]::new([single]($rect.X + 4), $rect.Y, [single]($cw - 8), [single]$rh)
            $g.DrawString($txt, $(if ($cell.Font.Bold) { $bold } else { $font }), [System.Drawing.Brushes]::Black, $tr, $fmt)
          }
        }
      }
      $g.Dispose()
      Save-Png $bmp $Out
      $bmp.Dispose()
    } finally { $wb.Close($false) }
  }
  if (-not (Test-Path -LiteralPath $Out)) { throw 'no output' }
}
catch {
  [Console]::Error.WriteLine('office-thumb failed: ' + $_.Exception.Message)
  exit 2
}
finally {
  if ($app -ne $null -and $owned) {
    # quit only the program we started, and only if nobody opened something in it meanwhile
    try {
      $open = if ($Kind -eq 'ppt') { [int]$app.Presentations.Count } elseif ($Kind -eq 'word') { [int]$app.Documents.Count } else { [int]$app.Workbooks.Count }
      if ($open -eq 0) { $app.Quit() }
    } catch { try { $app.Quit() } catch { } }
  }
  if ($app -ne $null) { try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { } }
  Remove-Item -LiteralPath ($Out + '.pid') -ErrorAction SilentlyContinue
}
exit 0
