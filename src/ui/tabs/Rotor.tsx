"use client";

import { ROTOR, type SessionAnalysis } from "@/core/analysis";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Legend, Tile, useRich } from "../bits";
import { LineChart } from "../charts/LineChart";
import { jumpTo } from "../charts/sync";
import { axisNum, clock, cssVar, num, type Locale } from "../format";
import { useStore } from "../store";
import { PhaseLegend } from "./Overview";

/** Smallest sag the rotor analysis reports, in % (for the texts). */
export const SAG_PCT = Math.round(ROTOR.dipShare * 100);

const rpmText = (loc: Locale, x: number | null) => (x === null ? "–" : num(loc, Math.round(x / 10) * 10, 0));

/** The four tiles of a helicopter: rotor time, headspeed, highest current, servo power. */
export function RotorTiles({ a, airtime }: { a: SessionAnalysis; airtime: string }) {
  const t = useTranslations("heli");
  const loc = useStore().settings.locale;
  const r = a.rotor.available ? a.rotor.value : null;
  const sv = r?.servo ?? null;
  return (
    <div className="grid g4">
      <Tile label={t("rotorTime")} value={airtime} unit={"\u00a0min"} sub={t("rotorTimeSub")} />
      {r && r.shaft
        ? <Tile label={t("headspeed")} value={rpmText(loc, r.headspeed)} unit={"\u00a0/min"}
          sub={r.stages.length > 1 ? t("stages", { n: r.stages.length, list: r.stages.map((s) => rpmText(loc, s.rpm)).join(" · ") }) : t("headspeedSub")} />
        : <Tile label={t(r ? "motorSpeed" : "headspeed")} value={r?.headspeed != null ? `${axisNum(loc, r.headspeed / 1000)}k` : "–"} unit={r?.headspeed != null ? "\u00a0/min" : ""}
          sub={t(r ? "motorSpeedSub" : "noRpmShort")} />}
      <Tile label={t("peakCurrent")} value={r?.peakAmps != null ? num(loc, r.peakAmps, 0) : "–"} unit={r?.peakAmps != null ? "\u00a0A" : ""}
        sub={r?.peakWatts != null ? t("peakSub", { w: num(loc, r.peakWatts, 0) }) : undefined} />
      <Tile label={t(sv?.channel === "rx_voltage" ? "servoPowerRx" : "servoPower")} value={sv ? num(loc, sv.minV, 2) : "–"} unit={sv ? "\u00a0V" : ""}
        sub={sv ? `${t("servoLowest", { v: num(loc, sv.usualV, 2) })} · ${t("servoDips", { n: sv.dips.length })}` : undefined} />
    </div>
  );
}

/** Rotor speed over the session, with the sags marked. */
export function RotorChart({ a, syncKey, height = 170 }: { a: SessionAnalysis; syncKey: string; height?: number }) {
  const t = useTranslations("heli");
  const loc = useStore().settings.locale;
  const g = a.grid;
  const r = a.rotor.available ? a.rotor.value : null;
  const p = a.profile.available ? a.profile.value : null;
  const series = useMemo(() => (r ? [{ data: g.get(r.channel), color: "--s-motor", unit: "/min", digits: 0, fill: 0.12 }] : []), [g, r]);
  const amps = g.has("motor_current") ? g.get("motor_current") : null;
  const thrId = g.has("throttle_output") ? "throttle_output" : "throttle_command";
  const thr = g.has(thrId) ? g.get(thrId) : null;
  if (!r) return null;
  const flight = a.kind === "flight" && p;
  return (
    <LineChart syncKey={syncKey} title={t(r.shaft ? "rpmChart" : "rpmChartMotor")} series={series} height={height} yMin={0} phases={flight ? p.phases : null}
      marks={r.dips.length ? { at: r.dips.map((d) => d.at), color: "--warn", style: "tick" } : undefined}
      yFormat={(x) => (r.shaft ? axisNum(loc, x) : `${axisNum(loc, x / 1000)}k`)}
      readout={(i) => [`${num(loc, series[0].data[i], 0)}\u00a0/min`, amps?.[i] != null ? `${num(loc, amps[i], 1)}\u00a0A` : null, thr?.[i] != null ? `${num(loc, thr[i], 0)}\u00a0%` : null].filter(Boolean).join(" · ")}
      extra={<>{flight && <PhaseLegend kinds={[...new Set(p.phases.map((x) => x.kind))]} />}{r.dips.length > 0 && <Legend items={[[cssVar("--warn"), t("sagMark", { pct: SAG_PCT })]]} />}</>} />
  );
}

/** Energy tab of a helicopter: rotor speed, governor stages and the sags under load. */
export function RotorSection() {
  const t = useTranslations("heli");
  const { selected: e, settings } = useStore();
  const a = e!.a;
  const loc = settings.locale;
  const r = a.rotor.available ? a.rotor.value : null;
  if (!r) return <p className="note">{t("noRpm")}</p>;
  const top = [...r.dips].sort((x, y) => y.dropPct - x.dropPct).slice(0, 8).sort((x, y) => x.at - y.at);
  return (
    <>
      <RotorChart a={a} syncKey={e!.key} />
      {!r.shaft && <p className="note">{t("electricalHint")}</p>}
      <div className="card">
        <h3>{t("governor")}</h3>
        <div className="hint">{t("governorHint", { pct: SAG_PCT })}</div>
        {r.stages.length > 0 && (
          <p>{t("stagesText", { n: r.stages.length })}{" "}
            {r.stages.map((s) => `${rpmText(loc, s.rpm)}\u00a0/min (${clock(s.secs)}\u00a0min)`).join(" · ")}</p>
        )}
        {top.length ? (
          <div className="scroll"><table className="tbl">
            <thead><tr><th>{t("colAt")}</th><th className="r">{t("colSpeed")}</th><th className="r">{t("colAround")}</th><th className="r">{t("colDrop")}</th></tr></thead>
            <tbody>
              {top.map((d) => (
                <tr key={d.at} className="clickable" onClick={() => jumpTo(e!.key, d.at)}>
                  <td className="num">{clock(d.at)}</td>
                  <td className="r num">{rpmText(loc, d.rpm)}</td>
                  <td className="r num">{rpmText(loc, d.level)}</td>
                  <td className="r num">−{num(loc, d.dropPct, 0)}{"\u00a0"}%</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <p>{t("noSags", { pct: SAG_PCT })}</p>}
        {r.dips.length > top.length && <p className="note">{t("moreSags", { n: r.dips.length, shown: top.length })}</p>}
        <p className="note">{t("noRating")}</p>
      </div>
    </>
  );
}

/** Aircraft tab of a helicopter: the receiver's power under servo load. */
export function ServoSection() {
  const t = useTranslations("heli");
  const rich = useRich();
  const { selected: e, settings } = useStore();
  const a = e!.a;
  const loc = settings.locale;
  const sv = a.rotor.available ? a.rotor.value.servo : null;
  if (!sv) return null;
  return (
    <div className="card">
      <h3>{t("servoTitle")}</h3>
      <div className="hint">{t("servoHint")}</div>
      <p>
        {rich("heli.servoText", { min: num(loc, sv.minV, 2), at: clock(sv.minAt), usual: num(loc, sv.usualV, 2) })}{" "}
        {sv.maxBecAmps !== null && t("becAmps", { a: num(loc, sv.maxBecAmps, 1) })}
      </p>
      {sv.dips.length > 0 ? (
        <p>{t("servoDipList", { v: num(loc, ROTOR.servoDipV, 1) })}{" "}
          {sv.dips.slice(0, 10).map((d, k) => (
            <span key={d.at}>{k > 0 && " · "}<button className="linkbtn" onClick={() => jumpTo(e!.key, d.at)}>{clock(d.at)} ({num(loc, d.v, 2)}{"\u00a0"}V)</button></span>
          ))}
        </p>
      ) : <p>{t("servoNoDips", { v: num(loc, ROTOR.servoDipV, 1) })}</p>}
    </div>
  );
}
