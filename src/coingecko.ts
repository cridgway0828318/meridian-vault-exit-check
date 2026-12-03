/**
 * CoinGecko adapter. A missing key is a quiet unavailable result.
 * The key is sent as a header and is never written into a URL or a log line.
 */

import type { CoinGeckoSection } from "./jlp.js";
import { JLP_ASSETS, emptyCoinGecko } from "./jlp.js";
import { JLP_MINT } from "./pool.js";

const COIN_IDS: Record<string, string> = {
  JLP: "jupiter-perpetuals-liquidity-provider-token",
  SOL: "solana",
  ETH: "ethereum",
  WBTC: "wrapped-bitcoin",
  USDC: "usd-coin",
  JUPUSD: "jupiter-usd",
};

export async function fetchCoinGecko(input: {
  key: string;
  plan: "demo" | "pro";
}): Promise<CoinGeckoSection> {
  if (!input.key) {
    return emptyCoinGecko("COINGECKO_API_KEY is not set.", false);
  }
  const base =
    input.plan === "demo" ? "https://api.coingecko.com/api/v3" : "https://pro-api.coingecko.com/api/v3";
  const header = input.plan === "demo" ? "x-cg-demo-api-key" : "x-cg-pro-api-key";
  try {
    const mints = [JLP_MINT, ...JLP_ASSETS.map((asset) => asset.mint)].join(",");
    const onchain = await cgGet(
      `${base}/onchain/simple/networks/solana/token_price/${mints}?include_24hr_price_change=true`,
      header,
      input.key,
    );
    const prices = readOnchainPrices(onchain);
    const moves = await Promise.all(
      Object.entries(COIN_IDS).map(async ([symbol, id]) => {
        try {
          const chart = await cgGet(
            `${base}/coins/${id}/market_chart?vs_currency=usd&days=7`,
            header,
            input.key,
          );
          return { symbol, changePct: sevenDayChange(chart) };
        } catch {
          return { symbol, changePct: null };
        }
      }),
    );
    return {
      configured: true,
      attribution: "Data by Coingecko API",
      error: null,
      jlpUsd: prices.get(JLP_MINT.toLowerCase())?.usd ?? null,
      jlpChange24hPct: prices.get(JLP_MINT.toLowerCase())?.change24hPct ?? null,
      moves7d: moves,
      basket7dPct: null,
      jlp7dPct: null,
      feeAccrual7dPct: null,
      residual7dPct: null,
      prices: JLP_ASSETS.map((asset) => ({
        symbol: asset.symbol,
        usd: prices.get(asset.mint.toLowerCase())?.usd ?? null,
      })),
    };
  } catch (error) {
    return emptyCoinGecko(error instanceof Error ? error.message : "CoinGecko request failed.", true);
  }
}

async function cgGet(url: string, header: string, key: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json", [header]: key },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`CoinGecko returned HTTP ${response.status}.`);
  }
  return response.json();
}

function readOnchainPrices(
  payload: unknown,
): Map<string, { usd: number; change24hPct: number | null }> {
  const attributes = (
    payload as {
      data?: {
        attributes?: {
          token_prices?: Record<string, string>;
          h24_price_change_percentage?: Record<string, string>;
        };
      };
    }
  ).data?.attributes;
  const out = new Map<string, { usd: number; change24hPct: number | null }>();
  const prices = attributes?.token_prices ?? {};
  const changes = attributes?.h24_price_change_percentage ?? {};
  for (const [address, raw] of Object.entries(prices)) {
    const usd = Number(raw);
    if (!Number.isFinite(usd)) continue;
    const change = Number(changes[address]);
    out.set(address.toLowerCase(), {
      usd,
      change24hPct: Number.isFinite(change) ? change : null,
    });
  }
  return out;
}

export function sevenDayChange(payload: unknown): number | null {
  const prices = (payload as { prices?: [number, number][] }).prices;
  if (!prices || prices.length < 2) return null;
  const first = prices[0]?.[1];
  const last = prices[prices.length - 1]?.[1];
  if (!(first > 0) || last == null || !Number.isFinite(last)) return null;
  return ((last - first) / first) * 100;
}
