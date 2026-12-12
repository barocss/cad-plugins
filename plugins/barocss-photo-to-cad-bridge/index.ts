import { checkBrep, evaluateCadPart, outputOf, type Brep, type CadPartFeature } from '@barocss/cad';
import {
  defineCadPlugin,
  type CadPluginManifest,
  type DefinedCadPlugin,
  type PartOperationContext,
  type PluginParamsRecord,
} from '@barocss/cad/plugin';

export type PhotoReconstructPreset = 'espresso-mug' | 'bottle-vessel' | 'stepped-housing';

export type ImageTo3DProviderId =
  | 'local-profile-reconstruct'
  | 'tripo3d'
  | 'meshy'
  | 'trellis-selfhosted'
  | 'cad-cloud';

export interface PhotoReconstructParams {
  readonly preset: PhotoReconstructPreset;
  readonly diameter: number;
  readonly height: number;
  readonly wallThickness: number;
  readonly chamferBase: number;
  readonly addHandle: boolean;
  /** Optional normalized `[rRatio, zRatio]` contour pairs (`0..1`) overriding preset silhouette. */
  readonly normalizedContour?: readonly (readonly [number, number])[];
}

export interface ImageTo3DRequest {
  readonly provider: ImageTo3DProviderId;
  readonly imageUrls?: readonly string[];
  readonly prompt?: string;
  readonly targetBoundsMm: Readonly<{ readonly diameter: number; readonly height: number }>;
  readonly preset?: PhotoReconstructPreset;
  readonly wallThickness?: number;
  readonly chamferBase?: number;
  readonly addHandle?: boolean;
}

export interface ImageTo3DMeshArtifact {
  readonly format: 'glb' | 'stl' | 'obj' | 'brep';
  readonly provider: ImageTo3DProviderId;
  readonly bytes?: Uint8Array;
  readonly brep?: Brep;
  readonly metadata: Readonly<Record<string, unknown>>;
}

/**
 * Typed adapter contract bridging external Image-to-3D services (Tripo3D, Meshy,
 * self-hosted TRELLIS, or BaroCSS Cloud) directly into `@barocss/cad` Mesh-to-CAD B-Rep solids.
 *
 * Host apps pass their own authenticated transport (`fetchFn` or cloud client) when using
 * remote providers so the plugin bundle itself stays 100% pure offline TypeScript.
 */
export interface ImageTo3DAdapter {
  readonly id: ImageTo3DProviderId;
  readonly label: string;
  readonly requiresNetworkPermission?: `catalog:fetch:https://${string}`;
  readonly endpointHint?: string;
  reconstruct(request: ImageTo3DRequest): Promise<ImageTo3DMeshArtifact> | ImageTo3DMeshArtifact;
}

export const DEFAULT_PHOTO_RECONSTRUCT_PARAMS: Readonly<PhotoReconstructParams> = Object.freeze({
  preset: 'espresso-mug',
  diameter: 80,
  height: 94,
  wallThickness: 3.5,
  chamferBase: 6,
  addHandle: true,
});

export const IMAGE_TO_3D_ADAPTER_SPECS: readonly Readonly<{
  readonly id: ImageTo3DProviderId;
  readonly label: string;
  readonly endpointHint: string;
  readonly requiresNetworkPermission?: `catalog:fetch:https://${string}`;
}>[] = Object.freeze([
  Object.freeze({
    id: 'local-profile-reconstruct' as const,
    label: 'Local Profile Reconstruct (100% Offline)',
    endpointHint: 'in-browser @barocss/cad revolve + boolean B-Rep',
  }),
  Object.freeze({
    id: 'tripo3d' as const,
    label: 'Tripo3D v2.5 Image-to-3D',
    endpointHint: 'https://api.tripo3d.ai/v2/openapi/task',
    requiresNetworkPermission: 'catalog:fetch:https://api.tripo3d.ai' as const,
  }),
  Object.freeze({
    id: 'meshy' as const,
    label: 'Meshy Image-to-3D',
    endpointHint: 'https://api.meshy.ai/openapi/v1/image-to-3d',
    requiresNetworkPermission: 'catalog:fetch:https://api.meshy.ai' as const,
  }),
  Object.freeze({
    id: 'trellis-selfhosted' as const,
    label: 'TRELLIS Self-Hosted GPU Worker',
    endpointHint: 'https://your-gpu-host.example/v1/image-to-3d',
  }),
  Object.freeze({
    id: 'cad-cloud' as const,
    label: 'BaroCSS Cloud Photo-to-CAD',
    endpointHint: 'https://api.barocss.com/v1/photo-to-cad',
    requiresNetworkPermission: 'catalog:fetch:https://api.barocss.com' as const,
  }),
]);

export const PHOTO_BRIDGE_MANIFEST: CadPluginManifest = Object.freeze({
  spiVersion: 2 as const,
  id: 'barocss-photo-to-cad-bridge',
  name: 'Photo-to-CAD Bridge (Image-to-3D → Mesh-to-CAD)',
  version: '1.0.0',
  sdkRange: '^0.3.1',
  description: 'Offline parametric silhouette B-Rep reconstruction and typed Image-to-3D adapter bridge.',
  author: 'BaroCSS Official',
  license: 'MIT',
  permissions: Object.freeze(['brep:read', 'brep:write'] as const),
});

export const PHOTO_BRIDGE_PARAM_SCHEMA: PluginParamsRecord = Object.freeze({
  preset: Object.freeze({
    kind: 'enum' as const,
    label: 'Silhouette Preset',
    options: Object.freeze(['espresso-mug', 'bottle-vessel', 'stepped-housing'] as const),
    default: 'espresso-mug',
  }),
  diameter: Object.freeze({
    kind: 'length' as const,
    label: 'Outer Diameter',
    defaultMm: 80,
    minMm: 20,
    maxMm: 300,
    stepMm: 1,
    gizmo: Object.freeze({ kind: 'radial' as const, axis: 'z' as const, anchor: 'origin' as const }),
  }),
  height: Object.freeze({
    kind: 'length' as const,
    label: 'Total Height',
    defaultMm: 94,
    minMm: 20,
    maxMm: 400,
    stepMm: 1,
    gizmo: Object.freeze({ kind: 'linear' as const, axis: 'z' as const, anchor: 'origin' as const }),
  }),
  wallThickness: Object.freeze({
    kind: 'length' as const,
    label: 'Wall Thickness',
    defaultMm: 3.5,
    minMm: 1.2,
    maxMm: 20,
    stepMm: 0.5,
  }),
  chamferBase: Object.freeze({
    kind: 'length' as const,
    label: 'Base Chamfer',
    defaultMm: 6,
    minMm: 0,
    maxMm: 25,
    stepMm: 0.5,
  }),
  addHandle: Object.freeze({
    kind: 'boolean' as const,
    label: 'Include D-Handle',
    default: true,
  }),
});

const XZ_REVOLVE_PLANE = Object.freeze({
  origin: Object.freeze([0, 0, 0] as const),
  normal: Object.freeze([0, -1, 0] as const),
  xAxis: Object.freeze([1, 0, 0] as const),
});

function buildSegmentsFromLoop(pts: readonly (readonly [number, number])[]) {
  return pts.map((start, idx) => ({
    kind: 'line' as const,
    start: [Number(start[0].toFixed(4)), Number(start[1].toFixed(4))] as [number, number],
    end: [
      Number(pts[(idx + 1) % pts.length][0].toFixed(4)),
      Number(pts[(idx + 1) % pts.length][1].toFixed(4)),
    ] as [number, number],
  }));
}

/** Build a closed half-plane XZ cross-section loop (`x >= 0`) ready for 360° revolve around Z. */
export function buildVesselHalfProfile(params: PhotoReconstructParams): readonly (readonly [number, number])[] {
  const outerR = Math.max(10, params.diameter / 2);
  const h = Math.max(20, params.height);
  const wall = Math.max(1.2, Math.min(params.wallThickness, outerR * 0.35, h * 0.25));
  const cham = Math.max(0, Math.min(params.chamferBase, outerR * 0.35, h * 0.25));
  const innerR = outerR - wall;
  const floorZ = Math.max(wall, cham * 0.5 + wall);

  if (params.normalizedContour && params.normalizedContour.length >= 3) {
    const outerPts = params.normalizedContour.map(([rr, zr]) => [
      Math.max(wall + 2, rr * outerR),
      Math.max(0, Math.min(h, zr * h)),
    ] as const);
    const topR = outerPts[outerPts.length - 1][0];
    return [
      [0, 0],
      ...outerPts,
      [Math.max(2, topR - wall), h],
      [Math.max(2, innerR * 0.85), floorZ],
      [0, floorZ],
    ];
  }

  if (params.preset === 'bottle-vessel') {
    const neckR = Math.max(wall + 4, outerR * 0.38);
    const shoulderZ = h * 0.68;
    const neckStartZ = h * 0.82;
    const basePts: (readonly [number, number])[] =
      cham > 0.2
        ? [
            [0, 0],
            [outerR - cham, 0],
            [outerR, cham],
          ]
        : [
            [0, 0],
            [outerR, 0],
          ];
    return [
      ...basePts,
      [outerR, shoulderZ],
      [neckR, neckStartZ],
      [neckR, h],
      [neckR - wall, h],
      [neckR - wall, neckStartZ - wall * 0.5],
      [innerR, shoulderZ - wall * 0.5],
      [innerR, floorZ],
      [0, floorZ],
    ];
  }

  if (params.preset === 'stepped-housing') {
    const flangeR = outerR;
    const bodyR = Math.max(wall + 6, outerR * 0.78);
    const flangeH = Math.max(wall * 2, h * 0.22);
    const bossR = Math.max(wall + 4, bodyR * 0.72);
    const bodyTopZ = h * 0.76;
    return [
      [0, 0],
      [flangeR, 0],
      [flangeR, flangeH],
      [bodyR, flangeH],
      [bodyR, bodyTopZ],
      [bossR, bodyTopZ],
      [bossR, h],
      [bossR - wall, h],
      [bossR - wall, bodyTopZ - wall],
      [bodyR - wall, bodyTopZ - wall],
      [bodyR - wall, floorZ],
      [0, floorZ],
    ];
  }

  // Default: 'espresso-mug' — chamfered bottom foot + cylindrical body + hollow cup interior
  const basePts: (readonly [number, number])[] =
    cham > 0.2
      ? [
          [0, 0],
          [outerR - cham, 0],
          [outerR, cham],
        ]
      : [
          [0, 0],
          [outerR, 0],
        ];
  return [
    ...basePts,
    [outerR, h],
    [innerR, h],
    [innerR, floorZ],
    [0, floorZ],
  ];
}

/** Build a watertight parametric solid directly from calibrated photo measurements (100% offline). */
export function reconstructSolidFromPhotoSpec(raw: Partial<PhotoReconstructParams> = {}): Brep {
  const params: PhotoReconstructParams = { ...DEFAULT_PHOTO_RECONSTRUCT_PARAMS, ...raw };
  const vesselLoop = buildVesselHalfProfile(params);

  const features: CadPartFeature[] = [
    {
      id: 'vessel_sk',
      kind: 'sketch',
      plane: XZ_REVOLVE_PLANE,
      profile: 'loop',
      segments: buildSegmentsFromLoop(vesselLoop),
    },
    {
      id: 'vessel',
      kind: 'revolve',
      sketch: 'vessel_sk',
      axis: { origin: [0, 0], direction: 'y' },
      angle: 360,
    },
  ];

  let finalId = 'vessel';

  if (params.preset === 'espresso-mug' && params.addHandle) {
    const outerR = Math.max(10, params.diameter / 2);
    const h = Math.max(20, params.height);
    const wall = Math.max(1.2, Math.min(params.wallThickness, outerR * 0.35));
    const bandW = Math.max(6, Math.min(11, h * 0.1));
    const handleDepth = Math.max(16, Math.min(34, outerR * 0.68));
    const handleThickness = Math.max(7, Math.min(13, outerR * 0.26));
    const zBot = Math.max(params.chamferBase + 6, h * 0.2);
    const zTop = Math.min(h - 6, h * 0.82);
    const xAttach = outerR - wall * 0.6;
    const xOuter = outerR + handleDepth;
    const xInner = xOuter - bandW;
    const corner = bandW * 0.7;

    if (zTop - zBot > bandW * 2.5) {
      // Closed C-shaped D-handle profile whose upper and lower arms seat inside the mug wall
      const handlePts: readonly (readonly [number, number])[] = [
        [xAttach, zTop],
        [xOuter - corner, zTop],
        [xOuter, zTop - corner],
        [xOuter, zBot + corner],
        [xOuter - corner, zBot],
        [xAttach, zBot],
        [xAttach, zBot + bandW],
        [xInner - corner * 0.4, zBot + bandW],
        [xInner, zBot + bandW + corner * 0.4],
        [xInner, zTop - bandW - corner * 0.4],
        [xInner - corner * 0.4, zTop - bandW],
        [xAttach, zTop - bandW],
      ];
      features.push(
        {
          id: 'handle_sk',
          kind: 'sketch',
          plane: {
            origin: [0, handleThickness / 2, 0],
            normal: [0, -1, 0],
            xAxis: [1, 0, 0],
          },
          profile: 'loop',
          segments: buildSegmentsFromLoop(handlePts),
        },
        {
          id: 'handle',
          kind: 'extrude',
          sketch: 'handle_sk',
          height: handleThickness,
        },
        {
          id: 'mug_union',
          kind: 'union',
          target: 'vessel',
          tool: 'handle',
        },
      );
      finalId = 'mug_union';
    }
  }

  const snapshot = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features,
  });
  const brep = outputOf(snapshot, finalId).brep;
  const audit = checkBrep(brep, { strict: true });
  if (!audit.valid) {
    throw new Error(`photo-to-cad reconstruction failed strict B-Rep validation: ${audit.issues.join('; ')}`);
  }
  return brep;
}

/** Built-in 100% offline ImageTo3DAdapter implementation. */
export const LOCAL_PROFILE_RECONSTRUCT_ADAPTER: ImageTo3DAdapter = Object.freeze({
  id: 'local-profile-reconstruct',
  label: 'Local Profile Reconstruct (100% Offline)',
  endpointHint: 'in-browser @barocss/cad revolve + boolean B-Rep',
  reconstruct(request: ImageTo3DRequest): ImageTo3DMeshArtifact {
    const brep = reconstructSolidFromPhotoSpec({
      preset: request.preset ?? 'espresso-mug',
      diameter: request.targetBoundsMm.diameter,
      height: request.targetBoundsMm.height,
      wallThickness: request.wallThickness ?? DEFAULT_PHOTO_RECONSTRUCT_PARAMS.wallThickness,
      chamferBase: request.chamferBase ?? DEFAULT_PHOTO_RECONSTRUCT_PARAMS.chamferBase,
      addHandle: request.addHandle ?? DEFAULT_PHOTO_RECONSTRUCT_PARAMS.addHandle,
    });
    return {
      format: 'brep',
      provider: 'local-profile-reconstruct',
      brep,
      metadata: Object.freeze({
        preset: request.preset ?? 'espresso-mug',
        diameterMm: request.targetBoundsMm.diameter,
        heightMm: request.targetBoundsMm.height,
      }),
    };
  },
});

const PHOTO_RECONSTRUCT_OPERATION = Object.freeze({
  kind: 'photo-to-cad-reconstruct',
  domain: 'parts',
  hostUi: true,
  params: PHOTO_BRIDGE_PARAM_SCHEMA,
  ui: Object.freeze({
    label: 'Photo-to-CAD Reconstruct',
    ribbonTab: 'Design',
    ribbonGroup: 'Reverse Engineering',
    category: 'Features',
    description: 'Reconstruct a watertight parametric B-Rep solid from calibrated photo silhouette dimensions.',
  }),
  mcp: Object.freeze({
    toolName: 'photo_to_cad_reconstruct',
    description: 'Reconstruct a watertight parametric B-Rep solid (espresso-mug, bottle-vessel, stepped-housing) from calibrated photo dimensions.',
    readOnly: false,
    idempotent: true,
  }),
  handler: (feature: Readonly<Record<string, unknown>>, ctx: PartOperationContext) => {
    const preset: PhotoReconstructPreset =
      feature.preset === 'bottle-vessel' || feature.preset === 'stepped-housing'
        ? feature.preset
        : 'espresso-mug';
    const diameter = typeof feature.diameter === 'number'
      ? ctx.dim(feature.diameter, 'diameter', true)
      : DEFAULT_PHOTO_RECONSTRUCT_PARAMS.diameter;
    const height = typeof feature.height === 'number'
      ? ctx.dim(feature.height, 'height', true)
      : DEFAULT_PHOTO_RECONSTRUCT_PARAMS.height;
    const wallThickness = typeof feature.wallThickness === 'number'
      ? ctx.dim(feature.wallThickness, 'wallThickness', true)
      : DEFAULT_PHOTO_RECONSTRUCT_PARAMS.wallThickness;
    const chamferBase = typeof feature.chamferBase === 'number'
      ? ctx.dim(feature.chamferBase, 'chamferBase', false)
      : DEFAULT_PHOTO_RECONSTRUCT_PARAMS.chamferBase;
    const addHandle = typeof feature.addHandle === 'boolean'
      ? feature.addHandle
      : DEFAULT_PHOTO_RECONSTRUCT_PARAMS.addHandle;
    return () => ({
      kind: 'solid' as const,
      brep: reconstructSolidFromPhotoSpec({ preset, diameter, height, wallThickness, chamferBase, addHandle }),
    });
  },
});

export const photoToCadBridgePlugin: DefinedCadPlugin = defineCadPlugin({
  manifest: PHOTO_BRIDGE_MANIFEST,
  operations: Object.freeze([PHOTO_RECONSTRUCT_OPERATION]),
});

/** Headless verification & isometric 3D preview generator for `scripts/verify-and-build-registry.mjs`. */
export function createPreviewBrep(): Brep {
  return reconstructSolidFromPhotoSpec({
    preset: 'espresso-mug',
    diameter: 80,
    height: 94,
    wallThickness: 3.5,
    chamferBase: 6,
    addHandle: true,
  });
}

export default photoToCadBridgePlugin;
