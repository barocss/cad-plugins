import { checkBrep, evaluateCadPart, outputOf, type Brep, type CadPartFeature } from '@barocss/cad';
import {
  defineCadPlugin,
  type CadPluginManifest,
  type DefinedCadPlugin,
  type PartOperationContext,
  type PluginParamsRecord,
} from '@barocss/cad/plugin';

export interface ClassABlendParams {
  readonly span: number;
  readonly width: number;
  readonly archRise: number;
  readonly thickness: number;
}

export const DEFAULT_CLASS_A_BLEND_PARAMS: Readonly<ClassABlendParams> = Object.freeze({
  span: 72,
  width: 44,
  archRise: 14,
  thickness: 6,
});

export const SURFACE_INSPECTOR_MANIFEST: CadPluginManifest = Object.freeze({
  spiVersion: 2 as const,
  id: 'barocss-surface-continuity-inspector',
  name: 'Class-A Surface & G2 Continuity Inspector',
  version: '1.0.0',
  sdkRange: '^0.4.0',
  description: 'Sandboxed Studio right-drawer Class-A G0/G1/G2 continuity inspector and smooth lofted fairing solid generator.',
  author: 'BaroCSS Official',
  license: 'MIT',
  target: 'studio',
  studioUi: Object.freeze({
    panelId: 'surface-continuity-inspector',
    title: 'Class-A Surface & G2 Inspector',
    slot: 'right-drawer' as const,
    capabilities: Object.freeze(['selection:read', 'feature:insert'] as const),
    iframeEntry: 'https://cad-plugins.barocss.com/bundles/barocss-surface-continuity-inspector.html',
  }),
  permissions: Object.freeze(['brep:read', 'brep:write'] as const),
});

export const CLASS_A_PARAM_SCHEMA: PluginParamsRecord = Object.freeze({
  span: Object.freeze({
    kind: 'length' as const,
    label: 'Fairing Span (X)',
    defaultMm: 72,
    minMm: 30,
    maxMm: 240,
    stepMm: 2,
    gizmo: Object.freeze({ kind: 'linear' as const, axis: 'x' as const, anchor: 'origin' as const }),
  }),
  width: Object.freeze({
    kind: 'length' as const,
    label: 'Base Width (Y)',
    defaultMm: 44,
    minMm: 20,
    maxMm: 180,
    stepMm: 2,
    gizmo: Object.freeze({ kind: 'linear' as const, axis: 'y' as const, anchor: 'origin' as const }),
  }),
  archRise: Object.freeze({
    kind: 'length' as const,
    label: 'Crown Arch Rise',
    defaultMm: 14,
    minMm: 4,
    maxMm: 60,
    stepMm: 1,
    gizmo: Object.freeze({ kind: 'linear' as const, axis: 'z' as const, anchor: 'origin' as const }),
  }),
  thickness: Object.freeze({
    kind: 'length' as const,
    label: 'Section Thickness',
    defaultMm: 6,
    minMm: 2,
    maxMm: 30,
    stepMm: 0.5,
  }),
});

/** Build a smooth arched Class-A camber cross-section loop on a YZ plane (`sketch X = +Y`, `sketch Y = +Z`). */
function buildCamberSectionSegments(halfW: number, crownZ: number, thick: number) {
  const pts: readonly [number, number][] = [
    [-halfW, 0],
    [-halfW * 0.55, crownZ * 0.68],
    [0, crownZ],
    [halfW * 0.55, crownZ * 0.68],
    [halfW, 0],
    [halfW, thick],
    [halfW * 0.55, crownZ * 0.68 + thick],
    [0, crownZ + thick],
    [-halfW * 0.55, crownZ * 0.68 + thick],
    [-halfW, thick],
  ];
  return pts.map((start, idx) => ({
    kind: 'line' as const,
    start: [Number(start[0].toFixed(4)), Number(start[1].toFixed(4))] as [number, number],
    end: [
      Number(pts[(idx + 1) % pts.length][0].toFixed(4)),
      Number(pts[(idx + 1) % pts.length][1].toFixed(4)),
    ] as [number, number],
  }));
}

/**
 * Generate a smooth 3-section lofted Class-A curved canopy / fairing solid (`smooth: true`)
 * verified with `checkBrep({ strict: true })`.
 */
export function buildClassABlendCanopyBrep(raw: Partial<ClassABlendParams> = {}): Brep {
  const params: ClassABlendParams = { ...DEFAULT_CLASS_A_BLEND_PARAMS, ...raw };
  const halfSpan = Math.max(15, params.span / 2);
  const halfW = Math.max(10, params.width / 2);
  const rise = Math.max(4, params.archRise);
  const thick = Math.max(2, params.thickness);

  const features: CadPartFeature[] = [
    {
      id: 'sec_aft',
      kind: 'sketch',
      profile: 'loop',
      segments: buildCamberSectionSegments(halfW * 0.72, rise * 0.5, thick * 0.85),
    },
    {
      id: 'sec_mid',
      kind: 'sketch',
      profile: 'loop',
      segments: buildCamberSectionSegments(halfW, rise, thick),
    },
    {
      id: 'sec_fwd',
      kind: 'sketch',
      profile: 'loop',
      segments: buildCamberSectionSegments(halfW * 0.58, rise * 0.35, thick * 0.8),
    },
    {
      id: 'fairing',
      kind: 'loft',
      sections: [
        { sketch: 'sec_aft', z: 0 },
        { sketch: 'sec_mid', z: halfSpan },
        { sketch: 'sec_fwd', z: halfSpan * 2 },
      ],
      smooth: true,
    },
  ];

  const snapshot = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features,
  });
  const brep = outputOf(snapshot, 'fairing').brep;
  const audit = checkBrep(brep, { strict: true });
  if (!audit.valid) {
    throw new Error(`Class-A loft fairing failed strict B-Rep validation: ${audit.issues.join('; ')}`);
  }
  return brep;
}

const CLASS_A_OPERATION = Object.freeze({
  kind: 'class-a-blend-fairing',
  domain: 'parts',
  hostUi: true,
  params: CLASS_A_PARAM_SCHEMA,
  ui: Object.freeze({
    label: 'Class-A Lofted Fairing',
    ribbonTab: 'Surface',
    ribbonGroup: 'Class-A Surfacing',
    category: 'Features',
    description: 'Create a smooth 3-section Class-A NURBS lofted fairing canopy for G2 continuity & Zebra analysis.',
  }),
  mcp: Object.freeze({
    toolName: 'class_a_fairing_create',
    description: 'Generate a smooth 3-section Class-A NURBS lofted fairing solid passing strict B-Rep validation.',
    readOnly: false,
    idempotent: true,
  }),
  handler: (feature: Readonly<Record<string, unknown>>, ctx: PartOperationContext) => {
    const span = typeof feature.span === 'number'
      ? ctx.dim(feature.span, 'span', true)
      : DEFAULT_CLASS_A_BLEND_PARAMS.span;
    const width = typeof feature.width === 'number'
      ? ctx.dim(feature.width, 'width', true)
      : DEFAULT_CLASS_A_BLEND_PARAMS.width;
    const archRise = typeof feature.archRise === 'number'
      ? ctx.dim(feature.archRise, 'archRise', true)
      : DEFAULT_CLASS_A_BLEND_PARAMS.archRise;
    const thickness = typeof feature.thickness === 'number'
      ? ctx.dim(feature.thickness, 'thickness', true)
      : DEFAULT_CLASS_A_BLEND_PARAMS.thickness;
    return () => ({
      kind: 'solid' as const,
      brep: buildClassABlendCanopyBrep({ span, width, archRise, thickness }),
    });
  },
});

export const surfaceContinuityInspectorPlugin: DefinedCadPlugin = defineCadPlugin({
  manifest: SURFACE_INSPECTOR_MANIFEST,
  operations: Object.freeze([CLASS_A_OPERATION]),
});

/** Headless verification & isometric 3D preview generator for `scripts/verify-and-build-registry.mjs`. */
export function createPreviewBrep(): Brep {
  return buildClassABlendCanopyBrep({ span: 76, width: 46, archRise: 15, thickness: 6 });
}

export default surfaceContinuityInspectorPlugin;
