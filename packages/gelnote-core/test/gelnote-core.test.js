import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  DEFAULT_PROTEIN_MARKER_PROFILES,
  WB_GEL_PRESETS,
  addPngDpiBytes,
  applyPixelPipeline,
  autoCropRect,
  buildGelNoteResultSidecar,
  buildToneLut,
  clamp,
  computeWbMigrationRatio,
  computeWbQuantSummary,
  createCustomMarkerProfile,
  createDefaultWbAssay,
  createSyntheticGelImageData,
  detectMarkerRegion,
  drawGelOverlay,
  formatWbQuantCsv,
  generateEqualLaneRois,
  inferLaneGroupName,
  inspectImageHeader,
  measureStripDensitometry,
  parseMarkerBandsInput,
  parseProfilesCsv,
  profilesToCsv,
  readPngDpi,
  rectToLaneCorners,
  relabelBands,
  renderWbPlannerSvg,
  renderWbQuantChartSvg,
  resolveTextOverlaps,
  splitMarkerBand,
  suggestWbCutLines,
  transformContentGeometry
} from '../src/index.js';
import { validateAssay } from '../../shared/src/index.js';

function makeMinimalPngBytes(width = 16, height = 16) {
  // Valid PNG signature + IHDR + IEND for pHYs & inspectImageHeader testing
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  const ihdr = new Uint8Array(25);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, 13);
  ihdr.set([73, 72, 68, 82], 4); // IHDR
  iv.setUint32(8, width);
  iv.setUint32(12, height);
  ihdr[16] = 8; // bit depth
  ihdr[17] = 6; // RGBA
  const iend = new Uint8Array([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  return new Uint8Array([...sig, ...ihdr, ...iend]);
}

test('detectMarkerRegion detects 7/7 DL2000 Plus bands accurately on synthetic gel', () => {
  const dl2000 = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus');
  const synth = createSyntheticGelImageData({
    width: 800,
    height: 520,
    ladderBands: dl2000.bands
  });

  const region = {
    id: 'm1',
    corners: rectToLaneCorners(synth.ladderRect.x1, synth.ladderRect.y1, synth.ladderRect.x2, synth.ladderRect.y2),
    profileId: dl2000.id,
    status: 'confirmed',
    labelSide: 'right',
    polarity: 'auto',
    sensitivity: 60,
    fontSize: 0.022,
    visible: true,
    locked: false
  };

  const detected = detectMarkerRegion(region, synth.imageData, dl2000, 14);
  assert.equal(detected.bands.length, 7);
  assert.deepEqual(
    detected.bands.map((b) => b.bp),
    [2000, 1500, 1000, 750, 500, 250, 100]
  );
  assert.equal(detected.warning, undefined);
  assert.equal(detected.needsReview, false);
  assert.ok(detected.confidence > 0.5);
});

test('relabel/detect NEVER guesses bp when band count mismatches profile', () => {
  const dl2000 = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus'); // 7 bands
  const markerI = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-tiangen-marker-i'); // 6 bands

  // Case 1: Image only has 5 distinct bands while DL2000 Plus expects 7
  const synth5 = createSyntheticGelImageData({
    width: 800,
    height: 520,
    ladderBands: [2000, 1500, 1000, 500, 100]
  });
  const region5 = {
    id: 'm-mismatch-5',
    corners: rectToLaneCorners(synth5.ladderRect.x1, synth5.ladderRect.y1, synth5.ladderRect.x2, synth5.ladderRect.y2),
    profileId: dl2000.id,
    labelSide: 'right',
    polarity: 'auto',
    sensitivity: 60,
    visible: true
  };
  const detected5 = detectMarkerRegion(region5, synth5.imageData, dl2000, 14);
  assert.equal(detected5.bands.length, 5);
  assert.ok(detected5.bands.every((b) => b.bp === undefined));
  assert.equal(detected5.needsReview, true);
  assert.ok(detected5.warning && detected5.warning.includes('应为 7 条'));

  // Case 2: Relabeling a 7-band detection with a 6-band profile clears bp & warns
  const synth7 = createSyntheticGelImageData({ width: 800, height: 520, ladderBands: dl2000.bands });
  const det7 = detectMarkerRegion(
    {
      id: 'm7',
      corners: rectToLaneCorners(synth7.ladderRect.x1, synth7.ladderRect.y1, synth7.ladderRect.x2, synth7.ladderRect.y2),
      profileId: dl2000.id,
      visible: true
    },
    synth7.imageData,
    dl2000,
    14
  );
  const switched = relabelBands({ ...det7, profileId: markerI.id }, markerI, 14);
  assert.equal(switched.bands.length, 7);
  assert.ok(switched.bands.every((b) => b.bp === undefined));
  assert.equal(switched.needsReview, true);
  assert.ok(switched.warning && switched.warning.includes('应为 6 条'));
});

test('splitMarkerBand splits a single merged peak into two bands and relabels bp', () => {
  const synth = createSyntheticGelImageData({
    width: 480,
    height: 500,
    closeBands: [90, 145, 210, 224, 300, 380, 440] // merged/close pair around 210 & 224
  });
  const dl2000 = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus');
  const region = {
    id: 'm-close',
    corners: rectToLaneCorners(synth.ladderRect.x1, synth.ladderRect.y1, synth.ladderRect.x2, synth.ladderRect.y2),
    profileId: dl2000.id,
    labelSide: 'right',
    polarity: 'bright',
    sensitivity: 60,
    visible: true
  };

  // Start with 6 detected bands by temporarily setting lower sensitivity or constructing 6-band state
  const detected = detectMarkerRegion(region, synth.imageData, null, 14);
  const sixBands = detected.bands.slice(0, 6);
  const splitTarget = sixBands[2];
  const beforeLen = sixBands.length;
  const after = splitMarkerBand({ ...detected, bands: sixBands }, synth.imageData, splitTarget.id, dl2000, 14);
  assert.equal(after.bands.length, beforeLen + 1);
  assert.deepEqual(
    after.bands.map((b) => b.bp),
    dl2000.bands
  );
});

test('256-entry Tone LUT matches naive Math.pow formula and pixel pipeline runs fast', () => {
  const params = { brightness: 1.15, contrast: 1.25, gamma: 0.85, invert: true };
  const lut = buildToneLut(params);
  const gammaPower = 1 / params.gamma;

  for (let v = 0; v < 256; v += 1) {
    let val = ((v - 128) * params.contrast + 128) * params.brightness;
    val = 255 * Math.pow(clamp(val, 0, 255) / 255, gammaPower);
    let expected = Math.round(clamp(val, 0, 255));
    if (params.invert) expected = 255 - expected;
    assert.equal(lut[v], expected);
  }

  const synth = createSyntheticGelImageData({ width: 840, height: 560 });
  const t0 = performance.now();
  const out = applyPixelPipeline(synth.imageData, {
    ...DEFAULT_PROCESSING,
    brightness: 1.15,
    contrast: 1.2,
    gamma: 0.9,
    grayscale: true,
    backgroundEqualization: true,
    denoise: 0.3,
    sharpen: 0.2
  });
  const dt = performance.now() - t0;
  assert.equal(out.width, 840);
  assert.equal(out.height, 560);
  assert.ok(dt < 500, `Expected fast pixel pipeline <500ms, got ${dt.toFixed(1)}ms`);
});

test('autoCropRect and transformContentGeometry behavior', () => {
  const synth = createSyntheticGelImageData({ width: 400, height: 300 });
  const crop = autoCropRect(synth.imageData);
  assert.ok(crop && crop.width > 50 && crop.height > 50);

  const sampleContent = {
    processing: { ...DEFAULT_PROCESSING },
    markers: [{ id: 'm1', corners: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 100 }, { x: 10, y: 100 }], bands: [] }],
    annotations: [{ id: 'a1', kind: 'text', text: 'WT', start: { x: 20, y: 20 } }]
  };

  // Pure pixel edit should NOT rewrite geometry or allocate new marker arrays
  const afterPixel = transformContentGeometry(sampleContent, { width: 400, height: 300 }, {
    ...DEFAULT_PROCESSING,
    brightness: 1.3
  });
  assert.equal(afterPixel.markers, sampleContent.markers);

  // Rotation 90 deg SHOULD transform coordinates
  const afterRot = transformContentGeometry(sampleContent, { width: 400, height: 300 }, {
    ...DEFAULT_PROCESSING,
    rotation: 90
  });
  assert.notEqual(afterRot.markers[0].corners[0].x, 10);
});

test('resolveTextOverlaps separates overlapping band labels', () => {
  const dl2000 = DEFAULT_MARKER_PROFILES[4];
  const content = {
    markers: [
      {
        id: 'm1',
        profileId: dl2000.id,
        labelSide: 'right',
        visible: true,
        fontSize: 0.03,
        corners: rectToLaneCorners(40, 20, 90, 400),
        bands: [
          { id: 'b1', point: { x: 90, y: 100 }, labelPoint: { x: 110, y: 100 }, bp: 2000 },
          { id: 'b2', point: { x: 90, y: 103 }, labelPoint: { x: 110, y: 103 }, bp: 1500 }
        ]
      }
    ],
    annotations: []
  };
  const laid = resolveTextOverlaps(content, { width: 500, height: 500 }, [dl2000], { type: 'all' });
  const y1 = laid.markers[0].bands[0].labelPoint.y;
  const y2 = laid.markers[0].bands[1].labelPoint.y;
  assert.ok(Math.abs(y2 - y1) >= 12, `Expected separated labels, got y1=${y1}, y2=${y2}`);
});

test('drawGelOverlay honors marker.visible, marker.nameVisible, and band.labelVisible (visibility bug fix)', () => {
  const dl2000 = DEFAULT_MARKER_PROFILES[4];
  const synth = createSyntheticGelImageData({ width: 300, height: 300 });
  const drawnTexts = [];
  const mockCtx = {
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    arc() {},
    strokeRect() {},
    setLineDash() {},
    strokeText() {},
    fillText(txt) {
      drawnTexts.push(txt);
    }
  };

  drawGelOverlay(mockCtx, {
    imageData: synth.imageData,
    profiles: [dl2000],
    showGuides: false,
    content: {
      markers: [
        {
          id: 'hidden-marker',
          profileId: dl2000.id,
          visible: false,
          corners: rectToLaneCorners(20, 20, 60, 200),
          bands: [{ id: 'b1', point: { x: 60, y: 80 }, labelPoint: { x: 80, y: 80 }, bp: 2000 }]
        },
        {
          id: 'partial-marker',
          profileId: dl2000.id,
          visible: true,
          nameVisible: false,
          corners: rectToLaneCorners(100, 20, 140, 200),
          bands: [
            { id: 'b2', point: { x: 140, y: 80 }, labelPoint: { x: 160, y: 80 }, bp: 2000, labelVisible: false },
            { id: 'b3', point: { x: 140, y: 140 }, labelPoint: { x: 160, y: 140 }, bp: 1500, labelVisible: true }
          ]
        }
      ],
      annotations: [{ id: 'a-hidden', kind: 'text', text: 'HIDDEN', start: { x: 10, y: 10 }, visible: false }]
    }
  });

  assert.deepEqual(drawnTexts, ['1500 bp']);
});

test('PNG pHYs 600 DPI inject/read roundtrip and image header inspection', () => {
  const raw = makeMinimalPngBytes(1344, 1100);
  const withDpi = addPngDpiBytes(raw, 600, 600);
  const dpi = readPngDpi(withDpi);
  assert.deepEqual(dpi, { dpiX: 600, dpiY: 600 });

  const info = inspectImageHeader(withDpi);
  assert.equal(info.format, 'png');
  assert.equal(info.width, 1344);
  assert.equal(info.height, 1100);
  assert.equal(info.dpiX, 600);
});

test('CSV marker profiles roundtrip and gelnote-result sidecar builder', () => {
  const csv = profilesToCsv(DEFAULT_MARKER_PROFILES.slice(0, 3));
  const parsed = parseProfilesCsv(csv);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0].bands, DEFAULT_MARKER_PROFILES[0].bands);

  const dl2000 = DEFAULT_MARKER_PROFILES[4];
  const sidecar = buildGelNoteResultSidecar({
    imageName: 'D1_DONOR.tif',
    imageSha256: 'abc123',
    marker: {
      confidence: 0.85,
      polarity: 'auto',
      sensitivity: 60,
      bands: dl2000.bands.map((bp) => ({ bp }))
    },
    profile: dl2000,
    manualEdits: 1,
    reviewedBy: 'user',
    reviewedAt: '2026-12-15T08:00:00Z'
  });
  assert.equal(sidecar.schema, 'gelnote-result');
  assert.equal(sidecar.needsReview, false);
  assert.equal(sidecar.detectedBands, 7);
});

test('WB protein markers, migration ratios, auto cut lines, SVG planner (light/dark), and schema validation', () => {
  assert.equal(DEFAULT_PROTEIN_MARKER_PROFILES.length, 4);
  assert.equal(DEFAULT_PROTEIN_MARKER_PROFILES[0].unit, 'kDa');
  assert.ok(WB_GEL_PRESETS.some((p) => p.id === '4-20%'));

  const rHigh = computeWbMigrationRatio(130, '4-20%');
  const rMid = computeWbMigrationRatio(55, '4-20%');
  const rLow = computeWbMigrationRatio(17, '4-20%');
  assert.ok(rHigh < rMid && rMid < rLow, 'Higher kDa should stay closer to top well');

  const wb = createDefaultWbAssay({
    assayId: 'wb-test-1',
    name: 'WB 裁膜测试',
    gelType: '4-20%',
    laneCount: 8,
    dualMarkers: true
  });
  assert.equal(wb.type, 'wb_gel');
  assert.equal(wb.lanes.length, 8);
  assert.equal(wb.lanes[0].isMarker, true);
  assert.equal(wb.lanes[7].isMarker, true);
  assert.equal(wb.laneHeaderLabels.length, 6);

  wb.targets = [
    { id: 't1', name: 'TargetA', kda: 86, kdaMax: 86, antibody: 'Ab-A', dilution: '1:1000', color: '#4F6296' },
    { id: 't2', name: 'Actin', kda: 42, kdaMax: 42, antibody: 'Ab-Actin', dilution: '1:5000', color: '#D99338', isLoadingControl: true },
    { id: 't3', name: 'Cleaved', kda: 17, kdaMax: 19, antibody: 'Ab-C', dilution: '1:1000', color: '#C85252' }
  ];
  const cuts = suggestWbCutLines(wb.targets, '4-20%');
  assert.equal(cuts.length, 2);
  assert.ok(cuts[0] > 42 && cuts[0] < 86);
  assert.ok(cuts[1] > 19 && cuts[1] < 42);
  wb.cutLinesKda = cuts;

  const validated = validateAssay(wb);
  assert.equal(validated.ok, true, validated.errors?.join('; '));
  assert.equal(validated.data.type, 'wb_gel');
  assert.equal(validated.data.targets.length, 3);

  const svgLight = renderWbPlannerSvg(validated.data, { dark: false });
  assert.ok(svgLight.includes('TargetA'));
  assert.ok(svgLight.includes('stroke-dasharray="6 4"'));
  assert.ok(svgLight.includes('fill="#FFFFFF"'));

  const svgDark = renderWbPlannerSvg(validated.data, { dark: true });
  assert.ok(svgDark.includes('fill="#171B19"'));
  assert.ok(svgDark.includes('Cleaved'));
});

test('WB raw-pixel ROI densitometry, dual polarities, control normalization, SVG chart, and Prism CSV', () => {
  assert.equal(inferLaneGroupName('Ctrl-1'), 'Ctrl');
  assert.equal(inferLaneGroupName('KO_2'), 'KO');
  assert.equal(inferLaneGroupName('Treat 3'), 'Treat');
  assert.equal(inferLaneGroupName('WT(1)'), 'WT');
  assert.equal(inferLaneGroupName('Blank'), 'Blank');

  const laneLabels = ['Ctrl-1', 'Ctrl-2', 'KO-1', 'KO-2'];
  const rois = generateEqualLaneRois(laneLabels, { yPct: 0.25, hPct: 0.5 });
  assert.equal(rois.length, 4);

  // Synthetic 200×40 blot: white background (240), dark bands inside y=14..26
  // Ctrl lanes get ~100 intensity drop (140), KO lanes get ~200 drop (40) -> ~2x fold change
  const makeSynthBlot = (width, height, bgGray, bandDeltas, polarity) => {
    const data = new Uint8ClampedArray(width * height * 4);
    data.fill(bgGray);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    rois.forEach((roi, li) => {
      const x0 = Math.floor(roi.xPct * width) + 2;
      const x1 = Math.ceil((roi.xPct + roi.wPct) * width) - 2;
      const delta = bandDeltas[li];
      const val = polarity === 'light_on_dark' ? bgGray + delta : bgGray - delta;
      for (let y = 14; y < 26; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const idx = (y * width + x) * 4;
          data[idx] = val;
          data[idx + 1] = val;
          data[idx + 2] = val;
        }
      }
    });
    return { width, height, data };
  };

  const targetRaw = makeSynthBlot(200, 40, 240, [80, 80, 160, 160], 'dark_on_light');
  const ctrlRaw = makeSynthBlot(200, 40, 20, [100, 100, 100, 100], 'light_on_dark');

  const targetMeas = measureStripDensitometry(targetRaw, rois, { polarity: 'dark_on_light' });
  const ctrlMeas = measureStripDensitometry(ctrlRaw, rois, { polarity: 'light_on_dark' });
  assert.ok(targetMeas[0].netIntDen > 0);
  assert.ok(Math.abs(targetMeas[2].netIntDen / targetMeas[0].netIntDen - 2.0) < 0.05);
  assert.ok(Math.abs(ctrlMeas[2].netIntDen / ctrlMeas[0].netIntDen - 1.0) < 0.05);

  const wbAssay = {
    assayId: 'wb-quant-1',
    type: 'wb_gel',
    name: 'WB Quantitative Check',
    gelType: '10%',
    markerProfileId: 'protein-pageruler-plus-250',
    dualMarkers: true,
    lanes: [
      { laneNumber: 1, label: 'Marker', isMarker: true },
      ...laneLabels.map((label, i) => ({ laneNumber: i + 2, label, isMarker: false }))
    ],
    laneHeaderLabels: laneLabels,
    targets: [],
    cutLinesKda: [],
    densitometry: {
      controlStripId: 's-ctrl',
      controlGroup: 'Ctrl',
      laneGroups: ['Ctrl', 'Ctrl', 'KO', 'KO']
    },
    strips: [
      { id: 's-tgt', label: 'p-ERK', kdaLabel: '42 kDa', mediaId: null, polarity: 'dark_on_light', rois, measurements: targetMeas },
      { id: 's-ctrl', label: 'β-Actin', kdaLabel: '42 kDa', mediaId: null, isLoadingControl: true, polarity: 'light_on_dark', rois, measurements: ctrlMeas }
    ]
  };

  const summary = computeWbQuantSummary(wbAssay);
  assert.equal(summary.targets.length, 1);
  const ctrlGroup = summary.targets[0].groups.find((g) => g.group === 'Ctrl');
  const koGroup = summary.targets[0].groups.find((g) => g.group === 'KO');
  assert.equal(ctrlGroup.mean, 1);
  assert.ok(Math.abs(koGroup.mean - 2) < 0.05, `Expected KO fold-change ~2.0, got ${koGroup.mean}`);

  const chartLight = renderWbQuantChartSvg(summary, { dark: false });
  assert.ok(chartLight.includes('p-ERK'));
  assert.ok(chartLight.includes('Ctrl = 1.0'));
  assert.ok(chartLight.includes('<circle '));
  const chartDark = renderWbQuantChartSvg(summary, { dark: true });
  assert.ok(chartDark.includes('fill="#171B19"'));

  const csv = formatWbQuantCsv(wbAssay, summary);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('[Lane Details]'));
  assert.ok(csv.includes('[Group Summary]'));
  assert.ok(csv.includes('p-ERK,KO,2,'));
});

test('standard DNA marker additions, band parser, and custom marker profile validation', () => {
  const stdDl2000 = DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-standard-dl2000');
  assert.ok(stdDl2000);
  assert.deepEqual(stdDl2000.bands, [2000, 1000, 750, 500, 250, 100]);
  assert.ok(DEFAULT_MARKER_PROFILES.some((p) => p.id === 'profile-standard-dl1000'));
  assert.ok(DEFAULT_MARKER_PROFILES.some((p) => p.id === 'profile-50bp-ladder'));
  assert.ok(DEFAULT_MARKER_PROFILES.some((p) => p.id === 'profile-dl10000'));

  assert.deepEqual(parseMarkerBandsInput('100bp, 500，2000; 750\n500 1000 bad -5'), [2000, 1000, 750, 500, 100]);

  const invalid = createCustomMarkerProfile({ name: '空', bands: '500' });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.length >= 1);

  const valid = createCustomMarkerProfile({
    name: '自配 6 带 Marker',
    displayName: 'Custom-6',
    bands: '100, 250, 500, 1000, 1500, 3000',
    labelSide: 'left',
    note: 'PCR 鉴定专用'
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.profile.custom, true);
  assert.equal(valid.profile.labelSide, 'left');
  assert.deepEqual(valid.profile.bands, [3000, 1500, 1000, 500, 250, 100]);
});

