// Optional local configuration for "Why Did It Move?"
// ---------------------------------------------------------------------------
// You do NOT need to set anything here. The app works without any key using
// the free public CoinGecko API and GeckoTerminal (CoinGecko's onchain API).
//
// If you have a CoinGecko API key (Demo or Analyst — e.g. the complimentary
// Analyst key from the Long Tail hackathon), you can paste it in the in-app
// Settings panel instead of editing this file. The key is stored only in
// your browser's localStorage and is sent only to api.coingecko.com (Demo)
// or pro-api.coingecko.com (Pro/Analyst). NEVER commit a real key to git.
//
// A key unlocks the CoinGecko onchain endpoints, including top holders.
// Without a key, holder data comes from public Solana RPC (best effort).
// ---------------------------------------------------------------------------
window.WDIM_CONFIG = {
  coingeckoApiKey: "",   // leave empty unless you want the keyed endpoints
  coingeckoKeyType: "demo" // "demo" or "pro"
};
