import assert from "node:assert/strict";
import test from "node:test";
import { buildJlpScorecard, emptyCoinGecko, type BuildInput, type JlpInfo } from "./jlp.js";
import type { DecodedPool } from "./pool.js";

const info: JlpInfo = {
  aumUsd: "664308395812610",
  jlpPriceUsd: "3637164",
  jlpTotalSupply: "182644594847060",
  jlpAprBps: "2055",
  jlpAprPct: "20.55",
  jlpApyPct: "22.81",
  jlpAprLastUpdatedTimestamp: "1795835701",
  jlpRealizedFeeUsd: "797773693220",
  custodies: [
    custody("SOL", "325197574230859", "48.95", "47.00", "10.46", "4705873486477522", "492467131338111", "26439983352356"),
    custody("ETH", "53285739389325", "8.02", "8.00", "8.52", "3243496071432", "276349188154", "4091684224714"),
    custody("WBTC", "76274693028421", "11.48", "13.00", "42.18", "133581779550", "56348105964", "30662570535616"),
    custody("USDC", "195732345706751", "29.46", "30.00", "58.25", "195732345706751", "114014738823329", "0"),
    custody("USDT", "1", "0.00", "0.00", "0.00", "1", "0", "0"),
    custody("JUPUSD", "13794296992265", "2.07", "2.00", "0.00", "13794296992265", "0", "0"),
  ],
};

const pool: DecodedPool = {
  name: "Pool",
  custodies: [],
  aumUsdMicro: 664_144_699_931_497n,
  maxAumUsdMicro: 1_000_000_000_000_000n,
  tokenWeightageBufferBps: 1_000n,
  swapMultiplier: 100n,
  stableSwapMultiplier: 100n,
  addRemoveLiquidityBps: 20n,
  swapBps: 10n,
  taxBps: 100n,
  stableSwapBps: 2n,
  stableSwapTaxBps: 5n,
  liquidationRewardBps: 150n,
  protocolShareBps: 2_500n,
  aprLastUpdated: 1_795_835_701n,
  feeAprBps: 2_055n,
  realizedFeeUsdMicro: 797_947_444_761n,
};

test("JLP snapshot parks: fee APY is fee-backed, beats the bill, and covers 5x", () => {
  const card = buildJlpScorecard(baseInput());
  assert.equal(card.verdict, "park");
  assert.deepEqual(
    card.tiers.map((tier) => tier.id),
    ["now", "short", "long"],
  );
  assert.ok(card.tiers.every((tier) => tier.verdict === "park"));
  assert.ok(card.tiers.every((tier) => tier.daysToCash === 0 && tier.countsLiquidity === true));
  assert.equal(card.terms.cooldownDays, 0);
  assert.equal(card.terms.queueMaxDays, 0);
  assert.equal(card.terms.lossBearingDuringWait, false);
  assert.equal(card.flags.find((flag) => flag.id === "worse-while-you-wait")?.state, "no");
  assert.equal(card.warnings.length, 0);
  assert.equal(card.yield.identity, "matches");
  assert.equal(card.yield.feeBackedPct, 22.81);
  assert.equal(card.yield.feeAprPct, 20.55);
  assert.equal(card.yield.emissions, "none");
  assert.equal(card.yield.traderPnl, "unavailable");
  assert.ok(card.yield.spreadPt != null && Math.abs(card.yield.spreadPt - 18.49) < 0.001);
  assert.equal(card.noiseLabel, null);
  assert.equal(card.exit.daysToCash, 0);
  assert.equal(card.exit.bestSymbol, "SOL");
  assert.equal(card.exit.feeBps, 16);
  assert.equal(card.exit.withdrawableUsd, 9_984);
  assert.equal(card.exit.feeSource, "fee-schedule");
  assert.ok((card.exit.coverMultiple ?? 0) >= 5);

  const bySymbol = Object.fromEntries(card.exit.paths.map((path) => [path.symbol, path]));
  assert.equal(bySymbol.USDC.feeBps, 22);
  assert.equal(bySymbol.USDC.open, true);
  assert.equal(bySymbol.SOL.open, true);
  assert.equal(bySymbol.WBTC.open, false);
  assert.match(bySymbol.WBTC.reason ?? "", /weight/i);
  assert.equal(bySymbol.USDT.open, false);
  assert.equal(card.coingecko.jlpUsd, null);
  assert.equal(card.coingecko.attribution, "Data by Coingecko API");
  assert.equal(card.otherVaults.every((vault) => !("apy" in vault)), true);
});

test("a missing bill or pool does not become a zero or a Park", () => {
  const noBill = buildJlpScorecard({ ...baseInput(), bill: null, billError: "down" });
  assert.equal(noBill.verdict, "unavailable");
  assert.equal(noBill.yield.billPct, null);
  assert.notEqual(noBill.yield.billPct, 0);

  const noPool = buildJlpScorecard({ ...baseInput(), pool: null, poolError: "rpc" });
  assert.equal(noPool.exit.bufferBps, null);
  assert.equal(noPool.exit.daysToCash, 0);
  assert.ok(noPool.exit.paths.every((path) => path.open !== true));
  assert.equal(noPool.verdict, "unavailable");
  assert.ok(noPool.tiers.every((tier) => tier.verdict === "unavailable"));
});

test("GMTrade stays incomplete and Velocity fails Now and Short on the lesser-of rule", () => {
  const card = buildJlpScorecard(baseInput());
  const gm = card.otherVaults.find((vault) => vault.kind === "scored" && vault.id === "gmtrade");
  const velocity = card.otherVaults.find((vault) => vault.kind === "scored" && vault.id === "velocity");
  assert.equal(gm?.kind, "scored");
  assert.equal(velocity?.kind, "scored");
  if (gm?.kind !== "scored" || velocity?.kind !== "scored") return;
  assert.equal(gm.feeBackedPct, null);
  assert.ok(gm.tiers.every((tier) => tier.verdict === "unavailable"));
  assert.equal(velocity.terms.lossBearingDuringWait, true);
  assert.equal(velocity.terms.cooldownDays, null);
  assert.equal(velocity.tiers[0].verdict, "do_not_park");
  assert.equal(velocity.tiers[1].verdict, "do_not_park");
  assert.equal(velocity.tiers[0].blockedByWorseWait, true);
  assert.equal(velocity.tiers[2].verdict, "unavailable");
  assert.equal(velocity.feeBackedPct, null);
  assert.match(velocity.notes.join(" "), /13 days/);
  assert.equal(card.otherVaults.some((vault) => vault.kind === "uncollected" && vault.id === "imperial"), true);
});

test("an official burn rejection closes a path the weight model would leave open", () => {
  const card = buildJlpScorecard({
    ...baseInput(),
    probes: {
      ...baseInput().probes,
      SOL: { status: "rejected", message: "Max token weightage exceeded" },
    },
  });
  const sol = card.exit.paths.find((path) => path.symbol === "SOL");
  assert.equal(sol?.open, false);
  assert.match(sol?.reason ?? "", /Max token weightage exceeded/);
  assert.notEqual(card.exit.bestSymbol, "SOL");
});

function baseInput(): BuildInput {
  return {
    fetchedAt: "2026-12-03T03:00:00.000Z",
    info,
    infoError: null,
    pool,
    poolError: null,
    supplyRaw: 182_644_594_847_060n,
    prices: {
      So11111111111111111111111111111111111111112: {
        usd: 70.93213269957056,
        change24hPct: -1.84,
      },
    },
    priceError: null,
    bill: { couponEquivalentPct: 4.32, discountPct: 4.22, date: "12/02/2026" },
    billError: null,
    probes: {
      SOL: { status: "unquoted", message: "Insufficient funds" },
      ETH: { status: "unquoted", message: "Insufficient funds" },
      USDC: { status: "unquoted", message: "Insufficient funds" },
      JUPUSD: { status: "unquoted", message: "Insufficient funds" },
      WBTC: { status: "rejected", message: "Max token weightage exceeded" },
    },
    coingecko: emptyCoinGecko("COINGECKO_API_KEY is not set.", false),
  };
}

function custody(
  symbol: string,
  aumUsd: string,
  current: string,
  target: string,
  utilization: string,
  owned: string,
  locked: string,
  guaranteedUsd: string,
): JlpInfo["custodies"][number] {
  return {
    pubkey: symbol,
    symbol,
    name: symbol,
    mint: symbol,
    aumUsd,
    currentWeightagePct: current,
    targetWeightagePct: target,
    utilizationPct: utilization,
    owned,
    locked,
    guaranteedUsd,
  };
}
