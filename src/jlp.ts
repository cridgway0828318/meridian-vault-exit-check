/**
 * Jupiter JLP adapter. Turns sourced pool, API, price, bill, and burn-route
 * facts into one scorecard. It does not invent a missing input.
 */

import { listedVaults, type ListedVault } from "./vaults.js";
import {
  EXIT_COVER_MULTIPLE,
  MICRO,
  POSITION_USD,
  apyMatchesFeeApr,
  compareToBill,
  daysToCash,
  judgeTiers,
  noiseText,
  netUsdFromFeeBps,
  prominentWarnings,
  removalFeeBps,
  statusFlags,
  weightedChangePct,
  withdrawalCapacity,
  type ExitTerms,
  type StatusFlag,
  type TierVerdict,
} from "./scorecard.js";
import type { DecodedPool } from "./pool.js";
import { JLP_MINT, JLP_POOL } from "./pool.js";

export interface JlpCustody {
  pubkey: string;
  symbol: string;
  name: string;
  mint: string;
  aumUsd: string;
  currentWeightagePct: string;
  targetWeightagePct: string;
  utilizationPct: string;
  owned: string;
  locked: string;
  guaranteedUsd: string;
}

export interface JlpInfo {
  aumUsd: string;
  jlpPriceUsd: string;
  jlpTotalSupply: string;
  jlpAprBps: string;
  jlpAprPct: string;
  jlpApyPct: string;
  jlpAprLastUpdatedTimestamp: string;
  jlpRealizedFeeUsd: string;
  custodies: JlpCustody[];
}

export interface AssetMeta {
  symbol: string;
  mint: string;
  decimals: number;
  stable: boolean;
  /** Symbol the Jupiter burn route accepts. Absent when the asset is not redeemable. */
  receiveToken?: string;
}

export const JLP_ASSETS: AssetMeta[] = [
  {
    symbol: "SOL",
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9,
    stable: false,
    receiveToken: "SOL",
  },
  {
    symbol: "ETH",
    mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
    decimals: 8,
    stable: false,
    receiveToken: "ETH",
  },
  {
    symbol: "WBTC",
    mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
    decimals: 8,
    stable: false,
    receiveToken: "WBTC",
  },
  {
    symbol: "USDC",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    stable: true,
    receiveToken: "USDC",
  },
  {
    symbol: "USDT",
    mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    decimals: 6,
    stable: true,
  },
  {
    symbol: "JUPUSD",
    mint: "JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD",
    decimals: 6,
    stable: true,
    receiveToken: "JUPUSD",
  },
];

export interface MarketPrice {
  usd: number;
  change24hPct: number | null;
}

export type BurnProbe =
  | { status: "quoted"; feeBps: number; message: string }
  | { status: "rejected"; message: string }
  | { status: "unquoted"; message: string }
  | { status: "unavailable"; message: string };

export interface CoinGeckoSection {
  configured: boolean;
  attribution: "Data by Coingecko API";
  error: string | null;
  jlpUsd: number | null;
  jlpChange24hPct: number | null;
  /** Seven-day percent moves keyed by asset symbol, plus "JLP". */
  moves7d: { symbol: string; changePct: number | null }[];
  basket7dPct: number | null;
  jlp7dPct: number | null;
  feeAccrual7dPct: number | null;
  residual7dPct: number | null;
  prices: { symbol: string; usd: number | null }[];
}

export interface ExitPath {
  symbol: string;
  open: boolean | null;
  reason: string | null;
  feeBps: number | null;
  feeSource: "burn-quote" | "fee-schedule" | "unavailable";
  netUsd: number | null;
  freeUsd: number | null;
  capacityUsd: number | null;
  currentWeightPct: number | null;
  targetWeightPct: number | null;
  minWeightPct: number | null;
  maxWeightPct: number | null;
  utilizationPct: number | null;
  burnRoute: string;
  /** False for assets that are not a redeem path. Their zeros do not set exit cover. */
  countsTowardCover: boolean;
}

export interface Scorecard {
  generatedAt: string;
  positionUsd: number;
  vault: {
    id: "jupiter-jlp";
    name: "Jupiter JLP";
    mint: string;
    pool: string;
    status: "live" | "unavailable";
  };
  verdict: "park" | "do_not_park" | "unavailable";
  /** Now, Short, and Long. `verdict` is the Now tier. */
  tiers: TierVerdict[];
  terms: ExitTerms;
  flags: StatusFlag[];
  warnings: string[];
  beatsBill: boolean | null;
  coverPasses: boolean | null;
  noiseLabel: string | null;
  reasons: string[];
  yield: {
    feeBackedPct: number | null;
    feeBackedBasis: string;
    advertisedApyPct: number | null;
    feeAprPct: number | null;
    aprSource: string;
    identity: "matches" | "mismatch" | "unavailable";
    protocolSharePct: number | null;
    emissions: "none" | "unavailable";
    emissionsNote: string;
    billPct: number | null;
    billDiscountPct: number | null;
    billDate: string | null;
    billSource: string;
    spreadPt: number | null;
    jlp24hPct: number | null;
    basket24hPct: number | null;
    residual24hPct: number | null;
    traderPnl: "unavailable";
    traderPnlNote: string;
  };
  exit: {
    lockup: string;
    daysToCash: number | null;
    daysNote: string;
    bestSymbol: string | null;
    feeBps: number | null;
    feeSource: ExitPath["feeSource"] | null;
    withdrawableUsd: number | null;
    coverMultiple: number | null;
    bufferBps: number | null;
    bufferSource: string;
    paths: ExitPath[];
  };
  pool: {
    apiAumUsd: number | null;
    chainAumUsd: number | null;
    virtualPriceUsd: number | null;
    chainVirtualPriceUsd: number | null;
    supply: number | null;
    feeAprUpdatedAt: string | null;
    realizedFeeUsd: number | null;
    baseFeeBps: number | null;
    solana: string;
    solanaError: string | null;
  };
  coingecko: CoinGeckoSection;
  otherVaults: ListedVault[];
  notes: string[];
}

export interface BuildInput {
  fetchedAt: string;
  info: JlpInfo | null;
  infoError: string | null;
  pool: DecodedPool | null;
  poolError: string | null;
  supplyRaw: bigint | null;
  prices: Record<string, MarketPrice>;
  priceError: string | null;
  bill: { couponEquivalentPct: number; discountPct: number; date: string } | null;
  billError: string | null;
  probes: Record<string, BurnProbe>;
  coingecko: CoinGeckoSection;
  /** Live GMTrade and Velocity cards. Omitted in unit tests, which keep the unsourced adapters. */
  listed?: ListedVault[];
}

const POSITION_MICRO = BigInt(POSITION_USD) * MICRO;

export function buildJlpScorecard(input: BuildInput): Scorecard {
  const notes: string[] = [];
  if (input.infoError) notes.push(`Jupiter perps API: ${input.infoError}`);
  if (input.poolError) notes.push(`Solana Pool account: ${input.poolError}`);
  if (input.priceError) notes.push(`Jupiter price API: ${input.priceError}`);
  if (input.billError) notes.push(`U.S. Treasury: ${input.billError}`);

  const info = input.info;
  const emptyExit = {
    lockup: "Jupiter documents JLP as burnable at any time. This Pool account has no cooldown field.",
    daysToCash: null as number | null,
    daysNote: "Days to cash are unavailable until a redeem path can be judged.",
    bestSymbol: null as string | null,
    feeBps: null as number | null,
    feeSource: null as ExitPath["feeSource"] | null,
    withdrawableUsd: null as number | null,
    coverMultiple: null as number | null,
    bufferBps: input.pool ? Number(input.pool.tokenWeightageBufferBps) : null,
    bufferSource: input.pool
      ? "On-chain Pool.limit.tokenWeightageBufferBps"
      : "Unavailable — Pool account was not decoded",
    paths: [] as ExitPath[],
  };

  if (!info) {
    const terms = jlpTerms(input.pool);
    const tiers = judgeTiers({
      feeBackedPct: null,
      billPct: input.bill?.couponEquivalentPct ?? null,
      capacityUsd: null,
      terms,
    });
    const flags = jlpFlags(terms);
    return {
      generatedAt: input.fetchedAt,
      positionUsd: POSITION_USD,
      vault: {
        id: "jupiter-jlp",
        name: "Jupiter JLP",
        mint: JLP_MINT,
        pool: JLP_POOL,
        status: "unavailable",
      },
      verdict: tiers[0].verdict,
      tiers,
      terms,
      flags,
      warnings: prominentWarnings(flags),
      beatsBill: null,
      coverPasses: null,
      noiseLabel: null,
      reasons: tiers[0].reasons,
      yield: emptyYield(input, null, null, "unavailable"),
      exit: { ...emptyExit, daysToCash: daysToCash(terms) },
      pool: poolFacts(input, null),
      coingecko: input.coingecko,
      otherVaults: input.listed ?? listedVaults(input.bill?.couponEquivalentPct ?? null),
      notes,
    };
  }

  const apiApr = numberOrNull(info.jlpAprPct);
  const apiApy = numberOrNull(info.jlpApyPct);
  const chainApr = input.pool ? Number(input.pool.feeAprBps) / 100 : null;
  const feeApr = chainApr ?? apiApr;
  const aprSource = input.pool
    ? "On-chain Pool.poolApr.feeAprBps, cross-checked with Jupiter /jlp-info"
    : "Jupiter /jlp-info jlpAprPct (Pool account unavailable)";
  if (chainApr != null && apiApr != null && Math.abs(chainApr - apiApr) > 0.02) {
    notes.push(
      `On-chain fee APR is ${chainApr.toFixed(2)}% and /jlp-info reports ${apiApr.toFixed(2)}%. The scorecard uses the account.`,
    );
  }

  let identity: "matches" | "mismatch" | "unavailable" = "unavailable";
  let feeBacked = feeApr;
  let basis = "Uncompounded fee APR. The published APY could not be checked against it.";
  if (feeApr != null && apiApy != null) {
    identity = apyMatchesFeeApr(feeApr, apiApy) ? "matches" : "mismatch";
    if (identity === "matches") {
      feeBacked = apiApy;
      basis =
        "Jupiter's published APY. It matches continuous compounding of the on-chain fee APR, so the advertised yield is the fee yield.";
    } else {
      feeBacked = feeApr;
      basis =
        "On-chain fee APR. The published APY does not match compounding of that APR, so the Park test does not use the advertised APY.";
      notes.push("Published JLP APY did not match compounding of the fee APR.");
    }
  } else if (apiApy != null && feeApr == null) {
    feeBacked = null;
    basis = "Published APY is present, but the fee APR was not sourced, so it is not treated as fee-backed.";
  }

  const paths = buildPaths(input, info, notes);
  const coingecko = withSevenDaySplit(input.coingecko, info, feeApr);
  const priced = paths.filter((path) => path.open && path.feeBps != null && path.netUsd != null);
  priced.sort((a, b) => a.feeBps! - b.feeBps! || preferStable(a.symbol, b.symbol));
  const best = priced[0] ?? null;
  const capacities = paths
    .filter((path) => path.countsTowardCover)
    .map((path) => path.capacityUsd)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const coverMultiple = capacities.length ? Math.max(...capacities) / POSITION_USD : null;
  const anyOpen = paths.some((path) => path.open === true);
  const allClosed = paths.length > 0 && paths.every((path) => path.open === false);
  let daysNote: string;
  if (best) {
    daysNote = `0 days on the ${best.symbol} burn. Cooldown and queue are both sourced as 0, so this capacity counts in Now, Short, and Long. Dollar value is the burn after the redeem fee.`;
  } else if (allClosed) {
    daysNote = "Protocol delay is 0 days, and no redeem path can take $10,000, so cash inside every tier is zero.";
  } else if (!anyOpen) {
    daysNote = "Protocol delay is 0 days. Exit capacity was not judged, so the tiers do not pass.";
  } else {
    daysNote = "Protocol delay is 0 days, but the redeem fee was not sourced, so withdrawable dollars are not stated.";
  }

  const terms = jlpTerms(input.pool);
  const billPct = input.bill?.couponEquivalentPct ?? null;
  const tiers = judgeTiers({
    feeBackedPct: feeBacked,
    billPct,
    capacityUsd: coverMultiple == null ? null : coverMultiple * POSITION_USD,
    terms,
  });
  const flags = jlpFlags(terms);
  const now = tiers[0];
  const spread = feeBacked != null && billPct != null ? compareToBill(feeBacked, billPct) : null;
  const bufferBps = input.pool ? Number(input.pool.tokenWeightageBufferBps) : null;

  return {
    generatedAt: input.fetchedAt,
    positionUsd: POSITION_USD,
    vault: {
      id: "jupiter-jlp",
      name: "Jupiter JLP",
      mint: JLP_MINT,
      pool: JLP_POOL,
      status: "live",
    },
    verdict: now.verdict,
    tiers,
    terms,
    flags,
    warnings: prominentWarnings(flags),
    beatsBill: spread == null ? null : spread.comparison === "beats",
    coverPasses: now.coverMultiple == null ? null : now.coverMultiple >= 5,
    noiseLabel: spread?.comparison === "noise" ? noiseText() : null,
    reasons: now.reasons,
    yield: {
      ...emptyYield(input, feeBacked, feeApr, identity),
      feeBackedBasis: basis,
      advertisedApyPct: apiApy,
      aprSource,
      protocolSharePct: input.pool ? Number(input.pool.protocolShareBps) / 100 : null,
      jlp24hPct: input.prices[JLP_MINT]?.change24hPct ?? null,
      basket24hPct: basket24h(info, input.prices),
      residual24hPct: residual24h(info, input.prices),
    },
    exit: {
      lockup: "None. Jupiter documents JLP as burnable at any time, and the Pool account has no cooldown field.",
      daysToCash: daysToCash(terms),
      daysNote,
      bestSymbol: best?.symbol ?? null,
      feeBps: best?.feeBps ?? null,
      feeSource: best?.feeSource ?? null,
      withdrawableUsd: best?.netUsd ?? null,
      coverMultiple,
      bufferBps,
      bufferSource: input.pool
        ? "On-chain Pool.limit.tokenWeightageBufferBps. Jupiter's docs still describe 2,000 bps; the account is the figure used here."
        : "Unavailable — Pool account was not decoded, so weight limits are not applied and exits are not marked open.",
      paths,
    },
    pool: poolFacts(input, info),
    coingecko,
    otherVaults: input.listed ?? listedVaults(billPct),
    notes,
  };
}

function jlpTerms(pool: DecodedPool | null): ExitTerms {
  return {
    cooldownDays: 0,
    queueMaxDays: 0,
    lossBearingDuringWait: false,
    depositsPaused: pool ? pool.aumUsdMicro >= pool.maxAumUsdMicro : null,
    closeOnly: false,
    windDown: false,
  };
}

function jlpFlags(terms: ExitTerms): StatusFlag[] {
  return statusFlags(terms, {
    "worse-while-you-wait":
      "JLP has no cooldown. A burn is not priced off a value frozen at request.",
    "deposits-paused":
      terms.depositsPaused == null
        ? "Pool account was not read, so the AUM cap was not checked."
        : terms.depositsPaused
          ? "On-chain AUM is at maxAumUsd, so the pool is not taking deposits."
          : "On-chain AUM is below maxAumUsd. A single deposit can still be refused by the weight band.",
    "close-only": "Jupiter JLP is the live pool, not a close-only residual.",
    "wind-down": "Jupiter JLP is the live pool. Flash and Adrena are the wind-down residuals in this set.",
  });
}

function emptyYield(
  input: BuildInput,
  feeBacked: number | null,
  feeApr: number | null,
  identity: "matches" | "mismatch" | "unavailable",
): Scorecard["yield"] {
  return {
    feeBackedPct: feeBacked,
    feeBackedBasis: "Unavailable",
    advertisedApyPct: null,
    feeAprPct: feeApr,
    aprSource: "Unavailable",
    identity,
    protocolSharePct: input.pool ? Number(input.pool.protocolShareBps) / 100 : null,
    emissions: "none",
    emissionsNote:
      "Jupiter states the JLP APY is fee-only. Fees are redeposited and the protocol keeps its share. /jlp-info publishes no emissions rate.",
    billPct: input.bill?.couponEquivalentPct ?? null,
    billDiscountPct: input.bill?.discountPct ?? null,
    billDate: input.bill?.date ?? null,
    billSource: input.bill
      ? "U.S. Treasury Daily Treasury Bill Rates, 13-week coupon equivalent"
      : "Unavailable",
    spreadPt:
      feeBacked != null && input.bill ? feeBacked - input.bill.couponEquivalentPct : null,
    jlp24hPct: null,
    basket24hPct: null,
    residual24hPct: null,
    traderPnl: "unavailable",
    traderPnlNote:
      "Jupiter's stated APY excludes trader PnL. Neither the Pool account nor /jlp-info publishes a separate trader-PnL rate, so none is shown.",
  };
}

function poolFacts(input: BuildInput, info: JlpInfo | null): Scorecard["pool"] {
  const apiAum = info ? microToNumber(BigInt(info.aumUsd)) : null;
  const chainAum = input.pool ? microToNumber(input.pool.aumUsdMicro) : null;
  const supply = info ? Number(BigInt(info.jlpTotalSupply)) / 1e6 : input.supplyRaw != null ? Number(input.supplyRaw) / 1e6 : null;
  const virtual = info ? Number(BigInt(info.jlpPriceUsd)) / 1e6 : null;
  const chainVirtual =
    input.pool && input.supplyRaw && input.supplyRaw > 0n
      ? Number(input.pool.aumUsdMicro) / Number(input.supplyRaw)
      : null;
  const updated = input.pool
    ? new Date(Number(input.pool.aprLastUpdated) * 1000).toISOString()
    : info
      ? new Date(Number(info.jlpAprLastUpdatedTimestamp) * 1000).toISOString()
      : null;
  const realized = input.pool
    ? microToNumber(input.pool.realizedFeeUsdMicro)
    : info
      ? microToNumber(BigInt(info.jlpRealizedFeeUsd))
      : null;
  let solana = "Not read";
  if (input.pool) {
    solana = `Read Pool ${JLP_POOL} from the configured Solana RPC. Owner ${"PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu"}.`;
  } else if (input.poolError) {
    solana = "The Pool account read failed.";
  }
  return {
    apiAumUsd: apiAum,
    chainAumUsd: chainAum,
    virtualPriceUsd: virtual,
    chainVirtualPriceUsd: chainVirtual,
    supply,
    feeAprUpdatedAt: updated,
    realizedFeeUsd: realized,
    baseFeeBps: input.pool ? Number(input.pool.addRemoveLiquidityBps) : null,
    solana,
    solanaError: input.poolError,
  };
}

function buildPaths(input: BuildInput, info: JlpInfo, notes: string[]): ExitPath[] {
  const poolAum = BigInt(info.aumUsd);
  const buffer = input.pool?.tokenWeightageBufferBps ?? null;
  const base = input.pool?.addRemoveLiquidityBps ?? null;
  const tax = input.pool?.taxBps ?? null;
  const multiplier = input.pool?.swapMultiplier ?? null;
  if (!input.pool) {
    notes.push("Weight limits and the redeem fee need the Pool account, so exit paths are not marked open.");
  }

  const rows = info.custodies.map((custody) => {
    const meta = JLP_ASSETS.find((asset) => asset.symbol === custody.symbol || asset.mint === custody.mint);
    return { custody, meta, aum: BigInt(custody.aumUsd) };
  });

  return rows.map(({ custody, meta, aum }) => {
    const targetPct = numberOrNull(custody.targetWeightagePct);
    const targetBps = targetPct == null ? 0n : BigInt(Math.round(targetPct * 100));
    const currentPct = poolAum > 0n ? (Number(aum) / Number(poolAum)) * 100 : null;
    const utilization = numberOrNull(custody.utilizationPct);
    const minPct =
      buffer != null && targetPct != null ? targetPct * (1 - Number(buffer) / 10_000) : null;
    const maxPct =
      buffer != null && targetPct != null ? targetPct * (1 + Number(buffer) / 10_000) : null;
    const probe = meta?.receiveToken ? input.probes[meta.receiveToken] : undefined;
    const burnRoute = describeProbe(probe, meta);

    if (!meta?.receiveToken || targetBps <= 0n) {
      return {
        symbol: custody.symbol,
        open: false,
        reason: meta?.receiveToken
          ? "Target weight is zero, so this custody is not an exit path."
          : "Jupiter's burn route does not redeem this custody.",
        feeBps: null,
        feeSource: "unavailable",
        netUsd: null,
        freeUsd: stableFreeUsd(custody, meta),
        capacityUsd: 0,
        currentWeightPct: currentPct,
        targetWeightPct: targetPct,
        minWeightPct: minPct,
        maxWeightPct: maxPct,
        utilizationPct: utilization,
        burnRoute,
        countsTowardCover: false,
      };
    }

    const free = freeUsd(custody, meta, input.prices);
    const peers = rows
      .filter((row) => row.custody.symbol !== custody.symbol)
      .map((row) => ({
        symbol: row.custody.symbol,
        aumUsdMicro: row.aum,
        targetRatioBps: BigInt(Math.round(Number(row.custody.targetWeightagePct) * 100)),
      }));

    if (buffer == null || base == null || tax == null || multiplier == null) {
      return {
        symbol: custody.symbol,
        open: null,
        reason: "Pool fee schedule or weight buffer was not decoded.",
        feeBps: null,
        feeSource: "unavailable",
        netUsd: null,
        freeUsd: free,
        capacityUsd: null,
        currentWeightPct: currentPct,
        targetWeightPct: targetPct,
        minWeightPct: minPct,
        maxWeightPct: maxPct,
        utilizationPct: utilization,
        burnRoute,
        countsTowardCover: false,
      };
    }

    const capacity = withdrawalCapacity({
      tokenAumUsdMicro: aum,
      poolAumUsdMicro: poolAum,
      targetRatioBps: targetBps,
      bufferBps: buffer,
      freeLiquidityUsdMicro: free == null ? null : BigInt(Math.round(free * 1_000_000)),
      positionUsdMicro: POSITION_MICRO,
      peers,
    });

    let open = capacity.openForPosition;
    let reason = capacity.reason;
    const initial = initialUsdMicro(custody, meta, input.prices);
    let fee: bigint | null = null;
    let feeSource: ExitPath["feeSource"] = "unavailable";
    if (probe?.status === "quoted" && Number.isFinite(probe.feeBps)) {
      open = true;
      reason = null;
      fee = BigInt(Math.round(probe.feeBps));
      feeSource = "burn-quote";
    } else if (probe?.status === "rejected") {
      open = false;
      reason = `Jupiter /jlp/burn refused this asset: ${probe.message}`;
    } else if (initial != null && open !== false) {
      fee = removalFeeBps({
        initialUsdMicro: initial,
        poolAumUsdMicro: poolAum,
        targetRatioBps: targetBps,
        sizeUsdMicro: POSITION_MICRO,
        baseFeeBps: base,
        taxFeeBps: tax,
        multiplier,
      });
      feeSource = fee == null ? "unavailable" : "fee-schedule";
    }

    const feeNumber = fee == null ? null : Number(fee);
    const net = open && feeNumber != null ? netUsdFromFeeBps(POSITION_USD, feeNumber) : null;
    const modeledCapacity =
      capacity.capacityUsdMicro == null ? null : microToNumber(capacity.capacityUsdMicro);
    const quoted = probe?.status === "quoted";
    const capacityUsd =
      probe?.status === "rejected"
        ? 0
        : modeledCapacity == null && quoted
          ? POSITION_USD
          : modeledCapacity;
    return {
      symbol: custody.symbol,
      open,
      reason: open ? null : reason,
      feeBps: feeNumber,
      feeSource: fee == null ? "unavailable" : feeSource,
      netUsd: net,
      freeUsd: free,
      capacityUsd,
      currentWeightPct: currentPct,
      targetWeightPct: targetPct,
      minWeightPct: minPct,
      maxWeightPct: maxPct,
      utilizationPct: utilization,
      burnRoute,
      countsTowardCover: capacityUsd != null,
    };
  });
}

function initialUsdMicro(custody: JlpCustody, meta: AssetMeta, prices: Record<string, MarketPrice>): bigint | null {
  if (meta.stable) return BigInt(custody.aumUsd);
  const price = prices[meta.mint];
  if (!price || !(price.usd > 0)) return null;
  const owned = BigInt(custody.owned);
  const locked = BigInt(custody.locked);
  const netTokens = owned > locked ? owned - locked : 0n;
  const priceMicro = BigInt(Math.round(price.usd * 1_000_000));
  const scale = 10n ** BigInt(meta.decimals);
  const netUsd = (netTokens * priceMicro) / scale;
  return netUsd + BigInt(custody.guaranteedUsd);
}

function freeUsd(custody: JlpCustody, meta: AssetMeta | undefined, prices: Record<string, MarketPrice>): number | null {
  if (!meta) return null;
  const owned = BigInt(custody.owned);
  const locked = BigInt(custody.locked);
  const freeTokens = owned > locked ? owned - locked : 0n;
  if (meta.stable) {
    if (owned <= 0n) return 0;
    return microToNumber((BigInt(custody.aumUsd) * freeTokens) / owned);
  }
  const price = prices[meta.mint];
  if (!price || !(price.usd > 0)) return null;
  const priceMicro = BigInt(Math.round(price.usd * 1_000_000));
  const scale = 10n ** BigInt(meta.decimals);
  return microToNumber((freeTokens * priceMicro) / scale);
}

function stableFreeUsd(custody: JlpCustody, meta: AssetMeta | undefined): number | null {
  if (!meta?.stable) return null;
  const owned = BigInt(custody.owned);
  if (owned <= 0n) return 0;
  const locked = BigInt(custody.locked);
  const freeTokens = owned > locked ? owned - locked : 0n;
  return microToNumber((BigInt(custody.aumUsd) * freeTokens) / owned);
}

function basket24h(info: JlpInfo, prices: Record<string, MarketPrice>): number | null {
  const pool = Number(BigInt(info.aumUsd));
  if (!(pool > 0)) return null;
  const parts: { weight: number; changePct: number }[] = [];
  let covered = 0;
  for (const custody of info.custodies) {
    const meta = JLP_ASSETS.find((asset) => asset.symbol === custody.symbol);
    const weight = Number(BigInt(custody.aumUsd)) / pool;
    if (!meta) return null;
    if (weight < 0.001) continue;
    const change = prices[meta.mint]?.change24hPct;
    if (change == null) return null;
    parts.push({ weight, changePct: change });
    covered += weight;
  }
  if (covered < 0.98) return null;
  return weightedChangePct(parts);
}

function residual24h(info: JlpInfo, prices: Record<string, MarketPrice>): number | null {
  const basket = basket24h(info, prices);
  const jlp = prices[JLP_MINT]?.change24hPct;
  if (basket == null || jlp == null) return null;
  return jlp - basket;
}

function withSevenDaySplit(
  section: CoinGeckoSection,
  info: JlpInfo,
  feeAprPct: number | null,
): CoinGeckoSection {
  if (!section.configured) return section;
  const pool = Number(BigInt(info.aumUsd));
  const jlpMove = section.moves7d.find((move) => move.symbol === "JLP")?.changePct ?? null;
  const parts: { weight: number; changePct: number }[] = [];
  let covered = 0;
  let basket: number | null = null;
  if (pool > 0) {
    let missing = false;
    for (const custody of info.custodies) {
      const weight = Number(BigInt(custody.aumUsd)) / pool;
      if (weight < 0.001) continue;
      const change = section.moves7d.find((move) => move.symbol === custody.symbol)?.changePct;
      if (change == null) {
        missing = true;
        break;
      }
      parts.push({ weight, changePct: change });
      covered += weight;
    }
    if (!missing && covered >= 0.98) basket = weightedChangePct(parts);
  }
  const feeAccrual = feeAprPct == null ? null : feeAprPct * (7 / 365);
  const residual =
    jlpMove != null && basket != null && feeAccrual != null ? jlpMove - basket - feeAccrual : null;
  return {
    ...section,
    jlp7dPct: jlpMove,
    basket7dPct: basket,
    feeAccrual7dPct: feeAccrual,
    residual7dPct: residual,
  };
}

function describeProbe(probe: BurnProbe | undefined, meta: AssetMeta | undefined): string {
  if (!meta?.receiveToken) return "Not a burn asset.";
  if (!probe) return "Burn route was not called.";
  if (probe.status === "quoted") return `Official /jlp/burn quote, ${probe.feeBps} bps.`;
  if (probe.status === "rejected") return `Official /jlp/burn rejected the burn: ${probe.message}`;
  if (probe.status === "unquoted") {
    return "Burn route did not quote. It simulates a wallet that holds JLP, which this check does not use. Fee is from the on-chain schedule.";
  }
  return `Official /jlp/burn unavailable: ${probe.message}`;
}

function preferStable(a: string, b: string): number {
  const rank = (symbol: string) => (symbol === "USDC" ? 0 : symbol === "JUPUSD" ? 1 : 2);
  return rank(a) - rank(b);
}

function numberOrNull(value: string | undefined): number | null {
  if (value == null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function microToNumber(value: bigint): number {
  return Number(value) / 1_000_000;
}

export function emptyCoinGecko(error: string | null, configured: boolean): CoinGeckoSection {
  return {
    configured,
    attribution: "Data by Coingecko API",
    error,
    jlpUsd: null,
    jlpChange24hPct: null,
    moves7d: [],
    basket7dPct: null,
    jlp7dPct: null,
    feeAccrual7dPct: null,
    residual7dPct: null,
    prices: [],
  };
}

export { EXIT_COVER_MULTIPLE };
