/**
 * Deterministically builds and renders distinct, authentic CAD 3D & 2D drawing sheet previews
 * (`site/public/previews/<id>.{svg,png}`) for the 3 official external SDK package catalog entries:
 *   1. `barocss-iso-fasteners-catalog` — ISO 4762 socket-head cap screw + ISO 4032 hex nut + ISO 7089 washer
 *   2. `barocss-dfm-cnc-aerospace`     — Pocketed 5-axis aerospace CNC stiffened rib bracket
 *   3. `barocss-iso-a3-drawing-kit`    — ISO 7200 A3 4-view drawing sheet with title block, BOM & balloons
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkBrep, evaluateCadPart, outputOf } from '@barocss/cad';
import {
  projectBreps,
  projectFourViews,
  renderDrawingSheetSvg,
  renderPng,
  renderSvg,
} from '@barocss/cad-projection';

function polygonSegments(pts) {
  return pts.map((start, idx) => ({
    kind: 'line',
    start: [Number(start[0].toFixed(4)), Number(start[1].toFixed(4))],
    end: [
      Number(pts[(idx + 1) % pts.length][0].toFixed(4)),
      Number(pts[(idx + 1) % pts.length][1].toFixed(4)),
    ],
  }));
}

function regularPolygon(cx, cy, radius, sides, phaseRad = 0) {
  const pts = [];
  for (let i = 0; i < sides; i += 1) {
    const a = phaseRad + (i * Math.PI * 2) / sides;
    pts.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
  }
  return pts;
}

/** 1. ISO 4762 M10 Socket-Head Cap Screw + ISO 4032 M10 Hex Nut + ISO 7089 Washer (3 distinct bodies). */
function buildFastenersPreviewBreps() {
  // Body A: ISO 4762 M10x26 Socket-Head Cap Screw centered at (-18, 0)
  const bx = -16;
  const by = 0;
  const hexSocket = regularPolygon(bx, by, 4.6, 6, Math.PI / 6);
  const screwSnap = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      { id: 'shank_sk', kind: 'sketch', profile: 'circle', center: [bx, by], radius: 5.0 },
      { id: 'shank', kind: 'extrude', sketch: 'shank_sk', height: 22 },
      {
        id: 'head_sk',
        kind: 'sketch',
        plane: { origin: [0, 0, 22], normal: [0, 0, 1], xAxis: [1, 0, 0] },
        profile: 'circle',
        center: [bx, by],
        radius: 8.2,
      },
      { id: 'head', kind: 'extrude', sketch: 'head_sk', height: 10 },
      { id: 'bolt_raw', kind: 'union', target: 'shank', tool: 'head' },
      {
        id: 'socket_sk',
        kind: 'sketch',
        plane: { origin: [0, 0, 26], normal: [0, 0, 1], xAxis: [1, 0, 0] },
        profile: 'loop',
        segments: polygonSegments(hexSocket),
      },
      { id: 'socket_tool', kind: 'extrude', sketch: 'socket_sk', height: 8 },
      { id: 'bolt', kind: 'difference', target: 'bolt_raw', tool: 'socket_tool' },
    ],
  });
  const boltBrep = outputOf(screwSnap, 'bolt').brep;

  // Body B: ISO 4032 M10 Hex Nut centered at (+14, -10)
  const nx = 14;
  const ny = -9;
  const hexOuter = regularPolygon(nx, ny, 9.8, 6, 0);
  const nutSnap = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      { id: 'nut_sk', kind: 'sketch', profile: 'loop', segments: polygonSegments(hexOuter) },
      { id: 'nut_body', kind: 'extrude', sketch: 'nut_sk', height: 8.4 },
      { id: 'nut', kind: 'hole', target: 'nut_body', center: [nx, ny], radius: 5.0 },
    ],
  });
  const nutBrep = outputOf(nutSnap, 'nut').brep;

  // Body C: ISO 7089 M10 Flat Washer centered at (+15, +13)
  const wx = 14;
  const wy = 13;
  const washerSnap = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      { id: 'w_sk', kind: 'sketch', profile: 'circle', center: [wx, wy], radius: 10.5 },
      { id: 'w_body', kind: 'extrude', sketch: 'w_sk', height: 2.4 },
      { id: 'washer', kind: 'hole', target: 'w_body', center: [wx, wy], radius: 5.3 },
    ],
  });
  const washerBrep = outputOf(washerSnap, 'washer').brep;

  for (const [label, b] of [
    ['bolt', boltBrep],
    ['nut', nutBrep],
    ['washer', washerBrep],
  ]) {
    assert.equal(checkBrep(b, { strict: true }).valid, true, `fasteners preview (${label}) invalid B-Rep`);
  }
  return [boltBrep, nutBrep, washerBrep];
}

/** 2. Pocketed 5-Axis Aerospace CNC Rib Bracket (base plate + pocket + vertical clevis lug + bore + 4 bolt holes + rib). */
function buildAerospaceCncBracketBrep() {
  const snap = evaluateCadPart({
    format: 'barocss-cad-part',
    version: 1,
    units: 'mm',
    parameters: {},
    features: [
      {
        id: 'base_sk',
        kind: 'sketch',
        profile: 'loop',
        segments: polygonSegments([
          [-42, -26],
          [42, -26],
          [42, 26],
          [-42, 26],
        ]),
      },
      { id: 'base', kind: 'extrude', sketch: 'base_sk', height: 9 },
      // Weight-relief CNC pocket in front bay
      {
        id: 'pocket_sk',
        kind: 'sketch',
        plane: { origin: [0, 0, 4], normal: [0, 0, 1], xAxis: [1, 0, 0] },
        profile: 'loop',
        segments: polygonSegments([
          [-24, -17],
          [24, -17],
          [24, 1],
          [-24, 1],
        ]),
      },
      { id: 'pocket_tool', kind: 'extrude', sketch: 'pocket_sk', height: 8 },
      { id: 'base_pocketed', kind: 'difference', target: 'base', tool: 'pocket_tool' },
      // Vertical aerospace bearing lug wall along +Y edge
      {
        id: 'lug_sk',
        kind: 'sketch',
        plane: { origin: [0, 26, 0], normal: [0, -1, 0], xAxis: [1, 0, 0] },
        profile: 'loop',
        segments: polygonSegments([
          [-26, 7],
          [26, 7],
          [16, 44],
          [-16, 44],
        ]),
      },
      { id: 'lug', kind: 'extrude', sketch: 'lug_sk', height: 11 },
      { id: 'with_lug', kind: 'union', target: 'base_pocketed', tool: 'lug' },
      // Twin flanking aerospace stiffener ribs leaving central bearing bore 100% clear
      {
        id: 'rib_l',
        kind: 'rib',
        target: 'with_lug',
        min: [-19, 3, 4],
        max: [-13, 16, 26],
      },
      {
        id: 'rib_r',
        kind: 'rib',
        target: 'rib_l',
        min: [13, 3, 4],
        max: [19, 16, 26],
      },
      // Bearing bore through vertical lug
      {
        id: 'bore_sk',
        kind: 'sketch',
        plane: { origin: [0, 28, 0], normal: [0, -1, 0], xAxis: [1, 0, 0] },
        profile: 'circle',
        center: [0, 27],
        radius: 8.5,
      },
      { id: 'bore_tool', kind: 'extrude', sketch: 'bore_sk', height: 18 },
      { id: 'with_bore', kind: 'difference', target: 'rib_r', tool: 'bore_tool' },
      // 4 corner M6 mounting holes
      { id: 'h1', kind: 'hole', target: 'with_bore', center: [-33, -17], radius: 3.3 },
      { id: 'h2', kind: 'hole', target: 'h1', center: [33, -17], radius: 3.3 },
      { id: 'h3', kind: 'hole', target: 'h2', center: [-33, 17], radius: 3.3 },
      { id: 'h4', kind: 'hole', target: 'h3', center: [33, 17], radius: 3.3 },
    ],
  });
  const brep = outputOf(snap, 'h4').brep;
  assert.equal(checkBrep(brep, { strict: true }).valid, true, 'aerospace CNC bracket preview invalid B-Rep');
  return brep;
}

function makeTransparentCrispSvg(rawSvg) {
  return rawSvg
    .replace(/<rect(?:\s+data-role="sheet-bg")?\s+width="100%"\s+height="100%"\s+fill="(?:white|#fff(?:fff)?)"\s*\/>/i, '')
    .replace(/<rect\s+x="0"\s+y="0"\s+width="[^"]+"\s+height="[^"]+"\s+fill="(?:white|#fff(?:fff)?)"\s*\/>/i, '')
    .replace(/stroke-width="1\.6"/g, 'stroke-width="2.2"');
}

export async function renderOfficialExternalPreviews(previewsDir) {
  // 1. barocss-iso-fasteners-catalog
  const fastenerBreps = buildFastenersPreviewBreps();
  const fastenerDoc = projectBreps(fastenerBreps, ['iso'], { hidden: true });
  const fastenerSvg = makeTransparentCrispSvg(renderSvg(fastenerDoc, { width: 640, height: 420, hidden: true }));
  const fastenerPng = await renderPng(fastenerDoc, { width: 640, height: 420, hidden: true });
  writeFileSync(join(previewsDir, 'barocss-iso-fasteners-catalog.svg'), fastenerSvg, 'utf8');
  writeFileSync(join(previewsDir, 'barocss-iso-fasteners-catalog.png'), fastenerPng);

  // 2. barocss-dfm-cnc-aerospace
  const bracketBrep = buildAerospaceCncBracketBrep();
  const bracketDoc = projectBreps([bracketBrep], ['iso'], { hidden: true });
  const bracketSvg = makeTransparentCrispSvg(renderSvg(bracketDoc, { width: 640, height: 420, hidden: true }));
  const bracketPng = await renderPng(bracketDoc, { width: 640, height: 420, hidden: true });
  writeFileSync(join(previewsDir, 'barocss-dfm-cnc-aerospace.svg'), bracketSvg, 'utf8');
  writeFileSync(join(previewsDir, 'barocss-dfm-cnc-aerospace.png'), bracketPng);

  // 3. barocss-iso-a3-drawing-kit — Authentic ISO 7200 A3 4-View Sheet + Title Block + BOM + Balloons
  const fourViewDoc = projectFourViews([bracketBrep], { hidden: true });
  const rawSheetSvg = renderDrawingSheetSvg(
    {
      projection: fourViewDoc,
      titleBlock: {
        title: 'AEROSPACE CNC BEARING BRACKET',
        partNumber: 'BC-ISO7200-A3',
        revision: 'B',
        material: 'AL 7075-T651',
        finish: 'MIL-A-8625 TYPE II',
        drawnBy: 'BaroCSS CAD',
      },
      bom: [
        { item: 1, partNumber: 'BC-BRK-7075', description: '5-Axis CNC Rib Bracket', material: 'AL 7075-T6', quantity: 1, massGrams: 148.5 },
        { item: 2, partNumber: 'ISO-4762-M6', description: 'Socket Head Cap Screw M6x20', material: 'A4-80', quantity: 4, massGrams: 6.2 },
      ],
      balloons: [
        { item: 1, viewId: 'iso', anchor: [0, 22], terminator: 'dot' },
        { item: 2, viewId: 'top', anchor: [33, -17], terminator: 'arrow' },
      ],
    },
    {
      sheet: 'A3',
      orientation: 'landscape',
      projectionAngle: 'third-angle',
      pixelsPerMm: 2,
      hiddenLines: true,
      autoCenterlines: true,
    },
  );
  const sheetSvg = makeTransparentCrispSvg(rawSheetSvg)
    .replace(/stroke-width="1\.2"/g, 'stroke-width="1.9"')
    .replace(/stroke-width="0\.8"/g, 'stroke-width="1.3"');
  const fourViewPng = await renderPng(fourViewDoc, { width: 640, height: 420, hidden: true });
  assert.match(sheetSvg, /<svg[\s>]/, 'barocss-iso-a3-drawing-kit: invalid sheet SVG');
  writeFileSync(join(previewsDir, 'barocss-iso-a3-drawing-kit.svg'), sheetSvg, 'utf8');
  writeFileSync(join(previewsDir, 'barocss-iso-a3-drawing-kit.png'), fourViewPng);
}
