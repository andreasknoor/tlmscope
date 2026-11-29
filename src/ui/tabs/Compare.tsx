"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import { useRich } from "../bits";
import { CompareChart, type CompareLine } from "../charts/CompareChart";
import { jumpTo } from "../charts/sync";
import {
  choosePair, COMPARE_GROUPS, compareSeries, compareValues, correlation, QUICK_PICKS, together, windowStats,
  type CompareValue, type Pair,
} from "../compare";
import { clock, num } from "../format";
import { useStore, useUnits } from "../store";

const COLORS = ["--s-alt", "--s-motor"];
/** Decimals by the unit shown. */
const DIGITS: Record<string, number> = { V: 2, A: 1, "m/s": 1, "ft/s": 1, g: 1 };
/** A change smaller than this counts as no change (sensors report in steps far coarser). */
const FLAT = 1e-6;

/** Any one or two values of the session in one chart, with their lowest, highest and mean value in view. */
export function CompareTab() {
  const t = useTranslations("compare");
  const rich = useRich();
  const { selected: e, settings, setSettings } = useStore();
  const a = e!.a;
  const loc = settings.locale;
  const U = useUnits();
  const values = useMemo(() => compareValues(a), [a]);
  const pair = choosePair(values, settings.compare);
  const n = a.grid.n;
  const [range, setRange] = useState<[number, number]>([0, n - 1]);
  const onRange = useCallback((from: number, to: number) => setRange([from, to]), []);

  const byId = useMemo(() => new Map(values.map((v) => [v.id, v])), [values]);
  const label = useCallback((v: CompareValue) => {
    const base = v.label ? v.label[loc] : t(`derived.${v.id.slice("derived.".length)}`);
    return v.perSecond ? t("perSecond", { label: base }) : base;
  }, [loc, t]);
  /** Series and unit as shown: converted to the chosen unit system; counters per second. */
  const shown = useCallback((v: CompareValue) => {
    const si = compareSeries(a, v);
    const unit = v.perSecond ? "/s" : U.byChannel(v.id, v.unit, 0).unit;
    const data = v.perSecond ? si : si.map((x) => U.byChannel(v.id, v.unit, x).value);
    return { data, unit: unit === "count" || unit === "?" ? "" : unit };
  }, [a, U]);

  const va = pair ? byId.get(pair.a)! : null;
  const vb = pair?.b ? byId.get(pair.b)! : null;
  const lines = useMemo<CompareLine[]>(() => [va, vb].filter((v): v is CompareValue => !!v).map((v, i) => {
    const s = shown(v);
    return { data: s.data, unit: s.unit, label: label(v), color: COLORS[i], digits: DIGITS[s.unit] ?? 0 };
  }), [va, vb, shown, label]);

  if (!pair || !va) return <div className="card empty">{t("none")}</div>;

  const choose = (next: Pair) => { setSettings({ compare: next }); };
  const shared = lines.length > 1 && lines[0].unit === lines[1].unit;
  const [from, to] = range[1] < n ? range : [0, n - 1];
  const stats = lines.map((l) => windowStats(l.data, from, to));
  const fmt = (l: CompareLine, v: number) => `${num(loc, v, l.digits)}${l.unit ? ` ${l.unit}` : ""}`;
  const at = (i: number) => <button className="linkbtn" onClick={() => jumpTo(e!.key, i)}>{clock(i)}</button>;

  const verdict = (() => {
    if (lines.length < 2) return null;
    const flat = lines.filter((l, i) => stats[i] && stats[i]!.max - stats[i]!.min < FLAT).map((l) => l.label);
    if (stats.some((s) => !s)) return { text: t("noOverlap") };
    if (flat.length) return { text: rich(flat.length > 1 ? "compare.bothFlat" : "compare.flat", { label: flat[0] }) };
    const c = correlation(lines[0].data, lines[1].data, from, to);
    if (!c) return { text: t("fewSeconds") };
    return { text: rich(`compare.together.${together(c.r)}`), r: c.r, n: c.n };
  })();

  const options = (withNone: boolean, current: string | null) => (
    <>
      {withNone && <option value="">{t("noneSecond")}</option>}
      {COMPARE_GROUPS.map((g) => {
        const list = values.filter((v) => v.group === g);
        return list.length ? (
          <optgroup key={g} label={t(`groups.${g}`)}>
            {list.map((v) => <option key={v.id} value={v.id} disabled={withNone ? v.id === pair.a : v.id === current}>{label(v)}</option>)}
          </optgroup>
        ) : null;
      })}
    </>
  );
  const quick = QUICK_PICKS.filter((q) => byId.has(q.a) && byId.has(q.b));

  return (
    <>
      <div className="card cmp-pick">
        <div className="cmp-fields">
          <label className="field">
            <span className="lbl"><i style={{ background: `var(${COLORS[0]})` }} />{t("value")}</span>
            <select value={pair.a} onChange={(ev) => choose({ a: ev.target.value, b: pair.b === ev.target.value ? null : pair.b })}>{options(false, pair.b)}</select>
          </label>
          <button className="iconbtn sq" onClick={() => pair.b && choose({ a: pair.b, b: pair.a })} disabled={!pair.b} title={t("swap")} aria-label={t("swap")}>⇄</button>
          <label className="field">
            <span className="lbl"><i style={{ background: `var(${COLORS[1]})` }} />{t("with")}</span>
            <select value={pair.b ?? ""} onChange={(ev) => choose({ a: pair.a, b: ev.target.value || null })}>{options(true, pair.a)}</select>
          </label>
        </div>
        {quick.length > 0 && (
          <div className="cmp-quick">
            <span className="lbl">{t("quick")}</span>
            {quick.map((q) => (
              <button key={q.key} className="chip" aria-pressed={pair.a === q.a && pair.b === q.b} onClick={() => choose({ a: q.a, b: q.b })}>{t(`picks.${q.key}`)}</button>
            ))}
          </div>
        )}
      </div>

      <CompareChart key={`${e!.key}|${pair.a}|${pair.b}`} syncKey={e!.key} lines={lines} shared={shared} onRange={onRange} />
      <div className="card">
        <div className="cmp-stats">
          {lines.map((l, i) => {
            const s = stats[i];
            return (
              <div key={i} className="cmp-row">
                <i style={{ background: `var(${l.color})` }} /><b>{l.label}</b>
                {s ? <>
                  <span className="hint">{t("lowest")}</span> {fmt(l, s.min)} <span className="hint">{t("highest")}</span> {fmt(l, s.max)} <span className="hint">{t("mean")}</span> {fmt(l, s.mean)}
                </> : <span className="hint">{t("noValues")}</span>}
              </div>
            );
          })}
        </div>
        {verdict && <p className="cmp-verdict">{verdict.text}</p>}
        <div className="lv-more cmp-details">
          {verdict?.r !== undefined && <p>{t("correlation", { r: num(loc, verdict.r, 2), n: verdict.n! })}</p>}
          {lines.map((l, i) => stats[i] && (
            <p key={i}>{l.label}: {t("lowestAt")} {at(stats[i]!.minAt)}, {t("highestAt")} {at(stats[i]!.maxAt)}.</p>
          ))}
          <p className="hint">{t("perSecondNote")}</p>
        </div>
      </div>
    </>
  );
}
