# web/icons/svg/*.svg から web/icons/catalog.json を作る（<カテゴリ>_<名前>.svg の命名規則）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root 'web\icons\svg'
$labels = @{ people='人物'; domain='事業領域'; life='生活'; ai='AI'; device='デバイス'; biz='ビジネス'; arrow='矢印'; emotion='感情' }
$items = Get-ChildItem $dir -Filter *.svg | Sort-Object Name | ForEach-Object {
  $base = $_.BaseName; $i = $base.IndexOf('_')
  [ordered]@{ id = $base; category = $base.Substring(0, $i); name = $base.Substring($i + 1); file = $_.Name }
}
$cats = $items | ForEach-Object { $_.category } | Select-Object -Unique | ForEach-Object { [ordered]@{ id = $_; label = $labels[$_] } }
$out = [ordered]@{ version = 1; viewBox = '0 0 96 96'; categories = @($cats); icons = @($items) }
$json = $out | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $root 'web\icons\catalog.json'), $json, (New-Object Text.UTF8Encoding($false)))
Write-Host "icons: $($items.Count)  categories: $(@($cats).Count)"
