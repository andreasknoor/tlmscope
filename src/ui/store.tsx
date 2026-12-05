"use client";

import type { ModelType } from "./aircraft-icons";
import { useTranslations } from "next-intl";
import { createContext, useContext, useMemo } from "react";
import type { LogsAnalysis, SessionAnalysis } from "@/core/analysis";
import type { LogFile } from "@/core/model/types";
import type { PageId } from "@/seo/pages";
import type { FeedbackEntry, FeedbackFrom } from "./feedback";
import type { GuideTarget } from "./views/Guides";
import type { Locale } from "./format";
import type { MapPrefs } from "./map-prefs";
import type { MyLogbook } from "./my-logbook";
import type { Theme } from "./theme";
import { makeUnits, type UnitSystem, type Units } from "./units";

export type View = "sessions" | "batteries" | "inventory";
/** The tabs of the settings dialog. */
export type SettingsTab = "display" | "batteries" | "models" | "logbook";
export type Tab = "overview" | "height" | "path" | "energy" | "battery" | "link" | "aircraft" | "compare" | "raw";

/** One aircraft model in the loaded files. */
export interface Model {
  /** `modelKey()` of the name; "" for sessions without a name. */
  key: string;
  name: string | null;
  /** CSS colour of the model's badge. */
  color: string;
  /** Kind of aircraft shown as the pictogram in the badge: the user's choice, else `fileType`; null when neither says. */
  type: ModelType | null;
  /** Kind of aircraft from the files (most common among its sessions); null when they do not say. */
  fileType: ModelType | null;
  /** Number of sessions of this model. */
  sessions: number;
}

/** One session of one file, as shown in the list. */
export interface Entry {
  key: string;
  fileIndex: number;
  file: LogFile;
  a: SessionAnalysis;
  startMs: number | null;
  /** Battery letter (A, B, …) by first use, if the session has a battery identity. */
  batteryLetter: string | null;
  model: Model;
}

export interface Settings {
  details: boolean;
  /** True once the details were switched on; the hints that point to them then stay away. */
  detailsTried: boolean;
  locale: Locale;
  filter: "flights" | "all";
  theme: Theme;
  units: UnitSystem;
  /** Battery capacity (mAh) per model, keyed by `modelKey()`, for batteries that do not report one. */
  capacities: Record<string, number>;
  /** Capacity for models without their own entry; null for none. */
  defaultCapacityMah: number | null;
  /** The user's own names for smart batteries, keyed by battery ID. */
  batteryNames: Record<string, string>;
  /** Map options on the flight path page, kept between flights. */
  map: MapPrefs;
  /** "My logbook" records the opened files (off unless the user switches it on). */
  logbook: boolean;
  /** Ask before a model is counted in the logbook (else every new model counts). */
  logbookAsk: boolean;
  /** True once the hint that points to the logbook was used; it then stays away. */
  logbookHintSeen: boolean;
  /** The user's own kind of aircraft per model, keyed by `modelKey()`: changes only the pictogram, never the analysis. */
  modelTypes: Record<string, ModelType>;
  /** The two values last shown on the Compare tab, by channel id; used again where a session has them. */
  compare: { a: string; b: string | null } | null;
}

/** Longest battery name accepted. */
export const MAX_BATTERY_NAME = 40;

/** A plausible battery capacity in mAh. */
export const isCapacity = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 50 && v <= 100000;

/** Where a tab was opened from (an overview card). */
export interface Detail {
  /** Session the link was used in; the bar shows only there. */
  key: string;
  label: string;
  /** What is shown at the cursor, e.g. "weakest point at 3:38, −84 dBm"; null when there is no single moment. */
  text: string | null;
}

export interface Store {
  files: LogFile[];
  analysis: LogsAnalysis | null;
  entries: Entry[];
  selected: Entry | null;
  view: View;
  tab: Tab;
  settings: Settings;
  /** The session list filter in effect: the saved choice, or "all" for now after opening a session that is not a flight. */
  filter: Settings["filter"];
  /** Sets and saves the filter. */
  setFilter(f: Settings["filter"]): void;
  /** Models in the loaded files, in order of first session. */
  models: Model[];
  /** Key of the model the session list is limited to; null for all models. */
  modelFilter: string | null;
  setModelFilter(key: string | null): void;
  /** True when the loaded files include the synthetic demo. */
  demo: boolean;
  setTab(t: Tab): void;
  /** Opens a tab from a link in the overview; the page shows where it came from and a way back. */
  openDetail(tab: Tab, detail: Detail, at: number | null): void;
  /** The link the current tab was opened from, for the way back; null when the tab was chosen directly. */
  detail: Detail | null;
  select(key: string, tab?: Tab): void;
  step(delta: number): void;
  go(view: View): void;
  setSettings(patch: Partial<Settings>): void;
  addFiles(files: File[]): void;
  loadDemo(): void;
  /** Closes one file; closing the last one returns to the start screen. */
  closeFile(fileName: string): void;
  /** Closes all files and returns to the start screen. */
  closeAll(): void;
  /** Opens the files of the last "close all files" again, within a few seconds of closing. */
  undoClose(): void;
  /** Opens the guides in the app, on the given guide (default: help) and optionally a question on it. */
  openHelp(page?: PageId, anchor?: string): void;
  /** The guide the help shows; null until the help is first opened. */
  helpTarget: GuideTarget | null;
  setHelpTarget(t: GuideTarget): void;
  /** Opens the settings, on the given tab (default: the one shown last). */
  openSettings(tab?: SettingsTab): void;
  settingsTab: SettingsTab;
  setSettingsTab(tab: SettingsTab): void;
  /** Opens the feedback dialog; `detail` is a fixed word such as the kind of file error. */
  openFeedback(entry: FeedbackEntry, detail?: string): void;
  /** Where the open feedback dialog was started from; null while it is closed. */
  feedbackFrom: FeedbackFrom | null;
  closeFeedback(): void;
  visible: Entry[];
  /** "My logbook" as stored (empty when never switched on). */
  book: MyLogbook;
  /** Loaded models the logbook still has to ask about. */
  bookPending: Model[];
  /** Count a model in the logbook, or leave it out (logs of other pilots). */
  bookDecide(model: Model | { key: string; name: string | null }, on: boolean): void;
  bookFileOn(file: string, on: boolean): void;
  /** Deletes the stored logbook. */
  bookClear(): void;
  /** Joins a backup file; returns the number of sessions added, or null when the file is not a logbook. */
  bookImport(text: string): number | null;
  openLogbook(): void;
}

export const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error("useStore outside of StoreContext");
  return s;
}

/** Unit conversion and formatting for the chosen unit system and language. */
export function useUnits(): Units {
  const { settings } = useStore();
  return useMemo(() => makeUnits(settings.units, settings.locale), [settings.units, settings.locale]);
}

/** Name of an entry's battery: the user's own name, else "Battery A" (letter by first use); null without an identified battery. */
export function useBatteryName(): (e: Entry) => string | null {
  const { settings } = useStore();
  const t = useTranslations("battery");
  return (e) => {
    const id = e.a.session.battery?.id;
    if (!id || !e.batteryLetter) return null;
    return settings.batteryNames[id] ?? t("name", { letter: e.batteryLetter });
  };
}
