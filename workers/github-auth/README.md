# Snakie's GitHub sign-in helper

A tiny Cloudflare Worker (`src/index.js`, about 100 lines) that lets
app.snakie.org finish **Sign in with GitHub**. GitHub only hands out a token
in exchange for the sign-in code plus the OAuth app's **client secret**, and a
web page can't keep a secret. This Worker keeps it, does the swap, and stores
and logs nothing. The desktop app doesn't use it: it signs in with GitHub's
device flow, which needs no secret.

Free plan: 100,000 requests a day. Each sign-in is one request.

## 1. Register the GitHub OAuth app (about 2 minutes)

1. Go to **github.com → your avatar → Settings → Developer settings → OAuth Apps → New OAuth App**
   (direct link: https://github.com/settings/applications/new).
2. Fill in:
   - **Application name:** `Snakie`
   - **Homepage URL:** `https://app.snakie.org`
   - **Application description:** `Send parts you've finished to the Snakie parts catalogue.`
   - **Authorization callback URL:** `https://app.snakie.org/auth/callback`
   - Tick **Enable Device Flow** (the desktop app signs in this way).
3. Press **Register application**.
4. Copy the **Client ID**.
5. Press **Generate a new client secret** and copy it straight away (GitHub
   only shows it once). Keep it out of chats, issues and commits.

## 2. Deploy the Worker (about 3 minutes)

From this folder, with Node installed:

```bash
cd workers/github-auth
npx wrangler login                 # opens Cloudflare in your browser; sign in or make a free account
# put the Client ID into wrangler.toml: GITHUB_CLIENT_ID = "Ov23li…"
npx wrangler deploy                # prints the Worker's address, e.g. https://snakie-github-auth.<you>.workers.dev
npx wrangler secret put GITHUB_CLIENT_SECRET   # paste the client secret when asked
```

No terminal? In the Cloudflare dashboard: **Workers & Pages → Create → Start
with Hello World → Deploy**, then **Edit code**, paste `src/index.js`, and
**Deploy**. Under **Settings → Variables and Secrets** add `GITHUB_CLIENT_ID`,
`REDIRECT_URI` (`https://app.snakie.org/auth/callback`) and `ALLOWED_ORIGINS`
(`https://app.snakie.org`) as text, and `GITHUB_CLIENT_SECRET` as a **secret**.

Check it's up: `curl -X OPTIONS -H "Origin: https://app.snakie.org" -i <worker address>/token`
should answer `204`.

## 3. Tell Snakie where it is

Set these two in `src/shared/github-account.ts` and merge:

```ts
export const GH_CLIENT_ID = 'Ov23li…'           // public, safe to commit
export const GH_AUTH_WORKER = 'https://snakie-github-auth.<you>.workers.dev'
```

Until both are set, Send in "Help finish this part" opens a prefilled issue
page on GitHub instead, so nothing is ever a dead end.

## Opening projects from GitHub (`GET /archive`)

"Open from GitHub" on app.snakie.org downloads a public project as one zip
through `/archive?repo=owner/name&ref=main`. GitHub's zip downloads aren't
limited to 60 an hour like its API, but web pages can't read them directly, so
the Worker passes the zip through for the allowed origins. Nothing is stored;
Cloudflare caches each zip for a minute. After pulling this change, run
`npx wrangler deploy` here once. Until then Snakie falls back to the slower
way (the API's file list plus each file from raw.githubusercontent.com).

## Signing out and revoking

Signing out in Snakie forgets the token and asks this Worker to revoke it.
Anyone can also revoke Snakie at **GitHub → Settings → Applications → Authorized OAuth Apps**.
If the client secret ever leaks, generate a new one on the OAuth app page and
run `npx wrangler secret put GITHUB_CLIENT_SECRET` again.
