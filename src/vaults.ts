/**
 * Adapters besides JLP.
 * A field stays null when this process did not read it. Documented defaults
 * are notes, not live figures, and they are not fed to the Park test.
 */

import {
  judgeTiers,
  statusFlags,
  type ExitTerms,
  type StatusFlag,
  type TierVerdict,
} from "./scorecard.js";

export interface SourcedFigure {
  label: string;
  value: string;
  source: string;
}

export interface ScoredVault {
  kind: "scored";
  id: string;
  name: string;
  feeBackedPct: number | null;
  feeNote: string;
  daysToCash: number | null;
  terms: ExitTerms;
  tiers: TierVerdict[];
  flags: StatusFlag[];
  figures: SourcedFigure[];
  notes: string[];
}

export interface UncollectedVault {
  kind: "uncollected";
  id: string;
  name: string;
  note: string;
}

export type ListedVault = ScoredVault | UncollectedVault;

export function listedVaults(billPct: number | null): ListedVault[] {
  return [gmTrade(billPct), velocity(billPct), ...UNCOLLECTED];
}

export const UNCOLLECTED: UncollectedVault[] = [
  {
    kind: "uncollected",
    id: "imperial",
    name: "Imperial Lending Pool",
    note: "Adapter not built. No figures. The withdraw cooldown still has to be read from the program or the Earn page.",
  },
  {
    kind: "uncollected",
    id: "flash",
    name: "Flash Trade FLP / sFLP",
    note: "Wind-down residual. Adapter not built. No figures.",
  },
  {
    kind: "uncollected",
    id: "adrena",
    name: "Adrena ALP",
    note: "Wind-down residual. Adapter not built. No figures.",
  },
];

function gmTrade(billPct: number | null): ScoredVault {
  // Docs: a GM/GLV sale is immediate when reserve capacity remains, and blocked
  // with no stated upper bound when it does not. This process did not read
  // per-market capacity, so days and cover stay unknown.
  const terms: ExitTerms = {
    cooldownDays: null,
    queueMaxDays: null,
    lossBearingDuringWait: false,
    depositsPaused: null,
    closeOnly: null,
    windDown: null,
  };
  return {
    kind: "scored",
    id: "gmtrade",
    name: "GMTrade GM / GLV",
    feeBackedPct: null,
    feeNote:
      "LPs earn trading, borrow, and liquidation fees and bear trader PnL. No fee-only APY was read from GMTrade, so the yield test does not run.",
    daysToCash: null,
    terms,
    tiers: judgeTiers({ feeBackedPct: null, billPct, capacityUsd: null, terms }),
    flags: statusFlags(terms, {
      "worse-while-you-wait":
        "GMTrade docs describe an immediate pool sale when capacity remains. They do not freeze a request price. There is no Velocity-style lesser-of payout.",
      "deposits-paused": "Not read from GMTrade.",
      "close-only": "No close-only flag was read.",
      "wind-down": "Not read from GMTrade.",
    }),
    figures: [],
    notes: [
      "Exit capacity was not read. Docs say a sale that would push reserved tokens through the reserve factor, or trader PnL through MAX_PNL_FACTOR, is blocked until positions close or new deposits arrive. That wait has no sourced upper bound, so days to cash are unknown and no tier passes.",
      "Source: GMX providing-liquidity docs, which GMTrade uses for this pool design. No DefiLlama TVL.",
    ],
  };
}

function velocity(billPct: number | null): ScoredVault {
  // The lesser-of payout is the protocol rule in the current Velocity docs.
  // The 13-day figure is a documented default, set per spot market, and the
  // live value was not read. Completion can also wait past the cooldown while
  // utilization or its TWAP is above 90%. Days to cash are therefore unknown.
  const terms: ExitTerms = {
    cooldownDays: null,
    queueMaxDays: null,
    lossBearingDuringWait: true,
    depositsPaused: null,
    closeOnly: null,
    windDown: null,
  };
  return {
    kind: "scored",
    id: "velocity",
    name: "Velocity Insurance Fund",
    feeBackedPct: null,
    feeNote:
      "Docs say stakers receive the market's fee revenue with no protocol cut, and share value also falls when the fund pays a bankruptcy. Velocity's stats API returns an apy field whose unit and fee-versus-loss split are not documented, so it is not used.",
    daysToCash: null,
    terms,
    tiers: judgeTiers({ feeBackedPct: null, billPct, capacityUsd: null, terms }),
    flags: statusFlags(terms, {
      "worse-while-you-wait":
        "Official rule: the payout is the lesser of the share value frozen at the request and the share value at completion. Gains during the wait do not accrue. Losses do.",
      "deposits-paused": "Per-market insurance-fund Add pause was not read.",
      "close-only": "Not read.",
      "wind-down": "Not read. This is first-loss capital, not a documented wind-down.",
    }),
    figures: [],
    notes: [
      "Docs say the unstaking cooldown defaults to 13 days and is configured per spot market. The live unstaking period was not read, so 13 is not the days-to-cash figure.",
      "Completing the unstake is also blocked while utilization or its TWAP is above 90%. That utilization was not read, so the wait is not a sourced finite number.",
      "Source: https://docs.velocity.exchange/protocol/insurance-fund/insurance-fund-staking",
    ],
  };
}
