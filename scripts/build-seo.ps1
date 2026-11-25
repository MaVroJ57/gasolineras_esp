<#
.SYNOPSIS
  Genera páginas HTML estáticas SEO por provincia y sitemap.xml con los precios oficiales del día (MITECO).
  Compatible con Windows PowerShell 5.1 y PowerShell 7 (GitHub Actions / Linux).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\build-seo.ps1
  pwsh scripts/build-seo.ps1 -SiteUrl "https://tu-dominio.es"
#>
param(
  [string]$OutDir = (Split-Path -Parent $PSScriptRoot),
  [string]$InputJson = '',
  [string]$SiteUrl = ''
)

$ErrorActionPreference = 'Stop'
$apiUrl = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$inv = [System.Globalization.CultureInfo]::InvariantCulture

function HtmlEsc([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return '' }
  return [System.Net.WebUtility]::HtmlEncode($s)
}

function RemoveAccents([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return '' }
  $d = $s.Normalize([System.Text.NormalizationForm]::FormD)
  $sb = [System.Text.StringBuilder]::new($d.Length)
  foreach ($ch in $d.ToCharArray()) {
    if ([System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch) -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
      [void]$sb.Append($ch)
    }
  }
  return $sb.ToString()
}

function Slugify([string]$s) {
  $n = (RemoveAccents $s).ToLowerInvariant()
  $n = [regex]::Replace($n, '[^a-z0-9]+', '-')
  return $n.Trim('-')
}

function TitleCaseEs([string]$s) {
  if ([string]::IsNullOrWhiteSpace($s)) { return '' }
  $small = @('de','del','la','las','el','los','y','e','a','en','d','l')
  $words = $s.Trim().ToLowerInvariant() -split '\s+'
  for ($i = 0; $i -lt $words.Length; $i++) {
    $w = $words[$i]
    if ($i -gt 0 -and $small -contains $w) { continue }
    if ($w.Length -gt 0) { $words[$i] = $w.Substring(0,1).ToUpperInvariant() + $w.Substring(1) }
  }
  return ($words -join ' ')
}

function PrettyProvince([string]$p) {
  if ([string]::IsNullOrWhiteSpace($p)) { return '' }
  $t = $p.Trim()
  if ($t -match '^(.*?)\s*\(([^)]+)\)\s*$') { $t = "$($Matches[2]) $($Matches[1])" }
  $parts = $t -split '/' | ForEach-Object { TitleCaseEs $_ }
  return ($parts -join ' / ')
}

function ParseNum([string]$v) {
  if ([string]::IsNullOrWhiteSpace($v)) { return [double]::NaN }
  $out = 0.0
  if ([double]::TryParse($v.Trim().Replace(',', '.'), [System.Globalization.NumberStyles]::Float, $inv, [ref]$out)) { return $out }
  return [double]::NaN
}

function FmtPrice([double]$p) {
  if ([double]::IsNaN($p) -or $p -le 0) { return '–' }
  return $p.ToString('0.000', $inv).Replace('.', ',')
}

# 1. Leer o descargar JSON del Ministerio
if ($InputJson -and (Test-Path -LiteralPath $InputJson)) {
  Write-Host "Leyendo JSON local: $InputJson"
  $raw = [IO.File]::ReadAllText($InputJson, [System.Text.Encoding]::UTF8)
} else {
  Write-Host "Descargando precios oficiales del MITECO..."
  $resp = Invoke-WebRequest -Uri $apiUrl -Headers @{ Accept = 'application/json' } -UseBasicParsing -TimeoutSec 90
  $raw = $resp.Content
}

$data = $raw | ConvertFrom-Json
$fecha = [string]$data.Fecha
$todayIso = (Get-Date).ToString('yyyy-MM-dd')
$fechaCorta = if ($fecha -match '^(\d{2}/\d{2}/\d{4})') { $Matches[1] } else { (Get-Date).ToString('dd/MM/yyyy') }

# 2. Agrupar estaciones válidas por provincia
$byProv = @{}
foreach ($r in $data.ListaEESSPrecio) {
  $lat = ParseNum $r.'Latitud'
  $lng = ParseNum $r.'Longitud (WGS84)'
  if ([double]::IsNaN($lat) -or [double]::IsNaN($lng) -or $lat -lt 27 -or $lat -gt 44.5 -or $lng -lt -18.8 -or $lng -gt 4.8) { continue }
  $g95 = ParseNum $r.'Precio Gasolina 95 E5'
  $goa = ParseNum $r.'Precio Gasoleo A'
  if (([double]::IsNaN($g95) -or $g95 -le 0) -and ([double]::IsNaN($goa) -or $goa -le 0)) { continue }

  $provName = PrettyProvince $r.'Provincia'
  if (-not $provName) { continue }
  $slug = Slugify $provName
  if (-not $byProv.ContainsKey($slug)) {
    $byProv[$slug] = [pscustomobject]@{
      Name = $provName
      Slug = $slug
      Stations = [System.Collections.Generic.List[object]]::new()
    }
  }
  $byProv[$slug].Stations.Add([pscustomobject]@{
    Rotulo  = if ($r.'Rótulo') { $r.'Rótulo'.Trim() } else { 'Sin rótulo' }
    Dir     = TitleCaseEs $r.'Dirección'
    Loc     = TitleCaseEs $r.'Localidad'
    CP      = [string]$r.'C.P.'
    Horario = [string]$r.'Horario'
    Lat     = $lat
    Lng     = $lng
    G95     = $g95
    GOA     = $goa
  })
}

# CSS compartido para páginas SEO (ultrarrápido, <3 KB)
$seoCss = @'
:root{--p:#0f766e;--p50:#e6f4f2;--g:#16a34a;--t:#0f172a;--m:#64748b;--b:#e2e8f0;--bg:#f8fafc}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--t);background:var(--bg);line-height:1.5}
header{background:linear-gradient(135deg,#0f766e,#115e59);color:#fff;padding:18px 16px}
.wrap{max-width:980px;margin:0 auto;padding:0 16px}
header a{color:#fff;text-decoration:none;font-weight:700}
h1{margin:8px 0 4px;font-size:clamp(22px,3.6vw,30px);line-height:1.2}
.sub{margin:0;opacity:.9;font-size:14px}
main{padding:20px 0 40px}
.cta-row{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 20px}
.btn{display:inline-flex;align-items:center;gap:6px;padding:10px 14px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px}
.btn-p{background:var(--p);color:#fff}.btn-o{background:#fff;color:var(--p);border:1.5px solid var(--p)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:0 0 22px}
.kpi{background:#fff;border:1px solid var(--b);border-radius:12px;padding:12px}
.kpi span{display:block;font-size:11.5px;color:var(--m);text-transform:uppercase;font-weight:700}
.kpi strong{font-size:20px;font-variant-numeric:tabular-nums}.kpi strong.cheap{color:var(--g)}
.card{background:#fff;border:1px solid var(--b);border-radius:14px;padding:16px;margin-bottom:18px;overflow-x:auto}
h2{margin:0 0 10px;font-size:18px}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:9px 8px;border-bottom:1px solid #f1f5f9;text-align:left}
th{font-size:12px;text-transform:uppercase;color:var(--m)}
td.num{text-align:right;font-weight:800;white-space:nowrap;color:var(--g)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.pcard{display:flex;justify-content:space-between;align-items:center;background:#fff;border:1px solid var(--b);border-radius:12px;padding:12px 14px;text-decoration:none;color:inherit}
.pcard:hover{border-color:var(--p);background:var(--p50)}
.pcard b{display:block;font-size:15px}.pcard small{color:var(--m);font-size:12px}
.pcard strong{font-size:16px;color:var(--p);font-variant-numeric:tabular-nums}
footer{border-top:1px solid var(--b);padding:18px 0;color:var(--m);font-size:13px}
'@

$provRoot = Join-Path $OutDir 'provincias'
[void](New-Item -ItemType Directory -Force -Path $provRoot)

$provSummaryList = [System.Collections.Generic.List[object]]::new()
$sitemapUrls = [System.Collections.Generic.List[string]]::new()
$baseUrl = $SiteUrl.TrimEnd('/')
$sitemapUrls.Add("$baseUrl/")
$sitemapUrls.Add("$baseUrl/provincias/")

function RenderTable($rows, [string]$prop) {
  $sb = [System.Text.StringBuilder]::new()
  [void]$sb.Append('<table><thead><tr><th>#</th><th>Gasolinera</th><th>Dirección y localidad</th><th>Horario</th><th style="text-align:right">Precio</th><th>Ruta</th></tr></thead><tbody>')
  $idx = 1
  foreach ($s in $rows) {
    $price = FmtPrice $s.$prop
    $gmaps = "https://www.google.com/maps/dir/?api=1&amp;destination=$($s.Lat.ToString('0.000000',$inv)),$($s.Lng.ToString('0.000000',$inv))"
    [void]$sb.Append("<tr><td>$idx</td><td><strong>$(HtmlEsc $s.Rotulo)</strong></td><td>$(HtmlEsc $s.Dir)<br><small style=`"color:#64748b`">$(HtmlEsc $s.CP) $(HtmlEsc $s.Loc)</small></td><td><small>$(HtmlEsc $s.Horario)</small></td><td class=`"num`">$price €/l</td><td><a href=`"$gmaps`" target=`"_blank`" rel=`"noopener`">Ir ↗</a></td></tr>")
    $idx++
  }
  [void]$sb.Append('</tbody></table>')
  return $sb.ToString()
}

foreach ($entry in ($byProv.Values | Sort-Object Name)) {
  $g95List = @($entry.Stations | Where-Object { -not [double]::IsNaN($_.G95) -and $_.G95 -gt 0 } | Sort-Object G95)
  $goaList = @($entry.Stations | Where-Object { -not [double]::IsNaN($_.GOA) -and $_.GOA -gt 0 } | Sort-Object GOA)

  $g95Avg = if ($g95List.Count) { ($g95List | Measure-Object -Property G95 -Average).Average } else { [double]::NaN }
  $goaAvg = if ($goaList.Count) { ($goaList | Measure-Object -Property GOA -Average).Average } else { [double]::NaN }
  $g95Min = if ($g95List.Count) { $g95List[0].G95 } else { [double]::NaN }
  $goaMin = if ($goaList.Count) { $goaList[0].GOA } else { [double]::NaN }

  $provSummaryList.Add([pscustomobject]@{
    Name = $entry.Name; Slug = $entry.Slug; Count = $entry.Stations.Count
    G95Avg = $g95Avg; G95Min = $g95Min; GOAAvg = $goaAvg; GOAMin = $goaMin
  })
  $sitemapUrls.Add("$baseUrl/provincias/$($entry.Slug)/")

  $top95 = RenderTable ($g95List | Select-Object -First 15) 'G95'
  $topGoa = RenderTable ($goaList | Select-Object -First 15) 'GOA'
  $pNameEsc = HtmlEsc $entry.Name

  $html = @"
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Gasolineras más baratas en $pNameEsc hoy ($fechaCorta) · Precios oficiales</title>
  <meta name="description" content="Consulta el precio hoy de la gasolina 95 ($(FmtPrice $g95Min) €/l mín.) y diésel ($(FmtPrice $goaMin) €/l mín.) en las $($entry.Stations.Count) gasolineras de $pNameEsc. Datos oficiales del MITECO.">
  <style>$seoCss</style>
</head>
<body>
  <header>
    <div class="wrap">
      <a href="../../">← Gasolineras España</a> · <a href="../">Todas las provincias</a>
      <h1>Gasolineras más baratas en $pNameEsc hoy</h1>
      <p class="sub">Precios oficiales del Ministerio actualizados el $(HtmlEsc $fecha) · $($entry.Stations.Count) estaciones</p>
    </div>
  </header>
  <main class="wrap">
    <div class="cta-row">
      <a class="btn btn-p" href="../../?provincia=$($entry.Slug)">🗺️ Ver mapa interactivo de $pNameEsc</a>
      <a class="btn btn-o" href="../../?tab=route">🛣️ Gasolineras en ruta</a>
      <a class="btn btn-o" href="../../?tab=calc">⚖️ ¿Compensa desviarse?</a>
    </div>
    <section class="kpis">
      <div class="kpi"><span>Gasolina 95 más barata</span><strong class="cheap">$(FmtPrice $g95Min) €/l</strong></div>
      <div class="kpi"><span>Media Gasolina 95</span><strong>$(FmtPrice $g95Avg) €/l</strong></div>
      <div class="kpi"><span>Diésel más barato</span><strong class="cheap">$(FmtPrice $goaMin) €/l</strong></div>
      <div class="kpi"><span>Media Diésel (A)</span><strong>$(FmtPrice $goaAvg) €/l</strong></div>
    </section>
    <section class="card">
      <h2>Top 15 Gasolina 95 E5 más barata en $pNameEsc</h2>
      $top95
    </section>
    <section class="card">
      <h2>Top 15 Diésel (Gasóleo A) más barato en $pNameEsc</h2>
      $topGoa
    </section>
    <section class="card">
      <h2>Preguntas frecuentes sobre precios en $pNameEsc</h2>
      <p><strong>¿Cuál es el precio medio hoy en $pNameEsc?</strong> La Gasolina 95 E5 cuesta de media <strong>$(FmtPrice $g95Avg) €/l</strong> (desde $(FmtPrice $g95Min) €/l) y el Gasóleo A <strong>$(FmtPrice $goaAvg) €/l</strong> (desde $(FmtPrice $goaMin) €/l).</p>
      <p><strong>¿Cómo saber si me compensa desviarme?</strong> Puedes abrir nuestra <a href="../../?tab=calc">calculadora de desvío</a> para introducir los litros y consumo de tu coche y comprobar tu ahorro neto real.</p>
    </section>
  </main>
  <footer>
    <div class="wrap">Datos oficiales: Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO) · <a href="../../">Volver al mapa</a></div>
  </footer>
</body>
</html>
"@
  $dir = Join-Path $provRoot $entry.Slug
  [void](New-Item -ItemType Directory -Force -Path $dir)
  [IO.File]::WriteAllText((Join-Path $dir 'index.html'), $html, $utf8NoBom)
}

# 3. Índice general de provincias
$cardsSb = [System.Text.StringBuilder]::new()
foreach ($p in ($provSummaryList | Sort-Object G95Avg)) {
  [void]$cardsSb.Append("<a class=`"pcard`" href=`"$($p.Slug)/`"><div><b>$(HtmlEsc $p.Name)</b><small>$($p.Count) estaciones · Diésel $(FmtPrice $p.GOAAvg) €</small></div><strong>$(FmtPrice $p.G95Avg) €</strong></a>")
}
$indexHtml = @"
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Precio de la gasolina hoy por provincias en España ($fechaCorta)</title>
  <meta name="description" content="Compara el precio medio y las gasolineras más baratas hoy en las 52 provincias de España con datos oficiales del Ministerio.">
  <style>$seoCss</style>
</head>
<body>
  <header>
    <div class="wrap">
      <a href="../">← Volver al mapa interactivo</a>
      <h1>Precios de gasolineras hoy por provincia</h1>
      <p class="sub">Ordenadas de Gasolina 95 más barata a más cara · Actualizado el $(HtmlEsc $fecha)</p>
    </div>
  </header>
  <main class="wrap">
    <div class="cta-row">
      <a class="btn btn-p" href="../">🗺️ Abrir mapa completo</a>
      <a class="btn btn-o" href="../?tab=route">🛣️ Buscar en ruta</a>
      <a class="btn btn-o" href="../?tab=calc">⚖️ Calculadora de desvío</a>
    </div>
    <div class="grid">
      $($cardsSb.ToString())
    </div>
  </main>
  <footer>
    <div class="wrap">Fuente oficial: Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO).</div>
  </footer>
</body>
</html>
"@
[IO.File]::WriteAllText((Join-Path $provRoot 'index.html'), $indexHtml, $utf8NoBom)

# 4. Sitemap XML
$smSb = [System.Text.StringBuilder]::new()
[void]$smSb.AppendLine('<?xml version="1.0" encoding="UTF-8"?>')
[void]$smSb.AppendLine('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
foreach ($u in $sitemapUrls) {
  $loc = if ($baseUrl) { $u } else { "https://example.com$u" }
  [void]$smSb.AppendLine("  <url><loc>$(HtmlEsc $loc)</loc><lastmod>$todayIso</lastmod><changefreq>daily</changefreq></url>")
}
[void]$smSb.AppendLine('</urlset>')
[IO.File]::WriteAllText((Join-Path $OutDir 'sitemap.xml'), $smSb.ToString(), $utf8NoBom)

Write-Host "Generadas $($provSummaryList.Count) páginas de provincia en $provRoot y sitemap.xml"
