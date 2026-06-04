param(
  [int]$Port = 8765
)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Write-Response {
  param(
    [System.IO.Stream]$Stream,
    [int]$StatusCode,
    [string]$ContentType,
    [byte[]]$Body
  )

  $statusText = switch ($StatusCode) {
    200 { "OK" }
    403 { "Forbidden" }
    404 { "Not Found" }
    default { "OK" }
  }

  $header = "HTTP/1.1 $StatusCode $statusText`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  $Stream.Write($Body, 0, $Body.Length)
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse("127.0.0.1"), $Port)
$listener.Start()
Write-Host "LeadGuard is running at http://127.0.0.1:$Port/"

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream)
      $requestLine = $reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($requestLine)) {
        $client.Close()
        continue
      }

      $parts = $requestLine.Split(" ")
      if ($parts.Length -lt 2) {
        Write-Response $stream 400 "text/plain; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes("Bad request"))
        $client.Close()
        continue
      }

      $path = [System.Uri]::UnescapeDataString($parts[1].Split("?")[0]).TrimStart("/")
      if ([string]::IsNullOrWhiteSpace($path)) {
        $path = "index.html"
      }

      $safePath = $path -replace "/", [System.IO.Path]::DirectorySeparatorChar
      $filePath = Join-Path $root $safePath
      $resolved = [System.IO.Path]::GetFullPath($filePath)

      if (-not $resolved.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
        Write-Response $stream 403 "text/plain; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes("Forbidden"))
        $client.Close()
        continue
      }

      if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
        Write-Response $stream 404 "text/plain; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes("Not found"))
        $client.Close()
        continue
      }

      $extension = [System.IO.Path]::GetExtension($resolved).ToLowerInvariant()
      $contentType = switch ($extension) {
        ".html" { "text/html; charset=utf-8" }
        ".css" { "text/css; charset=utf-8" }
        ".js" { "application/javascript; charset=utf-8" }
        ".csv" { "text/csv; charset=utf-8" }
        ".json" { "application/json; charset=utf-8" }
        default { "application/octet-stream" }
      }

      $bytes = [System.IO.File]::ReadAllBytes($resolved)
      Write-Response $stream 200 $contentType $bytes
      $client.Close()
    }
    catch {
      if ($client) {
        $client.Close()
      }
    }
  }
}
finally {
  $listener.Stop()
}
