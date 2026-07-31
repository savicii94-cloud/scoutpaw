# Deploys the ScoutPaw static site straight to the existing Netlify site via
# the Deploy API - no git, no CLI install needed.
# Token lives one level up in ../.netlify-token, outside this folder, so it's
# never at risk of being swept into the deploy zip itself.

$ErrorActionPreference = "Stop"

$siteId = "2b48197e-9729-4fd0-8c1f-ee5b22e58add"
$projectDir = $PSScriptRoot
$tokenPath = Join-Path $projectDir "..\.netlify-token"
$token = (Get-Content $tokenPath -Raw).Trim()

$zipPath = Join-Path ([System.IO.Path]::GetTempPath()) "scoutpaw-deploy.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force -ErrorAction SilentlyContinue }

$files = @("index.html", "style.css", "app.js", "manifest.json", "sw.js", "icon-192.png", "icon-512.png") | ForEach-Object { Join-Path $projectDir $_ }
Compress-Archive -Path $files -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host "Deploying $($files.Count) files to Netlify site $siteId..."

$response = Invoke-RestMethod `
  -Uri "https://api.netlify.com/api/v1/sites/$siteId/deploys" `
  -Method Post `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/zip" `
  -InFile $zipPath

Remove-Item $zipPath -Force -ErrorAction SilentlyContinue

Write-Host "Deploy created: state=$($response.state) id=$($response.id)"
Write-Host "Live URL: $($response.ssl_url)"
