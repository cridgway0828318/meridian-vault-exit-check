/**
 * GMTrade GM/GLV exit capacity from the official keeper GraphQL API.
 * Account bytes are the on-chain Market account. Withdrawal capacity uses
 * GMTrade's reserve-factor rule: a side can release tokens only while
 * (pool − withdrawn) × reserveFactor still covers the open-interest reserve.
 */

import {
  daysToCash,
  judgeTiers,
  statusFlags,
  type ExitTerms,
} from "./scorecard.js";
import type { ScoredVault } from "./vaults.js";

const GRAPHQL = "https://keeper-prod-api.gmtrade.xyz/graphql";
const FACTOR = 10n ** 20n;
const DISC = 8;
const STATE = 1952;
const RESERVE_FACTOR = 240 + 704;

export interface GmMarketInput {
  name: string;
  enabled: boolean;
  pure: boolean;
  longPool: bigint;
  shortPool: bigint;
  longReserved: bigint;
  shortReserved: bigint;
  reserveFactor: bigint;
  longPrice: bigint;
  shortPrice: bigint;
}

export interface GmWithdrawal {
  withdrawableUsd: number;
  poolUsd: number;
  reservedUsd: number;
}

export function gmWithdrawal(market: GmMarketInput): GmWithdrawal | null {
  if (market.reserveFactor <= 0n || market.longPrice <= 0n) return null;
  const longPool = market.pure ? market.longPool : market.longPool;
  const shortPool = market.pure ? 0n : market.shortPool;
  const longReserved = market.pure ? market.longReserved + market.shortReserved : market.longReserved;
  const shortReserved = market.pure ? 0n : market.shortReserved;
  const longAvailable = availableTokens(longPool, longReserved, market.reserveFactor);
  const shortAvailable = availableTokens(shortPool, shortReserved, market.reserveFactor);
  if (longAvailable == null || shortAvailable == null) return null;
  const longUsd = usdMicro(longPool, market.longPrice);
  const shortUsd = usdMicro(shortPool, market.shortPrice);
  const reservedUsd = usdMicro(longReserved, market.longPrice) + usdMicro(shortReserved, market.shortPrice);
  const poolUsd = longUsd + shortUsd;
  if (poolUsd <= 0n) {
    return { withdrawableUsd: 0, poolUsd: 0, reservedUsd: Number(reservedUsd) / 1e6 };
  }
  const scale = 1_000_000_000n;
  let fraction = scale;
  if (longPool > 0n) fraction = min(fraction, (longAvailable * scale) / longPool);
  if (shortPool > 0n) fraction = min(fraction, (shortAvailable * scale) / shortPool);
  const withdrawable = (poolUsd * fraction) / scale;
  return {
    withdrawableUsd: Number(withdrawable) / 1e6,
    poolUsd: Number(poolUsd) / 1e6,
    reservedUsd: Number(reservedUsd) / 1e6,
  };
}

export async function readGmMarkets(): Promise<{ markets: GmMarketInput[]; error: string | null }> {
  try {
    return { markets: await loadMarkets(), error: null };
  } catch (error) {
    return { markets: [], error: error instanceof Error ? error.message : "GMTrade request failed." };
  }
}

export function scoreGm(billPct: number | null, markets: GmMarketInput[], error: string | null): ScoredVault {
  const enabled = markets.filter((market) => market.enabled);
  const priced = enabled
    .map((market) => ({ market, withdrawal: gmWithdrawal(market) }))
    .filter((row): row is { market: GmMarketInput; withdrawal: GmWithdrawal } => row.withdrawal != null);
  priced.sort((a, b) => b.withdrawal.withdrawableUsd - a.withdrawal.withdrawableUsd);
  const best = priced[0] ?? null;
  const aggregate = priced.reduce((sum, row) => sum + row.withdrawal.withdrawableUsd, 0);
  const reserved = priced.reduce((sum, row) => sum + row.withdrawal.reservedUsd, 0);
  const pool = priced.reduce((sum, row) => sum + row.withdrawal.poolUsd, 0);
  const canExitTenK = best != null && best.withdrawal.withdrawableUsd >= 10_000;
  const terms: ExitTerms = {
    cooldownDays: markets.length === 0 ? null : canExitTenK ? 0 : null,
    queueMaxDays: markets.length === 0 ? null : canExitTenK ? 0 : null,
    lossBearingDuringWait: false,
    depositsPaused: markets.length === 0 ? null : enabled.length === 0,
    closeOnly: null,
    windDown: null,
  };
  const capacity = best && canExitTenK ? best.withdrawal.withdrawableUsd : best ? best.withdrawal.withdrawableUsd : null;
  const money = (value: number) =>
    value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  return {
    kind: "scored",
    id: "gmtrade",
    name: "GMTrade GM / GLV",
    feeBackedPct: null,
    feeNote:
      "LPs earn trading, borrow, and liquidation fees and bear trader PnL. No fee-only APY was published by the keeper API, so the yield test does not run.",
    daysToCash: daysToCash(terms),
    terms,
    tiers: judgeTiers({
      feeBackedPct: null,
      billPct,
      capacityUsd: capacity,
      terms,
    }),
    flags: statusFlags(terms, {
      "worse-while-you-wait":
        "A GM/GLV sale is not priced off a value frozen at the request. The keeper account has no cooldown field.",
      "deposits-paused":
        markets.length === 0
          ? "Market list was not read."
          : enabled.length === 0
            ? "Every market returned by the keeper API has isEnabled false."
            : `${enabled.length} of ${markets.length} markets have isEnabled true. A deposit can still be refused by a pool cap or the PnL factor.`,
      "close-only": "No close-only flag was read. isEnabled is per market, not a protocol wind-down switch.",
      "wind-down": "No wind-down flag was read.",
    }),
    figures: [
      {
        label: "Deepest market",
        value: best ? `${best.market.name} · ${money(best.withdrawal.withdrawableUsd)} withdrawable` : "Unknown",
        source: "Keeper GraphQL market account. Capacity is that market only, not the sum of every GM pool.",
      },
      {
        label: "Pool value, that market",
        value: best ? money(best.withdrawal.poolUsd) : "Unknown",
        source: "Primary pool token amounts times the keeper oracle price.",
      },
      {
        label: "Reserved by open interest, that market",
        value: best ? money(best.withdrawal.reservedUsd) : "Unknown",
        source: "Open-interest-in-tokens on each side, valued at the same oracle price.",
      },
      {
        label: "Reserve factor, that market",
        value: best ? (Number(best.market.reserveFactor) / 1e20).toFixed(2) : "Unknown",
        source: "Market config reserve_factor. Scale is 10^20, so 1.00 means 100%.",
      },
      {
        label: "All enabled markets, withdrawable",
        value: priced.length ? money(aggregate) : "Unknown",
        source: `Sum across ${priced.length} priced enabled markets. Pool value ${priced.length ? money(pool) : "unknown"}, OI reserve ${priced.length ? money(reserved) : "unknown"}. This sum is not one position's exit.`,
      },
    ],
    notes: [
      error
        ? `GMTrade read failed: ${error}`
        : canExitTenK
          ? "A $10,000 sale fits in the deepest market today, so cooldown and queue are 0. There is no fixed cooldown in the market account. A market with less free liquidity can still make you wait until positions close, and that wait has no sourced upper bound."
          : "The deepest market cannot take $10,000, or no market was priced. Docs say the wait until positions close or new deposits arrive has no upper bound, so days to cash stay unknown.",
      "Source: https://keeper-prod-api.gmtrade.xyz/graphql markets. Withdrawal rule: remaining pool × reserve factor must still cover the open-interest token reserve.",
    ],
  };
}

async function loadMarkets(): Promise<GmMarketInput[]> {
  const response = await fetch(GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      query: `{ markets { meta { name isEnabled isPure longToken { price { min } } shortToken { price { min } } } data } }`,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as {
    data?: { markets?: RawMarket[] };
    errors?: { message: string }[];
  };
  if (body.errors?.length) throw new Error(body.errors[0].message);
  const markets = body.data?.markets;
  if (!markets?.length) throw new Error("Keeper API returned no markets.");
  return markets.map(decodeMarket);
}

interface RawMarket {
  data: string;
  meta: {
    name: string;
    isEnabled: boolean;
    isPure: boolean;
    longToken: { price: { min: string } };
    shortToken: { price: { min: string } };
  };
}

function decodeMarket(market: RawMarket): GmMarketInput {
  const bytes = Buffer.from(market.data, "base64");
  const base = DISC;
  return {
    name: market.meta.name,
    enabled: market.meta.isEnabled,
    pure: market.meta.isPure,
    longPool: readU128(bytes, base + STATE + 16 + 16),
    shortPool: readU128(bytes, base + STATE + 16 + 32),
    longReserved: readU128(bytes, base + STATE + 320 + 16 + 16),
    shortReserved: readU128(bytes, base + STATE + 384 + 16 + 16),
    reserveFactor: readU128(bytes, base + RESERVE_FACTOR),
    longPrice: BigInt(market.meta.longToken.price.min),
    shortPrice: BigInt(market.meta.shortToken.price.min),
  };
}

function availableTokens(pool: bigint, reserved: bigint, reserveFactor: bigint): bigint | null {
  if (reserveFactor <= 0n) return null;
  if (pool <= 0n) return 0n;
  const reservedTokens = ceilDiv(reserved * FACTOR, reserveFactor);
  if (reservedTokens >= pool) return 0n;
  return pool - reservedTokens;
}

function usdMicro(amount: bigint, price: bigint): bigint {
  if (amount <= 0n || price <= 0n) return 0n;
  return (amount * price) / 10n ** 14n;
}

function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - 1n) / divisor;
}

function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function readU128(bytes: Buffer, offset: number): bigint {
  let value = 0n;
  for (let i = 0; i < 16; i += 1) value += BigInt(bytes[offset + i]) << (8n * BigInt(i));
  return value;
}
