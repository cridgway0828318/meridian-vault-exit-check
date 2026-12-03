/**
 * Park rules for a $10,000 vault position.
 *
 * Park only when the fee-backed rate beats the U.S. Treasury 13-week bill
 * and the vault can cover at least five such exits inside a time-to-cash tier.
 * A spread under 0.25 percentage points is noise, not a beat and not a miss.
 *
 * Tiers are cumulative windows. Liquidity counts only when days-to-cash is
 * sourced and falls inside the window: Now <= 1 day, Short <= 7 days,
 * Long <= 30 days. An unsourced input does not pass.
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

export type ParkTierId = "now" | "short" | "long";

/** null means the adapter did not source the fact. Unknown does not pass. */
export interface ExitTerms {
  cooldownDays: number | null;
  /** Extra delay after the cooldown. 0 means a sourced "no queue". */
  queueMaxDays: number | null;
  /**
   * True when a requested exit forfeits later gains and still takes later losses
   * (payout is the lesser of value at request and value at completion).
   */
  lossBearingDuringWait: boolean | null;
  depositsPaused: boolean | null;
  closeOnly: boolean | null;
  windDown: boolean | null;
}

export interface TierVerdict {
  id: ParkTierId;
  label: string;
  maxDays: number;
  verdict: Verdict;
  daysToCash: number | null;
  coverMultiple: number | null;
  /** True when this tier's window includes the sourced days-to-cash. */
  countsLiquidity: boolean | null;
  blockedByWorseWait: boolean;
  reasons: string[];
}

export const PARK_TIERS: { id: ParkTierId; label: string; maxDays: number }[] = [
  { id: "now", label: "Now", maxDays: 1 },
  { id: "short", label: "Short", maxDays: 7 },
  { id: "long", label: "Long", maxDays: 30 },
];

export const WORSE_WHILE_YOU_WAIT =
  "Worse while you wait: the exit pays the lesser of the value at request and the value at completion, so gains during the wait are forfeited and losses are not. Now and Short do not Park.";

export function daysToCash(terms: ExitTerms): number | null {
  if (terms.cooldownDays == null || terms.queueMaxDays == null) return null;
  if (!Number.isFinite(terms.cooldownDays) || !Number.isFinite(terms.queueMaxDays)) return null;
  if (terms.cooldownDays < 0 || terms.queueMaxDays < 0) return null;
  return terms.cooldownDays + terms.queueMaxDays;
}

/**
 * Dollars that become cash after `daysToCash`. They count in a tier only when
 * that delay is known and no longer than the tier's window.
 * Returns null when either input is unsourced, and 0 when the delay misses the window.
 */
export function tierCapacityUsd(
  capacityUsd: number | null,
  days: number | null,
  maxDays: number,
): number | null {
  if (capacityUsd == null || days == null) return null;
  if (!Number.isFinite(capacityUsd) || !Number.isFinite(days)) return null;
  if (days <= maxDays) return capacityUsd;
  return 0;
}

export function judgeTiers(input: {
  feeBackedPct: number | null;
  billPct: number | null;
  /** Dollars withdrawable once days-to-cash has elapsed. null = not sourced. */
  capacityUsd: number | null;
  terms: ExitTerms;
}): TierVerdict[] {
  const days = daysToCash(input.terms);
  return PARK_TIERS.map((tier) => {
    const counts = days == null ? null : days <= tier.maxDays;
    const capacity = tierCapacityUsd(input.capacityUsd, days, tier.maxDays);
    const coverMultiple = capacity == null ? null : capacity / POSITION_USD;
    const base = judgePark(input.feeBackedPct, input.billPct, coverMultiple);
    const shortTier = tier.id === "now" || tier.id === "short";
    const punitive = input.terms.lossBearingDuringWait === true;
    const punitiveUnknown = input.terms.lossBearingDuringWait == null && days != null && days > 0;

    if (shortTier && punitive) {
      return {
        ...tier,
        verdict: "do_not_park" as Verdict,
        daysToCash: days,
        coverMultiple,
        countsLiquidity: counts,
        blockedByWorseWait: true,
        reasons: [WORSE_WHILE_YOU_WAIT, ...base.reasons],
      };
    }
    if (shortTier && punitiveUnknown) {
      return {
        ...tier,
        verdict: "unavailable" as Verdict,
        daysToCash: days,
        coverMultiple,
        countsLiquidity: counts,
        blockedByWorseWait: false,
        reasons: [
          "There is a sourced wait, and whether the leaver forfeits gains and still bears losses during it was not sourced. This tier does not pass.",
        ],
      };
    }
    const reasons = [...base.reasons];
    if (counts === false) {
      reasons.unshift(
        `Days to cash are ${days}, outside this ${tier.maxDays}-day window, so none of the exit capacity counts here.`,
      );
    }
    let verdict = base.verdict;
    if (verdict === "unavailable" && coverMultiple != null && coverMultiple < EXIT_COVER_MULTIPLE) {
      verdict = "do_not_park";
      reasons.unshift(
        `Exit cover inside this ${tier.maxDays}-day window is ${formatMultiple(coverMultiple)}, under ${EXIT_COVER_MULTIPLE}×.`,
      );
    }
    return {
      ...tier,
      verdict,
      daysToCash: days,
      coverMultiple,
      countsLiquidity: counts,
      blockedByWorseWait: false,
      reasons,
    };
  });
}

export interface StatusFlag {
  id: "worse-while-you-wait" | "deposits-paused" | "close-only" | "wind-down";
  label: string;
  state: "yes" | "no" | "unknown";
  detail: string;
}

export function statusFlags(terms: ExitTerms, detail: Partial<Record<StatusFlag["id"], string>> = {}): StatusFlag[] {
  const flag = (
    id: StatusFlag["id"],
    label: string,
    value: boolean | null,
    fallback: string,
  ): StatusFlag => ({
    id,
    label,
    state: value == null ? "unknown" : value ? "yes" : "no",
    detail: detail[id] ?? fallback,
  });
  return [
    flag(
      "worse-while-you-wait",
      "Worse while you wait",
      terms.lossBearingDuringWait,
      "Not sourced. Unknown does not pass Now or Short when there is a wait.",
    ),
    flag("deposits-paused", "Deposits paused", terms.depositsPaused, "Not sourced."),
    flag("close-only", "Close-only", terms.closeOnly, "Not sourced."),
    flag("wind-down", "Wind-down", terms.windDown, "Not sourced."),
  ];
}

export function prominentWarnings(flags: StatusFlag[]): string[] {
  return flags
    .filter((flag) => flag.state === "yes")
    .map((flag) => `${flag.label}. ${flag.detail}`.trim());
}
