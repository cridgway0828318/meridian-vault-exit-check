/**
 * Velocity insurance fund from the on-chain spot market accounts.
 * Seeds and the 90% utilization gate are from the Velocity docs and program source.
 * The insurance-fund struct is located by the derived vault address inside the account.
 */

import { decodeBase58, encodeBase58, findProgramAddress } from "./pda.js";
import {
  daysToCash,
  judgeTiers,
  statusFlags,
  type ExitTerms,
} from "./scorecard.js";
import type { ScoredVault } from "./vaults.js";

const PROGRAM_ID = "vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P";
const UTIL_PRECISION = 1_000_000;
const GATE = 0.9;
const INTEREST_PRECISION = 10n ** 10n;
const IF_ADD = 0b00000010;

export interface VelocityMarket {
  index: number;
  name: string;
  mint: string;
  decimals: number;
  cooldownDays: number;
  utilization: number | null;
  utilizationTwap: number | null;
  depositsPaused: boolean;
  vaultUiAmount: number | null;
  priceUsd: number | null;
}

export async function readVelocityMarkets(
  rpcUrl: string,
): Promise<{ markets: VelocityMarket[]; error: string | null }> {
  try {
    return { markets: await loadMarkets(rpcUrl), error: null };
  } catch (error) {
    return { markets: [], error: error instanceof Error ? error.message : "Velocity read failed." };
  }
}

export function scoreVelocity(billPct: number | null, markets: VelocityMarket[], error: string | null): ScoredVault {
  const cooldowns = markets.map((market) => market.cooldownDays);
  const cooldown = cooldowns.length && cooldowns.every((days) => days === cooldowns[0]) ? cooldowns[0] : null;
  const gated = markets.filter(
    (market) =>
      (market.utilization != null && market.utilization > GATE) ||
      (market.utilizationTwap != null && market.utilizationTwap > GATE),
  );
  const utilizationKnown = markets.some((market) => market.utilization != null && market.utilizationTwap != null);
  const gateOpen = utilizationKnown && gated.length === 0;
  const priced = markets.filter((market) => market.vaultUiAmount != null && market.priceUsd != null);
  const unpriced = markets.filter((market) => (market.vaultUiAmount ?? 0) > 0.0001 && market.priceUsd == null);
  const balanceUsd = unpriced.length || !priced.length
    ? null
    : priced.reduce((sum, market) => sum + (market.vaultUiAmount ?? 0) * (market.priceUsd ?? 0), 0);
  const addsPaused = markets.length ? markets.some((market) => market.depositsPaused) : null;
  const terms: ExitTerms = {
    cooldownDays: cooldown,
    queueMaxDays: markets.length === 0 ? null : gateOpen ? 0 : null,
    lossBearingDuringWait: true,
    depositsPaused: addsPaused,
    closeOnly: null,
    windDown: null,
  };
  const capacity = gateOpen && cooldown != null ? balanceUsd : null;
  const hottest = [...markets].sort(
    (a, b) => (b.utilization ?? -1) - (a.utilization ?? -1),
  )[0];
  const money = (value: number) =>
    value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const pct = (value: number | null) =>
    value == null ? "Unknown" : `${(value * 100).toFixed(2)}%`;
  return {
    kind: "scored",
    id: "velocity",
    name: "Velocity Insurance Fund",
    feeBackedPct: null,
    feeNote:
      "Stakers receive the market's fee revenue and bear bankruptcy losses. The stats API apy field does not document its unit or whether losses are included, so it is not a fee-backed rate.",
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
        "Official rule: the payout is the lesser of the share value frozen at the request and the share value at completion. Gains during the wait do not accrue. Losses do.",
      "deposits-paused":
        addsPaused == null
          ? "Insurance-fund Add pause bits were not read."
          : addsPaused
            ? "InsuranceFundOperation::Add is paused on at least one spot market."
            : `InsuranceFundOperation::Add is clear on all ${markets.length} spot markets. An exchange-wide pause byte was not decoded.`,
      "close-only": "No close-only flag was read.",
      "wind-down": "Not a documented wind-down. This is first-loss capital.",
    }),
    figures: [
      {
        label: "Unstaking period",
        value: cooldown == null ? "Unknown" : `${cooldown} days`,
        source: cooldown == null
          ? "Spot markets were not read, or their periods disagree."
          : `insuranceFund.unstakingPeriod on ${markets.length} spot markets, all ${cooldown} days (${cooldown! * 86400} seconds).`,
      },
      {
        label: "Highest utilization",
        value: hottest?.utilization == null ? "Unknown" : `${hottest.name} ${pct(hottest.utilization)}`,
        source: "borrow token amount / deposit token amount, from depositBalance, borrowBalance, and the cumulative interest fields.",
      },
      {
        label: "Highest utilization TWAP",
        value: hottest ? `${hottest.name} ${pct(hottest.utilizationTwap)}` : "Unknown",
        source: "utilizationTwap on the same spot market. Precision 1e6. The gate is 90% on both the spot utilization and the TWAP.",
      },
      {
        label: "90% gate",
        value: markets.length === 0 ? "Unknown" : gateOpen ? "Open" : gated.length ? `Blocked on ${gated.map((market) => market.name).join(", ")}` : "Unknown",
        source: "SpotMarket::is_healthy_utilization. Above 90%, an unstake cannot complete, so the wait is not the cooldown alone.",
      },
      {
        label: "Insurance vault balance",
        value: balanceUsd == null ? "Unknown" : money(balanceUsd),
        source: unpriced.length
          ? `Token balance read, but no Jupiter price for ${unpriced.map((market) => market.name).join(", ")}.`
          : "Token balance of each insurance_fund_vault PDA, valued with the Jupiter price API.",
      },
    ],
    notes: [
      error
        ? `Velocity read failed: ${error}`
        : gateOpen
          ? "The utilization gate is open, so days to cash are the unstaking period and no extra queue is added."
          : "The utilization gate is not confirmed open, so days to cash are not a finite number.",
      "Source: Velocity program vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P, spot_market PDAs. Payout rule: https://docs.velocity.exchange/protocol/insurance-fund/insurance-fund-staking",
    ],
  };
}

async function loadMarkets(rpcUrl: string): Promise<VelocityMarket[]> {
  const program = decodeBase58(PROGRAM_ID);
  const addresses: string[] = [];
  const vaultAddresses: string[] = [];
  for (let index = 0; index < 16; index += 1) {
    const marketIndex = Buffer.alloc(2);
    marketIndex.writeUInt16LE(index);
    addresses.push(encodeBase58(findProgramAddress([Buffer.from("spot_market"), marketIndex], program)));
    vaultAddresses.push(encodeBase58(findProgramAddress([Buffer.from("insurance_fund_vault"), marketIndex], program)));
  }
  const accounts = await rpcAccounts(rpcUrl, addresses);
  const markets: VelocityMarket[] = [];
  for (let index = 0; index < accounts.length; index += 1) {
    const account = accounts[index];
    if (!account) break;
    if (account.owner !== PROGRAM_ID) throw new Error(`Spot market ${index} is not owned by the Velocity program.`);
    markets.push(decodeMarket(index, account.data, vaultAddresses[index]));
  }
  if (!markets.length) throw new Error("No Velocity spot markets were found.");
  const balances = await rpcAccounts(rpcUrl, markets.map((_, index) => vaultAddresses[index]));
  const mints = [...new Set(markets.map((market) => market.mint))];
  const prices = await jupiterPrices(mints);
  return markets.map((market, index) => {
    const vault = balances[index];
    const raw = vault ? rawTokenAmount(vault.data) : null;
    const vaultUiAmount = raw == null ? null : Number(raw) / 10 ** market.decimals;
    return { ...market, vaultUiAmount, priceUsd: prices[market.mint] ?? null };
  });
}

function decodeMarket(index: number, data: Buffer, vaultAddress: string): VelocityMarket {
  const vaultBytes = Buffer.from(decodeBase58(vaultAddress));
  const vaultAt = data.indexOf(vaultBytes);
  if (vaultAt < 0) throw new Error(`Insurance vault for market ${index} was not inside the spot market account.`);
  const cooldownSeconds = Number(data.readBigInt64LE(vaultAt + 80));
  const deposit = readU128(data, vaultAt + 128);
  const borrow = readU128(data, vaultAt + 144);
  const depositInterest = readU128(data, vaultAt + 160);
  const borrowInterest = readU128(data, vaultAt + 176);
  let utilization: number | null = null;
  if (deposit > 0n && depositInterest > 0n) {
    utilization = Number((borrow * borrowInterest) / INTEREST_PRECISION) /
      Number((deposit * depositInterest) / INTEREST_PRECISION);
    if (!Number.isFinite(utilization)) utilization = null;
  }
  const name = data.subarray(136, 168).toString("utf8").replace(/\0/g, "").trim();
  const mint = encodeBase58(data.subarray(72, 104));
  const decimals = data.readUInt32LE(696);
  const marketIndex = data.readUInt16LE(700);
  if (marketIndex !== index) {
    throw new Error(`Spot market ${index} decoded as index ${marketIndex}. The pause-byte offset is not trusted.`);
  }
  const ifPaused = data[707];
  const twapRaw = data.readBigUInt64LE(576);
  return {
    index,
    name: name || `market ${index}`,
    mint,
    decimals,
    cooldownDays: cooldownSeconds / 86_400,
    utilization,
    utilizationTwap: Number(twapRaw) / UTIL_PRECISION,
    depositsPaused: (ifPaused & IF_ADD) !== 0,
    vaultUiAmount: null,
    priceUsd: null,
  };
}

async function jupiterPrices(mints: string[]): Promise<Record<string, number>> {
  if (!mints.length) return {};
  const response = await fetch(`https://api.jup.ag/price/v3?ids=${mints.join(",")}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return {};
  const body = (await response.json()) as Record<string, { usdPrice?: number }>;
  const prices: Record<string, number> = {};
  for (const [mint, row] of Object.entries(body)) {
    if (row?.usdPrice != null && Number.isFinite(row.usdPrice)) prices[mint] = row.usdPrice;
  }
  return prices;
}

function rawTokenAmount(data: Buffer): bigint | null {
  if (data.length < 72) return null;
  return data.readBigUInt64LE(64);
}

async function rpcAccounts(
  rpcUrl: string,
  addresses: string[],
): Promise<({ owner: string; data: Buffer } | null)[]> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [addresses, { encoding: "base64" }],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Solana RPC HTTP ${response.status}`);
  const body = (await response.json()) as {
    error?: { message?: string };
    result?: { value: ({ owner: string; data: [string, string] } | null)[] };
  };
  if (body.error) throw new Error(body.error.message || "RPC error");
  return (body.result?.value ?? []).map((account) =>
    account ? { owner: account.owner, data: Buffer.from(account.data[0], "base64") } : null,
  );
}

function readU128(data: Buffer, offset: number): bigint {
  let value = 0n;
  for (let i = 0; i < 16; i += 1) value += BigInt(data[offset + i] ?? 0) << (8n * BigInt(i));
  return value;
}
