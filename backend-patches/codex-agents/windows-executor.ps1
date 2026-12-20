# Run as the signed-in Windows user. Only the restricted environment key
# reaches the Codex process, and no network port is opened on this computer.
$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'EnergeticoCodex'
$config = Get-Content -LiteralPath (Join-Path $directory 'executor.json') -Raw | ConvertFrom-Json
$workspace = [IO.Path]::GetFullPath($config.workspace).TrimEnd('\')
$endpoint = [uri]$config.endpoint
if ($endpoint.Scheme -ne 'https' -or $endpoint.Host -ne 'vps74777.publiccloud.com.br') {
    throw 'Endpoint de gerenciamento inválido.'
}
[void][Reflection.Assembly]::LoadWithPartialName('System.Security')

function Read-ProtectedKey([string]$name) {
    $encrypted = [Convert]::FromBase64String([IO.File]::ReadAllText((Join-Path $directory $name)))
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect(
        $encrypted, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    return [Text.Encoding]::UTF8.GetString($bytes)
}

function Get-Hash([byte[]]$data) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash($data))).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
}

function Save-Attachment($file) {
    if ($file.path -notmatch '^_energetico_codex_anexos/[A-Za-z0-9-]+/[0-9]+-[A-Za-z0-9_. -]+$' -or
        $file.id -notmatch '-[a-f0-9]{24}$') { throw 'Caminho de anexo inválido.' }
    $target = [IO.Path]::GetFullPath((Join-Path $workspace ($file.path.Replace('/', '\'))))
    $root = [IO.Path]::GetFullPath((Join-Path $workspace '_energetico_codex_anexos')).TrimEnd('\') + '\'
    if (!$target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Anexo fora da pasta autorizada.'
    }
    $data = [Convert]::FromBase64String($file.data)
    $hash = Get-Hash $data
    if (!$file.id.EndsWith($hash.Substring(0,24))) { throw 'Anexo não corresponde ao conteúdo enviado.' }
    if ([IO.File]::Exists($target)) {
        if ((Get-Hash ([IO.File]::ReadAllBytes($target))) -ne $hash) { throw 'Anexo existente divergente.' }
        return
    }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    $temporary = $target + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllBytes($temporary, $data)
        [IO.File]::Move($temporary, $target)
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Resolve-CodexExecutable {
    if ([IO.File]::Exists($config.executable)) { return $config.executable }
    $package = Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1
    if ($package) {
        $candidate = Join-Path $package.InstallLocation 'app\resources\codex.exe'
        if ([IO.File]::Exists($candidate)) { return $candidate }
    }
    throw 'Executável do Codex não encontrado.'
}

function Start-Executor($job) {
    $uri = [uri]$job.remoteUrl
    if ($uri.Scheme -ne 'https' -or $uri.Host -notin @('api.openai.com','codex-cloud-environments.chatgpt.com') -or
        $job.environmentId -notmatch '^(env|ccarenv)_[A-Za-z0-9_-]+$' -or $job.remoteUrl.Contains('"')) {
        throw 'Identificador de ambiente inválido.'
    }
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Resolve-CodexExecutable
    $info.WorkingDirectory = $workspace
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.Arguments = 'exec-server --remote "' + $job.remoteUrl + '" --environment-id "' + $job.environmentId + '" --exit-on-stdin-close'
    foreach ($name in @('OPENAI_API_KEY', 'CODEX_ACCESS_TOKEN', 'CHATGPT_ACCESS_TOKEN')) {
        $info.EnvironmentVariables.Remove($name)
    }
    $info.EnvironmentVariables['CODEX_API_KEY'] = Read-ProtectedKey 'environment-key.dpapi'
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($info)
    $info.EnvironmentVariables.Remove('CODEX_API_KEY')
    return @{ Process = $process; Output = $process.StandardOutput.ReadToEndAsync();
              Error = $process.StandardError.ReadToEndAsync() }
}

$workerToken = Read-ProtectedKey 'worker-token.dpapi'
$headers = @{ Authorization = "Bearer $workerToken"; 'X-Codex-Worker' = '1' }
$workerToken = $null
$mutex = New-Object System.Threading.Mutex($false, 'Local\EnergeticoCodexExecutor')
if (!$mutex.WaitOne(0)) { $mutex.Dispose(); exit 0 }
$executors = @{}
$acknowledged = @()
$retryAt = @{}

try {
    while ($true) {
        try {
            $body = @{ acknowledged = @($acknowledged) } | ConvertTo-Json -Compress
            $result = Invoke-RestMethod -Uri $endpoint -Method Post -Headers $headers -ContentType 'application/json' -TimeoutSec 45 -Body $body
            $acknowledged = @()
            foreach ($file in $result.files) {
                try { Save-Attachment $file; $acknowledged += $file.id }
                catch { Write-Output 'Não foi possível gravar um anexo do Codex.' }
            }
            $desired = @{}
            foreach ($job in $result.jobs) { $desired[$job.sessionId] = $job }
            foreach ($id in @($executors.Keys)) {
                if ($executors[$id].Process.HasExited -or !$desired.ContainsKey($id)) {
                    $process = $executors[$id].Process
                    if (!$process.HasExited) {
                        $process.StandardInput.Close()
                        if (!$process.WaitForExit(3000)) { $process.Kill() }
                    }
                    $process.Dispose()
                    $executors.Remove($id)
                    $retryAt[$id] = [DateTime]::UtcNow.AddSeconds(8)
                }
            }
            foreach ($id in $desired.Keys) {
                if (!$executors.ContainsKey($id) -and
                    (!$retryAt.ContainsKey($id) -or $retryAt[$id] -lt [DateTime]::UtcNow)) {
                    try { $executors[$id] = Start-Executor $desired[$id] }
                    catch { $retryAt[$id] = [DateTime]::UtcNow.AddSeconds(15) }
                }
            }
        } catch {
            # Active local work survives a temporary loss of the management
            # connection, and the next poll reconnects automatically.
        }
        Start-Sleep -Seconds 3
    }
} finally {
    foreach ($entry in $executors.Values) {
        if (!$entry.Process.HasExited) { $entry.Process.StandardInput.Close() }
        $entry.Process.Dispose()
    }
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
