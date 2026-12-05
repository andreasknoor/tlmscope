"use client";

import { maxOf } from "@/core/analysis/grid";
import { useTranslations } from "next-intl";
import { THRESHOLDS, type SessionAnalysis } from "@/core/analysis";
import { catalogue } from "@/core/model/catalogue";
import { RatingCard, useLevelWord, useRich } from "../bits";
import { num, volts } from "../format";
import { useStore, useUnits } from "../store";

const v = <T,>(r: { available: true; value: T } | { available: false }): T | null => (r.available ? r.value : null);

/** The levels of a card and where they come from, under its values across the full card width (the value column is narrow). */
function LevelsNote({ levels, source }: { levels: string; source?: string }) {
  const t = useTranslations("rating");
  return <><b>{t("levels")}:</b> {levels}{source && <><br />{source}</>}</>;
}

export function LinkCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const loc = useStore().settings.locale;
  const l = v(a.link);
  const o = l?.overall;
  const hold = (l?.holdsAirborne ?? 0) > 0;
  // Without height or GPS, "in the air" is an estimate from motor and movement: say so.
  const estimated = l?.holdBasis === "motion";
  const hint = !o ? "" : hold
    ? t("linkHoldHint") + (estimated ? " " + t("linkHoldEstimated") : "")
    : t(a.kind === "flight" ? "linkHintAir" : "linkHint") + (o.worst < o.level ? " " + t("linkBriefly", { level: word("link", o.worst).toLowerCase() }) : "");
  // Fades compare receivers; with a single one they equal the frame losses and are not shown.
  const reported = Object.entries(l?.fades ?? {}).filter(([, n]) => n !== undefined);
  const fades = reported.length > 1 ? reported : [];
  // Losses above the "high" level in the seconds with a strong signal: the cause is not the distance.
  const strongButLosing = !hold && !!l?.strongSignal && l.strongSignal.perMinute > THRESHOLDS.frameLossesPerMinute.steps[0];
  return (
    <RatingCard more={more} name={t("link")} level={o?.level ?? null} word={hold ? t(estimated ? "linkHoldFlight" : "linkHold") : word("link", o?.level ?? null)} hint={strongButLosing ? `${hint} ${t("linkStrongSignal")}` : hint}
      rows={l ? [
        [t("frameLosses"), l.frameLosses ?? "–"],
        [t("frameLossesPerMin"), num(loc, l.frameLossesPerMinute, 0)],
        [t(estimated ? "holdsFlight" : "holds"), l.holdsAirborne ?? "–"],
        ...fades.map(([k, n]): [string, string] => [k === "a" ? t("fadesMain") : t("fadesRemote", { antenna: k.toUpperCase() }), `${n}${l.moveRemote.includes(k as "b" | "l" | "r") ? " · " + t("moveAntenna") : ""}`]),
        [t("weakTime"), `${num(loc, (o?.weakShare ?? 0) * 100, 0)}\u00a0%`],
      ] : null} note={l ? <LevelsNote levels={t("levelsLink")} /> : undefined} />
  );
}

export function SignalCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const loc = useStore().settings.locale;
  const s = v(a.signal);
  const o = s?.overall;
  const hint = t(a.kind === "flight" ? "signalHintAir" : "signalHint") + (o && o.weakShare > 0.05 ? " " + t("signalWeakShare", { pct: num(loc, o.weakShare * 100, 0) }) : "");
  return (
    <RatingCard more={more} name={t("signal")} level={o?.level ?? null} word={word("signal", o?.level ?? null)} hint={s ? hint : ""}
      rows={s ? [[t("typical"), `${num(loc, s.medianDbm, 0)}\u00a0dBm`], [t("weakest"), `${num(loc, s.minDbm, 0)}\u00a0dBm`]] : null} note={s ? <LevelsNote levels={t("levelsSignal")} source={t("levelsSignalNote")} /> : undefined} />
  );
}

export function UsedCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations("rating");
  const tAll = useTranslations();
  const word = useLevelWord();
  const rich = useRich();
  const loc = useStore().settings.locale;
  const u = v(a.batteryUse);
  const c = v(a.charge);
  const hint = !u ? "" : u.capacityMah
    ? t("usedHint", { used: num(loc, u.usedMah, 0), capacity: u.capacityMah, source: u.capacitySource === "user" ? t("yourCapacity") : "" })
    : rich("rating.usedNoCapacity", { used: num(loc, u.usedMah, 0) });
  return (
    <RatingCard more={more} name={t("used")} level={u?.level ?? null} word={word("used", u?.level ?? null)} hint={hint}
      rows={u ? [[t("usedByMotor"), `${num(loc, u.usedMah, 0)}\u00a0mAh`], [t("cellStart"), volts(loc, c?.startCellV)], [t("cellEnd"), c?.endUnderLoad ? tAll("battery.endUnderLoad") : volts(loc, c?.endCellV)]] : null} />
  );
}

export function ConditionCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const loc = useStore().settings.locale;
  const b = v(a.batteryCondition);
  const frozen = a.issues.some((i) => i.kind === "frozen");
  return (
    <RatingCard more={more} name={t("condition")} level={b?.level ?? null} word={word("condition", b?.level ?? null)}
      hint={b ? t("conditionHint") : frozen ? t("conditionFrozen") : t("conditionNone")}
      rows={b ? [
        [t("dropAt20"), `${num(loc, b.dropAt20A, 2)}\u00a0V`],
        [t("resistance"), `${num(loc, b.resistancePerCellMilliOhm, 1)}\u00a0mΩ`],
        [t("lowestLoaded"), `${num(loc, b.lowestLoadedV, 2)}\u00a0V`],
      ] : null} note={b ? <LevelsNote source={t("levelsConditionNote")}
        levels={t("levelsCondition", { good: num(loc, b.steps[0], 1), ok: num(loc, b.steps[1], 1), tired: num(loc, b.steps[2], 1), size: b.capacityMah ? t("sizeKnown", { mah: num(loc, b.capacityMah, 0) }) : t("sizeUnknown") })} /> : undefined} />
  );
}

export function TempCard({ a }: { a: SessionAnalysis }) {
  const t = useTranslations("rating");
  const te = useTranslations("engine");
  const word = useLevelWord();
  const U = useUnits();
  const x = v(a.temperatures);
  const tb = v(a.turbine);
  // The turbine's exhaust is shown, never rated: safe values depend on the turbine.
  const egtRow: [string, string][] = tb?.maxEgt != null ? [[te("hottest"), `${U.fmt("temp", tb.maxEgt)}${tb.maxEgtInStart ? ` · ${te("inStart")}` : ""}`]] : [];
  if (!x && egtRow.length) {
    return <RatingCard name={t("temps")} level={4} neutral word={U.fmt("temp", tb!.maxEgt)} hint={te("egtCardHint")} rows={egtRow} />;
  }
  return (
    <RatingCard name={t("temps")} level={x?.level ?? null} word={word("temp", x?.level ?? null)} hint={x ? t("tempsHint") : ""}
      rows={x ? [...([[t("escMax"), x.escMaxC], [t("becMax"), x.becMaxC], [t("battMax"), x.batteryMaxC]] as const)
        // Only the sensors the model has: a missing one is left out, not shown as "–".
        .filter(([, c]) => c !== null).map(([label, c]): [string, string] => [label, U.fmt("temp", c)]), ...egtRow] : null} />
  );
}

/** Turbine models: the fuel instead of the flight battery. Described, not rated. */
export function FuelCard({ a }: { a: SessionAnalysis }) {
  const t = useTranslations("engine");
  const loc = useStore().settings.locale;
  const U = useUnits();
  const f = v(a.turbine)?.fuel ?? null;
  if (!f) return <RatingCard name={t("fuelCard")} level={null} hint={t("noFuel")} />;
  return (
    <RatingCard name={t("fuelCard")} level={4} neutral word={t("fuelWord", { pct: num(loc, f.landingPct, 0) })} hint={t("fuelCardHint")}
      rows={[
        [t(a.kind === "flight" ? "leftAtLanding" : "leftAtEnd"), U.fmt("volume", f.landingMl)],
        [t("atStart"), U.fmt("volume", f.startMl)],
        ...(f.usedInAirMl !== null ? [[t("usedInAir"), U.fmt("volume", f.usedInAirMl)] as [string, string]] : []),
        ...(f.perMinuteInAir !== null ? [[t("perMinuteShort"), U.fmt("flow", f.perMinuteInAir)] as [string, string]] : []),
      ]} />
  );
}

export function RxCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const loc = useStore().settings.locale;
  const x = v(a.receiverPower);
  return (
    <RatingCard more={more} name={t("rx")} level={x?.level ?? null} word={word("rx", x?.level ?? null)} hint={x ? t("rxHint") : ""}
      rows={x ? [[t("rxMin"), `${num(loc, x.rxMinV, 2)}\u00a0V`], [t("becMin"), `${num(loc, x.becMinV, 2)}\u00a0V`]] : null} note={x ? <LevelsNote levels={t("levelsRx")} source={t("levelsRxNote")} /> : undefined} />
  );
}

export function StyleCard({ a }: { a: SessionAnalysis }) {
  const t = useTranslations();
  const loc = useStore().settings.locale;
  const x = v(a.loads);
  const level = x ? ({ gentle: 1, moderate: 2, sporty: 3, hard: 4 } as const)[x.style] : null;
  return (
    <RatingCard name={t("rating.style")} level={level} neutral word={x ? t(`levels.style.${x.style}`) : ""} hint={x ? t(a.kind === "flight" ? "rating.styleHintAir" : "rating.styleHint") : ""}
      rows={x ? [[t("rating.maxLoad"), `${num(loc, x.maxG, 1)} g`], [t("rating.fastestRotation"), `${num(loc, x.maxRotation, 0)} °/s`]] : null} />
  );
}

export function DataCard({ a, more }: { a: SessionAnalysis; more?: React.ReactNode }) {
  const t = useTranslations();
  const level = a.issues.length ? (Math.min(...a.issues.map((i) => i.level)) as 1 | 2) : 4;
  const word = a.issues.length === 1 ? t(`issue.${a.issues[0].kind}`) : a.issues.length ? t("rating.problems", { n: a.issues.length }) : t("rating.dataOk");
  return <RatingCard more={more} name={t("rating.data")} level={level} word={word} hint={a.issues.length ? t("rating.dataBad") : t("rating.dataOkHint")} />;
}

export function EfficiencyCard({ a }: { a: SessionAnalysis }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const U = useUnits();
  const p = v(a.profile);
  const e = a.efficiency;
  return (
    <RatingCard name={t("efficiency")} level={e?.level ?? null} word={word("efficiency", e?.level ?? null)} hint={e ? t("efficiencyHint") : ""}
      rows={e && p ? [[t("thisFlight"), t("mPer100", { v: U.n("height", p.mPer100mAh), u: U.u("height") })], [t("yourUsual"), t("mPer100", { v: U.n("height", a.baseline?.efficiency), u: U.u("height") })]] : null} />
  );
}

export function ConsumptionCard({ a }: { a: SessionAnalysis }) {
  const t = useTranslations("rating");
  const word = useLevelWord();
  const { settings } = useStore();
  const p = v(a.profile);
  const c = a.consumption;
  return (
    <RatingCard name={t("consumption")} level={c?.level ?? null} word={word("consumption", c?.level ?? null)} hint={c ? t("consumptionHint") : ""}
      rows={c && p ? [[t("thisFlight"), t("mahPerMin", { v: num(settings.locale, p.mahPerMin, 0) })], [t("yourUsual"), t("mahPerMin", { v: num(settings.locale, a.baseline?.mahPerMin, 0) })]] : null} />
  );
}

export function IssueAlerts({ a }: { a: SessionAnalysis }) {
  const t = useTranslations();
  const loc = useStore().settings.locale;
  const maxA = a.grid.has("motor_current") ? Math.max(0, maxOf(a.grid.get("motor_current", "max")) ?? 0) : 0;
  return (
    <>
      {a.issues.map((i) => (
        <div key={i.kind} className="alert" style={{ borderColor: i.level === 1 ? "var(--crit)" : "var(--warn)" }}>
          <span className="ic" style={{ background: i.level === 1 ? "var(--crit)" : "var(--warn)" }}>!</span>
          <div>
            <b>{t(`issue.${i.kind}`)}</b>
            <span className="hint">
              {i.kind === "frozen"
                ? t("issue.frozenText", { amps: num(loc, maxA, 1), values: Object.entries(i.values).map(([id, val]) => `${catalogue(id)?.label[loc] ?? id} ${num(loc, val, 3)}\u00a0V`).join(", ") })
                : t(`issue.${i.kind}Text`)}
            </span>
          </div>
        </div>
      ))}
    </>
  );
}
