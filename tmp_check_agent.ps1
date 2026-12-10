$lines = Get-Content 'public/js/modules/agent-desk.js'
for ($i = 0; $i -lt 20; $i++) {
  Write-Output ("{0}: {1}" -f ($i + 1), $lines[$i])
}
Write-Output '---SEARCH---'
Select-String -Path 'public/js/modules/agent-desk.js' -Pattern 'setupAreaSearch|zoneSelect.addEventListener|renderSearchResults|registerModalAction\("createLocation"\)' | ForEach-Object {
  Write-Output ("{0}: {1}" -f $_.LineNumber, $_.Line.Trim())
}
