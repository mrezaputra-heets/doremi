# MAG PDF Signer V3 — Local Offline HTTP Server (Zero External Transmission)
param([int]$Port = 8765)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$tcp = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$tcp.Start()

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.ico'  = 'image/x-icon'
}

$url = "http://localhost:$Port/"
Write-Host "MAG PDF Signer V3 berjalan lokal (100% offline) di $url" -ForegroundColor Green
Write-Host "Tekan Ctrl+C untuk menghentikan server." -ForegroundColor Yellow
Start-Process $url

try {
  while ($true) {
    if ($tcp.Pending()) {
      $client = $tcp.AcceptTcpClient()
      $client.ReceiveTimeout = 1000
      try {
        $stream = $client.GetStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
        $reqLine = $reader.ReadLine()
        if ($reqLine) {
          while ($true) {
            $h = $reader.ReadLine()
            if ([string]::IsNullOrEmpty($h)) { break }
          }
          $parts = $reqLine -split ' '
          $rel = (($parts[1]) -split '\?')[0].TrimStart('/')
          if ([string]::IsNullOrEmpty($rel)) { $rel = 'index.html' }
          $fp = Join-Path $root ($rel -replace '/', '\')
          if (Test-Path $fp -PathType Leaf) {
            $ext = [System.IO.Path]::GetExtension($fp).ToLower()
            $ct = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
            $body = [System.IO.File]::ReadAllBytes($fp)
            $hdr = [System.Text.Encoding]::ASCII.GetBytes(
              "HTTP/1.1 200 OK`r`nContent-Type: $ct`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
            )
            $stream.Write($hdr, 0, $hdr.Length)
            $stream.Write($body, 0, $body.Length)
          } else {
            $hdr = [System.Text.Encoding]::ASCII.GetBytes("HTTP/1.1 404 Not Found`r`nContent-Length: 9`r`nConnection: close`r`n`r`nNot Found")
            $stream.Write($hdr, 0, $hdr.Length)
          }
        }
      } catch {}
      $client.Close()
    } else {
      Start-Sleep -Milliseconds 15
    }
  }
} finally {
  $tcp.Stop()
}
