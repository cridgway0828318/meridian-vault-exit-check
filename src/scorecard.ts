/**
 * Park rules for a $10,000 vault position.
 *
 * Park only when the fee-backed rate beats the U.S. Treasury 13-week bill
 * and the vault can cover at least five such exits today.
 * A spread under 0.25 percentage points is noise, not a beat and not a miss.
 */

export const POSITION_USD = 10_000;
export const EXIT_COVER_MULTIPLE = 5;
export const NOISE_BAND_PT = 0.25;
export const MICRO = 1_000_000n;

export type BillComparison = "beats" | "misses" | "noise";
export type Verdict = "park" | "do_not_park" | "unavailable";

export interface BillComparisonResult {
  spreadPt: number;
  comparison: BillComparison;
}

export interface ParkJudgement {
  verdict: Verdict;
  beatsBill: boolean | null;
  coverPasses: boolean | null;
  spreadPt: number | null;
  noiseLabel: string | null;
  reasons: string[];
}

export function compareToBill(ratePct: number, billPct: number): BillComparisonResult {
  const spreadPt = ratePct - billPct;
  if (Math.abs(spreadPt) < NOISE_BAND_PT) {
    return { spreadPt, comparison: "noise" };
  }
  return { spreadPt, comparison: spreadPt > 0 ? "beats" : "misses" };
}

export function judgePark(
  feeBackedPct: number | null,
  billPct: number | null,
  coverMultiple: number | null,
): ParkJudgement {
  const spread =
    feeBackedPct != null && billPct != null ? compareToBill(feeBackedPct, billPct) : null;
  const coverPasses =
    coverMultiple != null && Number.isFinite(coverMultiple)
      ? coverMultiple >= EXIT_COVER_MULTIPLE
      : null;

  if (spread == null || coverPasses == null) {
    return {
      verdict: "unavailable",
      beatsBill: spread == null ? null : spread.comparison === "beats",
      coverPasses,
      spreadPt: spread?.spreadPt ?? null,
      noiseLabel: spread?.comparison === "noise" ? noiseText() : null,
      reasons: [
        "The Park test needs a sourced fee-backed rate, the 13-week bill, and an exit-cover multiple.",
      ],
    };
  }

  const beatsBill = spread.comparison === "beats";
  const reasons: string[] = [];
  if (spread.comparison === "noise") reasons.push(noiseText());
  if (spread.comparison === "misses") {
    reasons.push(
      `Fee-backed rate is below the 13-week bill by ${formatPt(Math.abs(spread.spreadPt))} pt.`,
    );
  }
  if (!coverPasses) {
    reasons.push(
      `Exit cover is ${formatMultiple(coverMultiple!)} at a $${POSITION_USD.toLocaleString("en-US")} position, under ${EXIT_COVER_MULTIPLE}×.`,
    );
  }
  if (beatsBill && coverPasses) {
    reasons.push(
      `Fee-backed rate beats the 13-week bill by ${formatPt(spread.spreadPt)} pt and exit cover is ${formatMultiple(coverMultiple!)}.`,
    );
  } else if (beatsBill && !coverPasses) {
    reasons.push(`Fee-backed rate beats the bill by ${formatPt(spread.spreadPt)} pt.`);
  } else if (!beatsBill && coverPasses && spread.comparison !== "noise") {
    reasons.push(`Exit cover is ${formatMultiple(coverMultiple!)}.`);
  }

  return {
    verdict: beatsBill && coverPasses ? "park" : "do_not_park",
    beatsBill,
    coverPasses,
    spreadPt: spread.spreadPt,
    noiseLabel: spread.comparison === "noise" ? noiseText() : null,
    reasons,
  };
}

export function noiseText(): string {
  return "spread under 0.25 pt, treat as noise";
}

export function continuousApyPct(aprPct: number): number {
  return (Math.exp(aprPct / 100) - 1) * 100;
}

/** True when the published APY is the compounded fee APR, within 0.05 pt. */
export function apyMatchesFeeApr(aprPct: number, apyPct: number): boolean {
  return Math.abs(continuousApyPct(aprPct) - apyPct) <= 0.05;
}

/**
 * Jupiter remove-liquidity fee, in basis points.
 * Inputs are integer micro-USD (1e6) and basis points, matching the pool's
 * integer fee schedule: base fee plus a weight tax, or minus a rebate when
 * the burn moves the custody toward its target. Multiplier scales the
 * virtual trade used only for that tax, not the dollars actually burned.
 * Returns null when the custody has no target weight.
 */
export function removalFeeBps(input: {
  initialUsdMicro: bigint;
  poolAumUsdMicro: bigint;
  targetRatioBps: bigint;
  sizeUsdMicro: bigint;
  baseFeeBps: bigint;
  taxFeeBps: bigint;
  multiplier: bigint;
}): bigint | null {
  if (input.targetRatioBps <= 0n || input.poolAumUsdMicro <= 0n) return null;
  const targetUsd = (input.poolAumUsdMicro * input.targetRatioBps) / 10_000n;
  if (targetUsd <= 0n) return null;
  const initialDiff = abs(input.initialUsdMicro - targetUsd);
  const virtual = input.multiplier * input.sizeUsdMicro;
  const next =
    input.initialUsdMicro > virtual ? input.initialUsdMicro - virtual : 0n;
  const nextDiff = abs(next - targetUsd);
  if (nextDiff < initialDiff) {
    const rebate = (input.taxFeeBps * initialDiff) / targetUsd;
    return input.baseFeeBps > rebate ? input.baseFeeBps - rebate : 0n;
  }
  const avg = (initialDiff + nextDiff) / 2n;
  const capped = avg < targetUsd ? avg : targetUsd;
  const tax = (input.taxFeeBps * capped) / targetUsd;
  return input.baseFeeBps + tax;
}

export interface CapacityResult {
  /** Null when the band cannot be computed. Zero means the path is closed. */
  capacityUsdMicro: bigint | null;
  weightRoomUsdMicro: bigint | null;
  openForPosition: boolean | null;
  reason: string | null;
}

/**
 * How many dollars can leave one custody today.
 * The band is relative: target × (1 ± buffer/10_000), which is the rule
 * Jupiter's docs describe (their example is a 50% target and a 20% buffer
 * landing at 40–60%). The live buffer is whatever the Pool account stores.
 * A withdrawal is also capped by free tokens and by every other custody's
 * maximum weight, because shrinking the pool raises the others.
 */
export function withdrawalCapacity(input: {
  tokenAumUsdMicro: bigint;
  poolAumUsdMicro: bigint;
  targetRatioBps: bigint;
  bufferBps: bigint;
  freeLiquidityUsdMicro: bigint | null;
  positionUsdMicro: bigint;
  peers: { symbol: string; aumUsdMicro: bigint; targetRatioBps: bigint }[];
}): CapacityResult {
  if (input.targetRatioBps <= 0n || input.poolAumUsdMicro <= 0n) {
    return {
      capacityUsdMicro: null,
      weightRoomUsdMicro: null,
      openForPosition: null,
      reason: "No target weight for this custody.",
    };
  }
  if (input.bufferBps < 0n || input.bufferBps > 10_000n) {
    return {
      capacityUsdMicro: null,
      weightRoomUsdMicro: null,
      openForPosition: null,
      reason: "Weight buffer from the Pool account is not usable.",
    };
  }

  const minBps = (input.targetRatioBps * (10_000n - input.bufferBps)) / 10_000n;
  const maxBps = (input.targetRatioBps * (10_000n + input.bufferBps)) / 10_000n;
  const currentBps = (input.tokenAumUsdMicro * 10_000n) / input.poolAumUsdMicro;

  let room: bigint;
  if (currentBps < minBps) {
    room = 0n;
  } else {
    const numerator = input.tokenAumUsdMicro * 10_000n - minBps * input.poolAumUsdMicro;
    const denom = 10_000n - minBps;
    room = numerator > 0n && denom > 0n ? numerator / denom : 0n;
  }

  let peerCap: bigint | null = null;
  let peerReason: string | null = null;
  for (const peer of input.peers) {
    if (peer.targetRatioBps <= 0n) continue;
    const peerMax = (peer.targetRatioBps * (10_000n + input.bufferBps)) / 10_000n;
    if (peerMax <= 0n) continue;
    const cap = input.poolAumUsdMicro - (peer.aumUsdMicro * 10_000n) / peerMax;
    if (peerCap == null || cap < peerCap) {
      peerCap = cap;
      if (cap < input.positionUsdMicro) {
        peerReason = `Withdrawing this much would push ${peer.symbol} through its maximum weight.`;
      }
    }
  }

  let capacity = room;
  if (peerCap != null && peerCap < capacity) capacity = peerCap > 0n ? peerCap : 0n;
  if (input.freeLiquidityUsdMicro == null) {
    const closed = capacity <= 0n;
    return {
      capacityUsdMicro: closed ? 0n : null,
      weightRoomUsdMicro: room,
      openForPosition: closed ? false : null,
      reason: closed
        ? currentBps < minBps
          ? "Already below the minimum weight band, so this asset cannot be redeemed."
          : peerReason
        : "Free liquidity in dollars is unavailable, so exit capacity is not stated.",
    };
  }
  if (input.freeLiquidityUsdMicro < capacity) capacity = input.freeLiquidityUsdMicro;
  if (capacity < 0n) capacity = 0n;

  const open = capacity >= input.positionUsdMicro && fitsBand(input, minBps, maxBps);
  let reason: string | null = null;
  if (!open) {
    if (currentBps < minBps) {
      reason = "Already below the minimum weight band, so this asset cannot be redeemed.";
    } else if (input.freeLiquidityUsdMicro < input.positionUsdMicro) {
      reason = "Free liquidity is below the $10,000 position.";
    } else if (peerReason && (peerCap ?? 0n) < input.positionUsdMicro) {
      reason = peerReason;
    } else {
      reason = "A $10,000 redemption would leave the pool outside its weight band.";
    }
  }

  return {
    capacityUsdMicro: capacity,
    weightRoomUsdMicro: room,
    openForPosition: open,
    reason,
  };
}

function fitsBand(
  input: {
    tokenAumUsdMicro: bigint;
    poolAumUsdMicro: bigint;
    positionUsdMicro: bigint;
  },
  minBps: bigint,
  maxBps: bigint,
): boolean {
  if (input.positionUsdMicro >= input.poolAumUsdMicro) return false;
  if (input.positionUsdMicro > input.tokenAumUsdMicro) return false;
  const nextPool = input.poolAumUsdMicro - input.positionUsdMicro;
  const nextToken = input.tokenAumUsdMicro - input.positionUsdMicro;
  const nextBps = (nextToken * 10_000n) / nextPool;
  return nextBps >= minBps && nextBps <= maxBps;
}

export function netUsdFromFeeBps(positionUsd: number, feeBps: number): number {
  return (positionUsd * (10_000 - feeBps)) / 10_000;
}

export function weightedChangePct(
  parts: { weight: number; changePct: number }[],
): number | null {
  const total = parts.reduce((sum, part) => sum + part.weight, 0);
  if (!(total > 0)) return null;
  return parts.reduce((sum, part) => sum + (part.weight / total) * part.changePct, 0);
}

function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function formatPt(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatMultiple(value: number): string {
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })}×`;
}
