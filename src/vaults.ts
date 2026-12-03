/** Adapters that are named in the product and not collected in this slice. */

export interface UncollectedVault {
  id: string;
  name: string;
  note: string;
}

export const UNCOLLECTED_VAULTS: UncollectedVault[] = [
  {
    id: "gmtrade",
    name: "GMTrade GM / GLV",
    note: "Adapter not built in this slice. No figures.",
  },
  {
    id: "velocity",
    name: "Velocity Insurance Fund",
    note: "Adapter not built in this slice. No figures. A later adapter has to read the 13-day cooldown, the 90% utilization gate, and whether new deposits are still paused.",
  },
  {
    id: "imperial",
    name: "Imperial Lending Pool",
    note: "Adapter not built in this slice. No figures. The withdraw cooldown still has to be read from the program or the Earn page.",
  },
  {
    id: "flash",
    name: "Flash Trade FLP / sFLP",
    note: "Wind-down residual. Adapter not built in this slice. No figures.",
  },
  {
    id: "adrena",
    name: "Adrena ALP",
    note: "Wind-down residual. Adapter not built in this slice. No figures.",
  },
];
