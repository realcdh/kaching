"""Core-claim experiment (O337 ③) for Ka-Ching.

Claim A: a token that arrives under a major symbol (USDC, USDT, SOL, SKR, JUP, BONK) is often not the real one,
and Coingecko onchain token info separates them: the real one carries `coingecko_coin_id` of that coin, lookalikes don't.
Claim B: for long-tail tokens the "book value" (price x amount) overstates what the receiver could actually sell for;
the constant-product price impact on the token's deepest pool gives the realistic value.

Data: Coingecko onchain API, called keyless through the public GeckoTerminal endpoint (same schema as
pro-api.coingecko.com/api/v3/onchain). No keys, read-only. Output: research/result_01.json
"""
import json, math, sys, time, urllib.request, urllib.parse, os, statistics

BASE = "https://api.geckoterminal.com/api/v2"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "result_01.json")
MAJORS = {  # symbol -> coingecko coin id (ground truth for "the real one")
    "USDC": "usd-coin", "USDT": "tether", "SOL": "wrapped-solana", "SKR": "seeker", "JUP": "jupiter-exchange-solana",
    "BONK": "bonk", "WIF": "dogwifcoin", "PYTH": "pyth-network", "RAY": "raydium", "JTO": "jito-governance-token",
}
PAGES = 3
_last = [0.0]


def get(path):
    wait = 2.2 - (time.time() - _last[0])  # public limit ~30/min
    if wait > 0:
        time.sleep(wait)
    for attempt in range(4):
        req = urllib.request.Request(BASE + path, headers={"Accept": "application/json", "User-Agent": "kaching-research"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                _last[0] = time.time()
                return json.load(r)
        except urllib.error.HTTPError as e:
            _last[0] = time.time()
            if e.code == 429:
                time.sleep(15 * (attempt + 1))
                continue
            if e.code == 404:
                return None
            raise
    raise RuntimeError("rate limited: " + path)


def sell_value_usd(amount_usd, reserve_usd):
    """Constant-product estimate: selling x (USD at mid price) into a pool whose total reserve is R (both sides)
    gives back y = x * (R/2) / (R/2 + x)."""
    if not reserve_usd or reserve_usd <= 0:
        return 0.0
    half = reserve_usd / 2
    return amount_usd * half / (half + amount_usd)


def main():
    lookalike_rows = []
    seen = set()
    for sym, cg_id in MAJORS.items():
      for page in range(1, PAGES + 1):
        res = get("/search/pools?" + urllib.parse.urlencode({"query": sym, "network": "solana", "page": page}))
        for p in (res or {}).get("data", [])[:20]:
            base_id = p["relationships"]["base_token"]["data"]["id"]  # solana_<mint>
            mint = base_id.split("_", 1)[1]
            name = p["attributes"]["name"]
            base_sym = name.split(" / ")[0].strip()
            if base_sym.upper() != sym or mint in seen:
                continue
            seen.add(mint)
            info = get(f"/networks/solana/tokens/{mint}/info")
            a = (info or {}).get("data", {}).get("attributes", {})
            lookalike_rows.append({
                "symbol": sym, "mint": mint, "coingecko_coin_id": a.get("coingecko_coin_id"),
                "is_real": a.get("coingecko_coin_id") == cg_id,
                "holders": (a.get("holders") or {}).get("count"), "gt_score": a.get("gt_score"),
                "mint_authority": a.get("mint_authority"), "freeze_authority": a.get("freeze_authority"),
                "pool": p["attributes"]["address"], "reserve_usd": float(p["attributes"].get("reserve_in_usd") or 0),
            })
    real = [r for r in lookalike_rows if r["is_real"]]
    fake = [r for r in lookalike_rows if not r["is_real"]]

    # Claim B: long-tail tokens from new + trending pools — book vs sell value for a $20 / $100 / $500 receipt
    liq_rows = []
    for path in ("/networks/solana/new_pools?page=1", "/networks/solana/trending_pools?page=1"):
        res = get(path)
        for p in (res or {}).get("data", [])[:20]:
            r = float(p["attributes"].get("reserve_in_usd") or 0)
            liq_rows.append({"src": path.split("/")[-1].split("?")[0], "pool": p["attributes"]["address"],
                             "name": p["attributes"]["name"], "reserve_usd": r,
                             **{f"keep_{x}": (sell_value_usd(x, r) / x if r > 0 else 0.0) for x in (20, 100, 500)}})

    def med(xs):
        return statistics.median(xs) if xs else None

    summary = {
        "run_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "A_tokens_checked": len(lookalike_rows), "A_real": len(real), "A_lookalike": len(fake),
        "A_lookalike_by_symbol": {s: sum(1 for r in fake if r["symbol"] == s) for s in MAJORS},
        "A_rule_coingecko_id_separates_all": all(r["is_real"] == (r["coingecko_coin_id"] == MAJORS[r["symbol"]]) for r in lookalike_rows),
        "A_holders_median_real": med([r["holders"] for r in real if r["holders"]]),
        "A_holders_median_lookalike": med([r["holders"] for r in fake if r["holders"]]),
        "A_lookalike_with_cg_id_none": sum(1 for r in fake if not r["coingecko_coin_id"]),
        "B_pools": len(liq_rows),
        "B_median_keep_pct": {x: round(100 * med([r[f"keep_{x}"] for r in liq_rows]), 1) for x in (20, 100, 500)},
        "B_new_pools_median_keep_pct_100": round(100 * med([r["keep_100"] for r in liq_rows if r["src"] == "new_pools"]), 1),
        "B_share_losing_over_10pct_at_100": round(sum(1 for r in liq_rows if r["keep_100"] < 0.9) / max(1, len(liq_rows)), 3),
    }
    json.dump({"summary": summary, "lookalikes": lookalike_rows, "liquidation": liq_rows}, open(OUT, "w"), indent=1, ensure_ascii=False)
    print(json.dumps(summary, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
