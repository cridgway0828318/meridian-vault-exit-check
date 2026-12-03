# MERIDIAN Vault Exit Check

Read-only check for Solana perpetual-DEX liquidity vaults. For a **$10,000** position it answers two questions:

1. Is the advertised yield fee-backed, or is it emissions, basket price moves, or trader PnL?
2. How much of that position could you withdraw today, after lockups, cooldowns, weight and utilization limits, and redeem fees?

**Park** means both of these are true: the fee-backed rate beats the U.S. Treasury 13-week bill, and the vault has at least **5× exit cover** at $10,000. A spread under 0.25 percentage points is labeled `spread under 0.25 pt, treat as noise` and does not count as a beat.

This repository was built during the Long Tail hackathon window that opened on **1 December 2026**. The first working slice is Jupiter JLP. GMTrade, Velocity, Imperial, Flash, and Adrena are named as adapters and are not collected yet, so the page shows no numbers for them.

## Run it locally

Node.js 22 or newer.

```bash
npm install
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). JSON for the same scorecard is at [http://127.0.0.1:3000/api/scorecard](http://127.0.0.1:3000/api/scorecard).

```bash
npm test
```

Optional overrides live in `.env`. Copy `.env.example` and leave secrets out of git. Do not commit a CoinGecko key.

## How Solana is used

The app reads the Jupiter Perpetuals **Pool** account `5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq` from a public Solana RPC (`getAccountInfo`) and the JLP mint supply (`getTokenSupply`). From that account it takes AUM, the fee schedule (`addRemoveLiquidityBps`, `taxBps`, `swapMultiplier`, `protocolShareBps`), the fee APR (`poolApr.feeAprBps`), and the live weight buffer (`tokenWeightageBufferBps`). Jupiter’s docs still describe a 2,000 bps buffer; the scorecard uses the value on the account.

There is no wallet connection, no signature, and no transaction. The Jupiter burn route is called only as a quote. It is asked with a pubkey that holds no tokens, the returned transaction bytes are discarded, and a refusal such as a weight-band breach is kept.

Custody balances, utilization, and the published APR/APY come from Jupiter’s public perps API, `GET /jlp-info`. Asset prices used to value non-stable free liquidity come from Jupiter’s public price API. Those prices are labeled as Jupiter prices.

## How Coingecko API is used

CoinGecko is the price source that separates fee yield from basket moves: on-chain token prices for JLP and its underlyings (`network` id `solana`) and 7-day market charts for JLP, SOL, ETH, wrapped BTC, and USDC. The 7-day residual is JLP’s move minus the weighted basket move minus a simple slice of the fee APR (`APR × 7/365`). That residual is an estimate, not a Jupiter-published trader-PnL rate.

The adapter reads `COINGECKO_API_KEY`. With no key it does not call CoinGecko, and every CoinGecko figure stays **unavailable**. `COINGECKO_API_PLAN=pro` (the default) uses `pro-api.coingecko.com` and the `x-cg-pro-api-key` header. `COINGECKO_API_PLAN=demo` uses `api.coingecko.com` and `x-cg-demo-api-key`. The key is not put in a URL.

Any screen that shows CoinGecko data includes the line **Data by Coingecko API**.

The 13-week bill is not a CoinGecko series. It is the **13-week coupon equivalent** from the U.S. Treasury Daily Treasury Bill Rates (`https://home.treasury.gov/api/rates/daily_treasury_bill_rates/current.json`).

## What the JLP scorecard treats as sourced

- **Fee APR** is the on-chain `feeAprBps` (weekly realized fees after the protocol share, annualized). `/jlp-info` is the cross-check.
- **Fee-backed APY** is Jupiter’s published APY only when it matches continuous compounding of that fee APR within 0.05 pt. JLP’s published APY is fee-only by Jupiter’s definition: it excludes asset appreciation and trader PnL. If the identity check fails, Park uses the fee APR and says so.
- **Emissions** are “none published.” There is no emissions field on `/jlp-info`.
- **Trader PnL** as a rate is unavailable unless a CoinGecko 7-day residual can be computed, and even then it is labeled as a residual rather than a protocol rate.
- **Redeem fee** is the on-chain schedule (base fee plus weight tax, or minus a rebate when the burn moves the custody toward target). A real `/jlp/burn` quote replaces that calculation when the route returns one.
- **Days to cash** are 0 when a burn path can take $10,000. JLP has no cooldown field. If every path is closed, days to cash are not given a made-up number.
- **Exit cover** is the largest dollar amount redeemable today, divided by $10,000. The cap is the tightest of the weight band, other custodies’ maximum weights, and free tokens (`owned − locked`).

## Not in this product

No deposits, withdrawals, trading, or alerts. No DefiLlama, Morpho, or Pendle. No deployed demo in this repository.
