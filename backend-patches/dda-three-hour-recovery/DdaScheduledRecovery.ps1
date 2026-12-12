function Read-DdaScheduledRetry([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json -AsHashtable -DateKind String
    }
    return @{}
}

function Save-DdaScheduledRetry([string]$Path, [hashtable]$Previous, [datetime]$FailedUtc, [datetime]$RetryAfterUtc) {
    $incidentId = $Previous.incidentId
    $firstFailedUtc = $Previous.firstFailedUtc
    if ($incidentId -notmatch '^[a-f0-9]{32}$' -or -not $firstFailedUtc) {
        $incidentId = [guid]::NewGuid().ToString('N')
        $firstFailedUtc = $FailedUtc.ToString('o')
    }
    $notBefore = $FailedUtc.AddHours(3)
    if ($RetryAfterUtc -gt $notBefore) { $notBefore = $RetryAfterUtc }
    $data = @{
        incidentId = $incidentId
        firstFailedUtc = $firstFailedUtc
        failedUtc = $FailedUtc.ToString('o')
        notBeforeUtc = $notBefore.ToString('o')
    }
    $temporary = $Path + '.' + [guid]::NewGuid().ToString('N')
    try {
        [IO.File]::WriteAllText($temporary, ($data | ConvertTo-Json -Compress))
        [IO.File]::SetUnixFileMode($temporary, [IO.UnixFileMode]'UserRead,UserWrite')
        [IO.File]::Move($temporary, $Path, $true)
    } finally {
        [IO.File]::Delete($temporary)
    }
}

function Test-DdaLastScheduledAttempt([datetime]$FinishedUtc, [datetime]$NextRetryUtc=[datetime]::MinValue) {
    $zone = [TimeZoneInfo]::FindSystemTimeZoneById('America/Sao_Paulo')
    $finished = [TimeZoneInfo]::ConvertTimeFromUtc($FinishedUtc, $zone)
    if ($NextRetryUtc -eq [datetime]::MinValue) {
        return $finished.Hour -ge 17
    }
    $retry = [TimeZoneInfo]::ConvertTimeFromUtc($NextRetryUtc, $zone)
    return $retry.Date -gt $finished.Date
}
