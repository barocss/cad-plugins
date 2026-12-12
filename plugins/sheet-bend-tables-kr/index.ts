import { evaluateCadPart, outputOf, type Brep } from '@barocss/cad';
import * as CadPlugin from '@barocss/cad/plugin';

export interface SheetBendQuery {
  readonly material: string;
  readonly thicknessMm: number;
  readonly innerRadiusMm: number;
  readonly bendAngleDeg: number;
}

export interface SheetBendAllowanceResult {
  readonly kFactor: number;
  readonly bendAllowanceMm: number;
  readonly bendDeductionMm: number;
  readonly minInnerRadiusMm: number;
  readonly toolingNote: string;
}

interface MaterialBendRule {
  readonly code: string;
  readonly aliases: readonly string[];
  readonly kBase: number;
  readonly kTight: number;
  readonly minRadiusFactor: number;
  readonly vDieFactor: number;
}

const KR_MATERIAL_RULES: readonly MaterialBendRule[] = Object.freeze([
  Object.freeze({
    code: 'SPCC',
    aliases: Object.freeze(['spcc', 'mild-steel', 'cr-steel', 'secc']),
    kBase: 0.42,
    kTight: 0.36,
    minRadiusFactor: 0.8,
    vDieFactor: 6,
  }),
  Object.freeze({
    code: 'SUS304',
    aliases: Object.freeze(['sus304', 'ss304', '304', 'stainless-304', 'sts304']),
    kBase: 0.46,
    kTight: 0.40,
    minRadiusFactor: 1.0,
    vDieFactor: 8,
  }),
  Object.freeze({
    code: 'AL5052',
    aliases: Object.freeze(['al5052', 'a5052', '5052', 'al5052-h32']),
    kBase: 0.38,
    kTight: 0.33,
    minRadiusFactor: 1.0,
    vDieFactor: 6,
  }),
]);

export const SUPPORTED_KR_MATERIALS: readonly string[] = Object.freeze(KR_MATERIAL_RULES.map(r => r.code));

function matchRule(material: string): MaterialBendRule | null {
  const norm = material.trim().toLowerCase();
  return KR_MATERIAL_RULES.find(r => r.code.toLowerCase() === norm || r.aliases.includes(norm)) ?? null;
}

export const SHEET_BEND_TABLE_KR = Object.freeze({
  id: 'sheet-bend-tables-kr',
  name: 'KR/KS Sheet Metal Bend Tables (SPCC / SUS304 / AL5052)',
  vendor: 'BaroCSS Korea Manufacturing Tables',
  version: '1.0.0',
  description: 'Press-brake air-bending K-factor, bend allowance, and bend deduction lookup for SPCC, SUS304, and AL5052.',
  materials: SUPPORTED_KR_MATERIALS,
  lookupBendAllowance(query: SheetBendQuery): SheetBendAllowanceResult | null {
    const rule = matchRule(query.material);
    if (!rule || query.thicknessMm <= 0 || query.bendAngleDeg <= 0 || query.bendAngleDeg >= 180) {
      return null;
    }
    const ratio = query.innerRadiusMm / query.thicknessMm;
    const kFactor = Number((ratio < 1.0 ? rule.kTight : ratio > 2.0 ? Math.min(0.5, rule.kBase + 0.03) : rule.kBase).toFixed(3));
    const angleRad = (query.bendAngleDeg * Math.PI) / 180;
    const bendAllowanceMm = Number((angleRad * (query.innerRadiusMm + kFactor * query.thicknessMm)).toFixed(4));
    const outsideSetback = (query.innerRadiusMm + query.thicknessMm) * Math.tan(angleRad / 2);
    const bendDeductionMm = Number((2 * outsideSetback - bendAllowanceMm).toFixed(4));
    const minInnerRadiusMm = Number((query.thicknessMm * rule.minRadiusFactor).toFixed(2));
    const recommendedVDieMm = Math.max(6, Math.round(query.thicknessMm * rule.vDieFactor));
    return {
      kFactor,
      bendAllowanceMm,
      bendDeductionMm,
      minInnerRadiusMm,
      toolingNote: `${rule.code} T=${query.thicknessMm} mm: V${recommendedVDieMm} air-bend die (min R=${minInnerRadiusMm} mm)`,
    };
  },
});

export const SHEET_BEND_KR_MANIFEST = Object.freeze({
  spiVersion: 2 as const,
  id: 'sheet-bend-tables-kr',
  name: 'KR/KS Sheet Metal Bend Tables (SPCC / SUS304 / AL5052)',
  version: '1.0.0',
  sdkRange: '^0.3.1',
  description: 'KS/JIS air-bending K-factor and bend deduction SheetBendTableProvider.',
  author: 'BaroCSS Official',
  license: 'MIT',
  permissions: Object.freeze(['brep:read', 'catalog:read'] as const),
});

const maybeDefineCadPlugin = (CadPlugin as Readonly<Record<string, unknown>>).defineCadPlugin as
  | ((def: Record<string, unknown>) => Record<string, unknown>)
  | undefined;

export const sheetBendTablesKrPlugin = typeof maybeDefineCadPlugin === 'function'
  ? maybeDefineCadPlugin({
      manifest: SHEET_BEND_KR_MANIFEST,
      sheetBendTables: Object.freeze([SHEET_BEND_TABLE_KR]),
    })
  : Object.freeze({
      manifest: SHEET_BEND_KR_MANIFEST,
      sheetBendTables: Object.freeze([SHEET_BEND_TABLE_KR]),
      register: () => () => {},
    });

/** Build a representative L-flange sheet-metal bracket B-Rep for marketplace 3D preview rendering. */
export function createPreviewBrep(): Brep {
  const t = 2.5;
  const pts: readonly [number, number][] = [
    [0, 0],
    [60, 0],
    [60, t],
    [t, t],
    [t, 42],
    [0, 42],
  ];
  const segments = pts.map((start, idx) => ({
    kind: 'line' as const,
    start: [start[0], start[1]] as [number, number],
    end: [pts[(idx + 1) % pts.length][0], pts[(idx + 1) % pts.length][1]] as [number, number],
  }));
  const snapshot = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      { id: 'flange_sk', kind: 'sketch', profile: 'loop', segments },
      { id: 'bracket', kind: 'extrude', sketch: 'flange_sk', height: 48 },
    ],
  });
  return outputOf(snapshot, 'bracket').brep;
}

export default sheetBendTablesKrPlugin;
