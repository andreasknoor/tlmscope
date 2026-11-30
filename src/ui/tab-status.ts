import type { SessionAnalysis } from "@/core/analysis";
import type { Level } from "@/core/analysis/thresholds";
import type { Tab } from "./store";

/** A rating shown on a tab: its name (`rating.<name>`), its scale of level words (`levels.<scale>`) and its level. */
export interface TabRating {
  name: "consumption" | "efficiency" | "condition" | "balance" | "link" | "signal" | "temps" | "rx";
  scale: string;
  level: Level;
  /** A word other than the level word, as the card shows it (a hold in the air). */
  word?: "linkHold" | "linkHoldFlight";
}

/** The "!" on a tab: the ratings on it that are worth a look (the two lower levels), worst first. */
export interface TabMark {
  level: Level;
  ratings: TabRating[];
}

/** Only the two lower levels mark a tab: a mark then always means "worth a look", and a good flight leaves the tabs quiet. */
export const MARK_LEVEL = 2;

/**
 * The marks of the session tabs, from the same ratings the tab's cards show, so a pilot sees where to look
 * before opening a tab. Tabs without ratings, or with only good ones, get no mark.
 */
export function tabMarks(a: SessionAnalysis, details: boolean): Partial<Record<Tab, TabMark>> {
  const val = <T,>(r: { available: true; value: T } | { available: false }): T | null => (r.available ? r.value : null);
  const r = (name: TabRating["name"], scale: string, level: Level | null | undefined, word?: TabRating["word"]): TabRating | null =>
    level != null ? { name, scale, level, ...(word ? { word } : {}) } : null;
  const flight = a.kind === "flight";
  const link = val(a.link);
  const hold = (link?.holdsAirborne ?? 0) > 0 ? (link?.holdBasis === "motion" ? "linkHoldFlight" : "linkHold") : undefined;
  const byTab: Partial<Record<Tab, (TabRating | null)[]>> = {
    // The comparison cards only appear for flights (Motor & energy shows plain tiles otherwise).
    energy: flight ? [r("consumption", "consumption", a.consumption?.level), r("efficiency", "efficiency", a.efficiency?.level)] : [],
    // The cell balance card is a detail: without details it is not on the tab, so it does not mark it.
    battery: [r("condition", "condition", val(a.batteryCondition)?.level), details ? r("balance", "balance", val(a.cellBalance)?.level) : null],
    link: [r("link", "link", link?.overall?.level, hold), r("signal", "signal", val(a.signal)?.overall?.level)],
    aircraft: [r("temps", "temp", val(a.temperatures)?.level), r("rx", "rx", val(a.receiverPower)?.level)],
  };
  const out: Partial<Record<Tab, TabMark>> = {};
  for (const [tab, list] of Object.entries(byTab) as [Tab, (TabRating | null)[]][]) {
    const weak = list.filter((x): x is TabRating => !!x && x.level <= MARK_LEVEL).sort((x, y) => x.level - y.level);
    if (weak.length) out[tab] = { level: weak[0].level, ratings: weak };
  }
  return out;
}
