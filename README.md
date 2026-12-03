# MERIDIAN Vault Exit Check

Read-only check for Solana perpetual-DEX liquidity vaults. For a **$10,000** position it answers two questions:

1. Is the advertised yield fee-backed, or is it emissions, basket price moves, or trader PnL?
2. How much of that position could you withdraw today, after lockups, cooldowns, weight and utilization limits, and redeem fees?

**Park** is judged three times, once per time-to-cash tier. A tier Parks only when both of these are true:

- The fee-backed rate beats the U.S. Treasury 13-week bill. A spread under 0.25 percentage points is labeled `spread under 0.25 pt, treat as noise` and does not count as a beat.
- Exit cover is at least **5×** a $10,000 position, counting only dollars that come back inside that tier's window.

The windows are cumulative:

| Tier | Cash must be back within |
| --- | --- |
| Now | 1 day (same day) |
| Short | 7 days |
| Long | 30 days |

Days to cash are `cooldownDays + queueMaxDays`. Either input left unsourced makes days to cash unknown, and an unknown input does not pass. Liquidity that takes longer than 30 days counts in no tier.

**Worse while you wait.** If the exit pays the lesser of the value at the request and the value at completion — gains during the wait are forfeited, losses are not — Now and Short do not Park. The warning stays on the card for Long. Paused deposits, close-only, and wind-down are shown the same way. A flag that was not read stays **Unknown** and is not treated as a pass.

This repository was built during the Long Tail hackathon window that opened on **1 December 2026**. Jupiter JLP, GMTrade, and Velocity are read from official or on-chain sources. Imperial, Flash, and Adrena are not collected.

GMTrade withdrawal capacity comes from the keeper GraphQL API at `keeper-prod-api.gmtrade.xyz`. For each market the account stores the pool token amounts, the open-interest token reserve, and `reserve_factor` (scale 10^20). A side can be withdrawn only while the remaining pool, multiplied by that factor, still covers the reserve. Dollars use the keeper oracle price. There is no fee-only APY on that API, so the yield test does not run. The cover figure is the deepest single market, not the sum of every pool.

Velocity is the program `vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P`. Each `spot_market` account supplies the insurance-fund unstaking period, deposit and borrow balances, utilization TWAP, and the insurance-fund Add pause bit. The 90% gate is the program's `is_healthy_utilization` check. Vault balances are the `insurance_fund_vault` token accounts, valued with the Jupiter price API. The stats API `apy` field is not used: its unit and whether it is fee-only are not documented. The lesser-of payout rule is from the Velocity insurance-fund docs, so Now and Short do not Park.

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
- **Days to cash** for JLP are 0. The Pool account has no cooldown field, and there is no queue. That capacity therefore counts in Now, Short, and Long. JLP does not freeze a request price, so "worse while you wait" is no.
- **Exit cover** is the largest dollar amount redeemable on that delay, divided by $10,000. For JLP the cap is the tightest of the weight band, other custodies’ maximum weights, and free tokens (`owned − locked`).
- **Deposits paused** for JLP is whether on-chain AUM is at `maxAumUsd`. Below the cap, the flag is no, with the weight band still able to refuse one deposit. Close-only and wind-down are no: JLP is the live pool.

## Not in this product

No deposits, withdrawals, trading, or alerts. No DefiLlama, Morpho, or Pendle. No deployed demo in this repository.
