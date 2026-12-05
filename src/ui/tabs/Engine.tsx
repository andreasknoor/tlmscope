"use client";

import { maxOf, minOf } from "@/core/analysis/grid";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Legend, MoreHint, Tile } from "../bits";
import { LineChart } from "../charts/LineChart";
import { axisNum, clock, cssVar, num } from "../format";
import { useStore, useUnits } from "../store";
import { PhaseLegend } from "./Overview";

/** Battery 2 gives at least this much more charge than battery 1 (or the other way round): worth a note. */
const POWERBOX_UNEVEN = 1.3;
/** Below this much charge per battery the share says nothing yet (mAh). */
const POWERBOX_MIN_MAH = 50;

/** Turbine models: the turbine's run, its exhaust temperature and the fuel. Values only, no ratings. */
export function TurbineSection() {
  const t = useTranslations("engine");
  const { selected: e, settings } = useStore();
  const a = e!.a;
  const loc = settings.locale;
  const U = useUnits();
  const g = a.grid;
  const p = a.profile.available ? a.profile.value : null;
  const tb = a.turbine.available ? a.turbine.value : null;
  const flight = a.kind === "flight" && p;
  const fuel = tb?.fuel ?? null;

  const rpm = useMemo(() => [{ data: g.get("turbine.rpm", "max"), color: "--s-motor", unit: "1/min", digits: 0, fill: 0.12 }], [g]);
  const thr = g.has("turbine.throttle") ? g.get("turbine.throttle") : null;
  const egt = useMemo(() => [{ data: U.series("temp", g.get("turbine.egt", "max")), color: "--s-5", unit: U.u("temp"), digits: 0, fill: 0.1 }], [g, U]);
  const fuelFlow = g.has("turbine.fuel_flow") ? g.get("turbine.fuel_flow") : g.has("fuel.flow.a") ? g.get("fuel.flow.a") : null;
  // Fuel left as the control unit counts it; with a flow sensor too, the same from the sensor's count of fuel used.
  const fuelSeries = useMemo(() => {
    if (!g.has("fuel.left")) return [];
    const left = g.filled("fuel.left", "last");
    const out = [{ data: U.series("volume", left), color: "--s-4", unit: U.u("volume"), label: t("fuelEcu"), digits: 0, fill: 0.12 }];
    if (fuel && g.has("fuel.used.a")) {
      const used = g.filled("fuel.used.a", "last");
      out.push({ data: U.series("volume", used.map((x) => (x === null ? null : fuel.startMl - x))), color: "--s-alt", unit: U.u("volume"), label: t("fuelSensor"), digits: 0, fill: 0 });
    }
    return out;
  }, [g, U, t, fuel]);
  const volts = useMemo(() => [
    ...(g.has("turbine.voltage") ? [{ data: g.get("turbine.voltage"), color: "--s-4", unit: "V", label: t("ecuBattery"), digits: 2 }] : []),
    ...(g.has("turbine.pump_voltage") ? [{ data: g.get("turbine.pump_voltage"), color: "--s-motor", unit: "V", label: t("pump"), digits: 2 }] : []),
  ], [g, t]);
  const phases = flight ? p.phases : null;
  const legend = flight ? <PhaseLegend kinds={[...new Set(p.phases.map((x) => x.kind))]} /> : null;
  if (!tb) return null;

  return (
    <>
      <div className="grid g4">
        <Tile label={t("ran")} value={clock(tb.runningSecs)} unit={"\u00a0min"} sub={tb.maxRpm !== null ? t("maxRpm", { rpm: num(loc, tb.maxRpm, 0) }) : undefined} />
        <Tile label={t("hottest")} value={U.n("temp", tb.maxEgt)} unit={tb.maxEgt !== null ? `\u00a0${U.u("temp")}` : ""}
          sub={tb.maxEgtAt === null ? undefined : tb.maxEgtInStart ? t("inStart") : t("at", { time: clock(tb.maxEgtAt) })} />
        <Tile label={t(flight ? "leftAtLanding" : "leftAtEnd")} value={fuel ? U.n("volume", fuel.landingMl) : "–"} unit={fuel ? `\u00a0${U.u("volume")}` : ""}
          sub={fuel ? t("leftShare", { pct: num(loc, fuel.landingPct, 0), start: U.fmt("volume", fuel.startMl) }) : t("noFuel")} />
        <Tile label={t("usedInAir")} value={fuel?.usedInAirMl != null ? U.n("volume", fuel.usedInAirMl) : "–"} unit={fuel?.usedInAirMl != null ? `\u00a0${U.u("volume")}` : ""}
          sub={fuel?.perMinuteInAir != null ? t("perMinute", { flow: U.fmt("flow", fuel.perMinuteInAir) }) : !flight ? t("onlyFlights") : undefined} />
      </div>
      <p className="note">{t("noRating")}</p>
      {g.has("turbine.rpm") && (
        <LineChart syncKey={e!.key} title={t("rpm")} series={rpm} phases={phases} height={150} yMin={0} extra={legend}
          yFormat={(x) => `${axisNum(loc, x / 1000)}k`}
          readout={(i) => `${num(loc, rpm[0].data[i], 0)}\u00a0/min${thr && thr[i] !== null ? ` · ${t("throttle")} ${num(loc, thr[i], 0)}\u00a0%` : ""}`} />
      )}
      {g.has("turbine.egt") && (
        <LineChart syncKey={e!.key} title={t("egt")} series={egt} height={150} yMin={U.v("temp", 0)!} yFormat={(x) => `${axisNum(loc, x)}\u00a0${U.u("temp")}`}
          extra={<div className="sub">{t("egtHint")}</div>} />
      )}
      {fuelSeries.length > 0 && (
        <LineChart syncKey={e!.key} title={t("fuel")} series={fuelSeries} height={150} yMin={0} yFormat={(x) => `${axisNum(loc, x)}\u00a0${U.u("volume")}`}
          extra={fuelSeries.length > 1 ? <><Legend items={fuelSeries.map((x): [string, string, boolean] => [cssVar(x.color), x.label, true])} /><div className="sub">{t("fuelTwo")}</div></> : null}
          readout={(i) => `${U.fmt("volume", g.filled("fuel.left", "last")[i])}${fuelFlow && fuelFlow[i] !== null ? ` · ${U.fmt("flow", fuelFlow[i])}` : ""}`} />
      )}
      <PowerBoxSection hint={false} />
      <MoreHint items={[thr && t("moreThrottle"), volts.length > 0 && t("moreVolts"), g.has("powerbox.voltage.1") && t("morePowerBox")]} />
      {thr && (
        <div className="lv-more"><LineChart syncKey={e!.key} title={t("throttleChart")} series={[{ data: thr, color: "--s-motor", unit: "%", fill: 0.15 }]} phases={phases} height={120} yMin={0} yMax={100}
          yFormat={(x) => `${axisNum(loc, x)}\u00a0%`} extra={<div className="sub">{t("throttleHint")}</div>} /></div>
      )}
      {volts.length > 0 && (
        <div className="lv-more"><LineChart syncKey={e!.key} title={t("volts")} series={volts} height={120} yFormat={(x) => `${axisNum(loc, x)}\u00a0V`}
          extra={<Legend items={volts.map((x): [string, string, boolean] => [cssVar(x.color), x.label, true])} />} /></div>
      )}
    </>
  );
}

/** PowerBox with two batteries: charge used and lowest voltage of each, and a note when one gives much more. */
export function PowerBoxSection({ hint = true }: { hint?: boolean }) {
  const t = useTranslations("engine");
  const { selected: e, settings } = useStore();
  const loc = settings.locale;
  const g = e!.a.grid;
  const has = [1, 2].filter((k) => g.has(`powerbox.voltage.${k}`) || g.has(`powerbox.consumed.${k}`));
  const volts = has.filter((k) => g.has(`powerbox.voltage.${k}`)).map((k) => (
    { data: g.get(`powerbox.voltage.${k}`), color: k === 1 ? "--s-4" : "--s-motor", unit: "V", label: t("battery", { n: k }), digits: 2 }
  ));
  if (!has.length) return null;
  const used = (k: number) => (g.has(`powerbox.consumed.${k}`) ? maxOf(g.get(`powerbox.consumed.${k}`, "max")) : null);
  const low = (k: number) => (g.has(`powerbox.voltage.${k}`) ? minOf(g.get(`powerbox.voltage.${k}`, "min")) : null);
  const u1 = used(1), u2 = used(2);
  // The voltage chart starts a little below the lowest reading: from 0 V the two lines would be flat.
  const lows = has.map(low).filter((x): x is number => x !== null);
  const lowAll = lows.length ? Math.min(...lows) : null;
  const uneven = u1 !== null && u2 !== null && Math.max(u1, u2) >= POWERBOX_MIN_MAH && Math.max(u1, u2) / Math.max(1, Math.min(u1, u2)) >= POWERBOX_UNEVEN;
  const more = u1 !== null && u2 !== null && u2 > u1 ? 2 : 1;

  return (
    <>
      <div className="grid g4">
        {has.map((k) => (
          <Tile key={k} label={t("battery", { n: k })} value={used(k) !== null ? num(loc, used(k), 0) : "–"} unit={used(k) !== null ? "\u00a0mAh" : ""}
            sub={low(k) !== null ? t("lowest", { v: num(loc, low(k), 2) }) : undefined} />
        ))}
      </div>
      {uneven && <p className="note">{t("uneven", { more, less: more === 1 ? 2 : 1, pct: num(loc, (Math.max(u1!, u2!) / Math.min(u1!, u2!) - 1) * 100, 0) })}</p>}
      {hint && <MoreHint items={[volts.length > 0 && t("morePowerBox")]} />}
      {volts.length > 0 && (
        <div className="lv-more"><LineChart syncKey={e!.key} title={t("powerBox")} series={volts} height={120} yMin={lowAll !== null ? Math.floor(lowAll * 2) / 2 - 0.5 : undefined} yFormat={(x) => `${axisNum(loc, x)}\u00a0V`}
          extra={<Legend items={volts.map((x): [string, string, boolean] => [cssVar(x.color), x.label, true])} />} /></div>
      )}
    </>
  );
}
