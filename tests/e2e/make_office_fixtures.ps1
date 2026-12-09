# Make a tiny real PPTX with the PowerPoint installed on this PC, for the thumbnail e2e (DOCX / XLSX are zipped by the test itself).
#   powershell -NoProfile -File tests\e2e\make_office_fixtures.ps1 -Out <file.pptx>
# Exit 3 = no PowerPoint here (the e2e then only tests detection and the fallback).
# A PowerPoint that was already running (somebody's work) is used as it is and never quit.
param([Parameter(Mandatory = $true)][string]$Out)
$ErrorActionPreference = 'Stop'
$Out = [System.IO.Path]::GetFullPath($Out)
New-Item -ItemType Directory -Force -Path ([System.IO.Path]::GetDirectoryName($Out)) | Out-Null
$was = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue).Count
try { $ppt = New-Object -ComObject PowerPoint.Application } catch { exit 3 }
try {
  $p = $ppt.Presentations.Add(0)   # no window
  $s = $p.Slides.Add(1, 12)        # ppLayoutBlank
  $bg = $s.Shapes.AddShape(1, 0, 0, 960, 540); $bg.Fill.ForeColor.RGB = 0x00C0A060; $bg.Line.Visible = 0   # BGR: a blue band over the whole slide
  $t = $s.Shapes.AddTextbox(1, 60, 180, 840, 120); $t.TextFrame.TextRange.Text = 'VThink PPTX thumbnail'; $t.TextFrame.TextRange.Font.Size = 54; $t.TextFrame.TextRange.Font.Color.RGB = 0x00FFFFFF
  $p.SaveAs($Out); $p.Close()
} finally { if ($was -eq 0) { $ppt.Quit() } }
exit 0
