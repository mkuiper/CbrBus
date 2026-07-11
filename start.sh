#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
if [[ -n "${PORT:-}" ]]; then
  port="$PORT"
else
  port="$(python3 -c 'import socket
for port in range(8000, 8100):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            continue
        print(port)
        break')"
fi
url="http://localhost:${port}"

echo "Starting CBR Bus Flow at ${url}"
echo "Press Ctrl+C to stop."

if command -v xdg-open >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  (sleep 1; xdg-open "$url" >/dev/null 2>&1 || true) &
elif command -v open >/dev/null 2>&1; then
  (sleep 1; open "$url" >/dev/null 2>&1 || true) &
fi

exec python3 -m http.server "$port"
