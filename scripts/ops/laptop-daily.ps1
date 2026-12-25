# Once a day on the owner's laptop: free disk space of C and D goes to t8, where
# forge_monitor.py watches it (marks in boxes.json). Installed as the Windows task
# "RIG Forge laptop daily"; when the laptop was off, it runs at the next chance.
#   Install: powershell -File laptop-daily.ps1 -Install      Remove: schtasks /Delete /TN "RIG Forge laptop daily" /F
param([switch]$Install)
$ErrorActionPreference = 'Stop'
if ($Install) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $daily = New-ScheduledTaskTrigger -Daily -At 13:00
  $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName 'RIG Forge laptop daily' -Action $action -Trigger $daily -Settings $set -Force | Out-Null
  Write-Output 'installed'
  exit 0
}
$json = & python (Join-Path $PSScriptRoot 'box_page.py') laptop --print
if ($LASTEXITCODE -ne 0) { throw 'box_page.py failed' }
$json | & ssh -o BatchMode=yes -o ConnectTimeout=20 trijya-8 'umask 077; mkdir -p ~/forge-ops/from-laptop && cat > ~/forge-ops/from-laptop/box.json.new && mv ~/forge-ops/from-laptop/box.json.new ~/forge-ops/from-laptop/box.json'
exit $LASTEXITCODE
