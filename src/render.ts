import type { ExitPath, Scorecard } from "./jlp.js";
import type { ListedVault } from "./vaults.js";
import type { StatusFlag, TierVerdict } from "./scorecard.js";

export function renderPage(scorecard: Scorecard): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>MERIDIAN Vault Exit Check — Jupiter JLP</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,640&family=Public+Sans:wght@400;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="top">
    <div class="brand">
      <p class="eyebrow">MERIDIAN</p>
      <h1>Vault Exit Check</h1>
    </div>
    <div class="meta">
      <p>Read-only · $${usdPlain(scorecard.positionUsd)} position · Solana perp LP</p>
      <p>As of ${esc(scorecard.generatedAt)} · <a href="/?fresh=1">Reload live data</a></p>
    </div>
  </header>
  <main id="dashboard">
    <section class="verdict" data-verdict="${esc(scorecard.verdict)}">
      <p class="eyebrow">Jupiter JLP · time to cash ${scorecard.exit.daysToCash == null ? "unknown" : `${scorecard.exit.daysToCash} day${scorecard.exit.daysToCash === 1 ? "" : "s"}`}</p>
      <div class="tiers">
        ${scorecard.tiers.map((tier) => tierCard(tier)).join("")}
      </div>
      ${warningBlock(scorecard.warnings)}
      <div class="flags">${scorecard.flags.map((flag) => flagChip(flag)).join("")}</div>
      <p class="lead">${scorecard.reasons.map((reason) => esc(reason)).join(" ")}</p>
      <dl class="verdict-stats">
        <div><dt>Fee-backed</dt><dd>${pct(scorecard.yield.feeBackedPct)}</dd></div>
        <div><dt>13-week bill</dt><dd>${pct(scorecard.yield.billPct)}</dd></div>
        <div><dt>Spread</dt><dd>${spread(scorecard.yield.spreadPt)}${scorecard.noiseLabel ? `<span class="noise">${esc(scorecard.noiseLabel)}</span>` : ""}</dd></div>
        <div><dt>Days to cash</dt><dd>${scorecard.exit.daysToCash == null ? "Unknown" : String(scorecard.exit.daysToCash)}</dd></div>
      </dl>
    </section>

    <div class="columns">
      <section>
        <h3>Is the yield fee-backed?</h3>
        ${field("Fee-backed rate", pct(scorecard.yield.feeBackedPct), scorecard.yield.feeBackedBasis)}
        ${field("Advertised APY", pct(scorecard.yield.advertisedApyPct), "Jupiter /jlp-info jlpApyPct. Jupiter says this is fee-only.")}
        ${field("Fee APR", pct(scorecard.yield.feeAprPct), scorecard.yield.aprSource)}
        ${field("APY identity", identityText(scorecard.yield.identity), "Published APY versus continuous compounding of the fee APR, tolerance 0.05 pt.")}
        ${field("Protocol share", scorecard.yield.protocolSharePct == null ? "Unavailable" : pct(scorecard.yield.protocolSharePct), "On-chain Pool.fees.protocolShareBps. The fee APR is already net of this share.")}
        ${field("Emissions", scorecard.yield.emissions === "none" ? "None published" : "Unavailable", scorecard.yield.emissionsNote)}
        ${field("Trader PnL rate", "Unavailable", scorecard.yield.traderPnlNote)}
        ${field("13-week bill", pct(scorecard.yield.billPct), `${scorecard.yield.billSource}${scorecard.yield.billDate ? `, ${scorecard.yield.billDate}` : ""}. Coupon equivalent, not the bank-discount rate${scorecard.yield.billDiscountPct == null ? "" : ` (discount ${pct(scorecard.yield.billDiscountPct)})`}.`)}
        ${field("JLP price, 24h", pct(scorecard.yield.jlp24hPct), "Jupiter Price API. This is a market move, not the fee APR.")}
        ${field("Basket, 24h", pct(scorecard.yield.basket24hPct), "Custody weights from /jlp-info times Jupiter Price API 24h changes. Unavailable if a material asset has no price.")}
        ${field("24h residual", pct(scorecard.yield.residual24hPct), "JLP market move minus the basket move. One day of fees is about the APR divided by 365, so this residual is not a trader-PnL APY.")}
      </section>
      <section>
        <h3>What can leave today?</h3>
        ${field("Lockup", "None", scorecard.exit.lockup)}
        ${field("Days to cash", scorecard.exit.daysToCash == null ? "Unavailable" : `${scorecard.exit.daysToCash}`, scorecard.exit.daysNote)}
        ${field("Chosen burn", scorecard.exit.bestSymbol ?? "Unavailable", "Lowest calculated or quoted fee among paths that can take $10,000. USDC wins a tie.")}
        ${field("Redeem fee", feeText(scorecard.exit.feeBps), scorecard.exit.feeSource === "burn-quote" ? "From Jupiter /jlp/burn." : scorecard.exit.feeSource === "fee-schedule" ? "Calculated from on-chain addRemoveLiquidityBps, taxBps, and swapMultiplier. The burn route did not return a wallet-less quote." : "Unavailable")}
        ${field("Withdrawable", money(scorecard.exit.withdrawableUsd), "$10,000 after the redeem fee on the chosen path. This is not a second price source.")}
        ${field("Exit cover", multiple(scorecard.exit.coverMultiple), `Largest redeemable dollars today, divided by $${usdPlain(scorecard.positionUsd)}. Park needs at least ${5}×.`)}
        ${field("Weight buffer", scorecard.exit.bufferBps == null ? "Unavailable" : `${scorecard.exit.bufferBps.toLocaleString("en-US")} bps`, scorecard.exit.bufferSource)}
        <p class="formula">Band for each asset is target × (1 ± buffer). A burn that would leave the asset outside that band, or that exceeds free tokens (owned − locked), is closed.</p>
      </section>
    </div>

    <section>
      <h3>Redeem paths at $10,000</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Asset</th>
              <th>Weight</th>
              <th>Band</th>
              <th>Utilization</th>
              <th>Free</th>
              <th>Capacity</th>
              <th>$10k</th>
              <th>Fee</th>
              <th>Net USD</th>
            </tr>
          </thead>
          <tbody>
            ${scorecard.exit.paths.map((path) => pathRow(path)).join("")}
          </tbody>
        </table>
      </div>
      ${scorecard.exit.paths.map((path) => `<p class="path-note"><strong>${esc(path.symbol)}.</strong> ${esc(path.burnRoute)}${path.reason ? ` ${esc(path.reason)}` : ""}</p>`).join("")}
    </section>

    <section class="facts">
      <h3>Pool</h3>
      <div class="fact-grid">
        ${field("API AUM", money(scorecard.pool.apiAumUsd), "Jupiter /jlp-info")}
        ${field("On-chain AUM", money(scorecard.pool.chainAumUsd), "Pool.aumUsd")}
        ${field("Virtual price", scorecard.pool.virtualPriceUsd == null ? "Unavailable" : `$${scorecard.pool.virtualPriceUsd.toFixed(4)}`, "Jupiter /jlp-info jlpPriceUsd")}
        ${field("Chain virtual price", scorecard.pool.chainVirtualPriceUsd == null ? "Unavailable" : `$${scorecard.pool.chainVirtualPriceUsd.toFixed(4)}`, "On-chain AUM divided by JLP mint supply")}
        ${field("JLP supply", scorecard.pool.supply == null ? "Unavailable" : scorecard.pool.supply.toLocaleString("en-US", { maximumFractionDigits: 0 }), "Mint 27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4")}
        ${field("Base burn fee", scorecard.pool.baseFeeBps == null ? "Unavailable" : `${scorecard.pool.baseFeeBps} bps`, "On-chain fees.addRemoveLiquidityBps, before the weight tax or rebate")}
        ${field("Fee APR updated", scorecard.pool.feeAprUpdatedAt ?? "Unavailable", "Pool.poolApr.lastUpdated")}
        ${field("Fees in the current window", money(scorecard.pool.realizedFeeUsd), "poolApr.realizedFeeUsd. This resets when fees are redeposited, so it is not an APY.")}
      </div>
      <p class="path-note">${esc(scorecard.pool.solana)}</p>
    </section>

    <section class="gecko" id="coingecko">
      <h3>CoinGecko</h3>
      <p class="attribution">Data by Coingecko API</p>
      ${scorecard.coingecko.configured ? "" : `<p class="path-note">${esc(scorecard.coingecko.error ?? "CoinGecko is not configured.")} Prices in the yield section that are present come from Jupiter, not CoinGecko.</p>`}
      ${scorecard.coingecko.configured && scorecard.coingecko.error ? `<p class="path-note">${esc(scorecard.coingecko.error)}</p>` : ""}
      <div class="fact-grid">
        ${field("JLP price", scorecard.coingecko.jlpUsd == null ? "Unavailable" : money(scorecard.coingecko.jlpUsd), "CoinGecko on-chain price, network solana")}
        ${field("JLP, 7-day move", pct(scorecard.coingecko.jlp7dPct), "CoinGecko market chart")}
        ${field("Basket, 7-day move", pct(scorecard.coingecko.basket7dPct), "CoinGecko 7-day moves weighted by current JLP custody AUM")}
        ${field("Fee accrual, 7 days", pct(scorecard.coingecko.feeAccrual7dPct), "Fee APR × 7/365. A simple slice of the annualized fee rate, not a second measurement.")}
        ${field("7-day residual", pct(scorecard.coingecko.residual7dPct), "JLP move minus basket move minus the fee slice. This mixes trader PnL with anything else the two price sources do not share. It is not published by Jupiter.")}
      </div>
    </section>

    <section>
      <h3>Other vaults</h3>
      ${scorecard.otherVaults.map((vault) => listedVault(vault)).join("")}
    </section>

    ${scorecard.notes.length ? `<section><h3>Source notes</h3><ul class="notes">${scorecard.notes.map((note) => `<li>${esc(note)}</li>`).join("")}</ul></section>` : ""}

    <footer>
      <p>Mint <span class="mono">${esc(scorecard.vault.mint)}</span></p>
      <p>Pool <span class="mono">${esc(scorecard.vault.pool)}</span></p>
      <p>Sources: Jupiter Perps API <span class="mono">/jlp-info</span> and <span class="mono">/jlp/burn</span>, the on-chain Pool account, Jupiter Price API v3, and the U.S. Treasury Daily Treasury Bill Rates. No DefiLlama, Morpho, or Pendle. No wallet, signature, or transaction.</p>
    </footer>
  </main>
</body>
</html>`;
}

function tierCard(tier: TierVerdict): string {
  const title = tier.verdict === "park" ? "Park" : tier.verdict === "do_not_park" ? "Do not park" : "Incomplete";
  const window =
    tier.id === "now" ? "Same day, within 1 day" : tier.id === "short" ? "Within 7 days" : "Within 30 days";
  return `<article class="tier" data-tier="${tier.id}" data-verdict="${tier.verdict}">
    <p class="eyebrow">${esc(tier.label)} · ${esc(window)}</p>
    <h2>${esc(title)}</h2>
    <p>Days to cash ${tier.daysToCash == null ? "unknown" : String(tier.daysToCash)} · cover ${multiple(tier.coverMultiple)}</p>
  </article>`;
}

function flagChip(flag: StatusFlag): string {
  const text = flag.state === "yes" ? "Yes" : flag.state === "no" ? "No" : "Unknown";
  return `<span class="flag" data-state="${flag.state}" title="${esc(flag.detail)}">${esc(flag.label)}: ${text}</span>`;
}

function warningBlock(warnings: string[]): string {
  if (!warnings.length) return "";
  return `<div class="warnings"><strong>Exit warning.</strong> ${warnings.map((warning) => esc(warning)).join(" ")}</div>`;
}

function listedVault(vault: ListedVault): string {
  if (vault.kind === "uncollected") {
    return `<article class="vault-card"><h3>${esc(vault.name)}</h3><p class="path-note">Not collected. ${esc(vault.note)}</p></article>`;
  }
  return `<article class="vault-card" id="vault-${esc(vault.id)}">
    <h3>${esc(vault.name)}</h3>
    <p class="path-note">${esc(vault.feeNote)}</p>
    <div class="fact-grid">
      ${vault.figures.map((figure) => field(figure.label, esc(figure.value), figure.source)).join("")}
    </div>
    <div class="tiers">${vault.tiers.map((tier) => tierCard(tier)).join("")}</div>
    ${warningBlock(vault.flags.filter((flag) => flag.state === "yes").map((flag) => `${flag.label}. ${flag.detail}`))}
    <div class="flags">${vault.flags.map((flag) => flagChip(flag)).join("")}</div>
    ${vault.notes.map((note) => `<p class="path-note">${esc(note)}</p>`).join("")}
  </article>`;
}

function pathRow(path: ExitPath): string {
  const state = path.open == null ? "Unknown" : path.open ? "Open" : "Closed";
  return `<tr>
    <td>${esc(path.symbol)}</td>
    <td>${weightPair(path.currentWeightPct, path.targetWeightPct)}</td>
    <td>${path.minWeightPct == null ? "Unavailable" : `${path.minWeightPct.toFixed(2)}–${path.maxWeightPct?.toFixed(2)}%`}</td>
    <td>${pct(path.utilizationPct)}</td>
    <td>${money(path.freeUsd)}</td>
    <td>${money(path.capacityUsd)}</td>
    <td>${state}</td>
    <td>${feeText(path.feeBps)}</td>
    <td>${money(path.netUsd)}</td>
  </tr>`;
}

function field(label: string, value: string, source: string): string {
  return `<div class="field"><dt>${esc(label)}</dt><dd>${value}</dd><p>${esc(source)}</p></div>`;
}

function identityText(identity: Scorecard["yield"]["identity"]): string {
  if (identity === "matches") return "Matches — advertised APY is the compounded fee APR";
  if (identity === "mismatch") return "Does not match";
  return "Unavailable";
}

function feeText(bps: number | null): string {
  if (bps == null) return "Unavailable";
  return `${bps.toLocaleString("en-US")} bps · ${(bps / 100).toFixed(2)}%`;
}

function pct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function money(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

function spread(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pt`;
}

function multiple(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return `${value.toLocaleString("en-US", { maximumFractionDigits: value >= 100 ? 0 : 1 })}×`;
}

function weightPair(current: number | null, target: number | null): string {
  if (current == null || target == null) return "Unavailable";
  return `${current.toFixed(2)}% / ${target.toFixed(2)}%`;
}

function usdPlain(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}
