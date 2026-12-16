import { classifyIndel } from './bam.js';
import { summarizeBatchResults } from './batch.js';

const BASE_STYLE = {
  A: ['#DCFCE7', '#166534'],
  T: ['#FEE2E2', '#991B1B'],
  C: ['#DBEAFE', '#1E40AF'],
  G: ['#FEF3C7', '#92400E'],
  '-': ['#F3F4F6', '#4B5563'],
  N: ['#E5E7EB', '#374151']
};

const CLASS_COLORS = {
  FS: '#2563EB',
  IF: '#F59E0B',
  WT: '#10B981',
  EDITED: '#2563EB'
};

function escXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtInt(n) {
  return Number(n || 0).toLocaleString('en-US');
}

export function renderCrisprReportSvg(
  result,
  {
    isCodingExon = result?.isCodingExon !== false,
    negCtrlAssay = null
  } = {}
) {
  const ref = result.refSeq || '';
  const refLen = ref.length || result.refLength || 233;
  const sg = result.sgInfo || {};
  const w = result.windows || {};
  const qc = result.qcSummary || {};
  const m = result.editingMetrics || {};
  const th = result.thresholds || { minReadQ: 25, minWinQ: 20, maxLen: refLen + 27 };

  const targWs0 = w.targWs0 ?? 0;
  const targWe0 = w.targWe0 ?? refLen;
  const ctrlWs0 = w.ctrlWs0 ?? 30;
  const ctrlWe0 = w.ctrlWe0 ?? 61;
  const dispWs0 = w.dispWs0 ?? 0;
  const dispWe0 = w.dispWe0 ?? refLen;

  const nPass = qc.strictQcPassedReads || 0;
  const nRaw = qc.rawFastqReads || 0;
  const nWt = m.wtReads || 0;
  const nFs = m.frameshiftReads || 0;
  const nIf = m.inFrameReads || 0;
  const nEdited = m.editedReads ?? Math.max(0, nPass - nWt);

  const editPct = nPass ? (nEdited / nPass) * 100.0 : 0.0;
  const fsPct = nPass ? (nFs / nPass) * 100.0 : 0.0;
  const ifPct = nPass ? (nIf / nPass) * 100.0 : 0.0;
  const wtPct = nPass ? (nWt / nPass) * 100.0 : 0.0;
  const ctrlNoiseN = m.controlNoiseReads || 0;
  const ctrlNoisePct = nPass ? (ctrlNoiseN / nPass) * 100.0 : 0.0;
  const passRate = nRaw ? (nPass / nRaw) * 100.0 : 0.0;

  const hasNegCtrl = Boolean(negCtrlAssay && negCtrlAssay.assayId !== result.assayId);
  const bgEditPct = hasNegCtrl ? Number(negCtrlAssay.editingMetrics?.editingPct || 0) : 0;
  const netEditPct = hasNegCtrl ? Math.max(0, editPct - bgEditPct) : editPct;

  const parts = [];
  const add = (s) => parts.push(s);

  add(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1000" viewBox="0 0 1440 1000">'
  );
  add(
    '<style>' +
      ".ui { font-family: -apple-system, 'Helvetica Neue', Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif; }" +
      ".mono { font-family: Menlo, Monaco, 'Courier New', monospace; }" +
      '</style>'
  );
  add('<rect x="0" y="0" width="1440" height="1000" fill="#F8FAFC"/>');

  // Header Bar (y=0..96)
  add('<rect x="0" y="0" width="1440" height="96" fill="#FFFFFF"/>');
  add('<line x1="0" y1="96" x2="1440" y2="96" stroke="#E2E8F0" stroke-width="1.5"/>');

  add(
    `<text x="36" y="34" class="ui" font-size="22" font-weight="700" fill="#0F172A">CRISPR-Cas9 Nanopore Amplicon Report — ${escXml(result.sampleName || 'Sample')}</text>`
  );
  const strandTxt = sg.strand === '-' ? 'minus strand' : 'plus strand';
  add(
    `<text x="36" y="57" class="ui" font-size="12.5" fill="#475569">sgRNA: <tspan class="mono" font-weight="600" fill="#1E293B">${escXml(sg.sgrna || result.sgrna || '')}</tspan> (${escXml(strandTxt)}, PAM: ${escXml(sg.pamDisplay || '')})</text>`
  );
  const modeNote = isCodingExon ? 'Coding Exon (FS/IF)' : 'Intron / Indel Only';
  add(
    `<text x="36" y="77" class="ui" font-size="12.5" fill="#475569">Amplicon: ${refLen} bp  |  Strict QC: Full-length, Read Q&gt;=${Number(th.minReadQ ?? 25).toFixed(0)}, Win Q&gt;=${th.minWinQ ?? 20}  |  ${modeNote}</text>`
  );

  // 4 KPI Cards
  const kpi2Sub = hasNegCtrl
    ? `${fmtInt(nEdited)} / ${fmtInt(nPass)} | Net: ${netEditPct.toFixed(1)}%`
    : `${fmtInt(nEdited)} / ${fmtInt(nPass)} reads`;
  const kpi3 = isCodingExon
    ? ['Frameshift / In-frame', `${fsPct.toFixed(1)}% / ${ifPct.toFixed(1)}%`, `${fmtInt(nFs)} FS | ${fmtInt(nIf)} IF | ${fmtInt(nWt)} WT`, '#7C3AED', '#F5F3FF']
    : ['Wild-type Unedited', `${wtPct.toFixed(1)}%`, `${fmtInt(nWt)} WT | ${fmtInt(nEdited)} Edited`, '#0F766E', '#F0FDFA'];

  const kpis = [
    ['Strict QC Reads', `${fmtInt(nPass)} / ${fmtInt(nRaw)}`, `${passRate.toFixed(1)}% passed filters`, '#0F172A', '#F1F5F9'],
    ['Total Editing (Indel)', `${editPct.toFixed(1)}%`, kpi2Sub, '#2563EB', '#EFF6FF'],
    kpi3,
    ['Control Window Noise', `${ctrlNoisePct.toFixed(2)}%`, `${ctrlNoiseN} / ${fmtInt(nPass)} @ ${ctrlWs0 + 1}-${ctrlWe0} bp`, '#059669', '#ECFDF5']
  ];

  let kx = 668;
  const kw = 175;
  for (const [title, val, sub, accent, bg] of kpis) {
    add(`<rect x="${kx}" y="16" width="${kw}" height="62" rx="8" fill="${bg}" stroke="#E2E8F0" stroke-width="1"/>`);
    add(`<text x="${kx + 12}" y="33" class="ui" font-size="11" font-weight="600" fill="#64748B">${escXml(title)}</text>`);
    add(`<text x="${kx + 12}" y="54" class="ui" font-size="18" font-weight="700" fill="${accent}">${escXml(val)}</text>`);
    add(`<text x="${kx + 12}" y="69" class="ui" font-size="10.5" fill="#475569">${escXml(sub)}</text>`);
    kx += kw + 12;
  }

  // Panel A: Allele Alignment (x=36..1404, y=110..520)
  add('<rect x="36" y="110" width="1368" height="410" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.2"/>');
  const nDisp = Math.max(1, dispWe0 - dispWs0);
  add(
    `<text x="56" y="136" class="ui" font-size="15.5" font-weight="700" fill="#0F172A">Panel A: Allele Alignment &amp; Frequency (${nDisp} bp window: ${dispWs0 + 1}–${dispWe0} bp)</text>`
  );
  const subA = isCodingExon
    ? `Top 7 alleles after strict QC; classified by net indel within target window (${targWs0 + 1}–${targWe0} bp)`
    : `Top 7 alleles after strict QC; target window ${targWs0 + 1}–${targWe0} bp (Indel-only mode)`;
  add(`<text x="56" y="154" class="ui" font-size="11.5" fill="#64748B">${escXml(subA)}</text>`);

  const seqX0 = 122;
  const cellW = Math.min(20, Math.floor(820 / nDisp));
  const cellH = 25;
  const trackY = 179;

  const pamC0 = Math.max(0, (sg.pamStart0 ?? 0) - dispWs0);
  const pamC1 = Math.min(nDisp, (sg.pamEnd0 ?? 0) - dispWs0);
  if (pamC1 > pamC0) {
    const px0 = seqX0 + pamC0 * cellW;
    const pw = (pamC1 - pamC0) * cellW;
    add(`<rect x="${px0}" y="${trackY - 14}" width="${pw}" height="15" rx="3" fill="#FEE2E2" stroke="#EF4444" stroke-width="1.2"/>`);
    add(`<text x="${px0 + pw / 2}" y="${trackY - 3}" text-anchor="middle" class="ui" font-size="10" font-weight="700" fill="#B91C1C">PAM</text>`);
  }

  const sgC0 = Math.max(0, (sg.protoStart0 ?? 0) - dispWs0);
  const sgC1 = Math.min(nDisp, (sg.protoEnd0 ?? 0) - dispWs0);
  if (sgC1 > sgC0) {
    const sx0 = seqX0 + sgC0 * cellW;
    const sw = (sgC1 - sgC0) * cellW;
    add(`<rect x="${sx0}" y="${trackY - 14}" width="${sw}" height="15" rx="3" fill="#DBEAFE" stroke="#3B82F6" stroke-width="1.2"/>`);
    const arrow = sg.strand === '-' ? '<- sgRNA (minus)' : 'sgRNA (plus) ->';
    add(`<text x="${sx0 + sw / 2}" y="${trackY - 3}" text-anchor="middle" class="ui" font-size="10" font-weight="700" fill="#1D4ED8">${escXml(arrow)}</text>`);
  }

  const cutAfter = sg.cutAfter1Based ?? Math.round((dispWs0 + dispWe0) / 2);
  const cutCol = cutAfter - dispWs0;
  const cutX = seqX0 + cutCol * cellW;
  add(
    `<text x="${cutX}" y="${trackY - 18}" text-anchor="middle" class="ui" font-size="10.5" font-weight="700" fill="#DC2626">Cut ${cutAfter}|${cutAfter + 1}</text>`
  );

  for (let idx = 0; idx < nDisp; idx += 5) {
    const pos1 = dispWs0 + idx + 1;
    const cx = seqX0 + idx * cellW + cellW / 2;
    add(`<text x="${cx}" y="192" text-anchor="middle" class="mono" font-size="9.5" fill="#64748B">${pos1}</text>`);
  }

  const drawSeqRow = (yTop, label, seqChars, isWt = false, insertions = []) => {
    const lblCol = isWt ? '#0F172A' : '#475569';
    const lblWt = isWt ? '700' : '600';
    add(`<text x="${seqX0 - 10}" y="${yTop + 17}" text-anchor="end" class="ui" font-size="12" font-weight="${lblWt}" fill="${lblCol}">${escXml(label)}</text>`);

    for (let i = 0; i < seqChars.length; i += 1) {
      const ch = seqChars[i];
      const cx = seqX0 + i * cellW;
      const [fill, fg] = BASE_STYLE[ch] || BASE_STYLE.N;
      const refCh = ref[dispWs0 + i];
      let strokeAttr = 'stroke="#FFFFFF" stroke-width="0.8"';
      if (!isWt && ch !== '-' && ch !== refCh) {
        strokeAttr = 'stroke="#7C3AED" stroke-width="1.5"';
      }
      add(`<rect x="${cx}" y="${yTop}" width="${cellW}" height="${cellH}" rx="2" fill="${fill}" ${strokeAttr}/>`);
      const dispCh = ch === '-' ? '—' : ch;
      add(`<text x="${cx + cellW / 2}" y="${yTop + 17}" text-anchor="middle" class="mono" font-size="13" font-weight="700" fill="${fg}">${escXml(dispCh)}</text>`);
    }

    // Insertion markers without shifting aligned grid columns
    if (!isWt && Array.isArray(insertions) && insertions.length > 0) {
      for (const ins of insertions) {
        const rel = Number(ins.pos0) - dispWs0;
        if (rel >= 0 && rel <= nDisp) {
          const ix = seqX0 + rel * cellW;
          add(`<line x1="${ix}" y1="${yTop - 2}" x2="${ix}" y2="${yTop + cellH + 2}" stroke="#7C3AED" stroke-width="2"/>`);
          add(`<rect x="${ix - 14}" y="${yTop - 11}" width="28" height="12" rx="3" fill="#7C3AED"/>`);
          add(`<text x="${ix}" y="${yTop - 2}" text-anchor="middle" class="mono" font-size="8.5" font-weight="700" fill="#FFFFFF">+${String(ins.seq || '').length}</text>`);
        }
      }
    }
  };

  const wtDisp = ref.slice(dispWs0, dispWe0);
  const rowY0 = 199;
  drawSeqRow(rowY0, 'WT (Ref)', wtDisp, true, []);
  add(`<text x="965" y="${rowY0 + 17}" class="ui" font-size="12" font-weight="700" fill="#0F172A">Reference Sequence (${refLen} bp amplicon)</text>`);

  const top7 = (result.topAlleles || []).slice(0, 7);
  const barX0 = 965;
  const barMaxW = 205;
  const maxPctScale = Math.max(45.0, Math.max(0, ...top7.map((a) => (nPass ? (a.count / nPass) * 100.0 : 0))) * 1.15);
  const rowPitch = 32;
  const firstAlleleY = 235;

  top7.forEach((allele, idx) => {
    const ry = firstAlleleY + idx * rowPitch;
    const pct = nPass ? (allele.count / nPass) * 100.0 : 0.0;
    drawSeqRow(ry, `Allele #${idx + 1}`, allele.alignedGridSeq || '', false, allele.insertions || []);

    const bwBar = Math.max(2.0, (pct / maxPctScale) * barMaxW);
    const barColor = isCodingExon
      ? CLASS_COLORS[allele.class] || CLASS_COLORS.FS
      : allele.class === 'WT'
        ? CLASS_COLORS.WT
        : CLASS_COLORS.EDITED;
    add(`<rect x="${barX0}" y="${ry + 5}" width="${barMaxW}" height="15" rx="3" fill="#F1F5F9"/>`);
    add(`<rect x="${barX0}" y="${ry + 5}" width="${bwBar.toFixed(1)}" height="15" rx="3" fill="${barColor}"/>`);

    const indelStr = (allele.netIndelBp === 0 ? '0 bp' : `${allele.netIndelBp > 0 ? '+' : ''}${allele.netIndelBp} bp`).padStart(6, ' ');
    const pctStr = pct.toFixed(1).padStart(5, ' ');
    const cntStr = String(allele.count).padStart(3, ' ');
    const tagStr = isCodingExon ? `[${allele.class}]` : allele.class === 'WT' ? '[WT]' : '[Indel]';
    const metaTxt = `${pctStr}% (${cntStr})  ${indelStr} ${tagStr}`;
    add(
      `<text x="${barX0 + barMaxW + 10}" y="${ry + 17}" xml:space="preserve" class="mono" font-size="11.5" font-weight="600" fill="#1E293B">${escXml(metaTxt)}</text>`
    );
  });

  const lastRowBottom =
    top7.length > 0 ? firstAlleleY + (top7.length - 1) * rowPitch + cellH + 4 : rowY0 + cellH + 8;
  add(`<line x1="${cutX}" y1="${trackY - 14}" x2="${cutX}" y2="${lastRowBottom}" stroke="#DC2626" stroke-width="2" stroke-dasharray="4,3"/>`);
  if (pamC1 > pamC0) {
    const px0 = seqX0 + pamC0 * cellW;
    const pw = (pamC1 - pamC0) * cellW;
    add(`<rect x="${px0}" y="${rowY0}" width="${pw}" height="${cellH}" fill="none" stroke="#DC2626" stroke-width="1.8" rx="2"/>`);
  }

  const top7Sum = top7.reduce((s, a) => s + a.count, 0);
  const top7Pct = nPass ? (top7Sum / nPass) * 100.0 : 0.0;
  const legendA = isCodingExon
    ? `<tspan fill="#2563EB" font-weight="700">■</tspan> [FS] Frameshift    <tspan fill="#F59E0B" font-weight="700">■</tspan> [IF] In-frame    <tspan fill="#10B981" font-weight="700">■</tspan> [WT] Wild-type`
    : `<tspan fill="#2563EB" font-weight="700">■</tspan> [Indel] Edited    <tspan fill="#10B981" font-weight="700">■</tspan> [WT] Wild-type`;
  add(
    `<text x="56" y="499" xml:space="preserve" class="ui" font-size="11.5" fill="#475569">Top 7 alleles account for <tspan font-weight="700" fill="#0F172A">${top7Pct.toFixed(1)}%</tspan> (${fmtInt(top7Sum)} / ${fmtInt(nPass)}) of strict-QC reads.    ${legendA}    |    <tspan fill="#7C3AED" font-weight="700">□</tspan> Purple border = SNV mismatch</text>`
  );

  // Panel B: Full Amplicon Profile (x=36..850, y=536..968)
  add('<rect x="36" y="536" width="814" height="432" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.2"/>');
  add(`<text x="56" y="563" class="ui" font-size="15.5" font-weight="700" fill="#0F172A">Panel B: Per-Base Indel Rate Across Amplicon (1–${refLen} bp)</text>`);
  add('<text x="56" y="581" class="ui" font-size="11.5" fill="#64748B">Demonstrates sharp editing peak at sgRNA cut site vs. near-zero Nanopore background across flanks</text>');

  const bx0 = 108;
  const bx1 = 822;
  const by0 = 606;
  const by1 = 896;
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  const mapBx = (pos1) => bx0 + ((pos1 - 1.0) / Math.max(1, refLen - 1)) * bw;
  const mapBy = (pctVal) => by1 - (pctVal / 100.0) * bh;

  const cxStart = mapBx(ctrlWs0 + 1);
  const cxEnd = mapBx(ctrlWe0);
  add(`<rect x="${cxStart.toFixed(1)}" y="${by0}" width="${(cxEnd - cxStart).toFixed(1)}" height="${bh}" fill="#F1F5F9"/>`);
  add(`<text x="${((cxStart + cxEnd) / 2).toFixed(1)}" y="${by0 + 16}" text-anchor="middle" class="ui" font-size="10.5" font-weight="600" fill="#475569">Internal Control</text>`);
  add(`<text x="${((cxStart + cxEnd) / 2).toFixed(1)}" y="${by0 + 30}" text-anchor="middle" class="ui" font-size="10" fill="#64748B">(${ctrlWs0 + 1}–${ctrlWe0} bp: ${ctrlNoisePct.toFixed(2)}%)</text>`);

  const txStart = mapBx(targWs0 + 1);
  const txEnd = mapBx(targWe0);
  add(`<rect x="${txStart.toFixed(1)}" y="${by0}" width="${(txEnd - txStart).toFixed(1)}" height="${bh}" fill="#FEF2F2"/>`);
  add(`<text x="${((txStart + txEnd) / 2).toFixed(1)}" y="${by0 + 18}" text-anchor="middle" class="ui" font-size="10.5" font-weight="700" fill="#B91C1C">Target Window</text>`);

  for (const ytick of [0, 20, 40, 60, 80, 100]) {
    const yy = mapBy(ytick);
    add(`<line x1="${bx0}" y1="${yy.toFixed(1)}" x2="${bx1}" y2="${yy.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/>`);
    add(`<text x="${bx0 - 10}" y="${(yy + 4).toFixed(1)}" text-anchor="end" class="ui" font-size="11" fill="#475569">${ytick}%</text>`);
  }

  add(`<text x="58" y="${((by0 + by1) / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 58 ${((by0 + by1) / 2).toFixed(1)})" class="ui" font-size="12" font-weight="600" fill="#334155">Indel Frequency (%)</text>`);

  const rates = result.perBaseRates || [];
  if (rates.length > 0) {
    const pts = rates.map((rate, i) => `${mapBx(i + 1).toFixed(1)},${mapBy(rate).toFixed(1)}`);
    const polyStr = pts.join(' ');
    const areaStr = `${mapBx(1).toFixed(1)},${by1.toFixed(1)} ${polyStr} ${mapBx(refLen).toFixed(1)},${by1.toFixed(1)}`;
    add(`<polygon points="${areaStr}" fill="#3B82F6" fill-opacity="0.18"/>`);
    add(`<polyline points="${polyStr}" fill="none" stroke="#2563EB" stroke-width="2.2" stroke-linejoin="round"/>`);
  }

  const bCutX = mapBx(cutAfter + 0.5);
  add(`<line x1="${bCutX.toFixed(1)}" y1="${by0}" x2="${bCutX.toFixed(1)}" y2="${by1}" stroke="#DC2626" stroke-width="1.6" stroke-dasharray="4,3"/>`);
  const cutLblAnchor = bCutX + 90 > bx1 ? 'end' : 'start';
  const cutLblX = cutLblAnchor === 'end' ? bCutX - 6 : bCutX + 6;
  add(`<text x="${cutLblX.toFixed(1)}" y="${by0 + 38}" text-anchor="${cutLblAnchor}" class="ui" font-size="10.5" font-weight="700" fill="#DC2626">Cut ${cutAfter}|${cutAfter + 1}</text>`);

  let maxRate = 0;
  let maxPos = 1;
  for (let i = 0; i < rates.length; i += 1) {
    if (rates[i] > maxRate) {
      maxRate = rates[i];
      maxPos = i + 1;
    }
  }
  const peakX = mapBx(maxPos);
  const peakY = mapBy(maxRate);
  add(`<circle cx="${peakX.toFixed(1)}" cy="${peakY.toFixed(1)}" r="4" fill="#DC2626"/>`);
  const canPlaceLeft = txStart - 135 >= bx0;
  if (canPlaceLeft) {
    const lblPx = txStart - 10;
    add(`<line x1="${(lblPx + 4).toFixed(1)}" y1="${peakY.toFixed(1)}" x2="${(peakX - 5).toFixed(1)}" y2="${peakY.toFixed(1)}" stroke="#64748B" stroke-width="1.0"/>`);
    add(`<text x="${lblPx.toFixed(1)}" y="${(peakY + 4).toFixed(1)}" text-anchor="end" class="ui" font-size="11" font-weight="700" fill="#0F172A">Peak: ${maxRate.toFixed(1)}% @ ${maxPos} bp</text>`);
  } else {
    const lblPx = Math.min(bx1 - 140, Math.max(txEnd + 10, peakX + 12));
    add(`<line x1="${(peakX + 5).toFixed(1)}" y1="${peakY.toFixed(1)}" x2="${(lblPx - 4).toFixed(1)}" y2="${peakY.toFixed(1)}" stroke="#64748B" stroke-width="1.0"/>`);
    add(`<text x="${lblPx.toFixed(1)}" y="${(peakY + 4).toFixed(1)}" text-anchor="start" class="ui" font-size="11" font-weight="700" fill="#0F172A">Peak: ${maxRate.toFixed(1)}% @ ${maxPos} bp</text>`);
  }

  add(`<line x1="${bx0}" y1="${by1}" x2="${bx1}" y2="${by1}" stroke="#64748B" stroke-width="1.2"/>`);
  add(`<line x1="${bx0}" y1="${by0}" x2="${bx0}" y2="${by1}" stroke="#64748B" stroke-width="1.2"/>`);

  const tickStep = refLen <= 280 ? 30 : Math.ceil(refLen / 8 / 10) * 10;
  const xticks = [1];
  for (let t = tickStep; t < refLen; t += tickStep) {
    if (Math.abs(mapBx(t) - mapBx(refLen)) >= 24) {
      xticks.push(t);
    }
  }
  xticks.push(refLen);
  for (const xt of xticks) {
    const xx = mapBx(xt);
    add(`<line x1="${xx.toFixed(1)}" y1="${by1}" x2="${xx.toFixed(1)}" y2="${by1 + 5}" stroke="#64748B" stroke-width="1.2"/>`);
    add(`<text x="${xx.toFixed(1)}" y="${by1 + 19}" text-anchor="middle" class="ui" font-size="11" fill="#475569">${xt}</text>`);
  }

  const fpX0 = mapBx(1);
  const fpX1 = mapBx(Math.min(20, refLen));
  const rpX0 = mapBx(Math.max(1, refLen - 19));
  const rpX1 = mapBx(refLen);
  add(`<rect x="${fpX0.toFixed(1)}" y="${by1 + 27}" width="${Math.max(2, fpX1 - fpX0).toFixed(1)}" height="8" rx="2" fill="#0EA5E9"/>`);
  add(`<text x="${fpX0.toFixed(1)}" y="${by1 + 49}" class="ui" font-size="10.5" font-weight="600" fill="#0369A1">Fwd Primer (1–20)</text>`);
  add(`<rect x="${rpX0.toFixed(1)}" y="${by1 + 27}" width="${Math.max(2, rpX1 - rpX0).toFixed(1)}" height="8" rx="2" fill="#0EA5E9"/>`);
  add(`<text x="${rpX1.toFixed(1)}" y="${by1 + 49}" text-anchor="end" class="ui" font-size="10.5" font-weight="600" fill="#0369A1">Rev Primer (${Math.max(1, refLen - 19)}–${refLen})</text>`);
  add(`<text x="${((bx0 + bx1) / 2).toFixed(1)}" y="${by1 + 49}" text-anchor="middle" class="ui" font-size="12" font-weight="600" fill="#334155">Reference Position (bp)</text>`);

  // Panel C: Indel Size & Outcome (x=875..1404, y=536..968)
  add('<rect x="875" y="536" width="529" height="432" rx="10" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.2"/>');
  add('<text x="895" y="563" class="ui" font-size="15.5" font-weight="700" fill="#0F172A">Panel C: Indel Size Distribution &amp; Outcome</text>');

  const distMap = result.indelSizeDistribution || {};
  const obsSizes = Object.keys(distMap)
    .map((k) => Number(k))
    .filter((k) => Number.isFinite(k) && (distMap[String(k)] || 0) > 0);
  const minSz = Math.max(-60, Math.min(-30, obsSizes.length ? Math.min(...obsSizes) - 1 : -30));
  const maxSz = Math.min(20, Math.max(2, obsSizes.length ? Math.max(...obsSizes) + 1 : 2));

  add(`<text x="895" y="581" class="ui" font-size="11.5" fill="#64748B">Net indel size inside target window (${minSz} to +${maxSz} bp) &amp; outcome breakdown</text>`);

  const cx0 = 935;
  const cx1 = 1380;
  const cy0 = 608;
  const cy1 = 825;
  const cw = cx1 - cx0;
  const ch = cy1 - cy0;

  const sizes = [];
  for (let s = minSz; s <= maxSz; s += 1) sizes.push(s);
  const binPcts = new Map();
  let maxBinPct = 0;
  for (const s of sizes) {
    const pct = nPass ? ((Number(distMap[String(s)] || 0) / nPass) * 100.0) : 0.0;
    binPcts.set(s, pct);
    if (pct > maxBinPct) maxBinPct = pct;
  }
  const yMaxC = Math.max(50.0, Math.ceil((maxBinPct || 40.0) / 10.0) * 10.0);
  const mapCy = (val) => cy1 - (val / yMaxC) * ch;
  const stepC = cw / sizes.length;
  const barWC = Math.max(4.5, stepC * 0.72);

  for (let yt = 0; yt <= Math.round(yMaxC); yt += 10) {
    const yy = mapCy(yt);
    add(`<line x1="${cx0}" y1="${yy.toFixed(1)}" x2="${cx1}" y2="${yy.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/>`);
    add(`<text x="${cx0 - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" class="ui" font-size="10.5" fill="#475569">${yt}%</text>`);
  }

  add(`<line x1="${cx0}" y1="${cy1}" x2="${cx1}" y2="${cy1}" stroke="#64748B" stroke-width="1.2"/>`);
  add(`<line x1="${cx0}" y1="${cy0}" x2="${cx0}" y2="${cy1}" stroke="#64748B" stroke-width="1.2"/>`);

  const xLabelTicks = new Set([-60, -50, -40, -30, -25, -20, -15, -10, -5, 0, 2, 10, 20]);
  sizes.forEach((s, i) => {
    const pct = binPcts.get(s) || 0;
    const bx = cx0 + i * stepC + (stepC - barWC) / 2;
    const by = mapCy(pct);
    const bhBar = cy1 - by;
    const cls = classifyIndel(s);
    const col = isCodingExon ? CLASS_COLORS[cls] : cls === 'WT' ? CLASS_COLORS.WT : CLASS_COLORS.EDITED;
    if (bhBar > 0.5) {
      add(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barWC.toFixed(1)}" height="${bhBar.toFixed(1)}" rx="1.5" fill="${col}"/>`);
    }
    if (xLabelTicks.has(s) && (sizes.length <= 40 || s % 10 === 0 || s === 0)) {
      const lblX = bx + barWC / 2;
      const lblS = s === 0 ? '0' : `${s > 0 ? '+' : ''}${s}`;
      add(`<text x="${lblX.toFixed(1)}" y="${cy1 + 15}" text-anchor="middle" class="ui" font-size="10" fill="#475569">${lblS}</text>`);
    }
  });

  const topPeaks = sizes
    .filter((s) => (binPcts.get(s) || 0) >= 5.0)
    .map((s) => ({ s, pct: binPcts.get(s) || 0 }));
  let prevX = -999.0;
  let prevY = 999.0;
  for (const { s, pct } of topPeaks) {
    const idx = s - minSz;
    const px = cx0 + idx * stepC + stepC / 2;
    let py = mapCy(pct) - 6;
    let anchor = 'middle';
    let lblX = px;
    if (s <= minSz + 2) {
      anchor = 'start';
      lblX = cx0 + idx * stepC + 2;
    } else if (s === -10) {
      anchor = 'end';
      lblX = px + 4;
    } else if (s === -9) {
      anchor = 'start';
      lblX = px - 2;
      py -= 18;
      add(`<line x1="${px.toFixed(1)}" y1="${(mapCy(pct) - 2).toFixed(1)}" x2="${px.toFixed(1)}" y2="${(py + 3).toFixed(1)}" stroke="#64748B" stroke-width="0.9"/>`);
    } else if (s === -4) {
      py -= 16;
      add(`<line x1="${px.toFixed(1)}" y1="${(mapCy(pct) - 2).toFixed(1)}" x2="${px.toFixed(1)}" y2="${(py + 3).toFixed(1)}" stroke="#64748B" stroke-width="0.9"/>`);
    } else if (Math.abs(px - prevX) < 75 && Math.abs(py - prevY) < 24) {
      py -= 19;
      add(`<line x1="${px.toFixed(1)}" y1="${(mapCy(pct) - 2).toFixed(1)}" x2="${px.toFixed(1)}" y2="${(py + 3).toFixed(1)}" stroke="#64748B" stroke-width="0.9"/>`);
    }
    const lbl = s === 0 ? `WT (${pct.toFixed(1)}%)` : `${s > 0 ? '+' : ''}${s} (${pct.toFixed(1)}%)`;
    add(`<text x="${lblX.toFixed(1)}" y="${py.toFixed(1)}" text-anchor="${anchor}" class="ui" font-size="10" font-weight="700" fill="#1E293B">${escXml(lbl)}</text>`);
    prevX = px;
    prevY = py;
  }

  add(`<text x="${((cx0 + cx1) / 2).toFixed(1)}" y="${cy1 + 33}" text-anchor="middle" class="ui" font-size="11.5" font-weight="600" fill="#334155">Net Indel Size (bp)</text>`);

  // Stacked horizontal outcome bar
  const sx0 = 910;
  const sx1 = 1378;
  const swTot = sx1 - sx0;
  const sy = 885;
  const sh = 28;
  add(`<text x="${sx0}" y="${sy - 8}" class="ui" font-size="12" font-weight="700" fill="#0F172A">Editing Outcome Breakdown (n = ${fmtInt(nPass)})</text>`);

  if (isCodingExon) {
    const wFs = swTot * (fsPct / 100.0);
    const wIf = swTot * (ifPct / 100.0);
    const wWt = Math.max(0.0, swTot - wFs - wIf);

    add(`<rect x="${sx0}" y="${sy}" width="${wFs.toFixed(1)}" height="${sh}" fill="${CLASS_COLORS.FS}"/>`);
    add(`<rect x="${(sx0 + wFs).toFixed(1)}" y="${sy}" width="${wIf.toFixed(1)}" height="${sh}" fill="${CLASS_COLORS.IF}"/>`);
    add(`<rect x="${(sx0 + wFs + wIf).toFixed(1)}" y="${sy}" width="${wWt.toFixed(1)}" height="${sh}" fill="${CLASS_COLORS.WT}"/>`);
    add(`<rect x="${sx0}" y="${sy}" width="${swTot}" height="${sh}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`);

    if (wFs > 65) add(`<text x="${(sx0 + wFs / 2).toFixed(1)}" y="${sy + 18}" text-anchor="middle" class="ui" font-size="11" font-weight="700" fill="#FFFFFF">FS ${fsPct.toFixed(1)}%</text>`);
    if (wIf > 42) add(`<text x="${(sx0 + wFs + wIf / 2).toFixed(1)}" y="${sy + 18}" text-anchor="middle" class="ui" font-size="10.5" font-weight="700" fill="#FFFFFF">IF ${ifPct.toFixed(1)}%</text>`);
    if (wWt > 42) add(`<text x="${(sx0 + wFs + wIf + wWt / 2).toFixed(1)}" y="${sy + 18}" text-anchor="middle" class="ui" font-size="10.5" font-weight="700" fill="#FFFFFF">WT ${wtPct.toFixed(1)}%</text>`);

    const ly = 938;
    add(`<rect x="${sx0}" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.FS}"/>`);
    add(`<text x="${sx0 + 16}" y="${ly}" class="ui" font-size="11" fill="#334155">Frameshift: ${fsPct.toFixed(1)}% (${fmtInt(nFs)})</text>`);
    add(`<rect x="${sx0 + 165}" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.IF}"/>`);
    add(`<text x="${sx0 + 181}" y="${ly}" class="ui" font-size="11" fill="#334155">In-frame: ${ifPct.toFixed(1)}% (${fmtInt(nIf)})</text>`);
    add(`<rect x="${sx0 + 320}" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.WT}"/>`);
    add(`<text x="${sx0 + 336}" y="${ly}" class="ui" font-size="11" fill="#334155">Wild-type: ${wtPct.toFixed(1)}% (${fmtInt(nWt)})</text>`);
  } else {
    const wEd = swTot * (editPct / 100.0);
    const wWt = Math.max(0.0, swTot - wEd);

    add(`<rect x="${sx0}" y="${sy}" width="${wEd.toFixed(1)}" height="${sh}" fill="${CLASS_COLORS.EDITED}"/>`);
    add(`<rect x="${(sx0 + wEd).toFixed(1)}" y="${sy}" width="${wWt.toFixed(1)}" height="${sh}" fill="${CLASS_COLORS.WT}"/>`);
    add(`<rect x="${sx0}" y="${sy}" width="${swTot}" height="${sh}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`);

    if (wEd > 65) add(`<text x="${(sx0 + wEd / 2).toFixed(1)}" y="${sy + 18}" text-anchor="middle" class="ui" font-size="11" font-weight="700" fill="#FFFFFF">Edited ${editPct.toFixed(1)}%</text>`);
    if (wWt > 42) add(`<text x="${(sx0 + wEd + wWt / 2).toFixed(1)}" y="${sy + 18}" text-anchor="middle" class="ui" font-size="10.5" font-weight="700" fill="#FFFFFF">WT ${wtPct.toFixed(1)}%</text>`);

    const ly = 938;
    add(`<rect x="${sx0}" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.EDITED}"/>`);
    add(`<text x="${sx0 + 16}" y="${ly}" class="ui" font-size="11" fill="#334155">Edited (Indel): ${editPct.toFixed(1)}% (${fmtInt(nEdited)})</text>`);
    add(`<rect x="${sx0 + 230}" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.WT}"/>`);
    add(`<text x="${sx0 + 246}" y="${ly}" class="ui" font-size="11" fill="#334155">Wild-type: ${wtPct.toFixed(1)}% (${fmtInt(nWt)})</text>`);
  }

  add('</svg>');
  return parts.join('\n');
}

export function renderBatchSummarySvg(
  assays,
  { negCtrlAssayId = null, isCodingExon = true, title = 'CRISPR Nanopore Batch Comparison' } = {}
) {
  const summary = summarizeBatchResults(assays, { negCtrlAssayId, isCodingExon });
  const rows = summary.rows;
  const width = 1200;
  const headerH = 88;
  const rowH = 30;
  const footerH = 44;
  const height = Math.max(260, headerH + rows.length * rowH + footerH);
  const labelX = 210;
  const barX0 = 224;
  const barW = 690;

  const parts = [];
  const add = (s) => parts.push(s);

  add(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  add(
    '<style>' +
      ".ui { font-family: -apple-system, 'Helvetica Neue', Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif; }" +
      ".mono { font-family: Menlo, Monaco, 'Courier New', monospace; }" +
      '</style>'
  );
  add(`<rect x="0" y="0" width="${width}" height="${height}" fill="#FFFFFF"/>`);
  add(`<text x="28" y="34" class="ui" font-size="18" font-weight="700" fill="#0F172A">${escXml(title)} (${rows.length} samples)</text>`);
  const negText = summary.negCtrlSampleName
    ? `WT Negative Control: ${summary.negCtrlSampleName} (${summary.baselineNoisePct.toFixed(2)}% baseline)`
    : 'No WT Negative Control selected';
  add(`<text x="28" y="54" class="ui" font-size="12" fill="#64748B">${escXml(negText)}  |  ${isCodingExon ? 'Frameshift / In-frame / WT' : 'Edited Indel / WT'}</text>`);

  // Grid ticks
  for (const pct of [0, 25, 50, 75, 100]) {
    const gx = barX0 + (pct / 100) * barW;
    add(`<line x1="${gx.toFixed(1)}" y1="${headerH - 12}" x2="${gx.toFixed(1)}" y2="${height - footerH}" stroke="#E2E8F0" stroke-width="1"/>`);
    add(`<text x="${gx.toFixed(1)}" y="${headerH - 16}" text-anchor="middle" class="mono" font-size="10.5" fill="#64748B">${pct}%</text>`);
  }

  rows.forEach((r, idx) => {
    const ry = headerH + idx * rowH;
    const bg = idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
    add(`<rect x="20" y="${ry}" width="${width - 40}" height="${rowH - 2}" rx="4" fill="${bg}"/>`);
    const tag = r.isNegCtrl ? `${r.sampleName} [Ctrl]` : r.sampleName;
    add(`<text x="${labelX}" y="${ry + 18}" text-anchor="end" class="ui" font-size="12" font-weight="${r.isNegCtrl ? '700' : '600'}" fill="#0F172A">${escXml(tag)}</text>`);

    const by = ry + 6;
    const bh = 16;
    if (isCodingExon) {
      const wFs = barW * (r.frameshiftPct / 100);
      const wIf = barW * (r.inFramePct / 100);
      const wWt = Math.max(0, barW - wFs - wIf);
      add(`<rect x="${barX0}" y="${by}" width="${wFs.toFixed(1)}" height="${bh}" fill="${CLASS_COLORS.FS}"/>`);
      add(`<rect x="${(barX0 + wFs).toFixed(1)}" y="${by}" width="${wIf.toFixed(1)}" height="${bh}" fill="${CLASS_COLORS.IF}"/>`);
      add(`<rect x="${(barX0 + wFs + wIf).toFixed(1)}" y="${by}" width="${wWt.toFixed(1)}" height="${bh}" fill="${CLASS_COLORS.WT}"/>`);
    } else {
      const wEd = barW * (r.editingPct / 100);
      const wWt = Math.max(0, barW - wEd);
      add(`<rect x="${barX0}" y="${by}" width="${wEd.toFixed(1)}" height="${bh}" fill="${CLASS_COLORS.EDITED}"/>`);
      add(`<rect x="${(barX0 + wEd).toFixed(1)}" y="${by}" width="${wWt.toFixed(1)}" height="${bh}" fill="${CLASS_COLORS.WT}"/>`);
    }
    add(`<rect x="${barX0}" y="${by}" width="${barW}" height="${bh}" fill="none" stroke="#CBD5E1" stroke-width="0.8"/>`);

    const meta = summary.negCtrlSampleName
      ? `Edit ${r.editingPct.toFixed(1)}% (Net ${r.netEditingPct.toFixed(1)}%) · n=${r.passedReads}`
      : isCodingExon
        ? `Edit ${r.editingPct.toFixed(1)}% (FS ${r.frameshiftPct.toFixed(1)}%) · n=${r.passedReads}`
        : `Edit ${r.editingPct.toFixed(1)}% · n=${r.passedReads}`;
    add(`<text x="${barX0 + barW + 12}" y="${ry + 18}" class="mono" font-size="11" fill="#334155">${escXml(meta)}</text>`);
  });

  if (summary.negCtrlSampleName && summary.baselineNoisePct > 0) {
    const nx = barX0 + (summary.baselineNoisePct / 100) * barW;
    add(`<line x1="${nx.toFixed(1)}" y1="${headerH - 12}" x2="${nx.toFixed(1)}" y2="${height - footerH}" stroke="#DC2626" stroke-width="1.6" stroke-dasharray="4,3"/>`);
  }

  const ly = height - 16;
  if (isCodingExon) {
    add(`<rect x="224" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.FS}"/>`);
    add(`<text x="240" y="${ly}" class="ui" font-size="11" fill="#334155">Frameshift (FS)</text>`);
    add(`<rect x="355" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.IF}"/>`);
    add(`<text x="371" y="${ly}" class="ui" font-size="11" fill="#334155">In-frame (IF)</text>`);
    add(`<rect x="470" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.WT}"/>`);
    add(`<text x="486" y="${ly}" class="ui" font-size="11" fill="#334155">Wild-type (WT)</text>`);
  } else {
    add(`<rect x="224" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.EDITED}"/>`);
    add(`<text x="240" y="${ly}" class="ui" font-size="11" fill="#334155">Edited (Indel)</text>`);
    add(`<rect x="345" y="${ly - 10}" width="11" height="11" rx="2" fill="${CLASS_COLORS.WT}"/>`);
    add(`<text x="361" y="${ly}" class="ui" font-size="11" fill="#334155">Wild-type (WT)</text>`);
  }

  add('</svg>');
  return parts.join('\n');
}
