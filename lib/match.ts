import type { Brief } from "@/lib/brief";
import { unitsFor, type Listing } from "@/lib/data";

export interface Match {
  listing: Listing;
  score: number;
  fits: string[]; // what matches the brief, in plain words
  toAsk: string[]; // brief items the ad does not answer; Scout asks the agent
  misses: string[]; // brief items it clearly fails (kept out of the top 5)
}

const has = (l: Listing, re: RegExp) => re.test(`${l.title ?? ""} ${l.description} ${l.amenities.join(" ")}`);

/** Deterministic: filters to the brief, then ranks by trust, fit and price against registered deals. No LLM. */
export function matchBrief(brief: Brief) {
  const kind: "rent" | "sale" = brief.purpose === "buy" ? "sale" : "rent";
  const units = unitsFor(kind);
  const all: Match[] = [];
  for (const { listing: l } of units) {
    const fits: string[] = [], toAsk: string[] = [], misses: string[] = [];
    if (brief.beds.length) (brief.beds.includes(l.beds) ? fits : misses).push(`${l.beds === 0 ? "Studio" : `${l.beds}-bed`}`);
    if (brief.budgetMax) {
      if (l.price <= brief.budgetMax) fits.push(`AED ${l.price.toLocaleString("en-US")}, within budget`);
      else misses.push(`AED ${(l.price - brief.budgetMax).toLocaleString("en-US")} over budget`);
    }
    if (brief.furnished !== "any") {
      const f = l.furnished === "YES" || l.furnished === "PARTLY";
      if (l.furnished == null) toAsk.push("Is it furnished?");
      else ((brief.furnished === "yes") === f ? fits : misses).push(f ? "Furnished" : "Unfurnished");
    }
    for (const m of brief.mustHaves) {
      const found =
        m === "parking" ? has(l, /parking/i) :
        m === "pets" ? has(l, /pets? allowed|pet[- ]friendly/i) :
        m === "sea view" ? has(l, /sea|palm|marina view|water/i) :
        m === "high floor" ? has(l, /high floor|high level|tall level/i) :
        m === "balcony" ? has(l, /balcon/i) :
        has(l, /maid/i);
      if (found) fits.push(m[0].toUpperCase() + m.slice(1));
      else toAsk.push(m === "pets" ? "Are pets allowed?" : `Does it have ${m === "parking" ? "parking" : m === "maid's room" ? "a maid's room" : `a ${m}`}?`);
    }
    const tenanted = l.checks.some((c) => c.code === "tenanted");
    if (brief.purpose === "buy" && brief.use === "invest") {
      if (tenanted) {
        fits.push("Tenanted: rent from day one");
        toAsk.push("What is the current rent, and when does the lease end?");
      } else toAsk.push("What rent does a flat like this get?");
    } else if (brief.moveIn && brief.moveIn !== "flexible" && (tenanted || l.checks.some((c) => c.code === "available_later"))) {
      toAsk.push("Will it be free by your move-in date?");
    }
    if (brief.purpose === "buy") {
      toAsk.push("What are the yearly service charges?");
      if (brief.financing === "mortgage") toAsk.push("Is the seller fine with a mortgage buyer?");
    }
    if (brief.purpose === "rent") {
      if (has(l, /chiller[- ]?free|free chiller|chiller included/i)) fits.push("Chiller-free");
      else toAsk.push("Is it chiller-free, or is cooling billed separately?");
    }
    if (brief.purpose === "rent" && brief.household === "sharing") toAsk.push("Does the landlord allow sharing?");
    if (brief.purpose === "rent" && brief.maxCheques) toAsk.push(`Can I pay in ${brief.maxCheques} ${brief.maxCheques === 1 ? "cheque" : "cheques"}?`);
    if (l.status === "hide") misses.push("Likely misleading");

    const trust = l.status === "ok" ? 3 : l.status === "ask" ? 1.5 : 0;
    const priceScore = l.vsRegistered == null ? 0 : Math.max(-1.5, Math.min(1.5, -l.vsRegistered / 10));
    const fresh = l.ageDays != null && l.ageDays <= 30 ? 0.5 : 0;
    const score = trust * 2 + fits.length - Math.min(toAsk.length, 3) * 0.4 - misses.length * 5 + priceScore + fresh;
    all.push({ listing: l, score, fits, toAsk, misses });
  }
  all.sort((a, b) => b.score - a.score);
  const fitting = all.filter((m) => m.misses.length === 0);
  const trusted = fitting.filter((m) => m.listing.status !== "hide");
  return {
    kind,
    counts: { flats: units.length, fit: fitting.length, trusted: trusted.filter((m) => m.listing.status === "ok").length },
    top: trusted.slice(0, 5),
    more: trusted.slice(5, 15),
  };
}

export interface BriefFix {
  label: string; // button text, e.g. "Raise budget to AED 85,000"
  patch: Partial<Brief>; // what changes in the brief
  count: number; // flats that would then fit
}

export interface NoMatch {
  reason: string; // one plain sentence on why nothing fits
  fixes: BriefFix[]; // the smallest changes that bring flats back, best first
}

const shown = (brief: Brief) => matchBrief(brief).top.length > 0;
const fitCount = (brief: Brief) => {
  const m = matchBrief(brief);
  return m.top.length + m.more.length;
};
const bedLabel = (b: number, plural = false) => (b === 0 ? (plural ? "studios" : "studio") : `${b}-bed${plural ? "s" : ""}`);
const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
/** Round a budget up to a figure people actually type: 5k steps for rent, 50k for sale. */
const roundUp = (n: number, kind: "rent" | "sale") => {
  const step = kind === "rent" ? 5_000 : 50_000;
  return Math.ceil(n / step) * step;
};

/**
 * Why a brief finds nothing, and what to change. Tries relaxing each hard limit on its own
 * (budget, bedrooms, furnishing) and keeps the ones that bring flats back. Returns null when flats fit.
 */
export function explainNoMatch(brief: Brief): NoMatch | null {
  if (shown(brief)) return null;
  const kind: "rent" | "sale" = brief.purpose === "buy" ? "sale" : "rent";
  const where = kind === "rent" ? "to rent" : "for sale";
  const perYear = kind === "rent" ? " a year" : "";
  const listings = unitsFor(kind).map((u) => u.listing).filter((l) => l.status !== "hide");
  if (!listings.length) return { reason: `Princess Tower has no trusted flats ${where} right now.`, fixes: [] };

  const fixes: BriefFix[] = [];
  const add = (label: string, patch: Partial<Brief>) => {
    const count = fitCount({ ...brief, ...patch });
    if (count > 0) fixes.push({ label, patch, count });
  };

  // Bedrooms: the building simply has none of the sizes asked for.
  const have = [...new Set(listings.map((l) => l.beds))].sort((a, b) => a - b);
  const missingBeds = brief.beds.length > 0 && brief.beds.every((b) => !have.includes(b));

  // Budget: the cheapest flat that meets everything except price.
  const furnOk = (f: Listing["furnished"]) =>
    brief.furnished === "any" || f == null || (brief.furnished === "yes") === (f === "YES" || f === "PARTLY");
  const pool = listings.filter((l) => (!brief.beds.length || brief.beds.includes(l.beds)) && furnOk(l.furnished));
  const cheapest = pool.reduce<Listing | undefined>((a, l) => (!a || l.price < a.price ? l : a), undefined);
  const overBudget = !!(brief.budgetMax && cheapest && cheapest.price > brief.budgetMax);

  if (brief.budgetMax && cheapest && overBudget) add(`Raise budget to ${aed(roundUp(cheapest.price, kind))}`, { budgetMax: roundUp(cheapest.price, kind) });
  if (brief.beds.length) {
    // Nearest other sizes that fit the rest of the brief, closest first.
    const asked = Math.min(...brief.beds);
    for (const b of have.filter((b) => !brief.beds.includes(b)).sort((x, y) => Math.abs(x - asked) - Math.abs(y - asked)).slice(0, 2))
      add(`Look at ${bedLabel(b, true)}`, { beds: [b] });
  }
  if (brief.furnished !== "any") add("Any furnishing", { furnished: "any" });
  if (brief.budgetMax && !overBudget) add("Remove the budget limit", { budgetMax: null });
  fixes.sort((a, b) => b.count - a.count);

  let reason: string;
  if (missingBeds) {
    reason = `Princess Tower has no ${brief.beds.map((b) => bedLabel(b, true)).join(" or ")} ${where} right now; it has ${have.map((b) => bedLabel(b)).join(", ")} flats.`;
  } else if (overBudget && cheapest) {
    const what = brief.beds.length ? `${brief.beds.map((b) => bedLabel(b)).join(" or ")} ` : "";
    reason = `Your budget is ${aed(brief.budgetMax!)}${perYear}, but the cheapest ${brief.furnished === "yes" ? "furnished " : brief.furnished === "no" ? "unfurnished " : ""}${what}flat ${where} here is ${aed(cheapest.price)}${perYear}.`;
  } else if (brief.furnished !== "any" && !pool.length) {
    reason = `None of the matching flats here are ${brief.furnished === "yes" ? "furnished" : "unfurnished"}.`;
  } else if (matchBrief(brief).counts.fit > 0) {
    reason = "The only flats that fit look misleading, so TrueUnit is hiding them.";
  } else {
    reason = "No single flat here meets all of your limits at once.";
  }
  return { reason, fixes: fixes.slice(0, 3) };
}

/** One sentence for places that only have room for text (Scout's thread, the chat model). */
export function nothingFitsHint(brief: Brief): string {
  const n = explainNoMatch(brief);
  if (!n) return "";
  const best = n.fixes[0];
  return best ? `${n.reason} ${best.label} and ${best.count} ${best.count === 1 ? "flat fits" : "flats fit"}.` : n.reason;
}
