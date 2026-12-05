"use client";

import { useTranslations } from "next-intl";
import type { IconName } from "@/seo/content/types";
import { Alert, FeedbackLink, LEVEL_COLOR, useAirtime, useLevelWord } from "../bits";
import { DetailBack } from "../DetailLink";
import { Icon } from "../icons";
import { dayLabel, duration, timeLabel } from "../format";
import { KIND_COLOR, ModelBadge, ModelSelect, ModelTypeButton, useModelName } from "../Shell";
import { useBatteryName, useStore, type Tab } from "../store";
import { tabMarks } from "../tab-status";
import { AircraftTab } from "../tabs/Aircraft";
import { BatteryTab } from "../tabs/Battery";
import { CompareTab } from "../tabs/Compare";
import { EnergyTab } from "../tabs/Energy";
import { HeightTab } from "../tabs/Height";
import { LinkTab } from "../tabs/Link";
import { OverviewTab } from "../tabs/Overview";
import { PathTab } from "../tabs/Path";
import { RawTab } from "../tabs/Raw";

const TABS: Tab[] = ["overview", "height", "path", "energy", "battery", "link", "aircraft", "compare", "raw"];
const TAB_ICON: Record<Tab, IconName> = {
  overview: "summary", height: "height", path: "map", energy: "energy", battery: "battery", link: "radio", aircraft: "aircraft", compare: "compare", raw: "code",
};

export function SessionView() {
  const t = useTranslations();
  const { selected: e, visible, entries, models, modelFilter, setModelFilter, step, select, tab, setTab, settings, demo } = useStore();
  const batteryName = useBatteryName();
  const modelName = useModelName();
  const airtime = useAirtime();
  const word = useLevelWord();
  if (!e) return null;
  const multi = models.length > 1;
  const ownFlights = entries.filter((x) => x.model === e.model && x.a.kind === "flight");
  const nth = ownFlights.indexOf(e) + 1;
  const loc = settings.locale;
  const s = e.a.session;
  const p = e.a.profile.available ? e.a.profile.value : null;
  const pos = visible.findIndex((x) => x.key === e.key);
  const current: Tab = tab === "raw" && !settings.details ? "overview" : tab;
  const isDemo = demo && e.file.fileName.startsWith("demo-");
  const marks = tabMarks(e.a, settings.details);
  // The "!" names the ratings behind it with the words their cards use, e.g. "Radio link: Critical".
  const markNote = (k: Tab) => marks[k]?.ratings.map((r) => `${t(`rating.${r.name}`)}: ${r.word ? t(`rating.${r.word}`) : word(r.scale, r.level)}`).join(" · ");

  return (
    <>
      <div className="mpicker">
        {multi && <ModelSelect id="model-filter-phone" />}
        <div className="row">
          <button className="btn" onClick={() => step(-1)} aria-label={t("app.prevSession")}>‹</button>
          <select value={e.key} aria-label={t("app.session")} onChange={(ev) => select(ev.target.value)}>
            {[...visible].reverse().map((x) => (
              <option key={x.key} value={x.key}>
                {x.startMs !== null ? `${dayLabel(loc, x.startMs)} ${timeLabel(loc, x.startMs)}` : "?"} · {modelName(x.model)} · {t(`kind.${x.a.kind}`)}
              </option>
            ))}
          </select>
          <button className="btn" onClick={() => step(1)} aria-label={t("app.nextSession")}>›</button>
        </div>
      </div>
      <div className="shead">
        <div>
          <div className="eyebrow">
            <span className="kdot" style={{ background: KIND_COLOR[e.a.kind] }} />
            {t(`kind.${e.a.kind}`)}{nth > 0 && ownFlights.length > 1 ? ` · ${t("app.nthOfModel", { n: nth, total: ownFlights.length })}` : ""}
          </div>
          <h1><ModelTypeButton model={e.model} />{modelName(e.model)}</h1>
          {e.startMs !== null && <div className="when">{dayLabel(loc, e.startMs)}, {timeLabel(loc, e.startMs)}</div>}
          <div className="sub">
            <span className="pill">
              {e.a.kind === "flight" && p ? t(p.basis === "rotor" ? "app.rotorTime" : "app.airtime", { time: airtime(p) }) : t("app.sessionDuration", { time: duration(loc, s.durationS) })}
            </span>
            {/* Helicopters are measured by rotor time: say where the kind comes from. */}
            {e.model.type === "heli" && s.aircraft === "heli" && <span className="pill typepill"><ModelBadge model={e.model} />{t("app.typePill", { type: t("app.type.heli") })}</span>}
            {/* A kind chosen by the user is always named, so it never surprises later. */}
            {e.model.type && e.model.type !== e.model.fileType && <span className="pill typepill"><ModelBadge model={e.model} />{t("app.typeOwn", { type: t(`app.type.${e.model.type}`) })}</span>}
            {e.batteryLetter ? <span className="pill">{batteryName(e)} · {t("app.cycles", { n: s.battery?.chargeCycles ?? "?" })}</span>
              // A turbine model has no flight battery to identify.
              : e.a.kind !== "transmitter-only" && e.a.kind !== "simulator" && !s.channels.has("turbine.rpm") ? <span className="pill">{t("app.batteryNotIdentified")}</span> : null}
            {multi && modelFilter !== e.model.key && <button className="linkbtn" onClick={() => setModelFilter(e.model.key)}>{t("app.onlyModel", { name: modelName(e.model) })}</button>}
            <span className="lv-more mono">{e.file.fileName} · #{s.index} · {t("app.records", { n: Number(s.meta.records ?? 0) })}{s.meta.modelNameSource ? ` · ${t("app.nameFromFile")}` : ""}</span>
          </div>
        </div>
        <div className="navbtns">
          <button className="btn" disabled={pos <= 0} onClick={() => step(-1)}>‹ {t("app.prev")}</button>
          <button className="btn" disabled={pos >= visible.length - 1} onClick={() => step(1)}>{t("app.next")} ›</button>
        </div>
      </div>
      {isDemo && <div className="simbanner"><b>Demo</b><span className="hint">{t("app.demoBanner")}</span></div>}
      {e.a.kind === "transmitter-only" ? (
        <Alert level="info" title={t("app.transmitterOnly")}>{t("app.transmitterOnlyText")}</Alert>
      ) : e.a.kind === "simulator" && e.a.simulator ? (
        <Alert level="info" title={t("app.simulator")}>
          {t("app.simulatorText")}{" "}
          {e.a.simulator.activeS !== null
            ? t("app.simulatorTimes", { active: duration(loc, e.a.simulator.activeS), connected: duration(loc, e.a.simulator.connectedS) })
            : t("app.simulatorConnected", { connected: duration(loc, e.a.simulator.connectedS) })}
        </Alert>
      ) : (
        <>
          <div className="tabs" role="tablist">
            {TABS.map((k) => {
              const mark = marks[k];
              const note = markNote(k);
              return (
                <button key={k} role="tab" className={k === "raw" ? "lv-more" : ""} aria-selected={current === k} onClick={() => setTab(k)} title={note}>
                  <Icon name={TAB_ICON[k]} />{t(`tabs.${k}`)}
                  {mark && <span className="tmark" style={{ background: LEVEL_COLOR[mark.level] }} aria-hidden="true">!</span>}
                  {note && <span className="sr-only">{note}</span>}
                </button>
              );
            })}
          </div>
          <div className="stack" role="tabpanel">
            <DetailBack />
            {current === "overview" && <OverviewTab />}
            {current === "height" && <HeightTab />}
            {current === "path" && <PathTab />}
            {current === "energy" && <EnergyTab />}
            {current === "battery" && <BatteryTab />}
            {current === "link" && <LinkTab />}
            {current === "aircraft" && <AircraftTab />}
            {current === "compare" && <CompareTab />}
            {current === "raw" && <RawTab />}
          </div>
          <p className="fbnote">{t("feedback.tabNote")} <FeedbackLink entry="tab">{t("feedback.tabLink")}</FeedbackLink></p>
        </>
      )}
    </>
  );
}
