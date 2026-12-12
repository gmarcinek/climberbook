param(
  [Parameter(Mandatory = $true)][string]$Name
)
# Recreates database $Name as a copy of the local "climberbook" database (docker compose "db").
$ErrorActionPreference = "Stop"
if ($Name -notmatch '^care_parity[a-z0-9_]*$') { throw "Parity databases must be named care_parity*." }
Push-Location (Join-Path $PSScriptRoot "..\..")
try {
  docker compose exec -T db psql -q -U climberbook_admin -d postgres -c "drop database if exists $Name with (force);" -c "create database $Name;" | Out-Null
  docker compose exec -T db sh -c "pg_dump -U climberbook_admin climberbook | psql -q -U climberbook_admin $Name" | Out-Null
  Write-Output "reset $Name"
} finally {
  Pop-Location
}
