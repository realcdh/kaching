# Ka-Ching

**A Seeker counter that tells a seller what a crypto payment is really worth, out loud, before the goods change hands.**

Prop the phone up at the till. Every payment that reaches the wallet is checked against Coingecko data and read out
in the seller's own currency: what it would fetch if sold now, and whether the token is the real one. A fake "SOL"
gets three hard buzzes and *"Warning. This is not real SOL. Do not hand over the goods."* before anyone looks at
the screen.

Built for Long Tail (Coingecko API × Superteam), Seeker Mobile Apps track, 1–15 Dec 2026.

![Counter with a Solana Pay QR, a real USDC payment, a fake "SOL" sent back, a thin-pool coin valued at what it sells for, and the takings in won](docs/screens.png)

Demo video: see the submission (YouTube link in the Superteam Earn entry).

### Judge quick path (APK only, no funds, about 2 minutes)

1. Install `kaching-v1.0.1.apk` from the [latest Release](https://github.com/realcdh/kaching/releases/latest) on a Seeker or any Android phone with a wallet (on an emulator, the
   [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases)). It opens on Devnet.
2. **Connect wallet**, then **Sign in … and open**. The counter starts listening; type `18` and tap **QR** to see the
   Solana Pay request priced by Coingecko.
3. Scroll to **Real mainnet payments to try** and tap the fake WIF, fake SOL and real USDC rows. Each one is a
   transfer that really landed on mainnet; the phone judges it with live Coingecko data and says the verdict out loud.

## Why

On 10 Dec 2026 we pulled every Solana pool Coingecko lists under ten symbols people treat as money (USDC, USDT, SOL,
SKR, JUP, BONK, WIF, PYTH, RAY, JTO), three result pages each. Of the 59 distinct tokens behind those pools, **50 were
not the real coin**. A seller who trusts the symbol accepts all 50. One rule on Coingecko's `coingecko_coin_id` field
rejects all 50 and keeps all 9 real ones. The fakes are thinly held (median 18.5 holders among the 38 fakes with holder data, against 824,806 for the real
coins), but they still carry prices and pools: one fake "SOL" showed $2.19 billion of pool liquidity with 51 holders.

Tokens can also be worth less than they look. Across 40 new and trending Solana pools, selling $100 into the pool
keeps a median 97.6 %, and a quarter of pools lose more than 10 %. Ka-Ching says the number you'd actually get.

Fakes do get sent. In a sample of recent mainnet transactions (3 to 10 Dec 2026) we found 19 in which an account
received a lookalike. In 12 the receiver was on the pool side, an address off the ed25519 curve such as a pool vault
or an AMM authority, so the token was being sold. In the other 7 it was an ordinary keypair wallet (2 fake WIF,
2 fake SOL, 1 fake SKR, 1 fake RAY, 1 fake BONK). The app ships six recorded transfers as replayable examples:
fake SOL, SKR and BONK received by ordinary wallets, a fake WIF sold into its pool, real USDC sent to a wallet and
real SKR sent into the SKR program.

Solana Pay already checks that a payment made through its own QR used the requested mint and amount, and wallets flag
unverified tokens to the person holding them. What is left is the seller's side at the till: transfers sent straight
to the address without the QR, the gap between a coin's price and what its pool pays out, and an answer the seller can
hear in their own currency without picking up the phone. Ka-Ching covers that part and can hand the wrong token back
in one tap.

Scripts and raw results: [`research/`](research/) (`python3 research/01_lookalike_liquidation.py`,
`python3 research/02_mainnet_examples.py`, `python3 research/03_receiver_kind.py`; keyless public endpoints, results
in `result_01.json` / `result_02.json` / `result_03.json`).

## What it does

| On the phone | Under the hood |
|---|---|
| Connect, then sign in once to open the counter | Mobile Wallet Adapter `authorize` + Sign In With Solana |
| Type an amount in KRW / USD / EUR / INR / … and show the QR | Coingecko `/exchange_rates` + `/simple/price` → Solana Pay transfer request |
| A payment lands: voice, haptics, full-screen verdict | RPC `getSignaturesForAddress` / `getTransaction` → Coingecko token info + pools → verdict |
| Seller taps **Send it back** (wrong token, wrong amount) | System transfer (SOL) or `transferChecked` (SPL Token / Token-2022), signed through MWA |
| Takings: what the counter's receipts are worth now (replays excluded) | Re-prices every receipt with Coingecko |
| Watch any address, read-only | Same pipeline, no wallet, nothing moves |
| Six real mainnet transfers to replay | Recorded mainnet transfers (real USDC and SKR, fake SOL / SKR / WIF / BONK) judged live |

### Verdicts

| Verdict | When | Spoken |
|---|---|---|
| PAID (green) | Native SOL, or a coin Coingecko lists whose deepest pool returns ≥ 97 % | "18 dollars received in USDC." |
| PAPER VALUE ONLY (amber) | Selling now would lose more than 3 %, or the token is not listed as a Coingecko coin | "Received TWO. Worth about 2,958 dollars if sold now." |
| FAKE TOKEN (red) | Symbol of a major coin, but Coingecko does not link this mint to that coin | "Warning. This is not real SOL. Do not hand over the goods." |
| NO MARKET (red) | Coingecko has no record of the mint | "Careful. Coingecko has no market for this token. Count it as zero." |
| NEARLY WORTHLESS (red) | Selling returns under 5 %, or the pool claims millions behind a token almost nobody holds | "Careful. … worth almost nothing if you sell it." |

"Show the data" under each verdict lists every endpoint and field the decision used.

## How Coingecko API is used

| Endpoint | Fields | Decision |
|---|---|---|
| `/onchain/networks/solana/tokens/{mint}/info` | `coingecko_coin_id`, `symbol`, `holders.count`, `gt_score`, `mint_authority`, `freeze_authority` | Real coin or lookalike |
| `/onchain/networks/solana/tokens/{mint}/pools` | `token_price_usd`, `reserve_in_usd` of the deepest pool | Paper value and constant-product sell value |
| `/simple/price?ids=solana&vs_currencies=usd` | `solana.usd` | SOL price for requests and receipts |
| `/exchange_rates` | `rates.<fiat>`, `rates.usd` | Local-currency amounts |

No API key ships in the APK. With `EXPO_PUBLIC_KACHING_API` set, the app calls the proxy in [`proxy/`](proxy/) (a
Cloudflare Worker that adds the key server-side and caches for 20 s). Without it, the app uses Coingecko's public
keyless endpoints (`api.coingecko.com/api/v3`, and the public onchain API at `api.geckoterminal.com/api/v2`, same
schema as `/api/v3/onchain`). "Data by Coingecko API" is shown on every screen that shows a price.

`npm run verdict-check` (in `app/`) runs the app's own verdict function on the six bundled mainnet payments with live
Coingecko data and fails if any verdict is wrong. It caught two bugs during the build (small real payments marked
worthless; a fake WIF listed under another Coingecko coin passing as real).

## How Solana Mobile is used

- **Mobile Wallet Adapter**: connect, Sign In With Solana to open the counter, `signAndSendTransactions` for refunds.
- **Solana Pay** transfer requests for the payment QR and share link.
- **Onchain data**: receipts are read from RPC balance tables, so SOL, SPL and Token-2022 transfers are all seen.
- **Seeker**: shows the owner's `.skr` name and a "Seeker verified" badge when the wallet holds the Seeker Genesis
  Token (`@solana-mobile/skr-domain`, `@solana-mobile/skr-genesis-token`).
- **SKR**: a real SKR transfer is valued like any listed coin and a fake SKR gets the red verdict (both are replay
  examples). On a mainnet counter (set a mainnet RPC URL under Settings → Cluster first) the QR can also ask for SKR.
- Scaffolded with `npx solana-mobile@latest create` (template `expo-kit-wallet`).

## Run it

```bash
cd app
cp .env.example .env
npm install
npx expo prebuild -p android && cd android && ./gradlew assembleRelease
```

### Try it on an emulator with no funds

Install the [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases) (`fakewallet-v1-release.apk`).

**Devnet.** Connect, sign in, type an amount, show the QR, and send devnet SOL to the counter from any wallet: the
counter speaks and **Send it back** refunds through your wallet. For a one-tap **Test customer** button, build from
source with `EXPO_PUBLIC_DEMO_CUSTOMER_SECRET` set to a throwaway devnet keypair funded at
[faucet.solana.com](https://faucet.solana.com).

**Local mainnet fork (no faucet needed).** [Surfpool](https://github.com/solana-foundation/surfpool) forks mainnet on
your machine, so real mainnet mints exist with nothing of value at stake:

```bash
surfpool start --network mainnet --no-tui --airdrop <test-customer-address>
adb reverse tcp:8899 tcp:8899      # emulator → host
```

Build with a test-customer key in `.env`, then pick **Localnet** from the network menu (top right). The test customer can now pay in real USDC, a real fake-"SOL" token, or 3.5 million TWO, a listed coin whose deepest pool is thin (minted
to it with Surfpool's `surfnet_setTokenAccount`), and you hear the three verdicts.

The release APK ships without a test-customer key. The app refuses to use one on mainnet or testnet.

### Proxy

```bash
cd proxy && npm install
npx wrangler secret put CG_KEY      # your Coingecko API key
npx wrangler deploy                 # then set EXPO_PUBLIC_KACHING_API to the worker URL and rebuild
```

## Limits

- The sell value is a constant-product estimate on the deepest pool, not a live swap quote; concentrated-liquidity
  pools can do better or worse.
- Coingecko has no data for devnet mints, so on devnet only SOL gets a full verdict; token verdicts run on mainnet
  mints (local fork, watch mode, recorded examples).
- Public keyless endpoints are rate-limited (GeckoTerminal's public API: 30 calls a minute); the proxy with a key
  removes that ceiling.

Built with AI coding assistance (Claude Code) on top of the official template.

## Licence

Apache-2.0, same as the Solana Mobile template it started from.
