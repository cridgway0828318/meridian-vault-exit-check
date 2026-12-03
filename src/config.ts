export interface AppConfig {
  port: number;
  rpcUrl: string;
  perpsApi: string;
  priceApi: string;
  treasuryUrl: string;
  coinGeckoKey: string;
  coinGeckoPlan: "demo" | "pro";
}

export function loadConfig(): AppConfig {
  const plan = process.env.COINGECKO_API_PLAN === "demo" ? "demo" : "pro";
  return {
    port: Number(process.env.PORT || 3000),
    rpcUrl: process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
    perpsApi: (process.env.JUPITER_PERPS_API || "https://perps-api.jup.ag/v1").replace(/\/$/, ""),
    priceApi: (process.env.JUPITER_PRICE_API || "https://api.jup.ag/price/v3").replace(/\/$/, ""),
    treasuryUrl:
      process.env.TREASURY_BILL_URL ||
      "https://home.treasury.gov/api/rates/daily_treasury_bill_rates/current.json",
    coinGeckoKey: (process.env.COINGECKO_API_KEY || "").trim(),
    coinGeckoPlan: plan,
  };
}
