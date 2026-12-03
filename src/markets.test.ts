import assert from "node:assert/strict";
import test from "node:test";
import { gmWithdrawal } from "./gmtrade.js";
import { encodeBase58, findProgramAddress, decodeBase58 } from "./pda.js";
import { scoreVelocity, type VelocityMarket } from "./velocity.js";

test("GMTrade withdrawal keeps a reserve for open interest", () => {
  const withdrawal = gmWithdrawal({
    name: "SOL/USD[WSOL-USDC]",
    enabled: true,
    pure: false,
    longPool: 570_492_900_036n,
    shortPool: 49_678_987_432n,
    longReserved: 4_206_055_095n,
    shortReserved: 14_298_032_544n,
    reserveFactor: 380_000_000_000_000_000_000n,
    longPrice: 7_108_182_000_000n,
    shortPrice: 99_979_000_000_000n,
  });
  assert.ok(withdrawal);
  assert.ok(withdrawal.poolUsd > withdrawal.withdrawableUsd);
  assert.ok(withdrawal.withdrawableUsd > 70_000);
  assert.ok(withdrawal.withdrawableUsd < 95_000);
  assert.ok(withdrawal.reservedUsd > 0);
});

test("Velocity spot-market PDA matches the account that was read on mainnet", () => {
  const program = decodeBase58("vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P");
  const state = encodeBase58(findProgramAddress([Buffer.from("velocity_state")], program));
  assert.equal(state, "2etx5NvPNxeMZ7EfHE6GjJfW2imRYEUANehNS1WB4CVW");
});

test("a 13-day Velocity fund under the 90% gate fails every tier when the vault is under $50k", () => {
  const card = scoreVelocity(4.32, [market("USDT", 13_602, 0.1167, 0.1179)], null);
  assert.equal(card.terms.cooldownDays, 13);
  assert.equal(card.terms.queueMaxDays, 0);
  assert.equal(card.terms.lossBearingDuringWait, true);
  assert.equal(card.terms.depositsPaused, false);
  assert.equal(card.daysToCash, 13);
  assert.equal(card.tiers[0].verdict, "do_not_park");
  assert.equal(card.tiers[0].blockedByWorseWait, true);
  assert.equal(card.tiers[1].verdict, "do_not_park");
  assert.equal(card.tiers[2].verdict, "do_not_park");
  assert.ok((card.tiers[2].coverMultiple ?? 0) < 5);
  assert.equal(card.feeBackedPct, null);
});

test("a Velocity market above the 90% gate does not get a finite days-to-cash", () => {
  const card = scoreVelocity(4.32, [market("USDT", 200_000, 0.95, 0.91)], null);
  assert.equal(card.terms.queueMaxDays, null);
  assert.equal(card.daysToCash, null);
  assert.equal(card.tiers[0].verdict, "do_not_park");
  assert.equal(card.tiers[2].verdict, "unavailable");
});

function market(name: string, balance: number, utilization: number, twap: number): VelocityMarket {
  return {
    index: 0,
    name,
    mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    decimals: 6,
    cooldownDays: 13,
    utilization,
    utilizationTwap: twap,
    depositsPaused: false,
    vaultUiAmount: balance,
    priceUsd: 1,
  };
}
