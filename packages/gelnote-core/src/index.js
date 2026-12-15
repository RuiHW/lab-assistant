export {
  DEFAULT_MARKER_PROFILES,
  profilesToCsv,
  parseProfilesCsv
} from './profiles.js';

export {
  clamp,
  median,
  standardDeviation,
  luminanceAt,
  movingAverage,
  boxBlurFloat32,
  boxBlurRgba
} from './math.js';

export {
  add,
  subtract,
  multiply,
  length,
  normalize,
  midpoint,
  distance,
  rotatePoint,
  rotatedBounds,
  laneGeometry,
  rectToLaneCorners,
  pointOnLane,
  projectOnLane,
  sideAnchorOnLane,
  defaultLabelPoint,
  defaultMarkerNamePoint,
  markerCentroid,
  pointInPolygon,
  clampPointToImage,
  hasGeometryChange,
  transformContentGeometry,
  transformCropForRotation
} from './geometry.js';

export {
  DEFAULT_PROCESSING,
  makeImageData,
  createProcessingSettings,
  buildToneLut,
  computeEdgeBackground,
  applyPixelPipeline,
  autoCropRect,
  GelImagePipeline
} from './processing.js';

export {
  sampleLaneProfile,
  analyzeLane,
  createBands,
  relabelBands,
  detectMarkerRegion,
  splitMarkerBand,
  proposeMarkerRegions
} from './detection.js';

export {
  DEFAULT_FONT_FAMILY,
  imageFontPx,
  estimateTextWidth,
  autoColorAt,
  resolveColor,
  showLeaderLine,
  resolveTextOverlaps
} from './layout.js';

export {
  crc32,
  readPngDpi,
  addPngDpiBytes,
  addPngDpiBlob,
  inspectImageHeader,
  createSyntheticGelImageData
} from './png.js';

export {
  drawGelOverlay,
  exportAnnotatedPngBlob
} from './render.js';

export {
  buildGelNoteResultSidecar
} from './sidecar.js';
