import { evaluateCadPart, outputOf, type Brep } from '@barocss/cad';
import * as CadPlugin from '@barocss/cad/plugin';

export interface TSlotProfileSpec {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly standard: string;
  readonly dimensionsMm: Readonly<{
    readonly width: number;
    readonly height: number;
    readonly slotOpening: number;
    readonly slotDepth: number;
    readonly boreDiameter: number;
  }>;
  readonly outerLoop2d: readonly (readonly [number, number])[];
  readonly innerLoops2d: readonly (readonly (readonly [number, number])[])[];
  readonly areaMm2: number;
  readonly momentOfInertiaMm4: readonly [number, number];
  readonly metadata: Readonly<{
    readonly alloy: string;
    readonly finish: string;
    readonly linearMassKgPerM: number;
  }>;
}

/** Build an exact symmetric 4-sided T-slot outer polygon centered at `(0, 0)`. */
function buildTSlotOuterLoop(w: number, h: number, slotW: number, slotD: number): readonly (readonly [number, number])[] {
  const hw = w / 2;
  const hh = h / 2;
  const hs = slotW / 2;
  const c = Math.min(1.5, w * 0.05);
  return Object.freeze([
    // Bottom edge (-Y) with centered T-slot recess
    [-hw + c, -hh],
    [-hs, -hh],
    [-hs, -hh + slotD],
    [hs, -hh + slotD],
    [hs, -hh],
    [hw - c, -hh],
    // Right edge (+X)
    [hw, -hh + c],
    [hw, -hs],
    [hw - slotD, -hs],
    [hw - slotD, hs],
    [hw, hs],
    [hw, hh - c],
    // Top edge (+Y)
    [hw - c, hh],
    [hs, hh],
    [hs, hh - slotD],
    [-hs, hh - slotD],
    [-hs, hh],
    [-hw + c, hh],
    // Left edge (-X)
    [-hw, hh - c],
    [-hw, hs],
    [-hw + slotD, hs],
    [-hw + slotD, -hs],
    [-hw, -hs],
    [-hw, -hh + c],
  ].map(([x, y]) => Object.freeze([Number(x.toFixed(4)), Number(y.toFixed(4))] as const)));
}

function buildSquareBoreLoop(r: number): readonly (readonly [number, number])[] {
  const pts: (readonly [number, number])[] = [];
  const n = 12;
  for (let i = 0; i < n; i += 1) {
    // CW winding for inner hole loop
    const theta = (-i * Math.PI * 2) / n;
    pts.push(Object.freeze([Number((r * Math.cos(theta)).toFixed(4)), Number((r * Math.sin(theta)).toFixed(4))] as const));
  }
  return Object.freeze(pts);
}

export const ALUMINUM_8020_PROFILES: readonly TSlotProfileSpec[] = Object.freeze([
  Object.freeze({
    id: 't-slot-2020',
    name: '2020 Metric T-Slot (6 mm slot)',
    family: 't-slot',
    standard: '80/20 Metric 20-Series',
    dimensionsMm: Object.freeze({ width: 20, height: 20, slotOpening: 6.0, slotDepth: 5.2, boreDiameter: 5.0 }),
    outerLoop2d: buildTSlotOuterLoop(20, 20, 6.0, 5.2),
    innerLoops2d: Object.freeze([buildSquareBoreLoop(2.5)]),
    areaMm2: 184.0,
    momentOfInertiaMm4: Object.freeze([7_100, 7_100] as const),
    metadata: Object.freeze({ alloy: '6063-T5', finish: 'Clear Anodized', linearMassKgPerM: 0.5 }),
  }),
  Object.freeze({
    id: 't-slot-2040',
    name: '2040 Metric T-Slot (6 mm slot)',
    family: 't-slot',
    standard: '80/20 Metric 20-Series',
    dimensionsMm: Object.freeze({ width: 40, height: 20, slotOpening: 6.0, slotDepth: 5.2, boreDiameter: 5.0 }),
    outerLoop2d: buildTSlotOuterLoop(40, 20, 6.0, 5.2),
    innerLoops2d: Object.freeze([buildSquareBoreLoop(2.5)]),
    areaMm2: 342.0,
    momentOfInertiaMm4: Object.freeze([51_200, 14_100] as const),
    metadata: Object.freeze({ alloy: '6063-T5', finish: 'Clear Anodized', linearMassKgPerM: 0.92 }),
  }),
  Object.freeze({
    id: 't-slot-3030',
    name: '3030 Metric T-Slot (8 mm slot)',
    family: 't-slot',
    standard: '80/20 Metric 30-Series',
    dimensionsMm: Object.freeze({ width: 30, height: 30, slotOpening: 8.0, slotDepth: 8.0, boreDiameter: 6.8 }),
    outerLoop2d: buildTSlotOuterLoop(30, 30, 8.0, 8.0),
    innerLoops2d: Object.freeze([buildSquareBoreLoop(3.4)]),
    areaMm2: 346.0,
    momentOfInertiaMm4: Object.freeze([28_400, 28_400] as const),
    metadata: Object.freeze({ alloy: '6063-T5', finish: 'Clear Anodized', linearMassKgPerM: 0.94 }),
  }),
  Object.freeze({
    id: 't-slot-4040',
    name: '4040 Metric T-Slot (8 mm slot)',
    family: 't-slot',
    standard: '80/20 Metric 40-Series',
    dimensionsMm: Object.freeze({ width: 40, height: 40, slotOpening: 8.2, slotDepth: 11.0, boreDiameter: 10.2 }),
    outerLoop2d: buildTSlotOuterLoop(40, 40, 8.2, 11.0),
    innerLoops2d: Object.freeze([buildSquareBoreLoop(5.1)]),
    areaMm2: 598.0,
    momentOfInertiaMm4: Object.freeze([89_500, 89_500] as const),
    metadata: Object.freeze({ alloy: '6063-T6', finish: 'Clear Anodized', linearMassKgPerM: 1.62 }),
  }),
]);

export const ALUMINUM_8020_PROFILE_CATALOG = Object.freeze({
  id: 'aluminum-8020-profiles',
  name: 'Aluminum 80/20 T-Slot Extrusions',
  standard: '80/20 Metric 20/30/40 Series',
  version: '1.0.0',
  description: 'Metric 2020, 2040, 3030, and 4040 T-slot aluminum extrusion profiles.',
  listProfiles(filter?: { readonly family?: string; readonly standard?: string; readonly query?: string }) {
    const q = filter?.query?.trim().toLowerCase() ?? '';
    return ALUMINUM_8020_PROFILES.filter(p => {
      if (filter?.family && p.family !== filter.family) return false;
      if (filter?.standard && !p.standard.toLowerCase().includes(filter.standard.toLowerCase())) return false;
      if (q && !`${p.id} ${p.name} ${p.standard}`.toLowerCase().includes(q)) return false;
      return true;
    });
  },
  getProfile(profileId: string) {
    return ALUMINUM_8020_PROFILES.find(p => p.id === profileId) ?? null;
  },
});

export function buildExtrusionBeamBrep(profileId = 't-slot-4040', lengthMm = 90): Brep {
  const profile = ALUMINUM_8020_PROFILE_CATALOG.getProfile(profileId) ?? ALUMINUM_8020_PROFILES[3];
  const outer = profile.outerLoop2d.map((start, idx) => ({
    kind: 'line' as const,
    start: [start[0], start[1]] as [number, number],
    end: [
      profile.outerLoop2d[(idx + 1) % profile.outerLoop2d.length][0],
      profile.outerLoop2d[(idx + 1) % profile.outerLoop2d.length][1],
    ] as [number, number],
  }));
  const snapshot = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      { id: 'profile_sk', kind: 'sketch', profile: 'loop', segments: outer },
      { id: 'beam', kind: 'extrude', sketch: 'profile_sk', height: lengthMm },
      {
        id: 'center_bore',
        kind: 'hole',
        target: 'beam',
        center: [0, 0],
        radius: profile.dimensionsMm.boreDiameter / 2,
      },
    ],
  });
  return outputOf(snapshot, 'center_bore').brep;
}

export const ALUMINUM_8020_MANIFEST = Object.freeze({
  spiVersion: 2 as const,
  id: 'aluminum-8020-profiles',
  name: 'Aluminum 80/20 T-Slot Extrusions (2020/3030/4040)',
  version: '1.0.0',
  sdkRange: '^0.3.1',
  description: 'Metric 2020/2040/3030/4040 T-slot aluminum extrusion ProfileCatalogProvider.',
  author: 'BaroCSS Official',
  license: 'MIT',
  permissions: Object.freeze(['brep:read', 'brep:write', 'catalog:read'] as const),
});

const maybeDefineCadPlugin = (CadPlugin as Readonly<Record<string, unknown>>).defineCadPlugin as
  | ((def: Record<string, unknown>) => Record<string, unknown>)
  | undefined;

export const aluminum8020Plugin = typeof maybeDefineCadPlugin === 'function'
  ? maybeDefineCadPlugin({
      manifest: ALUMINUM_8020_MANIFEST,
      profileCatalogs: Object.freeze([ALUMINUM_8020_PROFILE_CATALOG]),
    })
  : Object.freeze({
      manifest: ALUMINUM_8020_MANIFEST,
      profileCatalogs: Object.freeze([ALUMINUM_8020_PROFILE_CATALOG]),
      register: () => () => {},
    });

/** Headless verification & 3D preview generator for `scripts/verify-and-build-registry.mjs`. */
export function createPreviewBrep(): Brep {
  return buildExtrusionBeamBrep('t-slot-4040', 85);
}

export default aluminum8020Plugin;
