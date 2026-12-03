import { fetchCoinGecko } from "./coingecko.js";
import { loadConfig } from "./config.js";
import {
  JLP_ASSETS,
  buildJlpScorecard,
  emptyCoinGecko,
  type BurnProbe,
  type JlpInfo,
  type MarketPrice,
  type Scorecard,
} from "./jlp.js";
import { readGmMarkets, scoreGm } from "./gmtrade.js";
import { JLP_MINT, JLP_POOL, PERPS_PROGRAM, decodePoolAccount, type DecodedPool } from "./pool.js";
import { UNCOLLECTED } from "./vaults.js";
import { readVelocityMarkets, scoreVelocity } from "./velocity.js";

/** A pubkey with no tokens. The burn route will not simulate a fill for it. */
const QUOTE_ONLY_PUBKEY = "4kTRBH7Sxnr4gWvaG4XxWyUEatZH4A427meo84xyzm1b";

export async function collectScorecard(): Promise<Scorecard> {
  const config = loadConfig();
  const fetchedAt = new Date().toISOString();
  const [infoResult, poolResult, supplyResult, priceResult, billResult, coingecko, gmRead, velocityRead] =
    await Promise.all([
    fetchJlpInfo(config.perpsApi),
    fetchPool(config.rpcUrl),
    fetchSupply(config.rpcUrl),
    fetchPrices(config.priceApi),
    fetchBill(config.treasuryUrl),
    fetchCoinGecko({ key: config.coinGeckoKey, plan: config.coinGeckoPlan }).catch((error: unknown) =>
      emptyCoinGecko(error instanceof Error ? error.message : "CoinGecko request failed.", Boolean(config.coinGeckoKey)),
    ),
    readGmMarkets(),
    readVelocityMarkets(config.rpcUrl),
  ]);

  const probes: Record<string, BurnProbe> = {};
  if (infoResult.info) {
    const virtual = Number(BigInt(infoResult.info.jlpPriceUsd)) / 1e6;
    const amount =
      virtual > 0 ? String(Math.round((10_000 / virtual) * 1_000_000)) : "0";
    const symbols = JLP_ASSETS.map((asset) => asset.receiveToken).filter((symbol): symbol is string => Boolean(symbol));
    const results = await Promise.all(
      symbols.map(async (symbol) => [symbol, await probeBurn(config.perpsApi, symbol, amount)] as const),
    );
    for (const [symbol, probe] of results) probes[symbol] = probe;
  }

  const billPct = billResult.bill?.couponEquivalentPct ?? null;
  return buildJlpScorecard({
    fetchedAt,
    info: infoResult.info,
    infoError: infoResult.error,
    pool: poolResult.pool,
    poolError: poolResult.error,
    supplyRaw: supplyResult,
    prices: priceResult.prices,
    priceError: priceResult.error,
    bill: billResult.bill,
    billError: billResult.error,
    probes,
    coingecko,
    listed: [
      scoreGm(billPct, gmRead.markets, gmRead.error),
      scoreVelocity(billPct, velocityRead.markets, velocityRead.error),
      ...UNCOLLECTED,
    ],
  });
}

async function fetchJlpInfo(base: string): Promise<{ info: JlpInfo | null; error: string | null }> {
  try {
    const response = await fetch(`${base}/jlp-info`, {
      headers: { accept: "application/json", "x-perps-api-version": "v2" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { info: null, error: `HTTP ${response.status}` };
    const json = (await response.json()) as JlpInfo;
    if (!json?.aumUsd || !Array.isArray(json.custodies)) {
      return { info: null, error: "Response did not include pool AUM." };
    }
    return { info: json, error: null };
  } catch (error) {
    return { info: null, error: error instanceof Error ? error.message : "Request failed." };
  }
}

async function fetchPool(rpcUrl: string): Promise<{ pool: DecodedPool | null; error: string | null }> {
  try {
    const result = await rpc(rpcUrl, "getAccountInfo", [
      JLP_POOL,
      { encoding: "base64", commitment: "confirmed" },
    ]);
    const value = (result as { value?: { owner?: string; data?: [string, string] } | null }).value;
    if (!value?.data?.[0]) return { pool: null, error: "Pool account was empty." };
    if (value.owner !== PERPS_PROGRAM) {
      return { pool: null, error: `Pool owner was ${value.owner ?? "missing"}, not the perpetuals program.` };
    }
    const bytes = Uint8Array.from(Buffer.from(value.data[0], "base64"));
    return { pool: decodePoolAccount(bytes), error: null };
  } catch (error) {
    return { pool: null, error: error instanceof Error ? error.message : "RPC failed." };
  }
}

async function fetchSupply(rpcUrl: string): Promise<bigint | null> {
  try {
    const result = await rpc(rpcUrl, "getTokenSupply", [JLP_MINT]);
    const amount = (result as { value?: { amount?: string } }).value?.amount;
    return amount ? BigInt(amount) : null;
  } catch {
    return null;
  }
}

async function fetchPrices(
  priceApi: string,
): Promise<{ prices: Record<string, MarketPrice>; error: string | null }> {
  const ids = [JLP_MINT, ...JLP_ASSETS.map((asset) => asset.mint)].join(",");
  try {
    const response = await fetch(`${priceApi}?ids=${ids}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { prices: {}, error: `HTTP ${response.status}` };
    const json = (await response.json()) as Record<
      string,
      { usdPrice?: number; priceChange24h?: number }
    >;
    const prices: Record<string, MarketPrice> = {};
    for (const [mint, row] of Object.entries(json)) {
      if (row?.usdPrice == null || !Number.isFinite(row.usdPrice)) continue;
      prices[mint] = {
        usd: row.usdPrice,
        change24hPct: Number.isFinite(row.priceChange24h) ? (row.priceChange24h as number) : null,
      };
    }
    if (!prices[JLP_MINT] && !prices[JLP_ASSETS[0].mint]) {
      return { prices, error: "Price response had no JLP or SOL price." };
    }
    return { prices, error: null };
  } catch (error) {
    return { prices: {}, error: error instanceof Error ? error.message : "Request failed." };
  }
}

async function fetchBill(url: string): Promise<{
  bill: { couponEquivalentPct: number; discountPct: number; date: string } | null;
  error: string | null;
}> {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { bill: null, error: `HTTP ${response.status}` };
    const json = (await response.json()) as {
      current?: Record<string, string>;
      effective_date?: string;
    };
    const current = json.current;
    const coupon = Number(current?.["13 WEEKS COUPON EQUIVALENT"]);
    const discount = Number(current?.["13 WEEKS BANK DISCOUNT"]);
    if (!Number.isFinite(coupon)) {
      return { bill: null, error: "13-week coupon equivalent was missing." };
    }
    return {
      bill: {
        couponEquivalentPct: coupon,
        discountPct: Number.isFinite(discount) ? discount : coupon,
        date: current?.Date || json.effective_date || "",
      },
      error: null,
    };
  } catch (error) {
    return { bill: null, error: error instanceof Error ? error.message : "Request failed." };
  }
}

async function probeBurn(base: string, receiveToken: string, burnTokenAmount: string): Promise<BurnProbe> {
  try {
    const response = await fetch(`${base}/jlp/burn`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-perps-api-version": "v2",
      },
      body: JSON.stringify({
        burnTokenAmount,
        receiveToken,
        walletAddress: QUOTE_ONLY_PUBKEY,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let json: { code?: string; message?: string; burnFeeBps?: string; serializedTxBase64?: string } = {};
    try {
      json = JSON.parse(text) as typeof json;
    } catch {
      return { status: "unavailable", message: `HTTP ${response.status}` };
    }
    delete json.serializedTxBase64;
    if (response.ok && json.burnFeeBps != null && json.burnFeeBps !== "") {
      const feeBps = Number(json.burnFeeBps);
      if (!Number.isFinite(feeBps)) return { status: "unavailable", message: "Burn quote fee was not a number." };
      return { status: "quoted", feeBps, message: "Quote returned." };
    }
    const message = json.message || `HTTP ${response.status}`;
    if (json.code === "insufficient_funds") return { status: "unquoted", message };
    if (/weight|liquidity|utiliz/i.test(message)) return { status: "rejected", message };
    return { status: "unquoted", message };
  } catch (error) {
    return { status: "unavailable", message: error instanceof Error ? error.message : "Request failed." };
  }
}

async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  let last = "RPC failed.";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 429) {
      last = "Solana RPC rate limited the read.";
      await delay(400 * 2 ** attempt);
      continue;
    }
    const json = (await response.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || "RPC error");
    return json.result;
  }
  throw new Error(last);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
