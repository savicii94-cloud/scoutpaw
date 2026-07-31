# Deploys the ScoutPaw static site to GitHub Pages via a git push -- no
# CLI install needed beyond git itself, which is already present.
# Token lives one level up in ../.github-token, outside this folder, so it's
# never at risk of being swept into a commit. It's only embedded in the
# remote URL transiently for the push itself, then the URL is reset to a
# token-free form so nothing sensitive persists in .git/config.

$ErrorActionPreference = "Stop"

$projectDir = $PSScriptRoot
$tokenPath = Join-Path $projectDir "..\.github-token"
$token = (Get-Content $tokenPath -Raw).Trim()
$repo = "savicii94-cloud/scoutpaw"
$plainUrl = "https://github.com/$repo.git"
$authUrl = "https://x-access-token:$token@github.com/$repo.git"

Set-Location $projectDir

git config user.email "scoutpaw@deploy.local" | Out-Null
git config user.name "ScoutPaw Deploy" | Out-Null

git add -A
$staged = git diff --cached --name-only
if (-not $staged) {
  Write-Host "No changes to deploy."
  exit 0
}

git commit -m "Deploy $(Get-Date -Format 'yyyy-MM-dd HH:mm')" | Out-Null

git remote set-url origin $authUrl
try {
  git push origin main
} finally {
  git remote set-url origin $plainUrl
}

Write-Host "Deployed. Live in a minute or two at: https://savicii94-cloud.github.io/scoutpaw/"
