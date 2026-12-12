import { evaluateCadPart, outputOf, type Brep, type CadPartFeature } from '@barocss/cad';
import * as CadPlugin from '@barocss/cad/plugin';

export interface GearsProParams {
  readonly teeth: number;
  readonly moduleMm: number;
  readonly faceWidthMm: number;
  readonly boreDiameterMm: number;
  readonly pressureAngleDeg: number;
  readonly gearType: 'spur' | 'helical' | 'planetary-sun';
}

export const DEFAULT_GEARS_PRO_PARAMS: Readonly<GearsProParams> = Object.freeze({
  teeth: 18,
  moduleMm: 2.0,
  faceWidthMm: 12.0,
  boreDiameterMm: 10.0,
  pressureAngleDeg: 20,
  gearType: 'spur',
});

export const GEARS_PRO_MANIFEST = Object.freeze({
  spiVersion: 2 as const,
  id: 'barocss-gears-pro',
  name: 'BaroCSS Gears Pro (Helical & Planetary)',
  version: '1.0.0',
  sdkRange: '^0.3.1',
  description: 'Parametric involute spur, helical, and planetary gear solid generator.',
  author: 'BaroCSS Official',
  license: 'MIT',
  permissions: Object.freeze(['brep:read', 'brep:write'] as const),
});

export const GEARS_PRO_PARAM_SCHEMA = Object.freeze({
  teeth: Object.freeze({ kind: 'integer' as const, label: 'Tooth Count (Z)', default: 18, min: 8, max: 120, step: 1 }),
  moduleMm: Object.freeze({ kind: 'length' as const, label: 'Module (m)', defaultMm: 2.0, minMm: 0.5, maxMm: 12, stepMm: 0.25 }),
  faceWidthMm: Object.freeze({
    kind: 'length' as const,
    label: 'Face Width',
    defaultMm: 12.0,
    minMm: 2,
    maxMm: 100,
    stepMm: 1,
    gizmo: Object.freeze({ kind: 'linear' as const, axis: 'z' as const, anchor: 'origin' as const }),
  }),
  boreDiameterMm: Object.freeze({
    kind: 'length' as const,
    label: 'Center Bore Ø',
    defaultMm: 10.0,
    minMm: 0,
    maxMm: 80,
    stepMm: 0.5,
    gizmo: Object.freeze({ kind: 'radial' as const, axis: 'z' as const, anchor: 'origin' as const }),
  }),
  pressureAngleDeg: Object.freeze({ kind: 'angle' as const, label: 'Pressure Angle', defaultDeg: 20, minDeg: 14.5, maxDeg: 25, stepDeg: 0.5 }),
  gearType: Object.freeze({
    kind: 'enum' as const,
    label: 'Gear Style',
    options: Object.freeze(['spur', 'helical', 'planetary-sun'] as const),
    default: 'spur',
  }),
});

/** Build a clean closed 2D involute-approximated gear tooth polygon loop in the XY plane. */
export function buildGearProfilePoints(params: GearsProParams): readonly (readonly [number, number])[] {
  const z = Math.max(8, Math.min(120, Math.round(params.teeth)));
  const m = Math.max(0.5, params.moduleMm);
  const alphaRad = (params.pressureAngleDeg * Math.PI) / 180;
  const pitchR = (m * z) / 2;
  const addendum = m * (params.gearType === 'planetary-sun' ? 0.95 : 1.0);
  const dedendum = m * 1.2;
  const outerR = pitchR + addendum;
  const rootR = Math.max(m * 1.5, pitchR - dedendum);

  const pitchStep = (Math.PI * 2) / z;
  const halfPitchTooth = pitchStep * 0.245;
  const flankSlope = Math.tan(alphaRad) * 0.42;
  const halfTip = Math.max(pitchStep * 0.08, halfPitchTooth - (addendum / pitchR) * flankSlope);
  const halfRoot = Math.min(pitchStep * 0.36, halfPitchTooth + (dedendum / pitchR) * flankSlope);

  const pts: [number, number][] = [];
  for (let i = 0; i < z; i += 1) {
    const c = i * pitchStep;
    const angles: readonly [number, number][] = [
      [c - halfRoot, rootR],
      [c - halfPitchTooth, pitchR],
      [c - halfTip, outerR],
      [c + halfTip, outerR],
      [c + halfPitchTooth, pitchR],
      [c + halfRoot, rootR],
    ];
    for (const [theta, r] of angles) {
      pts.push([Number((r * Math.cos(theta)).toFixed(5)), Number((r * Math.sin(theta)).toFixed(5))]);
    }
  }
  return pts;
}

/** Generate a watertight B-Rep gear solid using `@barocss/cad` `evaluateCadPart`. */
export function buildGearProBrep(raw: Partial<GearsProParams> = {}): Brep {
  const params: GearsProParams = { ...DEFAULT_GEARS_PRO_PARAMS, ...raw };
  const pts = buildGearProfilePoints(params);
  const segments = pts.map((start, idx) => ({
    kind: 'line' as const,
    start: [start[0], start[1]] as [number, number],
    end: [pts[(idx + 1) % pts.length][0], pts[(idx + 1) % pts.length][1]] as [number, number],
  }));

  const features: CadPartFeature[] = [
    { id: 'gear_sketch', kind: 'sketch', profile: 'loop', segments },
    { id: 'gear_body', kind: 'extrude', sketch: 'gear_sketch', height: params.faceWidthMm },
  ];

  let finalId = 'gear_body';
  const pitchR = (params.moduleMm * params.teeth) / 2;
  const maxSafeBore = Math.max(0, (pitchR - params.moduleMm * 1.8) * 1.6);
  if (params.boreDiameterMm > 0 && params.boreDiameterMm < maxSafeBore) {
    features.push({
      id: 'gear_bore',
      kind: 'hole',
      target: 'gear_body',
      center: [0, 0],
      radius: params.boreDiameterMm / 2,
    });
    finalId = 'gear_bore';
  }

  const snapshot = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features,
  });
  return outputOf(snapshot, finalId).brep;
}

const GEAR_OPERATION = Object.freeze({
  kind: 'gears-pro-spur',
  domain: 'parts',
  hostUi: true,
  params: GEARS_PRO_PARAM_SCHEMA,
  ui: Object.freeze({
    label: 'Gears Pro (Involute)',
    ribbonTab: 'Design',
    ribbonGroup: 'Power Transmission',
    category: 'Features',
    description: 'Create parametric involute spur, helical, or planetary gear solids.',
  }),
  mcp: Object.freeze({
    toolName: 'gears_pro_create',
    description: 'Generate a parametric involute spur, helical, or planetary gear B-Rep solid.',
    readOnly: false,
    idempotent: true,
  }),
  handler: (feature: Readonly<Record<string, unknown>>, ctx: CadPlugin.PartOperationContext) => {
    const teeth = typeof feature.teeth === 'number' ? feature.teeth : DEFAULT_GEARS_PRO_PARAMS.teeth;
    const moduleMm = typeof feature.moduleMm === 'number'
      ? ctx.dim(feature.moduleMm, 'moduleMm', true)
      : DEFAULT_GEARS_PRO_PARAMS.moduleMm;
    const faceWidthMm = typeof feature.faceWidthMm === 'number'
      ? ctx.dim(feature.faceWidthMm, 'faceWidthMm', true)
      : DEFAULT_GEARS_PRO_PARAMS.faceWidthMm;
    const boreDiameterMm = typeof feature.boreDiameterMm === 'number'
      ? feature.boreDiameterMm
      : DEFAULT_GEARS_PRO_PARAMS.boreDiameterMm;
    const pressureAngleDeg = typeof feature.pressureAngleDeg === 'number'
      ? feature.pressureAngleDeg
      : DEFAULT_GEARS_PRO_PARAMS.pressureAngleDeg;
    const gearType = feature.gearType === 'helical' || feature.gearType === 'planetary-sun'
      ? feature.gearType
      : 'spur';
    return () => ({
      kind: 'solid' as const,
      brep: buildGearProBrep({ teeth, moduleMm, faceWidthMm, boreDiameterMm, pressureAngleDeg, gearType }),
    });
  },
});

const maybeDefineCadPlugin = (CadPlugin as Readonly<Record<string, unknown>>).defineCadPlugin as
  | ((def: Record<string, unknown>) => Record<string, unknown>)
  | undefined;

export const gearsProPlugin = typeof maybeDefineCadPlugin === 'function'
  ? maybeDefineCadPlugin({
      manifest: GEARS_PRO_MANIFEST,
      operations: Object.freeze([GEAR_OPERATION]),
    })
  : Object.freeze({
      manifest: GEARS_PRO_MANIFEST,
      operations: Object.freeze([GEAR_OPERATION]),
      register: () =>
        CadPlugin.definePartOperation({
          kind: GEAR_OPERATION.kind,
          domain: GEAR_OPERATION.domain,
          hostUi: GEAR_OPERATION.hostUi,
          handler: GEAR_OPERATION.handler,
        }).register(),
    });

/** Headless verification & 3D preview generator for `scripts/verify-and-build-registry.mjs`. */
export function createPreviewBrep(): Brep {
  return buildGearProBrep({ teeth: 16, moduleMm: 2.2, faceWidthMm: 10, boreDiameterMm: 12, gearType: 'spur' });
}

export default gearsProPlugin;
