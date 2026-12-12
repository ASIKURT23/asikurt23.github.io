[CmdletBinding()]
param(
    [string]$DesktopPath = (Join-Path $env:USERPROFILE "Desktop"),
    [string]$WorkDir = (Join-Path $env:USERPROFILE "Desktop\webos-yayin")
)

$ErrorActionPreference = "Stop"

$apps = @(
    [pscustomobject]@{
        FileName = "com.asikurt.webos.hava_1.1.0_all.ipk"
        Id = "com.asikurt.webos.hava"
        Title = "Hava Durumu"
        Description = "LG webOS televizyonlar için konuma bağlı anlık hava durumu ve tahminler."
        IconUri = "https://asikurt23.github.io/downloads/webos/com.asikurt.webos.hava.png"
        IpkUrl = "https://github.com/ASIKURT23/asikurt23.github.io/releases/download/webos-hava-v1.1.0/com.asikurt.webos.hava_1.1.0_all.ipk"
        ManifestName = "com.asikurt.webos.hava.manifest.json"
        Sha256 = "66afcceb27e47468c72258f53eaf4d01780b3de4a292404b2b5ce52871d33f62"
    }
    [pscustomobject]@{
        FileName = "com.asikurt.webos.namaz_1.1.0_all.ipk"
        Id = "com.asikurt.webos.namaz"
        Title = "Namaz Vakitleri"
        Description = "LG webOS TV için günlük namaz vakitleri, Hicrî tarih ve sıradaki vakte geri sayım."
        IconUri = "https://asikurt23.github.io/downloads/webos/com.asikurt.webos.namaz.png"
        IpkUrl = "https://github.com/ASIKURT23/asikurt23.github.io/releases/download/webos-namaz-v1.1.0/com.asikurt.webos.namaz_1.1.0_all.ipk"
        ManifestName = "com.asikurt.webos.namaz.manifest.json"
        Sha256 = "e8763a043bb379cac08790dcab71f05806a6156211284e3d76eec64877fdf3d1"
    }
)

if (-not (Test-Path -LiteralPath $DesktopPath -PathType Container)) {
    throw "Masaüstü klasörü bulunamadı: $DesktopPath"
}

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
$utf8WithoutBom = [System.Text.UTF8Encoding]::new($false)

foreach ($app in $apps) {
    $sourcePath = Join-Path $DesktopPath $app.FileName
    $targetPath = Join-Path $WorkDir $app.FileName

    if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        throw "Gerekli IPK dosyası Masaüstünde bulunamadı: $sourcePath"
    }

    if (Test-Path -LiteralPath $targetPath -PathType Leaf) {
        $existingHash = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($existingHash -ne $app.Sha256) {
            throw "Hedefte farklı bir dosya var; üzerine yazılmadı: $targetPath"
        }
    } else {
        Copy-Item -LiteralPath $sourcePath -Destination $targetPath
    }

    $hash = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $app.Sha256) {
        throw "IPK yayımlanmış v1.1.0 dosyasıyla eşleşmiyor: $($app.FileName)"
    }

    $manifest = [ordered]@{
        id = $app.Id
        version = "1.1.0"
        type = "web"
        title = $app.Title
        vendor = "aSiKuRT"
        appDescription = $app.Description
        iconUri = $app.IconUri
        rootRequired = $false
        ipkUrl = $app.IpkUrl
        ipkHash = @{
            sha256 = $hash
        }
    }

    $manifestPath = Join-Path $WorkDir $app.ManifestName
    $json = $manifest | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($manifestPath, $json + [Environment]::NewLine, $utf8WithoutBom)
    Write-Host "Oluşturuldu: $manifestPath (SHA-256: $hash)" -ForegroundColor Green
}
