# Why Did It Move?

**A Solana token due-diligence agent for the CoinGecko × Superteam "Long Tail" hackathon — AI Agents track.**

Paste a Solana token address or ticker. The app fetches live price, liquidity, holder and security data, then writes a short plain-language memo explaining the move (or the token's state) — with **every figure linked to the data behind it**. A risk checklist flags live mint authority, thin liquidity, concentrated holders and brand-new pools.

Built 11 Dec 2026, during the hackathon window (1–15 Dec 2026). Static frontend only — no backend, no build step, no sign-up.

**Live demo:** https://rachmat2889.github.io/why-did-it-move/ (after GitHub Pages is enabled — see Deploy below)

## Screenshots

![Home](screenshots/01-home.png)
![BONK analysis](screenshots/02-bonk-analysis.png)
![SOL analysis](screenshots/03-sol-analysis.png)
![FARTCOIN analysis](screenshots/04-fartcoin-analysis.png)

Screenshots taken 11 Dec 2026 from the running app with live data: BONK −3.16% / 24h, SOL −6.49% / 24h, FARTCOIN −7.66% / 24h.

## What it does

1. **Resolve.** A base58 address goes straight to GeckoTerminal. A ticker (e.g. `SOL`, `BONK`) is resolved through the CoinGecko search API to its Solana mint address. Candidates are ranked by exact symbol match, then market-cap rank — and a rate-limit failure stops the search instead of silently resolving to the wrong token (this exact bug was caught in testing: "SOL" once resolved to Solstice). `SOL` maps to the wrapped-SOL mint, because CoinGecko's own `solana` coin lists no Solana platform entry.
2. **Gather.** Price, market cap, volume and 24h change from the CoinGecko API; pools, OHLCV and token info from GeckoTerminal (CoinGecko's onchain API); supply, mint/freeze authority and largest accounts from public Solana RPC.
3. **Explain.** Fixed rules turn the figures into a memo: price action, liquidity & trading (buys vs sells on the top pool), holders & supply, and an honest "so why did it move?" paragraph that says what the data shows — and says plainly when the cause is not in the data. No language model, no invented numbers. If an endpoint fails, that figure shows as *data unavailable*.
4. **Flag risk.** Mint authority live/revoked, freeze authority live/revoked, liquidity depth, top-10 holder concentration, pool age, 24h buy/sell balance.
5. **Watchlist.** A Phantom connect button (top right) lets the user save tokens to a personal watchlist stored in the browser, keyed by the connected wallet address. Read-only: nothing is signed, no transaction is sent, no funds move.

## Quick start

No build step, no dependencies. Any static host works.

```bash
# Local preview
python3 -m http.server 8000
# open http://localhost:8000/
```

Or just open `index.html` in a browser (some browsers block `fetch` from `file://`, so the local server is recommended).

## Configuration (optional CoinGecko API key)

The app works **without any key** using the free public endpoints. A key is optional and only unlocks the keyed CoinGecko onchain endpoints (notably top holders).

- In the app: open **Settings**, paste a Demo or Pro/Analyst key, press Save. It is stored only in your browser's `localStorage` and sent only to `api.coingecko.com` / `pro-api.coingecko.com`.
- Or set it in `config.js` (`window.WDIM_CONFIG.coingeckoApiKey`) — **never commit a real key**. `.env.example` documents the variables for reference.
- `.gitignore` excludes `.env`.

**Never commit API keys.** A leaked key disqualifies a hackathon entry.

## How CoinGecko API is used

CoinGecko data is the core of the product — every number on screen comes from it.

| Call | Endpoint | Used for |
|---|---|---|
| Ticker search | `GET /api/v3/search?query=` | Resolve a ticker to a CoinGecko coin |
| Coin detail | `GET /api/v3/coins/{id}` | Find the coin's Solana mint address |
| Markets | `GET /api/v3/coins/markets?vs_currency=usd&ids=` | Price, 24h change, 24h high/low, volume, market cap, FDV |
| Onchain token | `GET /api/v2/networks/solana/tokens/{address}` (GeckoTerminal) | Live onchain price, FDV, 24h volume, top pools |
| Onchain pools | `GET /api/v2/networks/solana/tokens/{address}/pools` (GeckoTerminal) | DEX pools, reserves, price changes, buys/sells, volume, pool age |
| Onchain OHLCV | `GET /api/v2/networks/solana/pools/{pool}/ohlcv/day` (GeckoTerminal) | 14-day price chart |
| Token info | `GET /api/v2/networks/solana/tokens/{address}/info` (GeckoTerminal) | Description, website, socials |
| Top holders *(key only)* | `GET /api/v3/onchain/networks/solana/tokens/{address}/top_holders` | Holder concentration |

**Why GeckoTerminal, not the CoinGecko onchain endpoints?** Verified 11 Dec 2026: the CoinGecko onchain endpoints at `api.coingecko.com/api/v3/onchain/...` return **HTTP 401 "Requests without API key are not allowed for this endpoint"** without a key. GeckoTerminal (`api.geckoterminal.com/api/v2`) is CoinGecko's onchain API and is free with no key, so the app uses it by default. When a Demo/Analyst key is provided in Settings, the app switches the holder lookup to the keyed CoinGecko onchain `top_holders` endpoint.

Free-tier note: without a key, CoinGecko allows roughly 5–15 calls/minute. The app staggers calls and degrades gracefully (a rate-limited figure shows as *data unavailable* instead of a wrong number). With the complimentary hackathon Analyst key the limit is 500 RPM.

## How Solana is used

- **Onchain reads (public RPC):** `getAccountInfo` on the mint address — the 82-byte SPL Token mint account is parsed directly (mint-authority and freeze-authority option flags) to decide whether minting/freezing is still possible. `getTokenSupply` for supply (GeckoTerminal supply is the fallback). `getTokenLargestAccounts` for the top-10 holder share (best effort).
- **RPC endpoints:** `https://solana-rpc.publicnode.com` first, then `https://api.mainnet-beta.solana.com`, with retries. Verified in testing: mainnet-beta returns HTTP 403 for browser fetches, OnFinality/Alchemy demo send no CORS headers, and PublicNode blocks `getTokenSupply`/`getTokenLargestAccounts` for anonymous use — which is why holder concentration is "unavailable" without a CoinGecko key, rather than guessed.
- **Wallet:** Phantom (`window.solana`) connect button. The connected address keys the local watchlist. No signing, no transactions.

## Attribution

Data by [CoinGecko](https://www.coingecko.com/) and [GeckoTerminal](https://www.geckoterminal.com/), following the CoinGecko attribution guide — "Data by CoinGecko" appears in the header and footer, and every figure in the memo links to its source (CoinGecko coin page, GeckoTerminal pool/token page, or Solscan).

## Known limitations (honest list)

- **Holder concentration without a key:** public Solana RPC blocks `getTokenLargestAccounts` for anonymous use, so the checklist shows "unknown" until a CoinGecko API key is added in Settings. Nothing is fabricated in its place.
- **Free-tier rate limits:** analysing several tokens within a minute can hit CoinGecko's no-key limit; the app says so and asks the user to wait.
- **The memo explains *what*, not *why*:** on-chain data cannot see news, listings or a single large trader's motive. The memo states that explicitly instead of guessing a cause.
- **Phantom watchlist is local:** it lives in the browser's `localStorage`, tied to the wallet address. It does not sync anywhere.

## Deploy (GitHub Pages)

Repo: `rachmat2889/why-did-it-move` (public). The site is static, so GitHub Pages serves it from the repo root.

```bash
# From this directory (first time)
git init
git add .
git commit -m "Why Did It Move? — CoinGecko Long Tail hackathon, AI Agents track"
git branch -M main
git remote add origin https://github.com/rachmat2889/why-did-it-move.git
git push -u origin main
```

Then in the GitHub repo: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/ (root)`**. The live URL is `https://rachmat2889.github.io/why-did-it-move/`.

> Push from a machine where GitHub is authenticated (the build VM has no GitHub credentials, so the push is a manual step).

## Hackathon submission checklist

- [x] Working product (this repo, static app)
- [x] Public GitHub repo (push with the commands above)
- [x] Live app link (GitHub Pages URL above, after enabling Pages)
- [ ] Demo video up to 3 minutes (YouTube / Loom / X) — to be recorded
- [x] README with setup, `.env.example`, "How CoinGecko API is used", "How Solana is used", 2–4 screenshots
- [x] CoinGecko attribution wherever data is shown
- [x] No API keys committed (verified by grep; only the header *names* appear in code)
- [ ] Submit on Superteam Earn before **Mon 15 Dec 2026, 23:59 UTC (Tue 16 Dec 06:59 WIB)** — costs 1 Superteam credit

Track: **AI Agents**. Idea: track examples #1 (token due-diligence agent) + #2 ("Why did it move?" agent) combined.
