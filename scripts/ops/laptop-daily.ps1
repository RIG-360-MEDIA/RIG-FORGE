# Once a day on the owner's laptop: free disk space of C and D goes to t8, where
# forge_monitor.py watches it (marks in boxes.json). Installed as the Windows task
# "RIG Forge laptop daily"; when the laptop was off, it runs at the next chance.
#   Install: powershell -File laptop-daily.ps1 -Install      Remove: schtasks /Delete /TN "RIG Forge laptop daily" /F
param([switch]$Install)
$ErrorActionPreference = 'Stop'
if ($Install) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $daily = New-ScheduledTaskTrigger -Daily -At 13:00
  $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3)
  Register-ScheduledTask -TaskName 'RIG Forge laptop daily' -Action $action -Trigger $daily -Settings $set -Force | Out-Null
  Write-Output 'installed'
  exit 0
}
$json = & python (Join-Path $PSScriptRoot 'box_page.py') laptop --print
if ($LASTEXITCODE -ne 0) { throw 'box_page.py failed' }
$json | & ssh -o BatchMode=yes -o ConnectTimeout=20 trijya-8 'umask 077; mkdir -p ~/forge-ops/from-laptop && cat > ~/forge-ops/from-laptop/box.json.new && mv ~/forge-ops/from-laptop/box.json.new ~/forge-ops/from-laptop/box.json'
if ($LASTEXITCODE -ne 0) { throw 't8 did not take the report' }

# The new library lives on t7 only, and t7 cannot reach t8. So once a week its newest sealed copy goes to t8
# through this laptop (never stored here, and locked with a key that is not here). t8 keeps only the newest: its drive is nearly full.
$young = & ssh -o BatchMode=yes trijya-8 'find ~/forge-backups/new-library -name "*.age" -mtime -6 | head -1'
if (-not $young) {
  $name = & ssh -o BatchMode=yes trijya-7-embed 'ls -1 /mnt/d/forge-next/offsite | grep "[.]age$" | tail -1'
  if ($name -notmatch '^[0-9A-Za-z.-]+$') { throw 'no sealed copy on t7' }
  $to = "~/forge-backups/new-library/$name"
  & cmd /c "ssh -o BatchMode=yes trijya-7-embed cat /mnt/d/forge-next/offsite/$name | ssh -o BatchMode=yes trijya-8 `"umask 077; cat > $to.part`""
  $a = (& ssh -o BatchMode=yes trijya-7-embed "sha256sum /mnt/d/forge-next/offsite/$name").Split(' ')[0]
  $b = (& ssh -o BatchMode=yes trijya-8 "sha256sum $to.part").Split(' ')[0]
  if (-not $a -or $a -ne $b) { throw 'the copy on t8 is not the same' }
  & ssh -o BatchMode=yes trijya-8 "mv $to.part $to; ls -1t ~/forge-backups/new-library/*.age | tail -n +2 | xargs -r rm --"
}
exit $LASTEXITCODE
