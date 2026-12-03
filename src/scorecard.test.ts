import assert from "node:assert/strict";
import test from "node:test";
import { sevenDayChange } from "./coingecko.js";
import {
  compareToBill,
  continuousApyPct,
  judgePark,
  judgeTiers,
  netUsdFromFeeBps,
  noiseText,
  removalFeeBps,
  withdrawalCapacity,
  type ExitTerms,
} from "./scorecard.js";

test("spreads under 0.25 pt are noise, and 0.25 pt is a real beat or miss", () => {
  assert.equal(compareToBill(5.24, 5).comparison, "noise");
  assert.equal(compareToBill(4.76, 5).comparison, "noise");
  assert.equal(compareToBill(5.25, 5).comparison, "beats");
  assert.equal(compareToBill(4.75, 5).comparison, "misses");
  assert.equal(compareToBill(5.24, 5).spreadPt < 0.25, true);
});

test("Park needs a beat and 5x cover, and names the noise band", () => {
  const parked = judgePark(8, 4, 5);
  assert.equal(parked.verdict, "park");
  assert.equal(parked.beatsBill, true);
  assert.equal(parked.coverPasses, true);

  const thin = judgePark(8, 4, 4.9);
  assert.equal(thin.verdict, "do_not_park");
  assert.equal(thin.coverPasses, false);

  const noise = judgePark(4.2, 4, 20);
  assert.equal(noise.verdict, "do_not_park");
  assert.equal(noise.noiseLabel, noiseText());
  assert.equal(noise.beatsBill, false);
  assert.match(noise.reasons.join(" "), /spread under 0.25 pt, treat as noise/);

  const missing = judgePark(null, 4, 20);
  assert.equal(missing.verdict, "unavailable");
  assert.equal(missing.beatsBill, null);
});

test("removal fee rebates a move toward target and taxes a move away", () => {
  const toward = removalFeeBps({
    initialUsdMicro: 120n,
    poolAumUsdMicro: 400n,
    targetRatioBps: 2_500n,
    sizeUsdMicro: 10n,
    baseFeeBps: 20n,
    taxFeeBps: 100n,
    multiplier: 1n,
  });
  // target is 100. Diff falls from 20 to 10, rebate is 100 * 20 / 100 = 20, fee floors at 0.
  assert.equal(toward, 0n);

  const away = removalFeeBps({
    initialUsdMicro: 80n,
    poolAumUsdMicro: 400n,
    targetRatioBps: 2_500n,
    sizeUsdMicro: 10n,
    baseFeeBps: 20n,
    taxFeeBps: 100n,
    multiplier: 1n,
  });
  // Diff rises from 20 to 30. Average 25. Tax is 100 * 25 / 100 = 25. Fee is 45 bps.
  assert.equal(away, 45n);
  assert.equal(removalFeeBps({
    initialUsdMicro: 80n,
    poolAumUsdMicro: 400n,
    targetRatioBps: 0n,
    sizeUsdMicro: 10n,
    baseFeeBps: 20n,
    taxFeeBps: 100n,
    multiplier: 1n,
  }), null);
});

test("weight room matches the relative band, and a breach closes the path", () => {
  const open = withdrawalCapacity({
    tokenAumUsdMicro: 100_000_000n,
    poolAumUsdMicro: 400_000_000n,
    targetRatioBps: 2_500n,
    bufferBps: 2_000n,
    freeLiquidityUsdMicro: 90_000_000n,
    positionUsdMicro: 10_000_000n,
    peers: [],
  });
  assert.equal(open.weightRoomUsdMicro, 25_000_000n);
  assert.equal(open.capacityUsdMicro, 25_000_000n);
  assert.equal(open.openForPosition, true);

  const closed = withdrawalCapacity({
    tokenAumUsdMicro: 70_000_000n,
    poolAumUsdMicro: 400_000_000n,
    targetRatioBps: 2_500n,
    bufferBps: 2_000n,
    freeLiquidityUsdMicro: 70_000_000n,
    positionUsdMicro: 10_000_000n,
    peers: [],
  });
  assert.equal(closed.capacityUsdMicro, 0n);
  assert.equal(closed.openForPosition, false);

  assert.equal(netUsdFromFeeBps(10_000, 16), 9_984);
});

test("tiers count liquidity only inside the window, and unknown does not pass", () => {
  const instant = terms({ cooldownDays: 0, queueMaxDays: 0, lossBearingDuringWait: false });
  const parked = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: instant });
  assert.deepEqual(parked.map((tier) => tier.verdict), ["park", "park", "park"]);
  assert.equal(parked[0].daysToCash, 0);
  assert.equal(parked[0].coverMultiple, 8);

  const week = terms({ cooldownDays: 8, queueMaxDays: 0, lossBearingDuringWait: false });
  const mid = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: week });
  assert.deepEqual(mid.map((tier) => tier.verdict), ["do_not_park", "do_not_park", "park"]);
  assert.equal(mid[0].coverMultiple, 0);
  assert.equal(mid[2].coverMultiple, 8);
  assert.equal(mid[2].daysToCash, 8);

  const tooLong = terms({ cooldownDays: 31, queueMaxDays: 0, lossBearingDuringWait: false });
  const none = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: tooLong });
  assert.ok(none.every((tier) => tier.verdict === "do_not_park"));
  assert.ok(none.every((tier) => tier.coverMultiple === 0));

  const unknownDays = terms({ cooldownDays: null, queueMaxDays: null, lossBearingDuringWait: false });
  const missing = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: unknownDays });
  assert.ok(missing.every((tier) => tier.verdict === "unavailable"));
  assert.ok(missing.every((tier) => tier.coverMultiple == null));
});

test("worse while you wait fails Now and Short even when cash is inside the window", () => {
  const punitive = terms({ cooldownDays: 1, queueMaxDays: 0, lossBearingDuringWait: true });
  const tiers = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: punitive });
  assert.equal(tiers[0].verdict, "do_not_park");
  assert.equal(tiers[1].verdict, "do_not_park");
  assert.equal(tiers[0].blockedByWorseWait, true);
  assert.equal(tiers[2].verdict, "park");
  assert.match(tiers[0].reasons[0], /Worse while you wait/);

  const unknownRule = terms({ cooldownDays: 3, queueMaxDays: 0, lossBearingDuringWait: null });
  const held = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 80_000, terms: unknownRule });
  assert.equal(held[0].verdict, "unavailable");
  assert.equal(held[1].verdict, "unavailable");
  assert.equal(held[2].verdict, "park");
});

test("a known cover under 5x does not pass even when the fee rate is unsourced", () => {
  const instant = terms({ cooldownDays: 0, queueMaxDays: 0, lossBearingDuringWait: false });
  const thin = judgeTiers({ feeBackedPct: null, billPct: 4, capacityUsd: 40_000, terms: instant });
  assert.ok(thin.every((tier) => tier.verdict === "do_not_park"));
  assert.equal(thin[0].coverMultiple, 4);
});

test("a noise spread or thin cover fails every tier that can see the liquidity", () => {
  const instant = terms({ cooldownDays: 0, queueMaxDays: 0, lossBearingDuringWait: false });
  const noise = judgeTiers({ feeBackedPct: 4.1, billPct: 4, capacityUsd: 80_000, terms: instant });
  assert.ok(noise.every((tier) => tier.verdict === "do_not_park"));
  assert.match(noise[0].reasons.join(" "), /spread under 0.25 pt, treat as noise/);

  const thin = judgeTiers({ feeBackedPct: 8, billPct: 4, capacityUsd: 40_000, terms: instant });
  assert.ok(thin.every((tier) => tier.verdict === "do_not_park" && tier.coverMultiple === 4));
});

test("published JLP-style APR compounds to the stated APY", () => {
  const apy = continuousApyPct(20.55);
  assert.ok(Math.abs(apy - 22.81) < 0.02);
});

function terms(overrides: Partial<ExitTerms>): ExitTerms {
  return {
    cooldownDays: null,
    queueMaxDays: null,
    lossBearingDuringWait: null,
    depositsPaused: null,
    closeOnly: null,
    windDown: null,
    ...overrides,
  };
}

test("seven-day CoinGecko change uses the first and last chart points", () => {
  assert.equal(sevenDayChange({ prices: [[1, 100], [2, 90], [3, 110]] }), 10);
  assert.equal(sevenDayChange({ prices: [[1, 100]] }), null);
  assert.equal(sevenDayChange({}), null);
});
