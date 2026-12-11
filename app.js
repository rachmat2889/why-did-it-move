/* Why Did It Move? — Solana token due-diligence agent
 * Data: CoinGecko API v3 (free, no key) + GeckoTerminal (CoinGecko's
 * onchain API, free, no key) + public Solana RPC.
 * Optional CoinGecko API key (Demo/Analyst) unlocks the keyed onchain
 * endpoints (e.g. top holders). The key lives only in localStorage.
 * No backend. No keys are ever committed. No numbers are ever invented:
 * a failed endpoint renders as "data unavailable".
 */
"use strict";

const CG_API = "https://api.coingecko.com/api/v3";
const CG_PRO_API = "https://pro-api.coingecko.com/api/v3";
const GT_API = "https://api.geckoterminal.com/api/v2";
const RPC_ENDPOINTS = [
  // PublicNode works from browsers (CORS enabled). The official
  // mainnet-beta endpoint returns HTTP 403 for browser fetches.
  // OnFinality and Alchemy demo do not send CORS headers, so they are
  // unusable from a web page and are not listed here.
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];
const SOL_MINT = "So11111111111111111111111111111111111111112";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- storage / config ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
function apiKey() {
  const cfg = window.WDIM_CONFIG || {};
  return store.get("wdim:cgKey", cfg.coingeckoApiKey || "");
}
function apiKeyType() {
  const cfg = window.WDIM_CONFIG || {};
  return store.get("wdim:cgKeyType", cfg.coingeckoKeyType || "demo");
}
function cgOnchainBase() {
  return apiKeyType() === "pro" ? CG_PRO_API : CG_API;
}
function cgKeyHeader() {
  return apiKeyType() === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
}

/* ---------------- fetch helpers ---------------- */
async function fetchJSON(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    if (!res.ok) {
      const err = new Error("HTTP " + res.status + " " + url);
      err.status = res.status;
      err.body = data;
      throw err;
    }
    return data;
  } finally { clearTimeout(t); }
}
async function fetchJSONBestEffort(url, opts) {
  try { return { ok: true, data: await fetchJSON(url, opts) }; }
  catch (e) { return { ok: false, error: e }; }
}
async function rpcCall(method, params, timeoutMs = 20000) {
  // Try each public RPC in turn, with a second full pass: the shared
  // egress IP can trip per-IP rate limits, so a single failure is not
  // proof the endpoint is down. getTokenLargestAccounts is heavily
  // rate-limited on public endpoints, so a failure there is not fatal.
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const endpoint of RPC_ENDPOINTS) {
      try {
        const data = await fetchJSON(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }, timeoutMs);
        if (data && data.error) throw new Error("RPC " + (data.error.message || data.error.code));
        if (data && data.result !== undefined) return { ok: true, data: data.result, endpoint };
        throw new Error("RPC empty result");
      } catch (e) { lastErr = e; await sleep(500); }
    }
  }
  return { ok: false, error: lastErr };
}

/* ---------------- formatting ---------------- */
function fmtUSD(n) {
  if (n == null || isNaN(n)) return null;
  if (n === 0) return "$0";
  if (n < 0.0001) return "$" + n.toPrecision(2);
  if (n < 1) return "$" + n.toFixed(4);
  if (n < 1000) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return "$" + fmtCompact(n);
}
function fmtCompact(n) {
  if (n == null || isNaN(n)) return null;
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [v, s] of units) if (Math.abs(n) >= v) return (n / v).toFixed(2) + s;
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}
function fmtPct(n) {
  if (n == null || isNaN(n)) return null;
  return (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
}
function fmtNum(n, digits = 0) {
  if (n == null || isNaN(n)) return null;
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: digits });
}
function timeAgo(iso) {
  if (!iso) return null;
  const d = new Date(iso).getTime();
  if (isNaN(d)) return null;
  const s = Math.floor((Date.now() - d) / 1000);
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
  if (s < 86400 * 365) return Math.floor(s / (86400 * 30)) + "mo ago";
  return Math.floor(s / (86400 * 365)) + "y ago";
}
function shortAddr(a) {
  if (!a) return "";
  return a.length > 12 ? a.slice(0, 4) + "…" + a.slice(-4) : a;
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/* ---------------- Solana mint parsing ---------------- */
// SPL Token Mint layout (82 bytes): mint_authority COption (4-byte tag +
// 32-byte pubkey), supply u64, decimals u8, is_initialized u8,
// freeze_authority COption (4-byte tag + 32-byte pubkey).
// Only the option tags are authoritative: tag 0 = authority revoked.
function parseMintAccount(b64) {
  try {
    const bin = atob(b64);
    if (bin.length < 82) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    const mintOpt = dv.getUint32(0, true);
    const freezeOpt = dv.getUint32(46, true);
    let supply = null;
    try { supply = Number(dv.getBigUint64(36, true)); } catch (e) {}
    return {
      mintAuthorityLive: mintOpt !== 0,
      freezeAuthorityLive: freezeOpt !== 0,
      decimals: bytes[44],
      supplyRaw: supply,
    };
  } catch (e) { return null; }
}

/* ---------------- resolution ---------------- */
function looksLikeAddress(q) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q.trim());
}
async function resolveInput(q) {
  q = q.trim();
  if (!q) throw new Error("Type a token address or ticker first.");
  if (looksLikeAddress(q)) return { address: q, coinId: null };
  // Ticker: CoinGecko search -> coin id -> platforms.solana address.
  // Rank candidates: exact symbol match first, then lowest market-cap rank,
  // so "SOL" resolves to Solana (rank 7), not to a lookalike token.
  const search = await fetchJSON(CG_API + "/search?query=" + encodeURIComponent(q));
  const coins = (search && search.coins) || [];
  if (!coins.length) throw new Error('No CoinGecko coin found for "' + q + '". Try a mint address instead.');
  const qUpper = q.toUpperCase();
  const ranked = coins.slice(0, 10).sort((a, b) => {
    const aExact = (a.symbol || "").toUpperCase() === qUpper ? 0 : 1;
    const bExact = (b.symbol || "").toUpperCase() === qUpper ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return (a.market_cap_rank || 1e9) - (b.market_cap_rank || 1e9);
  });
  for (const c of ranked.slice(0, 2)) {
    await sleep(500);
    // Special case: the "solana" coin itself has no solana platform entry
    // on CoinGecko (its own chain is listed as empty), so map it to the
    // wrapped-SOL mint directly. Same for wrapped-solana.
    if (c.id === "solana" || c.id === "wrapped-solana") {
      return { address: SOL_MINT, coinId: "solana", coinName: "Solana", coinSymbol: "SOL" };
    }
    const detail = await fetchJSONBestEffort(
      CG_API + "/coins/" + encodeURIComponent(c.id) +
      "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false"
    );
    // A rate-limit failure must stop the search, not silently fall through
    // to a worse candidate (that is how "SOL" once resolved to Solstice).
    if (!detail.ok && detail.error && (detail.error.status === 429 || detail.error.status === 403)) {
      throw new Error("CoinGecko rate limit hit while resolving the ticker — wait about a minute and try again.");
    }
    const addr = detail.ok && detail.data && detail.data.platforms && detail.data.platforms.solana;
    if (addr) {
      return { address: addr, coinId: c.id, coinName: c.name, coinSymbol: c.symbol };
    }
  }
  throw new Error('"' + q + '" is on CoinGecko but has no Solana mint address listed. Try a mint address instead.');
}

/* ---------------- analysis ---------------- */
let currentToken = null; // {address, name, symbol, coinId, image}

async function analyze(query) {
  const status = $("status");
  const results = $("results");
  status.classList.remove("hidden", "error");
  results.classList.add("hidden");
  currentToken = null;
  $("saveWatchBtn").classList.add("hidden");

  try {
    status.textContent = "Resolving " + query + "…";
    const resolved = await resolveInput(query);
    const address = resolved.address;

    status.textContent = "Fetching live CoinGecko + GeckoTerminal data…";
    const [gtToken, gtPools, gtInfo] = await Promise.all([
      fetchJSONBestEffort(GT_API + "/networks/solana/tokens/" + address),
      fetchJSONBestEffort(GT_API + "/networks/solana/tokens/" + address + "/pools?page=1"),
      fetchJSONBestEffort(GT_API + "/networks/solana/tokens/" + address + "/info"),
    ]);
    if (!gtToken.ok) {
      const code = gtToken.error && gtToken.error.status;
      if (code === 404) throw new Error("Token not found on GeckoTerminal. Check the address — it may be too new or not traded yet.");
      if (code === 429) throw new Error("GeckoTerminal rate limit hit. Wait about a minute and try again.");
      throw new Error("GeckoTerminal request failed (" + (gtToken.error && gtToken.error.message ? gtToken.error.message : "network error") + "). Try again.");
    }
    const t = gtToken.data.data.attributes;
    const coinId = resolved.coinId || t.coingecko_coin_id || null;
    currentToken = {
      address,
      name: t.name || resolved.coinName || "Unknown token",
      symbol: (t.symbol || resolved.coinSymbol || "").toUpperCase(),
      coinId,
      image: t.image_url || null,
    };

    const pools = (gtPools.ok && gtPools.data && gtPools.data.data || [])
      .map((p) => ({
        ...p.attributes,
        dexId: p.relationships && p.relationships.dex && p.relationships.dex.data
          ? p.relationships.dex.data.id : null,
        baseTokenId: p.relationships && p.relationships.base_token && p.relationships.base_token.data
          ? p.relationships.base_token.data.id.replace(/^solana_/, "") : null,
      }))
      .filter((p) => p && p.address)
      // Prefer pools where this token is the base token (e.g. for wSOL,
      // a SOL/USDC pool, not a MONERO/SOL pool that merely quotes SOL),
      // then the deepest reserves.
      .sort((a, b) => {
        const aBase = a.baseTokenId === address ? 1 : 0;
        const bBase = b.baseTokenId === address ? 1 : 0;
        if (aBase !== bBase) return bBase - aBase;
        return (parseFloat(b.reserve_in_usd) || 0) - (parseFloat(a.reserve_in_usd) || 0);
      });
    const topPool = pools[0] || null;

    status.textContent = "Fetching market data and onchain state…";
    await sleep(300);
    const cgMarkets = coinId
      ? await fetchJSONBestEffort(CG_API + "/coins/markets?vs_currency=usd&ids=" + encodeURIComponent(coinId) + "&price_change_percentage=24h")
      : { ok: false };
    const market = cgMarkets.ok && cgMarkets.data && cgMarkets.data[0] ? cgMarkets.data[0] : null;

    const ohlcv = topPool
      ? await fetchJSONBestEffort(GT_API + "/networks/solana/pools/" + topPool.address + "/ohlcv/day?aggregate=1&limit=14")
      : { ok: false };

    // Solana RPC: mint authority + supply + largest accounts (best effort).
    const rpcInfo = await rpcCall("getAccountInfo", [address, { encoding: "base64" }]);
    // rpcCall returns data.result = { context, value }; the mint account
    // lives under .value.data[0] (base64).
    const mint = rpcInfo.ok && rpcInfo.data && rpcInfo.data.value && rpcInfo.data.value.data && rpcInfo.data.value.data[0]
      ? parseMintAccount(rpcInfo.data.value.data[0]) : null;
    await sleep(300);
    const rpcSupply = await rpcCall("getTokenSupply", [address]);
    const supply = rpcSupply.ok && rpcSupply.data && rpcSupply.data.value ? rpcSupply.data.value : null;

    // Holders: CoinGecko onchain top-holders when a key is set, else RPC.
    let holders = null; let holdersSource = null; let holdersError = null;
    if (apiKey()) {
      const url = cgOnchainBase() + "/onchain/networks/solana/tokens/" + address + "/top_holders";
      const r = await fetchJSONBestEffort(url, { headers: { [cgKeyHeader()]: apiKey() } });
      if (r.ok && r.data && r.data.data) {
        holders = r.data.data.map((h) => ({
          address: h.attributes.address,
          pct: parseFloat(h.attributes.percentage_of_total_supply),
          amount: parseFloat(h.attributes.amount),
        }));
        holdersSource = "CoinGecko onchain (keyed)";
      } else { holdersError = r.error; }
    }
    if (!holders) {
      const r = await rpcCall("getTokenLargestAccounts", [address]);
      if (r.ok && r.data && r.data.value) {
        const total = supply ? parseFloat(supply.amount) : null;
        holders = r.data.value.map((h) => ({
          address: h.address,
          pct: total ? (parseFloat(h.amount) / total) * 100 : null,
          amount: parseFloat(h.uiAmountString || h.uiAmount),
        }));
        holdersSource = "Solana RPC";
      } else { holdersError = holdersError || r.error; }
    }

    const state = {
      token: currentToken,
      gt: t,
      pools,
      topPool,
      info: gtInfo.ok && gtInfo.data && gtInfo.data.data ? gtInfo.data.data.attributes : null,
      market,
      ohlcv: ohlcv.ok && ohlcv.data && ohlcv.data.data
        ? [...ohlcv.data.data.attributes.ohlcv_list].sort((a, b) => a[0] - b[0]) // GT returns newest first; chart needs oldest first
        : null,
      mint,
      supply,
      holders,
      holdersSource,
      holdersError,
      fetchedAt: new Date(),
    };
    renderAll(state);
    status.classList.add("hidden");
    results.classList.remove("hidden");
    $("saveWatchBtn").classList.remove("hidden");
    renderWatchlist();
  } catch (e) {
    status.classList.remove("hidden");
    status.classList.add("error");
    status.textContent = "Could not analyze that token: " + (e && e.message ? e.message : e);
  }
}

/* ---------------- rendering ---------------- */
function srcLink(href, text) {
  return '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(text) + "</a>";
}
function unavailable() { return '<span class="muted">data unavailable</span>'; }

function renderAll(s) {
  const t = s.token;
  $("tokenName").textContent = t.name + (t.symbol ? " (" + t.symbol + ")" : "");
  $("tokenMeta").textContent = t.address + (s.gt.decimals != null ? " · " + s.gt.decimals + " decimals" : "");
  const img = $("tokenImg");
  if (t.image) { img.src = t.image; img.classList.remove("hidden"); } else { img.classList.add("hidden"); }
  const gtTokenUrl = "https://www.geckoterminal.com/solana/tokens/" + t.address;
  const cgUrl = t.coinId ? "https://www.coingecko.com/en/coins/" + encodeURIComponent(t.coinId) : null;
  $("tokenLinks").innerHTML =
    (cgUrl ? srcLink(cgUrl, "CoinGecko") : "") +
    srcLink(gtTokenUrl, "GeckoTerminal") +
    srcLink("https://solscan.io/token/" + t.address, "Solscan");

  $("dataTime").textContent = "· fetched " + s.fetchedAt.toLocaleTimeString();

  const price = s.gt.price_usd != null ? parseFloat(s.gt.price_usd) : null;
  const chg24 = s.topPool && s.topPool.price_change_percentage ? parseFloat(s.topPool.price_change_percentage.h24) : null;
  const mktChg = s.market ? s.market.price_change_percentage_24h : null;
  const change = chg24 != null ? chg24 : mktChg;
  const vol24 = s.market && s.market.total_volume != null ? s.market.total_volume
    : (s.gt.volume_usd && s.gt.volume_usd.h24 != null ? parseFloat(s.gt.volume_usd.h24) : null);
  const mcap = s.market && s.market.market_cap != null ? s.market.market_cap
    : (s.gt.market_cap_usd != null ? parseFloat(s.gt.market_cap_usd) : null);
  const fdv = s.market && s.market.fully_diluted_valuation != null ? s.market.fully_diluted_valuation
    : (s.gt.fdv_usd != null ? parseFloat(s.gt.fdv_usd) : null);
  const liq = s.topPool ? parseFloat(s.topPool.reserve_in_usd) : null;

  const stat = (label, valueHtml, sub) =>
    '<div class="stat"><div class="label">' + esc(label) + '</div><div class="value">' + valueHtml + "</div>" +
    (sub ? '<div class="sub">' + sub + "</div>" : "") + "</div>";
  const chgHtml = change != null
    ? '<span class="' + (change >= 0 ? "up" : "down") + '">' + srcLink(cgUrl || gtTokenUrl, fmtPct(change)) + "</span>"
    : unavailable();
  $("statsGrid").innerHTML =
    stat("Price (USD)", price != null ? srcLink(cgUrl || gtTokenUrl, fmtUSD(price)) : unavailable(), "GeckoTerminal") +
    stat("24h change", chgHtml, "top pool / CoinGecko") +
    stat("24h volume", vol24 != null ? srcLink(cgUrl || gtTokenUrl, fmtUSD(vol24)) : unavailable(), "CoinGecko") +
    stat("Market cap", mcap != null ? srcLink(cgUrl || gtTokenUrl, fmtUSD(mcap)) : unavailable(), "CoinGecko") +
    stat("FDV", fdv != null ? srcLink(gtTokenUrl, fmtUSD(fdv)) : unavailable(), "GeckoTerminal") +
    stat("Liquidity (top pool)", liq != null ? srcLink("https://www.geckoterminal.com/solana/pools/" + (s.topPool ? s.topPool.address : ""), fmtUSD(liq)) : unavailable(),
      s.topPool ? esc(s.topPool.name || "") : "");

  renderChart(s);
  renderMemo(s, { price, change, vol24, mcap, fdv, liq });
  renderChecklist(s, { liq });
  renderHolders(s);
  renderPools(s);
}

function renderChart(s) {
  const canvas = $("chart");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const list = s.ohlcv;
  if (!list || list.length < 2) {
    $("chartNote").textContent = "Price chart unavailable for this pool (no OHLCV data).";
    return;
  }
  const closes = list.map((c) => c[4]);
  const min = Math.min(...closes), max = Math.max(...closes);
  const pad = { l: 8, r: 8, t: 14, b: 22 };
  const W = canvas.width - pad.l - pad.r, H = canvas.height - pad.t - pad.b;
  const x = (i) => pad.l + (i / (closes.length - 1)) * W;
  const y = (v) => pad.t + (1 - (v - min) / ((max - min) || 1)) * H;
  ctx.strokeStyle = "#2a3340"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pad.l, pad.t + H); ctx.lineTo(pad.l + W, pad.t + H); ctx.stroke();
  ctx.strokeStyle = "#4ade80"; ctx.lineWidth = 2; ctx.beginPath();
  closes.forEach((v, i) => { if (i === 0) ctx.moveTo(x(i), y(v)); else ctx.lineTo(x(i), y(v)); });
  ctx.stroke();
  const last = closes[closes.length - 1];
  ctx.fillStyle = "#4ade80"; ctx.beginPath(); ctx.arc(x(closes.length - 1), y(last), 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#9aa7b5"; ctx.font = "12px sans-serif";
  ctx.fillText(fmtUSD(max) + " high", pad.l, pad.t - 2);
  ctx.fillText(fmtUSD(min) + " low", pad.l, canvas.height - 6);
  const first = new Date(list[0][0] * 1000).toLocaleDateString();
  const lastD = new Date(list[list.length - 1][0] * 1000).toLocaleDateString();
  $("chartNote").textContent = "Daily closes, " + first + " → " + lastD + ". Source: GeckoTerminal pool OHLCV.";
}

function renderMemo(s, n) {
  const t = s.token;
  const gtTokenUrl = "https://www.geckoterminal.com/solana/tokens/" + t.address;
  const cgUrl = t.coinId ? "https://www.coingecko.com/en/coins/" + encodeURIComponent(t.coinId) : null;
  const priceSrc = cgUrl || gtTokenUrl;
  const abs = n.change != null ? Math.abs(n.change) : null;
  let verdict;
  if (n.change == null) verdict = t.symbol + " — not enough price data to judge the move.";
  else if (abs >= 10) verdict = t.symbol + " made a sharp move: " + fmtPct(n.change) + " in 24h.";
  else if (abs >= 3) verdict = t.symbol + " moved " + fmtPct(n.change) + " in 24h — a notable day, not a crash or a moonshot.";
  else verdict = t.symbol + " had a quiet day: " + fmtPct(n.change) + " in 24h.";

  const p1 = "<strong>Price.</strong> " + t.name + " is trading at " +
    (n.price != null ? srcLink(priceSrc, fmtUSD(n.price)) : "an unknown price") +
    (n.change != null ? ", " + srcLink(priceSrc, fmtPct(n.change)) + " over the last 24 hours" : " (24h change unavailable)") +
    (s.market && s.market.high_24h != null
      ? ", with a 24h range of " + srcLink(priceSrc, fmtUSD(s.market.low_24h)) + " – " + srcLink(priceSrc, fmtUSD(s.market.high_24h)) + "."
      : ".") +
    (n.vol24 != null ? " It did " + srcLink(priceSrc, fmtUSD(n.vol24)) + " of volume in 24h." : "") +
    (n.mcap != null ? " Market cap is " + srcLink(priceSrc, fmtUSD(n.mcap)) + "." : "");

  let p2;
  if (s.topPool) {
    const p = s.topPool;
    const poolUrl = "https://www.geckoterminal.com/solana/pools/" + p.address;
    const buys = p.transactions && p.transactions.h24 ? p.transactions.h24.buys : null;
    const sells = p.transactions && p.transactions.h24 ? p.transactions.h24.sells : null;
    const v24 = p.volume_usd && p.volume_usd.h24 != null ? parseFloat(p.volume_usd.h24) : null;
    let flow = "";
    if (buys != null && sells != null && buys + sells > 0) {
      const buyShare = Math.round((buys / (buys + sells)) * 100);
      flow = " In the last 24h the top pool saw " + srcLink(poolUrl, fmtNum(buys) + " buys") + " against " +
        srcLink(poolUrl, fmtNum(sells) + " sells") + " (" + buyShare + "% buys). " +
        (buyShare >= 55 ? "Buyers were in control — that matches a price holding up or rising."
          : buyShare <= 45 ? "Sellers outnumbered buyers — that matches downward pressure on the price."
          : "Buying and selling were roughly balanced.");
    }
    p2 = "<strong>Liquidity &amp; trading.</strong> The biggest pool is " +
      srcLink(poolUrl, p.name || "top pool") + " on " + esc(p.dexId || "a DEX") +
      ", holding " + (n.liq != null ? srcLink(poolUrl, fmtUSD(n.liq)) : "unknown liquidity") +
      " in reserves" + (v24 != null ? " and doing " + srcLink(poolUrl, fmtUSD(v24)) + " of 24h volume" : "") + "." + flow;
  } else {
    p2 = "<strong>Liquidity &amp; trading.</strong> No DEX pool data was returned for this token — it may be too new or untraded on tracked DEXes.";
  }

  let p3;
  const top10 = s.holders && s.holders.length
    ? s.holders.slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0) : null;
  const supplyTxt = s.supply ? fmtNum(parseFloat(s.supply.uiAmountString || s.supply.uiAmount), 0) + " tokens in circulation"
    : (s.gt.total_supply ? fmtNum(parseFloat(s.gt.normalized_total_supply || s.gt.total_supply), 0) + " total supply (GeckoTerminal)" : null);
  p3 = "<strong>Holders &amp; supply.</strong> " +
    (top10 != null
      ? "The 10 largest accounts hold " + srcLink("https://solscan.io/token/" + t.address + "#holders", top10.toFixed(1) + "% of supply") + ". " +
        (top10 > 50 ? "That is very concentrated — a few wallets can move the price."
          : top10 > 20 ? "That is moderately concentrated — worth watching, not alarming on its own."
          : "That is fairly spread out for a Solana token.")
      : "Holder concentration is unavailable right now (public Solana RPC is rate-limited; add a CoinGecko API key in Settings to unlock holder data). ") +
    (supplyTxt ? "Supply: " + esc(supplyTxt) + ". " : "") +
    (s.mint
      ? (s.mint.mintAuthorityLive
          ? "The mint authority is still LIVE — new tokens can be created, which is a real dilution risk."
          : "The mint authority is revoked — no new tokens can be minted.") + " " +
        (s.mint.freezeAuthorityLive
          ? "The freeze authority is still live — token accounts can be frozen."
          : "The freeze authority is revoked.")
      : "Mint-authority status could not be read from Solana RPC.");

  let p4 = "<strong>So why did it move?</strong> The honest answer: on-chain data shows <em>what</em> happened, not <em>why</em>. ";
  if (n.change != null && Math.abs(n.change) >= 3 && s.topPool && s.topPool.transactions && s.topPool.transactions.h24) {
    const b = s.topPool.transactions.h24.buys, se = s.topPool.transactions.h24.sells;
    p4 += (b > se
      ? "What we can see is net buying on the top pool, which is consistent with the move up — but the trigger (news, a listing, a large buyer) is not in this data."
      : "What we can see is net selling on the top pool, which is consistent with the move down — but the trigger (news, a large seller, a market-wide drop) is not in this data.");
  } else if (n.change != null && Math.abs(n.change) < 3) {
    p4 += "On a quiet day like this, the most likely story is simply normal trading — no sharp move to explain.";
  } else {
    p4 += "Not enough trading data came back to explain the move — treat any explanation without data as a guess.";
  }
  if (s.info && s.info.description) {
    p4 += " Context: " + esc(s.info.description.split(/(?<=[.!?])\s/)[0] || "");
  }

  $("memo").innerHTML =
    '<p class="verdict">' + esc(verdict) + "</p><p>" + p1 + "</p><p>" + p2 + "</p><p>" + p3 + "</p><p>" + p4 + "</p>";
}

function renderChecklist(s, n) {
  const items = [];
  const add = (status, title, detail) => items.push({ status, title, detail });
  if (!s.mint) add("unknown", "Mint authority", "Could not read the mint account from Solana RPC.");
  else if (s.mint.mintAuthorityLive) add("fail", "Mint authority is LIVE", "The creator can still mint new tokens — dilution risk.");
  else add("pass", "Mint authority revoked", "No new tokens can be minted.");
  if (!s.mint) add("unknown", "Freeze authority", "Could not read the mint account from Solana RPC.");
  else if (s.mint.freezeAuthorityLive) add("warn", "Freeze authority is live", "Token accounts can be frozen by the authority holder.");
  else add("pass", "Freeze authority revoked", "Accounts cannot be frozen.");
  if (n.liq == null) add("unknown", "Liquidity", "No pool reserve data returned.");
  else if (n.liq >= 500000) add("pass", "Deep liquidity", fmtUSD(n.liq) + " in the top pool — a normal trade barely moves the price.");
  else if (n.liq >= 50000) add("warn", "Moderate liquidity", fmtUSD(n.liq) + " in the top pool — large trades will move the price.");
  else add("fail", "Thin liquidity", "Only " + fmtUSD(n.liq) + " in the top pool — easy to manipulate, hard to exit.");
  const top10 = s.holders && s.holders.length
    ? s.holders.slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0) : null;
  if (top10 == null) add("unknown", "Holder concentration", "Holder data unavailable (public RPC rate-limited; add a CoinGecko API key in Settings).");
  else if (top10 > 50) add("fail", "Holders concentrated", "Top 10 wallets hold " + top10.toFixed(1) + "% of supply.");
  else if (top10 > 20) add("warn", "Holders moderately concentrated", "Top 10 wallets hold " + top10.toFixed(1) + "% of supply.");
  else add("pass", "Holders spread out", "Top 10 wallets hold " + top10.toFixed(1) + "% of supply.");
  if (s.topPool && s.topPool.pool_created_at) {
    const ageDays = (Date.now() - new Date(s.topPool.pool_created_at).getTime()) / 86400000;
    if (ageDays < 7) add("warn", "Brand-new pool", "Top pool created " + timeAgo(s.topPool.pool_created_at) + " — new pools are the riskiest.");
    else if (ageDays < 30) add("warn", "Young pool", "Top pool created " + timeAgo(s.topPool.pool_created_at) + ".");
    else add("pass", "Established pool", "Top pool created " + timeAgo(s.topPool.pool_created_at) + ".");
  } else add("unknown", "Pool age", "No pool creation date returned.");
  if (s.topPool && s.topPool.transactions && s.topPool.transactions.h24) {
    const b = s.topPool.transactions.h24.buys, se = s.topPool.transactions.h24.sells;
    if (b + se === 0) add("unknown", "24h trading balance", "No trades in the last 24h on the top pool.");
    else if (b >= se) add("pass", "Buyers in control (24h)", fmtNum(b) + " buys vs " + fmtNum(se) + " sells on the top pool.");
    else if (se > b * 1.5) add("warn", "Heavy selling (24h)", fmtNum(se) + " sells vs " + fmtNum(b) + " buys on the top pool.");
    else add("warn", "Slight selling (24h)", fmtNum(se) + " sells vs " + fmtNum(b) + " buys on the top pool.");
  } else add("unknown", "24h trading balance", "No 24h transaction data returned.");
  $("checklist").innerHTML = items.map((it) =>
    '<li><span class="dot ' + it.status + '"></span><div><div class="t">' + esc(it.title) +
    '</div><div class="d">' + esc(it.detail) + "</div></div></li>").join("");
}

function renderHolders(s) {
  const box = $("holdersBox");
  if (s.holders && s.holders.length) {
    const total = s.holders.slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0);
    box.innerHTML =
      '<p class="muted small">Source: ' + esc(s.holdersSource || "Solana RPC") +
      " · Top 10 hold " + (s.holders[0].pct != null ? total.toFixed(1) + "%" : "an unknown share") + " of supply.</p>" +
      '<div class="table-wrap"><table><thead><tr><th>#</th><th>Account</th><th>Amount</th><th>Share</th></tr></thead><tbody>' +
      s.holders.slice(0, 10).map((h, i) =>
        "<tr><td>" + (i + 1) + "</td><td>" +
        srcLink("https://solscan.io/account/" + h.address, shortAddr(h.address)) + "</td><td>" +
        (h.amount != null ? fmtNum(h.amount, 2) : "—") + "</td><td>" +
        (h.pct != null ? h.pct.toFixed(2) + "%" : "—") + "</td></tr>").join("") +
      "</tbody></table></div>";
  } else {
    box.innerHTML = '<p class="muted">Holder data unavailable right now. Public Solana RPC rate-limits the largest-accounts call; ' +
      "add a CoinGecko API key in Settings to use the CoinGecko onchain top-holders endpoint instead. " +
      "Nothing is shown here rather than a guessed number.</p>";
  }
}

function renderPools(s) {
  const tbody = document.querySelector("#poolsTable tbody");
  if (!s.pools.length) { tbody.innerHTML = '<tr><td colspan="7" class="muted">No pools returned.</td></tr>'; return; }
  tbody.innerHTML = s.pools.slice(0, 8).map((p) => {
    const chg = p.price_change_percentage ? parseFloat(p.price_change_percentage.h24) : null;
    const v24 = p.volume_usd && p.volume_usd.h24 != null ? parseFloat(p.volume_usd.h24) : null;
    const res = p.reserve_in_usd != null ? parseFloat(p.reserve_in_usd) : null;
    const price = p.base_token_price_usd != null ? parseFloat(p.base_token_price_usd) : null;
    return "<tr><td>" + srcLink("https://www.geckoterminal.com/solana/pools/" + p.address, p.name || shortAddr(p.address)) +
      "</td><td>" + esc(p.dexId || "—") + "</td><td>" +
      (price != null ? fmtUSD(price) : "—") + '</td><td class="' + (chg != null && chg < 0 ? "down" : "up") + '">' +
      (chg != null ? fmtPct(chg) : "—") + "</td><td>" + (v24 != null ? fmtUSD(v24) : "—") + "</td><td>" +
      (res != null ? fmtUSD(res) : "—") + "</td><td>" + (p.pool_created_at ? timeAgo(p.pool_created_at) : "—") + "</td></tr>";
  }).join("");
}

/* ---------------- wallet + watchlist ---------------- */
let walletAddress = null;

function getProvider() {
  if (typeof window !== "undefined" && window.solana && window.solana.isPhantom) return window.solana;
  return null;
}
async function connectWallet() {
  const btn = $("walletBtn");
  const provider = getProvider();
  if (!provider) {
    alert("Phantom wallet not detected in this browser. Install it from https://phantom.app/ and reload the page.");
    return;
  }
  try {
    const res = await provider.connect();
    walletAddress = res.publicKey.toString();
    btn.textContent = "Connected: " + shortAddr(walletAddress);
    btn.classList.add("connected");
    $("watchlistOwner").textContent = "· " + shortAddr(walletAddress);
    $("watchlistHint").textContent = "Saved to this browser, tied to your wallet " + shortAddr(walletAddress) + ". Read-only — nothing is signed and no funds move.";
    renderWatchlist();
  } catch (e) {
    alert("Wallet connection was cancelled.");
  }
}
function watchlistKey() {
  return walletAddress ? "wdim:watchlist:" + walletAddress : null;
}
function getWatchlist() {
  const k = watchlistKey();
  return k ? store.get(k, []) : [];
}
function renderWatchlist() {
  const ul = $("watchlist");
  const list = getWatchlist();
  if (!walletAddress) {
    ul.innerHTML = "";
    $("watchlistHint").textContent = "Connect Phantom (top right) to save tokens to a watchlist tied to your wallet. Nothing is signed and no funds move.";
    $("watchlistOwner").textContent = "";
    return;
  }
  if (!list.length) {
    ul.innerHTML = '<li class="muted">No tokens saved yet — analyze a token, then press "+ Save to watchlist".</li>';
    return;
  }
  ul.innerHTML = list.map((w, i) =>
    '<li><button type="button" data-load="' + esc(w.address) + '">' + esc(w.symbol ? w.symbol + " — " : "") + esc(w.name) +
    ' <span class="muted">' + esc(shortAddr(w.address)) + "</span></button>" +
    '<button type="button" data-remove="' + i + '" aria-label="Remove">✕</button></li>').join("");
  ul.querySelectorAll("[data-load]").forEach((b) => b.addEventListener("click", () => {
    $("tokenInput").value = b.getAttribute("data-load");
    analyze(b.getAttribute("data-load"));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  ul.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", () => {
    const l = getWatchlist();
    l.splice(parseInt(b.getAttribute("data-remove"), 10), 1);
    store.set(watchlistKey(), l);
    renderWatchlist();
  }));
}

/* ---------------- init ---------------- */
function init() {
  $("analyzeBtn").addEventListener("click", () => analyze($("tokenInput").value));
  $("tokenInput").addEventListener("keydown", (e) => { if (e.key === "Enter") analyze($("tokenInput").value); });
  document.querySelectorAll(".chips [data-token]").forEach((b) => b.addEventListener("click", () => {
    $("tokenInput").value = b.getAttribute("data-token");
    analyze(b.getAttribute("data-token"));
  }));
  $("walletBtn").addEventListener("click", connectWallet);
  $("saveWatchBtn").addEventListener("click", () => {
    if (!walletAddress) { alert("Connect Phantom first — the watchlist is tied to your wallet address."); return; }
    if (!currentToken) return;
    const list = getWatchlist();
    if (!list.some((w) => w.address === currentToken.address)) {
      list.push({ address: currentToken.address, name: currentToken.name, symbol: currentToken.symbol, addedAt: Date.now() });
      store.set(watchlistKey(), list);
    }
    renderWatchlist();
    $("saveWatchBtn").textContent = "✓ Saved";
  });
  $("settingsToggle").addEventListener("click", () => $("settingsPanel").classList.toggle("hidden"));
  const savedKey = apiKey();
  if (savedKey) { $("apiKeyInput").value = savedKey; $("keyType").value = apiKeyType(); }
  $("saveKeyBtn").addEventListener("click", () => {
    const k = $("apiKeyInput").value.trim();
    if (!k) { alert("Paste a CoinGecko API key first (or leave it empty — the app works without one)."); return; }
    store.set("wdim:cgKey", k);
    store.set("wdim:cgKeyType", $("keyType").value);
    alert("Key saved in this browser only. It is never sent anywhere except api.coingecko.com / pro-api.coingecko.com.");
  });
  $("clearKeyBtn").addEventListener("click", () => {
    store.del("wdim:cgKey"); store.del("wdim:cgKeyType");
    $("apiKeyInput").value = "";
    alert("Key cleared.");
  });
  // Silent reconnect if the user already approved this site in Phantom.
  try {
    const provider = getProvider();
    if (provider) provider.connect({ onlyIfTrusted: true }).then((res) => {
      walletAddress = res.publicKey.toString();
      $("walletBtn").textContent = "Connected: " + shortAddr(walletAddress);
      $("walletBtn").classList.add("connected");
      renderWatchlist();
    }).catch(() => {});
  } catch (e) {}
  renderWatchlist();
}
document.addEventListener("DOMContentLoaded", init);
