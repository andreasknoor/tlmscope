import type { ChannelKind, Unit } from "./types.ts";

/**
 * The channel catalogue: every canonical channel id an adapter may produce.
 * Adapters map their fields to these ids. Channels a format does not have are simply absent.
 * Ids not listed here must start with "raw:".
 */
export interface CatalogueEntry {
  id: string;
  unit: Unit;
  kind: ChannelKind;
  group: "flight" | "power" | "motor" | "battery" | "link" | "motion" | "gps" | "controls" | "status";
  label: { en: string; de: string };
  description: string;
  /**
   * The value must change while `whileVarying` changes by at least `minDelta`.
   * If it stays bit-for-bit identical for at least `minSeconds` and for at least `minShare`
   * of the channel's time span meanwhile, the samples are flagged FROZEN.
   * (Some sensors report in coarse steps, so short constant stretches are normal.)
   */
  frozenCheck?: { whileVarying: string; minDelta: number; minSeconds: number; minShare: number };
}

const loadCheck = { whileVarying: "motor_current", minDelta: 5, minSeconds: 60, minShare: 0.8 };

const e = (
  id: string, unit: Unit, group: CatalogueEntry["group"], en: string, de: string, description: string,
  extra: Partial<CatalogueEntry> = {},
): CatalogueEntry => ({ id, unit, kind: "numeric", group, label: { en, de }, description, ...extra });

const cells = [1, 2, 3, 4, 5, 6].map((n) =>
  e(`cell_voltage.${n}`, "V", "battery", `Cell ${n}`, `Zelle ${n}`, `Voltage of cell ${n}.`, { frozenCheck: loadCheck }));

export const CATALOGUE: CatalogueEntry[] = [
  // flight
  e("altitude", "m", "flight", "Height", "Höhe", "Height above the power-on point (barometric)."),
  e("climb_rate", "m/s", "flight", "Climb rate", "Steigrate", "Vertical speed, about 1 s average. Positive = climbing."),
  e("climb_rate.0_25s", "m/s", "flight", "Climb rate (0.25 s)", "Steigrate (0,25 s)", "Vertical speed over 0.25 s."),
  e("climb_rate.0_5s", "m/s", "flight", "Climb rate (0.5 s)", "Steigrate (0,5 s)", "Vertical speed over 0.5 s."),
  e("climb_rate.1_5s", "m/s", "flight", "Climb rate (1.5 s)", "Steigrate (1,5 s)", "Vertical speed over 1.5 s."),
  e("climb_rate.2_0s", "m/s", "flight", "Climb rate (2 s)", "Steigrate (2 s)", "Vertical speed over 2 s."),
  e("climb_rate.3_0s", "m/s", "flight", "Climb rate (3 s)", "Steigrate (3 s)", "Vertical speed over 3 s."),
  e("airspeed", "m/s", "flight", "Airspeed", "Fluggeschwindigkeit (Airspeed)", "Speed through the air from a pitot sensor. Not confirmed yet."),
  // power
  e("pack_voltage", "V", "power", "Battery voltage", "Akkuspannung", "Voltage of the flight battery, measured by the motor controller or, without one, by a separate voltage sensor that behaves like a flight battery.", { frozenCheck: loadCheck }),
  e("external_voltage", "V", "power", "Measured voltage", "Gemessene Spannung", "Voltage of the receiver's voltage input, when it is not known to be the flight battery."),
  e("rx_voltage", "V", "power", "Receiver voltage", "Empfängerspannung", "Supply voltage at the receiver."),
  e("bec_voltage", "V", "power", "BEC voltage", "BEC-Spannung", "Output voltage of the receiver power supply (BEC)."),
  e("bec_current", "A", "power", "BEC current", "BEC-Strom", "Current drawn from the BEC."),
  e("powerbox.voltage.1", "V", "power", "PowerBox voltage 1", "PowerBox-Spannung 1", "Voltage of the first battery at a PowerBox or a device that sends the same packet."),
  e("powerbox.voltage.2", "V", "power", "PowerBox voltage 2", "PowerBox-Spannung 2", "Voltage of the second battery at a PowerBox."),
  e("powerbox.consumed.1", "mAh", "power", "PowerBox charge used 1", "PowerBox verbrauchte Ladung 1", "Charge used from the first battery, as counted by the device."),
  e("powerbox.consumed.2", "mAh", "power", "PowerBox charge used 2", "PowerBox verbrauchte Ladung 2", "Charge used from the second battery, as counted by the device."),
  // motor
  e("motor_current", "A", "motor", "Motor current", "Motorstrom", "Current drawn by the motor, measured by the motor controller or, without one, by a separate current sensor."),
  e("consumed_mah", "mAh", "motor", "Charge used", "Verbrauchte Ladung", "Charge used since the session start. Derived from motor current unless a sensor measures it."),
  e("throttle_output", "%", "motor", "Throttle", "Gas", "Throttle as seen by the motor controller."),
  e("power_output", "%", "motor", "Power output", "Ausgangsleistung", "Output power of the motor controller in percent."),
  e("rpm_electrical", "1/min", "motor", "Motor speed (electrical)", "Motordrehzahl (elektrisch)", "Electrical rpm. Shaft rpm = electrical rpm / (poles / 2)."),
  e("rpm_shaft", "1/min", "motor", "Rotor or propeller speed", "Rotor- oder Propellerdrehzahl", "Speed worked out from the motor speed with the pole count and gear ratio set at the transmitter."),
  e("rpm_sensor", "1/min", "motor", "Speed sensor", "Drehzahlsensor", "Pulses per minute from the receiver's speed sensor. Not confirmed yet: divide by the pulses per turn (blades, magnets or pole pairs)."),
  e("temperature.external", "°C", "motor", "Temperature sensor", "Temperatursensor", "Temperature from a probe at the receiver. Where it is mounted is not in the log."),
  e("temperature.esc", "°C", "motor", "Controller temperature", "Reglertemperatur", "Temperature of the motor controller (FETs)."),
  e("temperature.bec", "°C", "motor", "BEC temperature", "BEC-Temperatur", "Temperature of the BEC."),
  e("turbine.rpm", "1/min", "motor", "Turbine speed", "Turbinendrehzahl", "Shaft speed reported by the turbine's control unit."),
  e("turbine.egt", "°C", "motor", "Exhaust temperature", "Abgastemperatur", "Exhaust gas temperature of the turbine."),
  e("turbine.throttle", "%", "motor", "Turbine throttle", "Turbinengas", "Throttle as seen by the turbine's control unit."),
  e("turbine.voltage", "V", "motor", "Turbine battery", "Turbinenakku", "Battery voltage of the turbine's control unit."),
  e("turbine.pump_voltage", "V", "motor", "Fuel pump voltage", "Spannung der Kraftstoffpumpe", "Voltage of the turbine's fuel pump."),
  e("turbine.fuel_flow", "ml/min", "motor", "Turbine fuel flow", "Kraftstofffluss der Turbine", "Fuel flow reported by the turbine's control unit."),
  e("fuel.left", "ml", "motor", "Fuel left", "Restkraftstoff", "Fuel left in the tank, worked out by the turbine's control unit."),
  e("fuel.used.a", "ml", "motor", "Fuel used A", "Verbrauchter Kraftstoff A", "Fuel used, first flow sensor."),
  e("fuel.used.b", "ml", "motor", "Fuel used B", "Verbrauchter Kraftstoff B", "Fuel used, second flow sensor."),
  e("fuel.flow.a", "ml/min", "motor", "Fuel flow A", "Kraftstofffluss A", "Fuel flow, first flow sensor."),
  e("fuel.flow.b", "ml/min", "motor", "Fuel flow B", "Kraftstofffluss B", "Fuel flow, second flow sensor."),
  // battery
  ...cells,
  e("cell_voltage_min", "V", "battery", "Lowest cell", "Niedrigste Zelle", "Lowest cell voltage reported by the battery.", { frozenCheck: loadCheck }),
  e("cell_voltage_max", "V", "battery", "Highest cell", "Höchste Zelle", "Highest cell voltage reported by the battery.", { frozenCheck: loadCheck }),
  e("temperature.battery", "°C", "battery", "Battery temperature", "Akkutemperatur", "Temperature reported by the battery."),
  // link
  e("signal_dbm", "dBm", "link", "Signal strength", "Signalstärke", "Received signal strength at the receiver."),
  e("signal_quality", "%", "link", "Signal quality", "Signalqualität", "Signal quality in percent as reported by the receiver (meaning differs per system)."),
  e("link_quality", "%", "link", "Link quality", "Verbindungsqualität", "Share of packets received (e.g. CRSF/ELRS LQ)."),
  e("frame_losses", "count", "link", "Frame losses", "Frame Losses", "Frames that no receiver got, counted since the session start.", { kind: "counter" }),
  e("holds", "count", "link", "Holds", "Holds", "Failsafe events (45 frames in a row lost on every receiver, about half a second to a second depending on the system), counted since the session start.", { kind: "counter" }),
  e("fades.a", "count", "link", "Fades main receiver (A)", "Fades Hauptempfänger (A)", "Frames the main receiver missed (both its antennas count as one) since the session start. Usually the highest of the fade counters.", { kind: "counter" }),
  e("fades.b", "count", "link", "Fades remote receiver B", "Fades Satellit B", "Frames remote receiver B missed since the session start.", { kind: "counter" }),
  e("fades.l", "count", "link", "Fades remote receiver L", "Fades Satellit L", "Frames the left remote receiver missed since the session start.", { kind: "counter" }),
  e("fades.r", "count", "link", "Fades remote receiver R", "Fades Satellit R", "Frames the right remote receiver missed since the session start.", { kind: "counter" }),
  // motion
  e("accel.x", "g", "motion", "Acceleration x", "Beschleunigung x", "Acceleration along the receiver's x axis."),
  e("accel.y", "g", "motion", "Acceleration y", "Beschleunigung y", "Acceleration along the receiver's y axis."),
  e("accel.z", "g", "motion", "Acceleration z", "Beschleunigung z", "Acceleration along the receiver's z axis."),
  e("accel.max_x", "g", "motion", "Max acceleration x", "Max. Beschleunigung x", "Peak acceleration x as tracked by the sensor."),
  e("accel.max_y", "g", "motion", "Max acceleration y", "Max. Beschleunigung y", "Peak acceleration y as tracked by the sensor."),
  e("accel.max_z", "g", "motion", "Max acceleration z", "Max. Beschleunigung z", "Peak acceleration z as tracked by the sensor."),
  e("accel.min_z", "g", "motion", "Min acceleration z", "Min. Beschleunigung z", "Lowest acceleration z as tracked by the sensor."),
  e("rotation_rate.roll", "°/s", "motion", "Roll rate", "Rollrate", "Rotation about the longitudinal axis."),
  e("rotation_rate.pitch", "°/s", "motion", "Pitch rate", "Nickrate", "Rotation about the lateral axis."),
  e("rotation_rate.yaw", "°/s", "motion", "Yaw rate", "Gierrate", "Rotation about the vertical axis. The sign gives the turn direction."),
  e("rotation_rate.max_roll", "°/s", "motion", "Max roll rate", "Max. Rollrate", "Peak roll rate as tracked by the sensor."),
  e("rotation_rate.max_pitch", "°/s", "motion", "Max pitch rate", "Max. Nickrate", "Peak pitch rate as tracked by the sensor."),
  e("rotation_rate.max_yaw", "°/s", "motion", "Max yaw rate", "Max. Gierrate", "Peak yaw rate as tracked by the sensor."),
  e("attitude.pitch", "°", "motion", "Pitch angle", "Nickwinkel", "Pitch angle from a flight controller."),
  e("attitude.roll", "°", "motion", "Roll angle", "Rollwinkel", "Roll angle from a flight controller."),
  e("attitude.yaw", "°", "motion", "Yaw angle", "Gierwinkel", "Heading-like yaw angle from a flight controller."),
  // gps
  e("gps.lat", "°", "gps", "Latitude", "Breitengrad", "Latitude, WGS84, north positive."),
  e("gps.lon", "°", "gps", "Longitude", "Längengrad", "Longitude, WGS84, east positive."),
  e("gps.altitude", "m", "gps", "GPS altitude", "GPS-Höhe", "Altitude reported by the GPS sensor. Depends on the GPS: some report the height relative to the take-off spot (equal to the vario), others an absolute altitude."),
  e("gps.satellites", "count", "gps", "Satellites", "Satelliten", "Number of satellites in use."),
  e("gps.fix", "", "gps", "GPS fix", "GPS-Fix", "Fix state.", { kind: "categorical" }),
  e("gps.hdop", "", "gps", "HDOP", "HDOP", "Horizontal dilution of precision. Lower is better."),
  e("ground_speed", "m/s", "gps", "Ground speed", "Geschwindigkeit über Grund", "Speed over ground from GPS."),
  e("heading", "°", "gps", "Course", "Kurs", "Course over ground from GPS, 0 = north."),
  // controls and status
  e("throttle_command", "%", "controls", "Throttle stick", "Gasknüppel", "Throttle stick position at the transmitter."),
  e("flight_mode", "", "status", "Flight mode", "Flugmodus", "Receiver flight mode (FM1, FM2, FM3), set by the flight mode switch; each mode can use AS3X, heading hold or SAFE.", { kind: "categorical" }),
  e("stabilization", "", "status", "Stabilization functions", "Stabilisierungsfunktionen", "Functions set up for the current flight mode, as a bit field: 1 = AS3X, 2 = SAFE, 4 = heading hold; 0 = stabilization off. Heading hold counts as set up even when its gain is turned down.", { kind: "categorical" }),
  e("as3x_gain.roll", "", "status", "AS3X gain, roll", "AS3X-Gain, Rollen", "Current AS3X gain for roll (0 = no correction), after a gain knob if one is set up."),
  e("as3x_gain.pitch", "", "status", "AS3X gain, pitch", "AS3X-Gain, Nicken", "Current AS3X gain for pitch (0 = no correction), after a gain knob if one is set up."),
  e("as3x_gain.yaw", "", "status", "AS3X gain, yaw", "AS3X-Gain, Gieren", "Current AS3X gain for yaw (0 = no correction), after a gain knob if one is set up."),
];

const byId = new Map(CATALOGUE.map((c) => [c.id, c]));

/** Catalogue entry for a channel id, or undefined for raw or unknown ids. */
export function catalogue(id: string): CatalogueEntry | undefined {
  return byId.get(id);
}

/** True for ids an adapter may use: catalogue ids, "stick.*", "switch.*" and "raw:*". */
export function isKnownChannelId(id: string): boolean {
  return byId.has(id) || id.startsWith("raw:") || id.startsWith("stick.") || id.startsWith("switch.");
}
