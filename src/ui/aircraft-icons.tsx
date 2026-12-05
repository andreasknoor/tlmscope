import type { Session } from "@/core/model/types";

/** The kind of aircraft as the UI shows it: the session's kind, plus the jet (from turbine data, not a transmitter type). */
export type ModelType = "plane" | "glider" | "jet" | "heli" | "multirotor";
export const MODEL_TYPES: ModelType[] = ["plane", "jet", "glider", "heli", "multirotor"];

/**
 * Kind of one session, or null when the file does not say. A turbine makes a plane a jet (as in the replay); a helicopter
 * stays a helicopter. Format-neutral: the session's kind of aircraft and channel ids only.
 */
export function sessionType(s: Session): ModelType | null {
  if (s.aircraft === "heli") return "heli";
  if (s.channels.has("turbine.rpm") || s.channels.has("turbine.egt")) return "jet";
  return s.aircraft ?? null;
}

/** The most common kind among a model's sessions (sessions without one do not count); null when none says. */
export function modelType(types: (ModelType | null)[]): ModelType | null {
  const n = new Map<ModelType, number>();
  for (const t of types) if (t) n.set(t, (n.get(t) ?? 0) + 1);
  let best: ModelType | null = null;
  for (const [t, c] of n) if (best === null || c > n.get(best)!) best = t;
  return best;
}

/** Pictograms seen from above (the helicopter from the side), one colour, readable down to 12 px. */
export function TypeGlyph({ type }: { type: ModelType }) {
  switch (type) {
    case "plane":
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.6c.9 0 1.4 1 1.4 2.4v5.2l8.6 4.4v2.1l-8.6-2.5v5l2.6 1.9v1.6L12 20.8l-3.9.9v-1.6l2.6-1.9v-5L2 15.7v-2.1l8.6-4.4V4c0-1.4.5-2.4 1.4-2.4z" /></svg>;
    case "glider":
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.2c.7 0 1.1.8 1.1 2v4.9l10.4 1.2v1.6l-10.4.4v6.9l2.5 1.2v1.3H8.4v-1.3l2.5-1.2v-6.9L.5 11.9v-1.6l10.4-1.2V4.2c0-1.2.4-2 1.1-2z" /></svg>;
    case "jet":
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.2c.8 0 1.5 1.6 1.6 3.6l.3 4.3 7.6 6.3v1.9l-7.4-2.6-.2 3.1 2.6 2v1.4l-3.1-.8-1.4.9-1.4-.9-3.1.8v-1.4l2.6-2-.2-3.1-7.4 2.6v-1.9l7.6-6.3.3-4.3c.1-2 .8-3.6 1.6-3.6z" /></svg>;
    case "heli":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M2.5 4.5h15.5M10.5 4.5v3" /><path d="M14.5 11.6H21.5M21.5 8.8v4.6" /><path d="M5 19h10.5M7.5 16.2V19M12.5 16.2V19" /></g>
          <ellipse cx="9.8" cy="12" rx="5.6" ry="4.4" fill="currentColor" />
        </svg>
      );
    case "multirotor":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="2"><path d="M6.2 6.2l11.6 11.6M17.8 6.2L6.2 17.8" /><circle cx="5.3" cy="5.3" r="3.3" /><circle cx="18.7" cy="5.3" r="3.3" /><circle cx="5.3" cy="18.7" r="3.3" /><circle cx="18.7" cy="18.7" r="3.3" /></g>
          <rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1.4" fill="currentColor" />
        </svg>
      );
  }
}
