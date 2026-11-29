"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type uPlot from "uplot";
import { axisNum, clock, cssVar, num } from "../format";
import { useStore } from "../store";
import { axis, yRange } from "./LineChart";
import { notifyCursor, register } from "./sync";
import { useThemeVersion } from "./useTheme";

export interface CompareLine {
  data: (number | null)[];
  /** CSS variable name. */
  color: string;
  label: string;
  unit: string;
  digits: number;
}

interface Props {
  syncKey: string;
  lines: CompareLine[];
  /** True when both lines have the same unit: one scale for both. */
  shared: boolean;
  /** The seconds in view, after a zoom or "show all". */
  onRange(from: number, to: number): void;
}

/**
 * One or two values over time. The second gets its own scale on the right unless both share a unit.
 * Dragging across the chart zooms into that stretch; a double-click or "Show all" shows the whole session.
 */
export function CompareChart({ syncKey, lines, shared, onRange }: Props) {
  const t = useTranslations("compare");
  const { settings } = useStore();
  const loc = settings.locale;
  const theme = useThemeVersion();
  const plotRef = useRef<HTMLDivElement>(null);
  const roRef = useRef<HTMLSpanElement>(null);
  const uRef = useRef<uPlot | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const live = useRef({ lines, onRange, loc });
  useLayoutEffect(() => {
    live.current = { lines, onRange, loc };
  });

  useEffect(() => {
    const el = plotRef.current;
    if (!el || !lines.length) return;
    let u: uPlot | null = null;
    let unregister = () => {};
    let ro: ResizeObserver | null = null;
    let cancelled = false;
    const n = lines[0].data.length;
    const fmtVal = (l: CompareLine, v: number | null | undefined) => (v == null ? "–" : `${num(loc, v, l.digits)}${l.unit ? ` ${l.unit}` : ""}`);
    if (roRef.current) roRef.current.textContent = " ";

    import("uplot").then(({ default: UPlot }) => {
      if (cancelled) return;
      const two = lines.length > 1 && !shared;
      const axisColor = (c: string) => (two ? cssVar(c) : cssVar("--ink-3"));
      const left = axis((v) => axisNum(loc, v), { size: 54 });
      left.stroke = axisColor(lines[0].color);
      const axes: uPlot.Axis[] = [axis((v) => clock(v), { size: 26 }), left];
      if (two) axes.push({ ...axis((v) => axisNum(loc, v), { size: 54, grid: false }), scale: "y2", side: 1, stroke: cssVar(lines[1].color) });
      const opts: uPlot.Options = {
        width: el.clientWidth || 600,
        height: 280,
        padding: [10, two ? 4 : 10, 0, 0],
        legend: { show: false },
        cursor: { sync: { key: syncKey }, points: { size: 7, width: 2, fill: cssVar("--surface") }, drag: { x: true, y: false, setScale: true } },
        scales: {
          x: { time: false },
          y: { range: (_u, lo, hi) => yRange(lo, hi) },
          y2: { range: (_u, lo, hi) => yRange(lo, hi) },
        },
        axes,
        series: [
          {},
          ...lines.map((l, i): uPlot.Series => ({ scale: i === 1 && two ? "y2" : "y", stroke: cssVar(l.color), width: 2, spanGaps: true, points: { show: false } })),
        ],
        hooks: {
          setScale: [
            (uu, key) => {
              if (key !== "x") return;
              const lo = Math.max(0, Math.ceil(uu.scales.x.min ?? 0));
              const hi = Math.min(n - 1, Math.floor(uu.scales.x.max ?? n - 1));
              setZoomed(lo > 0 || hi < n - 1);
              live.current.onRange(lo, Math.max(lo, hi));
            },
          ],
          setCursor: [
            (uu) => {
              const i = uu.cursor.idx;
              const cur = live.current.lines;
              if (roRef.current) roRef.current.textContent = i == null ? " " : `${clock(i)} · ${cur.map((l) => fmtVal(l, l.data[i])).join(" · ")}`;
              if (i != null) notifyCursor(syncKey, i);
            },
          ],
        },
      };
      const x = Array.from({ length: n }, (_, i) => i);
      u = new UPlot(opts, [x, ...lines.map((l) => l.data)] as uPlot.AlignedData, el);
      uRef.current = u;
      unregister = register(syncKey, u);
      ro = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (u && w && Math.abs(w - u.width) > 2) u.setSize({ width: w, height: u.height });
      });
      ro.observe(el);
    });
    return () => {
      cancelled = true;
      ro?.disconnect();
      unregister();
      u?.destroy();
      uRef.current = null;
      setZoomed(false);
    };
  }, [lines, shared, syncKey, theme, loc]);

  const showAll = () => {
    const u = uRef.current;
    if (u) u.setScale("x", { min: 0, max: (lines[0]?.data.length ?? 1) - 1 });
  };

  return (
    <div className="chart cmp">
      <div className="ch">
        <b className="cmp-legend">
          {lines.map((l, i) => (
            <span key={i}><i style={{ background: `var(${l.color})` }} />{l.label}{l.unit ? ` (${l.unit})` : ""}
              {lines.length > 1 && <small>{shared ? t("sameScale") : i === 0 ? t("leftScale") : t("rightScale")}</small>}
            </span>
          ))}
        </b>
        <span className="cmp-tools"><span className="ro" ref={roRef}> </span>{zoomed && <button className="iconbtn" onClick={showAll}>{t("showAll")}</button>}</span>
      </div>
      <div className="plot" ref={plotRef} role="img" aria-label={lines.map((l) => l.label).join(" / ")} />
      <div className="sub">{t("zoomHint")}</div>
    </div>
  );
}
