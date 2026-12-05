/**
 * Small low-poly models for the replay (aircraft, stork), built in code: no model files to load.
 * Units: wingspan = 1. Nose along +x, left wing along +y, up along +z, which is the frame
 * deck.gl's SimpleMeshLayer rotates with [pitch, yaw, roll].
 */

export type V = [number, number, number];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Convex part given by its corners and its faces (corner indices, any winding), with a colour (0…1). */
export interface Part { corners: V[]; faces: number[][]; color?: V }

/**
 * Box from x0 (back) to x1 (front). The back and front ends are scaled by `back` / `front`
 * around the centre line (for a pointed nose or tail); `lift` raises the back end.
 */
export function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, back = 1, front = 1, lift = 0): Part {
  const cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  const c: V[] = [];
  for (const x of [x0, x1]) {
    const s = x === x0 ? back : front;
    for (const [yy, zz] of [[y0, z0], [y1, z0], [y1, z1], [y0, z1]] as [number, number][]) {
      c.push([x, cy + (yy - cy) * s, cz + (zz - cz) * s + (x === x0 ? lift : 0)]);
    }
  }
  return { corners: c, faces: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] };
}

/** Flat plate: a wing or tail surface, given by its convex outline in the x–y plane at height z. */
export function plate(outline: [number, number][], z: number, thick: number): Part {
  const n = outline.length;
  const corners: V[] = [...outline.map(([x, y]): V => [x, y, z - thick / 2]), ...outline.map(([x, y]): V => [x, y, z + thick / 2])];
  const faces = [[...Array(n).keys()], [...Array(n).keys()].map((i) => i + n)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, ((i + 1) % n) + n, i + n]);
  return { corners, faces };
}

/** Fin: a plate standing upright in the x–z plane. */
export function fin(outline: [number, number][], thick: number): Part {
  const p = plate(outline, 0, thick);
  return { corners: p.corners.map(([x, z, y]): V => [x, y, z]), faces: p.faces };
}

/** Move a part (for building a model from parts made around their own pivot). */
export const shift = (p: Part, d: V): Part => ({ ...p, corners: p.corners.map(([x, y, z]): V => [x + d[0], y + d[1], z + d[2]]) });
/** Turn a part about the x axis by `deg` (positive lifts +y towards +z). */
export const turnX = (p: Part, deg: number): Part => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return { ...p, corners: p.corners.map(([x, y, z]): V => [x, y * c - z * s, y * s + z * c]) };
};

/** Mirror a part to the other side (y → −y). */
export const mirror = (p: Part): Part => ({ ...p, corners: p.corners.map(([x, y, z]): V => [x, -y, z]) });
export const paint = (p: Part, color: V): Part => ({ ...p, color });

/** Triangle list with flat normals pointing outwards and colours, in the shape SimpleMeshLayer accepts. */
export function buildMesh(parts: Part[]) {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const { corners, faces, color = [1, 1, 1] } of parts) {
    const centre = corners.reduce<V>((s, c) => [s[0] + c[0] / corners.length, s[1] + c[1] / corners.length, s[2] + c[2] / corners.length], [0, 0, 0]);
    for (const f of faces) {
      const p = f.map((i) => corners[i]);
      const mid = p.reduce<V>((s, c) => [s[0] + c[0] / p.length, s[1] + c[1] / p.length, s[2] + c[2] / p.length], [0, 0, 0]);
      let nrm = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
      if (dot(nrm, sub(mid, centre)) < 0) nrm = [-nrm[0], -nrm[1], -nrm[2]];
      for (let k = 1; k < p.length - 1; k++) {
        for (const q of [p[0], p[k], p[k + 1]]) { positions.push(...q); normals.push(...nrm); colors.push(...color); }
      }
    }
  }
  return {
    positions: { value: new Float32Array(positions), size: 3 },
    normals: { value: new Float32Array(normals), size: 3 },
    colors: { value: new Float32Array(colors), size: 3 },
  };
}

export type Mesh = ReturnType<typeof buildMesh>;

/** Model aircraft: fuselage pointed at both ends, tapered wing, tail plane and fin. */
export function planeMesh(): Mesh {
  return buildMesh([
    box(-0.12, 0.3, -0.035, 0.035, -0.035, 0.04, 1, 0.45),
    box(-0.5, -0.12, -0.035, 0.035, -0.035, 0.04, 0.3, 1, 0.025),
    plate([[0.13, 0], [0.12, 0.5], [0.05, 0.5], [0.0, 0], [0.05, -0.5], [0.12, -0.5]], 0.035, 0.018),
    plate([[-0.38, 0], [-0.41, 0.17], [-0.47, 0.17], [-0.49, 0], [-0.47, -0.17], [-0.41, -0.17]], 0.045, 0.012),
    fin([[-0.38, 0.04], [-0.44, 0.19], [-0.5, 0.19], [-0.5, 0.04]], 0.012),
  ]);
}

/** Glass of the canopy and the dark metal of the nozzle (multiplied with the model colour). */
const CANOPY: V = [0.32, 0.45, 0.62];
const NOZZLE: V = [0.45, 0.45, 0.48];

/**
 * Sport jet: long fuselage with a pointed nose and side intakes, canopy, wing swept back about 35°,
 * swept tailplane and fin, nozzle at the tail. Nose at x = 0.62, nozzle exit at x = JET_NOZZLE_X.
 */
export const JET_NOZZLE_X = -0.66;
export function jetMesh(): Mesh {
  return buildMesh([
    box(0.05, 0.62, -0.045, 0.045, -0.04, 0.05, 1, 0.12),
    box(-0.6, 0.05, -0.05, 0.05, -0.045, 0.05, 0.6, 1),
    box(-0.08, 0.2, 0.045, 0.085, -0.04, 0.02, 0.8, 0.85),
    box(-0.08, 0.2, -0.085, -0.045, -0.04, 0.02, 0.8, 0.85),
    paint(box(0.16, 0.42, -0.032, 0.032, 0.045, 0.088, 0.55, 0.3), CANOPY),
    plate([[0.12, 0], [-0.23, 0.5], [-0.31, 0.5], [-0.2, 0], [-0.31, -0.5], [-0.23, -0.5]], -0.012, 0.02),
    plate([[-0.42, 0], [-0.55, 0.2], [-0.6, 0.2], [-0.56, 0], [-0.6, -0.2], [-0.55, -0.2]], 0.005, 0.012),
    fin([[-0.36, 0.05], [-0.55, 0.24], [-0.61, 0.24], [-0.59, 0.05]], 0.012),
    paint(box(JET_NOZZLE_X, -0.6, -0.032, 0.032, -0.03, 0.034), NOZZLE),
  ]);
}

const BLADE: V = [0.3, 0.3, 0.33];

/** Top of the helicopter's rotor mast and the tail rotor's hub (on the left of the fin), where the rotors turn. */
export const HELI_MAST: V = [0, 0, 0.14];
export const HELI_TAIL_ROTOR: V = [-0.66, 0.03, 0.09];

/**
 * Helicopter for the replay, rotor diameter = 1: cabin with a canopy, slim tail boom with fin and stabiliser,
 * mast and skids. The rotors are separate meshes (`heliRotorMeshes`), so they can turn.
 */
export function heliMesh(): Mesh {
  const strut = (x: number, side: 1 | -1) => box(x - 0.012, x + 0.012, side * 0.05, side * 0.07, -0.12, -0.05);
  return buildMesh([
    box(-0.14, 0.2, -0.065, 0.065, -0.06, 0.08, 0.8, 0.5),
    paint(box(0.06, 0.21, -0.05, 0.05, -0.02, 0.06, 1, 0.45), CANOPY),
    box(-0.66, -0.12, -0.018, 0.018, 0.0, 0.035, 0.55, 1, 0.01),
    fin([[-0.58, 0.03], [-0.66, 0.16], [-0.7, 0.16], [-0.68, 0.03]], 0.012),
    plate([[-0.48, 0], [-0.5, 0.09], [-0.55, 0.09], [-0.55, -0.09], [-0.5, -0.09]], 0.02, 0.01),
    box(-0.015, 0.015, -0.015, 0.015, 0.08, HELI_MAST[2]),
    strut(0.1, 1), strut(0.1, -1), strut(-0.07, 1), strut(-0.07, -1),
    box(-0.16, 0.2, 0.06, 0.08, -0.135, -0.12, 1, 1),
    box(-0.16, 0.2, -0.08, -0.06, -0.135, -0.12, 1, 1),
  ]);
}

/** Main rotor (two blades and the hub, turning about z) and tail rotor (turning about y), each around its own hub. */
export function heliRotorMeshes(): { main: Mesh; tail: Mesh; disc: Mesh } {
  const ring = (r: number): [number, number][] => [...Array(20).keys()].map((k) => [r * Math.cos((k / 20) * 2 * Math.PI), r * Math.sin((k / 20) * 2 * Math.PI)]);
  return {
    main: buildMesh([
      paint(plate([[0.5, -0.022], [0.5, 0.022], [-0.5, 0.022], [-0.5, -0.022]], 0, 0.008), BLADE),
      box(-0.035, 0.035, -0.025, 0.025, -0.012, 0.012),
    ]),
    tail: buildMesh([paint(box(-0.008, 0.008, -0.004, 0.004, -0.09, 0.09), BLADE)]),
    // The blur of the spinning rotor: a thin disc.
    disc: buildMesh([paint(plate(ring(0.5), 0, 0.002), BLADE)]),
  };
}

/** Exhaust glow: a cone one unit long from the origin backwards (−x), to be stretched with the thrust. */
export function glowMesh(): Mesh {
  return buildMesh([box(-1, 0, -0.026, 0.026, -0.026, 0.026, 0.2, 1)]);
}

const WHITE: V = [0.97, 0.97, 0.95];
const BLACK: V = [0.1, 0.1, 0.12];
const RED: V = [0.86, 0.22, 0.14];

/** Where the stork's wings join the body (left side; the right one is mirrored), and where the beak hinges. */
export const STORK_SHOULDER: V = [0.03, 0.05, 0.03];
export const STORK_BEAK_HINGE: V = [0.37, 0, 0.008];

/**
 * White stork, in three meshes so the wings can flap: body (with neck, red beak and legs
 * trailing behind) and the two wings, each with its shoulder at the origin.
 * Inner wing white, outer wing (flight feathers) black.
 */
const STORK_WING: Part[] = [
  paint(plate([[0.07, 0], [0.07, 0.24], [-0.07, 0.24], [-0.06, 0]], 0, 0.014), WHITE),
  paint(plate([[0.07, 0.24], [0.04, 0.47], [-0.02, 0.5], [-0.09, 0.44], [-0.07, 0.24]], 0, 0.012), BLACK),
];
/** Beak halves, made around the hinge so they can open (clattering). */
const BEAK_UPPER = paint(box(0, 0.16, -0.012, 0.012, 0, 0.012, 1, 0.25), RED);
const BEAK_LOWER = paint(box(0, 0.15, -0.011, 0.011, -0.012, 0, 1, 0.25), RED);

export function storkMeshes(): { body: Mesh; left: Mesh; right: Mesh; beakUpper: Mesh; beakLower: Mesh; glide: Mesh; nest: Mesh } {
  const body = storkBody();
  // A whole stork with its wings spread for gliding, for the storks circling in thermals.
  const glide = [
    ...body,
    shift(paint(BEAK_UPPER, RED), STORK_BEAK_HINGE),
    shift(paint(BEAK_LOWER, RED), STORK_BEAK_HINGE),
    ...STORK_WING.map((p) => shift(turnX(p, 5), STORK_SHOULDER)),
    ...STORK_WING.map((p) => shift(turnX(mirror(p), -5), [STORK_SHOULDER[0], -STORK_SHOULDER[1], STORK_SHOULDER[2]])),
  ];
  return {
    body: buildMesh(body),
    left: buildMesh(STORK_WING),
    right: buildMesh(STORK_WING.map(mirror)),
    beakUpper: buildMesh([BEAK_UPPER]),
    beakLower: buildMesh([BEAK_LOWER]),
    glide: buildMesh(glide),
    nest: nestMesh(),
  };
}

/** Nest of twigs: a ring of brown sticks around a darker bowl, top at z = NEST_TOP. */
export const NEST_TOP = 0.07;
function nestMesh(): Mesh {
  const browns: V[] = [[0.45, 0.31, 0.17], [0.55, 0.39, 0.22], [0.38, 0.26, 0.14]];
  const parts: Part[] = [paint(plate([...Array(10).keys()].map((k): [number, number] => [0.2 * Math.cos((k / 10) * 2 * Math.PI), 0.2 * Math.sin((k / 10) * 2 * Math.PI)]), 0.02, 0.04), [0.3, 0.21, 0.12])];
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * 2 * Math.PI;
    const stick = box(-0.09, 0.09, -0.014, 0.014, 0, 0.03 + (k % 3) * 0.01);
    // Each stick lies along the ring, turned to its place and tilted a little.
    const c = Math.cos(a + Math.PI / 2), s = Math.sin(a + Math.PI / 2);
    parts.push(paint({ ...stick, corners: stick.corners.map(([x, y, z]): V => [0.2 * Math.cos(a) + x * c - y * s, 0.2 * Math.sin(a) + x * s + y * c, z + (k % 2) * 0.012]) }, browns[k % 3]));
  }
  return buildMesh(parts);
}

function storkBody(): Part[] {
  return [
    paint(box(-0.13, 0.12, -0.06, 0.06, -0.05, 0.055, 0.55, 0.8), WHITE),
    paint(plate([[-0.12, 0], [-0.2, 0.05], [-0.23, 0], [-0.2, -0.05]], 0.01, 0.012), WHITE),
    paint(box(0.11, 0.31, -0.022, 0.022, -0.012, 0.03, 1, 0.85), WHITE),
    paint(box(0.29, 0.37, -0.035, 0.035, -0.015, 0.045), WHITE),
    // Eyes, a little larger than life so they show at map scale: a white ring with a black pupil on each side.
    ...[1, -1].flatMap((side) => [
      paint(box(0.312, 0.352, side * 0.034, side * 0.039, 0.004, 0.04), WHITE),
      paint(box(0.322, 0.346, side * 0.038, side * 0.043, 0.011, 0.033), BLACK),
    ]),
    paint(box(-0.45, -0.1, 0.017, 0.031, -0.04, -0.028, 0.7, 1), RED),
    paint(box(-0.45, -0.1, -0.031, -0.017, -0.04, -0.028, 0.7, 1), RED),
  ];
}
