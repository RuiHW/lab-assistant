export function buildGelNoteResultSidecar({
  imageName,
  imageSha256 = '',
  marker = null,
  profile = null,
  manualEdits = 0,
  processing = {},
  reviewedBy = null,
  reviewedAt = null
}) {
  const bands = marker?.bands || [];
  const expectedBands = profile?.bands?.length ?? 0;
  const detectedBands = bands.length;
  const hasMismatch = Boolean(profile && expectedBands !== detectedBands);
  const lowConf = marker?.confidence !== undefined && marker.confidence < 0.35;

  return {
    schema: 'gelnote-result',
    version: 1,
    image: imageName || 'unknown',
    imageSha256,
    markerProfile: profile?.id || null,
    markerDisplayName: profile?.displayName || null,
    detectedBands,
    expectedBands,
    assignedBps: bands.filter((b) => b.bp !== undefined).map((b) => b.bp),
    manualEdits,
    confidence: marker?.confidence ?? null,
    needsReview: Boolean(hasMismatch || lowConf || !reviewedBy),
    warning: marker?.warning || null,
    reviewedBy,
    reviewedAt,
    software: 'LabAssistant-GelNote 0.8.0',
    parameters: {
      polarity: marker?.polarity || 'auto',
      sensitivity: marker?.sensitivity ?? 60,
      processing
    }
  };
}
