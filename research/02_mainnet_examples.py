"""Find real mainnet transfers (read-only) to use as replayable examples in Ka-Ching.

For each mint (real USDC, real SKR, and lookalikes found by 01), take recent signatures that touched the mint
and keep transactions in which some wallet's balance of that mint went UP (a receipt). Output: example list with
signature + receiving owner, so the app can replay "what would the counter have said".
No keys, read-only public RPC. Output: research/result_02.json
"""
import json, os, sys, time, urllib.request

RPC = "https://api.mainnet-beta.solana.com"
HERE = os.path.dirname(os.path.abspath(__file__))


def rpc(method, params):
    for attempt in range(5):
        req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                     headers={"content-type": "application/json", "User-Agent": "kaching-research"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                d = json.load(r)
            if "error" in d:
                if d["error"].get("code") in (429, -32429):
                    time.sleep(5 * (attempt + 1)); continue
                return None
            time.sleep(0.6)
            return d["result"]
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(6 * (attempt + 1)); continue
            raise
    return None


def receipts_in(tx, mint):
    meta = tx["meta"]
    pre = {b["accountIndex"]: b for b in meta.get("preTokenBalances") or []}
    out = []
    for b in meta.get("postTokenBalances") or []:
        if b["mint"] != mint:
            continue
        before = int(pre.get(b["accountIndex"], {}).get("uiTokenAmount", {}).get("amount", "0"))
        after = int(b["uiTokenAmount"]["amount"])
        if after > before and b.get("owner"):
            out.append({"owner": b["owner"], "raw": after - before, "decimals": b["uiTokenAmount"]["decimals"]})
    return out


def main():
    r1 = json.load(open(os.path.join(HERE, "result_01.json")))
    targets = [{"label": "real USDC", "symbol": "USDC", "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
               {"label": "real SKR", "symbol": "SKR", "mint": "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3"}]
    fakes = sorted([r for r in r1["lookalikes"] if not r["is_real"]], key=lambda r: -(r.get("holders") or 0))
    per = {}
    for r in fakes:  # the most-held lookalikes, at most 2 per symbol, 8 in all (public RPC budget)
        if per.get(r["symbol"], 0) >= 2 or sum(per.values()) >= 8:
            continue
        per[r["symbol"]] = per.get(r["symbol"], 0) + 1
        targets.append({"label": f"lookalike {r['symbol']}", "symbol": r["symbol"], "mint": r["mint"]})
    found = []
    for t in targets:
        sigs = rpc("getSignaturesForAddress", [t["mint"], {"limit": 15}]) or []
        n = 0
        for s in sigs:
            if s.get("err"):
                continue
            tx = rpc("getTransaction", [s["signature"], {"encoding": "jsonParsed", "maxSupportedTransactionVersion": 0, "commitment": "confirmed"}])
            if not tx or not tx.get("meta") or tx["meta"].get("err"):
                continue
            # skip program-owned pool vaults: prefer receipts whose owner is not a program-derived pool authority — keep all, label later
            n_mint = sum(1 for b in tx["meta"].get("postTokenBalances") or [] if b["mint"] == t["mint"])
            if n_mint > 2:  # keep plain wallet-to-wallet transfers, skip swaps through pool vaults
                continue
            for rc in receipts_in(tx, t["mint"]):
                found.append({**t, "signature": s["signature"], "receiver": rc["owner"], "amount_ui": rc["raw"] / 10 ** rc["decimals"],
                              "blockTime": tx.get("blockTime")})
                n += 1
                break
            if n >= 3:
                break
    json.dump({"run_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "examples": found},
              open(os.path.join(HERE, "result_02.json"), "w"), indent=1, ensure_ascii=False)
    for f in found:
        print(f["label"], f["signature"][:20], f["receiver"][:10], f["amount_ui"])


if __name__ == "__main__":
    sys.exit(main())
