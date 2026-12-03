import assert from "node:assert/strict";
import test from "node:test";
import { sevenDayChange } from "./coingecko.js";
import {
  compareToBill,
  continuousApyPct,
  judgePark,
  netUsdFromFeeBps,
  noiseText,
  removalFeeBps,
  withdrawalCapacity,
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

test("published JLP-style APR compounds to the stated APY", () => {
  const apy = continuousApyPct(20.55);
  assert.ok(Math.abs(apy - 22.81) < 0.02);
});

test("seven-day CoinGecko change uses the first and last chart points", () => {
  assert.equal(sevenDayChange({ prices: [[1, 100], [2, 90], [3, 110]] }), 10);
  assert.equal(sevenDayChange({ prices: [[1, 100]] }), null);
  assert.equal(sevenDayChange({}), null);
});
