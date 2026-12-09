# Snakie's firmware relay

A tiny Cloudflare Worker (`src/index.js`) that lets **app.snakie.org** download
official MicroPython and CircuitPython builds. micropython.org and
downloads.circuitpython.org don't send CORS headers, so without it the web
flasher can't fetch a `.uf2` itself and has to ask you to download it and pick
it again. The desktop app doesn't need it.

It only fetches from `micropython.org/resources/firmware/` and
`downloads.circuitpython.org/bin/`, only answers the origins in
`ALLOWED_ORIGINS`, and stores and logs nothing. Free plan: 100,000 requests a
day; each flash is one request, and Cloudflare caches the files.

## Deploy (about 2 minutes)

```bash
cd workers/firmware-proxy
npx wrangler login     # if you haven't already (same account as snakie-github-auth)
npx wrangler deploy    # prints https://snakie-firmware.<you>.workers.dev
```

If the address isn't `https://snakie-firmware.kevinmcaleer.workers.dev`, change
`FIRMWARE_PROXY` in `src/shared/firmware-download.ts` to match.

Check it's up:

```bash
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H "Origin: https://app.snakie.org" \
  "https://snakie-firmware.kevinmcaleer.workers.dev/firmware?url=https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2"
```

should print `200` and a size of about 650000.

Until it is deployed the web flasher still works: it says it couldn't download
the build and offers a direct download link plus **Browse…**.
