"""Who received each lookalike in result_02.json: a pool-side account or an ordinary wallet?

A receiver counts as pool-side when its address is off the ed25519 curve (a program-derived address: AMM pool
vaults and authorities such as Raydium AMM v4's 5Q544f...) or when it is the token's own pool from result_01.json.
On-curve addresses are keypair accounts (ordinary wallets). Owner program and SOL balance are recorded from the
public RPC as context. Read-only, no keys. Output: research/result_03.json
"""
import json, os, time, urllib.request

RPC = "https://api.mainnet-beta.solana.com"
HERE = os.path.dirname(os.path.abspath(__file__))
P = 2 ** 255 - 19
D = (-121665 * pow(121666, P - 2, P)) % P
SQRT_M1 = pow(2, (P - 1) // 4, P)
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58decode(s):
    n = 0
    for c in s:
        n = n * 58 + B58.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    return b"\0" * (len(s) - len(s.lstrip("1"))) + raw


def on_curve(addr):
    """True when the 32-byte address decodes to a point on ed25519 (a keypair address)."""
    b = b58decode(addr)
    if len(b) != 32:
        return False
    y = int.from_bytes(b, "little")
    sign, y = y >> 255, y & ((1 << 255) - 1)
    if y >= P:
        return False
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    if x2 == 0:
        return sign == 0
    x = pow(x2, (P + 3) // 8, P)
    if x * x % P != x2:
        x = x * SQRT_M1 % P
    return x * x % P == x2


def account(addr):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getAccountInfo",
                       "params": [addr, {"encoding": "base64"}]}).encode()
    for attempt in range(5):
        req = urllib.request.Request(RPC, data=body, headers={"content-type": "application/json",
                                                               "User-Agent": "kaching-research"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                v = json.load(r).get("result", {}).get("value")
            time.sleep(0.5)
            return {"owner": v["owner"], "sol": v["lamports"] / 1e9} if v else None
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(6 * (attempt + 1)); continue
            raise
    return None


def main():
    r1 = json.load(open(os.path.join(HERE, "result_01.json")))
    pools = {x.get("pool") for x in r1["lookalikes"] if x.get("pool")}
    ex = json.load(open(os.path.join(HERE, "result_02.json")))["examples"]
    rows, seen = [], {}
    for x in ex:
        if not x["label"].startswith("lookalike"):
            continue
        a = x["receiver"]
        if a not in seen:
            seen[a] = {"on_curve": on_curve(a), "account": account(a)}
        info = seen[a]
        kind = "pool-side" if (not info["on_curve"] or a in pools) else "wallet"
        rows.append({"symbol": x["symbol"], "signature": x["signature"], "receiver": a,
                     "amount_ui": x["amount_ui"], "on_curve": info["on_curve"],
                     "owner_now": (info["account"] or {}).get("owner"), "kind": kind})
    summ = {"lookalike_receipts": len(rows),
            "pool_side": sum(r["kind"] == "pool-side" for r in rows),
            "wallet": sum(r["kind"] == "wallet" for r in rows),
            "wallet_by_symbol": {}}
    for r in rows:
        if r["kind"] == "wallet":
            summ["wallet_by_symbol"][r["symbol"]] = summ["wallet_by_symbol"].get(r["symbol"], 0) + 1
    out = {"run_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "summary": summ, "receipts": rows}
    json.dump(out, open(os.path.join(HERE, "result_03.json"), "w"), indent=1)
    print(json.dumps(summ))


if __name__ == "__main__":
    main()
