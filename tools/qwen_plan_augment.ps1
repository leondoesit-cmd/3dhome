param([int]$Copies = 2)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
if ($Copies -lt 1) { throw 'Expected a positive copy count' }
$root = 'bench/out/qwen-plan'
$pages = Get-Content -Raw -Encoding UTF8 -LiteralPath "$root/train.json" | ConvertFrom-Json
$outputDir = "$root/augmented"
$null = New-Item -ItemType Directory -Force -Path $outputDir
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$random = [System.Random]::new(93508)
$rows = [System.Collections.Generic.List[object]]::new()

function Move-Label($Label, $Transform, $Width, $Height) {
    $a, $b, $c, $d = $Label.box
    $points = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new($a,$b), [System.Drawing.PointF]::new($a,$d),
        [System.Drawing.PointF]::new($c,$b), [System.Drawing.PointF]::new($c,$d),
        [System.Drawing.PointF]::new($Label.x,$Label.y))
    $Transform.TransformPoints($points)
    $xs = $points[0..3].X | Measure-Object -Minimum -Maximum
    $ys = $points[0..3].Y | Measure-Object -Minimum -Maximum
    $box = @([math]::Max(0,[math]::Floor($xs.Minimum)), [math]::Max(0,[math]::Floor($ys.Minimum)),
        [math]::Min($Width,[math]::Ceiling($xs.Maximum)), [math]::Min($Height,[math]::Ceiling($ys.Maximum)))
    $x, $y = $points[4].X, $points[4].Y
    if ($box[0] -lt $box[2] -and $box[1] -lt $box[3] -and $x -ge 0 -and $x -lt $Width -and $y -ge 0 -and $y -lt $Height) {
        return @{kind=$Label.kind;box=$box;x=$x;y=$y;provenance=$Label.provenance}
    }
}

foreach ($page in $pages) {
    $source = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $page.png).Path)
    try {
        for ($i=1; $i -le $Copies; $i++) {
            $canvas = [System.Drawing.Bitmap]::new($page.width,$page.height)
            $graphics = [System.Drawing.Graphics]::FromImage($canvas)
            $transform = [System.Drawing.Drawing2D.Matrix]::new()
            $encoder = [System.Drawing.Imaging.EncoderParameters]::new(1)
            $attributes = [System.Drawing.Imaging.ImageAttributes]::new()
            try {
                $cx = $page.width / 2
                $cy = $page.height / 2
                $scale = .88 + .11*$random.NextDouble()
                $append = [System.Drawing.Drawing2D.MatrixOrder]::Append
                $transform.Translate(-$cx,-$cy,$append)
                $transform.Scale($scale,$scale,$append)
                $transform.Shear(.06*($random.NextDouble()-.5),.04*($random.NextDouble()-.5),$append)
                $transform.Rotate(6*($random.NextDouble()-.5),$append)
                $transform.Translate($cx+16*($random.NextDouble()-.5),$cy+16*($random.NextDouble()-.5),$append)
                $paper = $random.Next(238,256)
                $graphics.Clear([System.Drawing.Color]::FromArgb($paper,$paper-2,$paper-5))
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
                $graphics.Transform = $transform
                $colors = [System.Drawing.Imaging.ColorMatrix]::new()
                $contrast = .78 + .20*$random.NextDouble()
                $colors.Matrix00 = $colors.Matrix11 = $colors.Matrix22 = $contrast
                $colors.Matrix40 = $paper/255 - $contrast
                $colors.Matrix41 = ($paper-2)/255 - $contrast
                $colors.Matrix42 = ($paper-5)/255 - $contrast
                $attributes.SetColorMatrix($colors)
                $rect = [System.Drawing.Rectangle]::new(0,0,$page.width,$page.height)
                $graphics.DrawImage($source,$rect,0,0,$source.Width,$source.Height,[System.Drawing.GraphicsUnit]::Pixel,$attributes)
                $labels = @($page.labels | ForEach-Object { Move-Label $_ $transform $page.width $page.height })
                if (!$labels.Count) { continue }
                $id = "$($page.id)-aug$i"
                $imagePath = "$outputDir/$id.jpg"
                $encoder.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality,[long]$random.Next(50,89))
                $canvas.Save((Join-Path (Get-Location) $imagePath),$jpeg,$encoder)
                $rows.Add(@{id=$id; parent=$page.id; sha=$page.sha; site=$page.site; width=$page.width; height=$page.height;
                    png=$imagePath; source='augmentation'; labels=$labels})
            } finally {
                $attributes.Dispose()
                $encoder.Dispose()
                $transform.Dispose()
                $graphics.Dispose()
                $canvas.Dispose()
            }
        }
    } finally { $source.Dispose() }
}
$content = ConvertTo-Json -InputObject $rows.ToArray() -Depth 10
[IO.File]::WriteAllText((Join-Path (Get-Location) "$root/augmented.json"), $content)
Write-Output "Generated $($rows.Count) variants from $($pages.Count) training pages"
