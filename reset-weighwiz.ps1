# WeighWiz full reset: uninstall app, delete config, licence and bundled database.
# Run in PowerShell:  powershell -ExecutionPolicy Bypass -File .\reset-weighwiz.ps1

$confirm = Read-Host "This deletes WeighWiz, its licence and its database. Type RESET to continue"
if ($confirm -ne "RESET") { Write-Host "Cancelled."; exit }

# Stop the app and its bundled database if running
Get-Process weighwiz -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process postgres -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -like "*\Programs\weighwiz\*" } | Stop-Process -Force
Start-Sleep -Seconds 2

# Uninstall silently (NSIS uninstaller from the registry)
$keys = @(
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
$app = Get-ItemProperty $keys -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -like "WeighWiz*" } | Select-Object -First 1
if ($app -and $app.UninstallString) {
  if ($app.UninstallString -match '^"([^"]+)"') { $exe = $Matches[1] }
  else { $exe = ($app.UninstallString -split ' ')[0] }
  if (Test-Path $exe) {
    Write-Host "Uninstalling WeighWiz..."
    Start-Process $exe -ArgumentList "/S" -Wait
  } else {
    Write-Host "Uninstaller file not found, skipping uninstall."
  }
} else {
  Write-Host "WeighWiz uninstaller not found, skipping uninstall."
}

# Delete config, licence and bundled database folders
Remove-Item "$env:APPDATA\weighwiz" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "$env:LOCALAPPDATA\a_y_z" -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Config, licence and database deleted. Reinstall WeighWiz and choose Server."
