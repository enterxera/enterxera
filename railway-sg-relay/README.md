# EnterXEra Singapore YouTube Relay (Railway)

Lightweight Singapore-region `yt-dlp` relay built to plug directly into EnterXEra's `SG_YOUTUBE_PROXY_URL` environment variable.

## Deploy on Railway (3 Steps)

1. **Create a new Railway service from your GitHub repo**:
   - In Railway Service **Settings → Source → Root Directory**, set:
     `railway-sg-relay`
   - In **Settings → Deploy → Region**, select:
     `Southeast Asia (Singapore)`
2. *(Optional, if YouTube asks "Sign in to confirm you're not a bot" on Railway datacenter IPs)*:
   - Export YouTube cookies (`cookies.txt` Netscape format from a logged-out or throwaway browser profile), encode to Base64 (`base64 -w0 cookies.txt`), and set Railway environment variable:
     `YOUTUBE_COOKIES_B64=<base64-string>`
3. **Generate a Public Domain** in Railway (**Settings → Networking → Generate Domain**), e.g.:
   `https://enterxera-sg-relay.up.railway.app`
4. **Connect to Cloudflare**:
   - Go to **Cloudflare Dashboard → Workers & Pages → your project → Settings → Variables and Secrets**
   - Add `SG_YOUTUBE_PROXY_URL` = `https://enterxera-sg-relay.up.railway.app` (no trailing `/`)
   - Redeploy your Cloudflare project.
