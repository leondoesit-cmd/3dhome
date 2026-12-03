param([string]$Manifest = 'bench/out/qwen-plan/harvest.json')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$storageFile = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$pdfDocument = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
$renderOptions = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
$memoryStream = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$encoder = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$converters = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$resultConverter = $converters | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }
$actionConverter = $converters | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }
$rectangle = $renderOptions.GetProperty('SourceRect').PropertyType.GetConstructor(@([double], [double], [double], [double]))

function Wait-Result($Operation, [Type]$Type) {
    $resultConverter.MakeGenericMethod($Type).Invoke($null, @($Operation)).GetAwaiter().GetResult()
}

function Save-PlanPng($Source, $Entry, $Path) {
    $canvas = [System.Drawing.Bitmap]::new($Entry.width, $Entry.height)
    $drawing = [System.Drawing.Graphics]::FromImage($canvas)
    try {
        $drawing.Clear([System.Drawing.Color]::White)
        $drawing.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $drawing.DrawImage($Source, 0, 0, $Entry.width, $Entry.height)
        $canvas.Save($Path + '.tmp', [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $drawing.Dispose()
        $canvas.Dispose()
    }
}

$pages = Get-Content -Raw -Encoding UTF8 -LiteralPath $Manifest | ConvertFrom-Json
$rendered = @()
foreach ($entry in $pages) {
    $outputPath = Join-Path (Get-Location) $entry.png
    $pdfPage = $bitmap = $stream = $image = $null
    try {
        if (Test-Path -LiteralPath $outputPath) {
            $image = [System.Drawing.Image]::FromFile($outputPath)
            if ($image.Width -ne $entry.width -or $image.Height -ne $entry.height) {
                Save-PlanPng $image $entry $outputPath
                $image.Dispose()
                $image = $null
                Move-Item -LiteralPath ($outputPath + '.tmp') -Destination $outputPath -Force
            }
            $rendered += $entry
            continue
        }
        $filePath = (Resolve-Path -LiteralPath $entry.path).Path
        $file = Wait-Result ($storageFile::GetFileFromPathAsync($filePath)) $storageFile
        $document = Wait-Result ($pdfDocument::LoadFromFileAsync($file)) $pdfDocument
        $pdfPage = $document.GetPage($entry.page - 1)
        $x0, $y0, $x1, $y1 = $entry.region
        # PDF.js uses points at scale 1, while WinRT uses 96-DPI device-independent pixels.
        $unit = 96 / 72
        $options = New-Object $renderOptions.FullName
        $options.SourceRect = $rectangle.Invoke(@([double]($x0*$unit), [double]($y0*$unit), [double](($x1-$x0)*$unit), [double](($y1-$y0)*$unit)))
        $options.DestinationWidth = $entry.width
        $options.DestinationHeight = $entry.height
        $options.BitmapEncoderId = $encoder::PngEncoderId
        $bitmap = New-Object $memoryStream.FullName
        $null = $actionConverter.Invoke($null, @($pdfPage.RenderToStreamAsync($bitmap, $options))).GetAwaiter().GetResult()
        $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($bitmap)
        # WinRT can apply the desktop's display scale to the destination dimensions.
        $image = [System.Drawing.Image]::FromStream($stream)
        Save-PlanPng $image $entry $outputPath
        Move-Item -LiteralPath ($outputPath + '.tmp') -Destination $outputPath -Force
        $rendered += $entry
    } catch {
        Write-Warning "$($entry.id) $($_.Exception.Message)"
    } finally {
        if ($image) { $image.Dispose() }
        if ($stream) { $stream.Dispose() }
        if ($pdfPage) { $pdfPage.Dispose() }
    }
}
$ready = Join-Path (Split-Path -Parent $Manifest) 'rendered.json'
[IO.File]::WriteAllText((Join-Path (Get-Location) $ready), (ConvertTo-Json -InputObject @($rendered) -Depth 10))
Write-Output "Rendered $($rendered.Count) of $($pages.Count) PDF pages"
