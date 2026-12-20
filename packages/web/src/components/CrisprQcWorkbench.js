import {
  analyzeCrisprSample,
  buildCrispresso2CommandPreview,
  buildCrispresso2WslInstallScript,
  computeNetEditing,
  formatBatchSummaryCsv,
  formatQcSummaryCsv,
  formatReferenceFasta,
  formatTopAllelesCsv,
  loadReferenceText,
  matchFlatBatchFiles,
  parseCrispresso2ResultToAssayPayload,
  renderBatchSummarySvg,
  renderCrisprReportSvg,
  suggestNanoporeEdgeMaskBp,
  summarizeBatchResults
} from '../../../crispr-qc-core/src/index.js';
import { bytesToBase64, getTauriInvoke } from '../platform/runtime.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

// Runtime-only File handles (raw BAM/FASTQ never leave this device or enter JSON shards)
const crisprFileRuntime = {
  single: {
    bamFile: null,
    fastqFile: null,
    seqFile: null
  },
  batchFiles: []
};

export function getCrisprRuntime() {
  return crisprFileRuntime;
}

export function clearCrisprRuntime() {
  crisprFileRuntime.single = { bamFile: null, fastqFile: null, seqFile: null };
  crisprFileRuntime.batchFiles = [];
}

export function createDefaultCrisprDraft() {
  return {
    mode: 'single', // 'single' | 'batch'
    engine: 'local-js', // 'local-js' | 'crispresso2'
    sampleName: '',
    batchName: '',
    sgrna: '',
    refSeq: '',
    expectedHdrSeq: '',
    isCodingExon: true,
    minReadQ: 25,
    minWinQ: 20,
    maxLen: '',
    crispressoEnvName: 'crispresso2',
    crispressoDistro: '',
    crispressoEdgeMaskBp: '',
    crispressoNProcesses: 4,
    crispressoMinQ: 20,
    crispressoEnvStatus: null,
    negCtrlStem: '',
    running: false,
    progressText: '',
    matchedPreview: null // { matched: [{stem, sampleName, bamName, fastqName, seqName}], incomplete: [...] }
  };
}

export async function readFileAsBytes(file) {
  const buf = await file.arrayBuffer();
  return new Uint8Array(buf);
}

export async function runCrisprSingleFromFiles({
  sampleName,
  sgrna,
  refSeq,
  minReadQ = 25,
  minWinQ = 20,
  maxLen = '',
  isCodingExon = true
}) {
  const { bamFile, fastqFile, seqFile } = crisprFileRuntime.single;
  if (!bamFile) throw new Error('请先选择 .bam 比对文件');
  if (!fastqFile) throw new Error('请先选择 .fastq / .fastq.gz 原始测序文件');

  let resolvedRef = String(refSeq || '').trim();
  if (!resolvedRef && seqFile) {
    resolvedRef = await seqFile.text();
  }
  if (!resolvedRef) throw new Error('请填写参考扩增子序列或导入 .seq / .fasta 文件');

  const [bamBytes, fastqBytes] = await Promise.all([
    readFileAsBytes(bamFile),
    readFileAsBytes(fastqFile)
  ]);

  const inferredName =
    String(sampleName || '').trim() ||
    bamFile.name.replace(/(\.ref)?(\.sort)?\.bam$/i, '') ||
    'Sample';

  return analyzeCrisprSample({
    bamBytes,
    fastqBytes,
    refSeq: resolvedRef,
    sgrna,
    sampleName: inferredName,
    minReadQ,
    minWinQ,
    maxLen,
    isCodingExon
  });
}

export async function inspectCrisprBatchFiles(fileList) {
  const files = Array.from(fileList || []);
  crisprFileRuntime.batchFiles = files;
  const matchedInfo = matchFlatBatchFiles(files);
  let sharedRefText = '';
  if (matchedInfo.sharedSeqFile) {
    try {
      sharedRefText = loadReferenceText(await matchedInfo.sharedSeqFile.text());
    } catch (_e) {
      sharedRefText = '';
    }
  } else if (matchedInfo.matched[0]?.seq) {
    try {
      sharedRefText = loadReferenceText(await matchedInfo.matched[0].seq.text());
    } catch (_e) {
      sharedRefText = '';
    }
  }
  return {
    matchedInfo,
    sharedRefText
  };
}

export async function runCrisprBatchAnalysis({
  sgrna,
  refSeq,
  batchName = '',
  minReadQ = 25,
  minWinQ = 20,
  maxLen = '',
  isCodingExon = true,
  negCtrlStem = '',
  onProgress = null
}) {
  const matchedInfo = matchFlatBatchFiles(crisprFileRuntime.batchFiles);
  if (matchedInfo.matched.length === 0) {
    throw new Error('未在所选目录中匹配到成对的 .bam + .fastq 文件');
  }

  let sharedRefText = String(refSeq || '').trim();
  if (!sharedRefText && matchedInfo.sharedSeqFile) {
    sharedRefText = await matchedInfo.sharedSeqFile.text();
  }

  const results = [];
  const total = matchedInfo.matched.length;

  for (let i = 0; i < total; i += 1) {
    const item = matchedInfo.matched[i];
    if (typeof onProgress === 'function') {
      onProgress(`正在本地解析第 ${i + 1} / ${total} 个样本：${item.sampleName}…`);
    }
    const itemRef = item.seq ? await item.seq.text() : sharedRefText;
    if (!itemRef || !itemRef.trim()) {
      throw new Error(`样本「${item.sampleName}」缺少 .seq 参考文件，且全局参考序列为空`);
    }
    const [bamBytes, fastqBytes] = await Promise.all([
      readFileAsBytes(item.bam),
      readFileAsBytes(item.fastq)
    ]);
    const parsed = await analyzeCrisprSample({
      bamBytes,
      fastqBytes,
      refSeq: itemRef,
      sgrna,
      sampleName: item.sampleName,
      minReadQ,
      minWinQ,
      maxLen,
      isCodingExon
    });
    results.push({
      stem: item.stem,
      isNegCtrl: Boolean(negCtrlStem && item.stem === negCtrlStem),
      batchName: String(batchName || '').trim() || `测序批次 (${total} 样本)`,
      result: parsed
    });
  }

  return results;
}

export async function checkCrispresso2WslEnv({ distro = '', envName = 'crispresso2' } = {}) {
  const invoke = getTauriInvoke();
  if (!invoke) {
    return {
      available: false,
      mode: 'browser',
      version: '',
      message: '当前为浏览器 / 手机端预览，无法直调本地 WSL2 命令行；请在 Windows/macOS Tauri 桌面端中使用。'
    };
  }
  return invoke('check_crispresso2_env', {
    distro: String(distro || '').trim(),
    envName: String(envName || 'crispresso2').trim() || 'crispresso2'
  });
}

export async function cancelCrispresso2Task() {
  const invoke = getTauriInvoke();
  if (!invoke) return false;
  return invoke('cancel_crispresso2_run');
}

export async function runCrispresso2ViaTauri({
  mode = 'single',
  sampleName = '',
  batchName = '',
  sgrna,
  refSeq,
  expectedHdrSeq = '',
  isCodingExon = true,
  distro = '',
  envName = 'crispresso2',
  minBpQualityOrN = 20,
  edgeMaskBp = '',
  nProcesses = 4,
  negCtrlStem = '',
  onProgress = null
}) {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('仅 Windows / macOS Tauri 桌面客户端支持调用本地 WSL2 CRISPResso2');
  }
  const cleanSg = String(sgrna || '').trim();
  if (!cleanSg) throw new Error('请输入有效的 sgRNA 序列');

  const samplePayloads = [];
  const metaList = [];

  if (mode === 'batch') {
    const matchedInfo = matchFlatBatchFiles(crisprFileRuntime.batchFiles);
    if (matchedInfo.matched.length === 0) {
      throw new Error('未在所选目录中匹配到可用的 .fastq / .fastq.gz 文件');
    }
    let sharedRefText = String(refSeq || '').trim();
    if (!sharedRefText && matchedInfo.sharedSeqFile) {
      sharedRefText = await matchedInfo.sharedSeqFile.text();
    }
    for (const item of matchedInfo.matched) {
      const itemRef = item.seq ? await item.seq.text() : sharedRefText;
      if (!itemRef || !itemRef.trim()) {
        throw new Error(`样本「${item.sampleName}」缺少参考扩增子序列`);
      }
      const cleanRef = loadReferenceText(itemRef);
      const fqBytes = await readFileAsBytes(item.fastq);
      samplePayloads.push({
        sampleName: item.sampleName,
        fastqFileName: item.fastq.name,
        fastqBase64: bytesToBase64(fqBytes),
        refSeq: cleanRef,
        sgrna: cleanSg,
        expectedHdrSeq: String(expectedHdrSeq || '').trim()
      });
      metaList.push({
        stem: item.stem,
        sampleName: item.sampleName,
        refSeq: cleanRef,
        isNegCtrl: Boolean(negCtrlStem && item.stem === negCtrlStem),
        batchName: String(batchName || '').trim() || `CRISPResso2 批次 (${matchedInfo.matched.length} 样本)`
      });
    }
  } else {
    const { fastqFile, seqFile } = crisprFileRuntime.single;
    if (!fastqFile) throw new Error('请先选择 .fastq / .fastq.gz 原始测序文件');
    let resolvedRef = String(refSeq || '').trim();
    if (!resolvedRef && seqFile) {
      resolvedRef = await seqFile.text();
    }
    if (!resolvedRef) throw new Error('请填写参考扩增子序列或导入 .seq / .fasta 文件');
    const cleanRef = loadReferenceText(resolvedRef);
    const inferredName =
      String(sampleName || '').trim() ||
      fastqFile.name.replace(/\.(fastq|fq)(\.gz)?$/i, '') ||
      'Sample';
    const fqBytes = await readFileAsBytes(fastqFile);
    samplePayloads.push({
      sampleName: inferredName,
      fastqFileName: fastqFile.name,
      fastqBase64: bytesToBase64(fqBytes),
      refSeq: cleanRef,
      sgrna: cleanSg,
      expectedHdrSeq: String(expectedHdrSeq || '').trim()
    });
    metaList.push({
      stem: inferredName,
      sampleName: inferredName,
      refSeq: cleanRef,
      isNegCtrl: false,
      batchName: ''
    });
  }

  const refLenSample = samplePayloads[0]?.refSeq?.length || 0;
  const resolvedEdgeMask =
    edgeMaskBp !== '' && edgeMaskBp !== null && edgeMaskBp !== undefined && Number(edgeMaskBp) >= 0
      ? Math.round(Number(edgeMaskBp))
      : suggestNanoporeEdgeMaskBp(refLenSample);

  let unlisten = null;
  try {
    if (typeof window !== 'undefined' && typeof window.__TAURI__?.event?.listen === 'function' && typeof onProgress === 'function') {
      unlisten = await window.__TAURI__.event.listen('crispresso2-progress', (ev) => {
        if (ev?.payload?.message) onProgress(ev.payload.message);
      });
    }
    if (typeof onProgress === 'function') {
      onProgress(`正在通过本地 WSL2/Conda 启动 CRISPResso2（共 ${samplePayloads.length} 个样本）…`);
    }
    const rawOutputs = await invoke('run_crispresso2_batch', {
      request: {
        distro: String(distro || '').trim(),
        envName: String(envName || 'crispresso2').trim() || 'crispresso2',
        minBpQualityOrN: Math.max(5, Math.round(Number(minBpQualityOrN) || 20)),
        edgeMaskBp: resolvedEdgeMask,
        nProcesses: Math.max(1, Math.min(16, Math.round(Number(nProcesses) || 4))),
        samples: samplePayloads
      }
    });

    return rawOutputs.map((out, idx) => {
      const meta = metaList[idx] || {};
      const parsed = parseCrispresso2ResultToAssayPayload({
        sampleName: out.sampleName || meta.sampleName,
        refSeq: meta.refSeq,
        sgrna: cleanSg,
        expectedHdrSeq: String(expectedHdrSeq || '').trim(),
        quantTsv: out.quantTsv,
        allelesTsv: out.allelesTsv,
        isCodingExon,
        minReadQ: Number(minBpQualityOrN) || 20,
        edgeMaskBp: resolvedEdgeMask
      });
      return {
        stem: meta.stem,
        isNegCtrl: meta.isNegCtrl,
        batchName: meta.batchName,
        result: { ...parsed, outputDir: out.outputDir || '' }
      };
    });
  } finally {
    if (typeof unlisten === 'function') {
      try {
        unlisten();
      } catch (_e) {}
    }
  }
}

export function extractSvgDimensions(svgStr, fallbackW = 1440, fallbackH = 1000) {
  const wm = String(svgStr || '').match(/\bwidth="(\d+(?:\.\d+)?)"/);
  const hm = String(svgStr || '').match(/\bheight="(\d+(?:\.\d+)?)"/);
  return {
    width: wm ? Math.round(Number(wm[1])) : fallbackW,
    height: hm ? Math.round(Number(hm[1])) : fallbackH
  };
}

export async function rasterizeSvgToPngBlob(svgStr, targetWidth = 2880, targetHeight = 2000, background = '#F8FAFC') {
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('SVG 图像光栅化加载失败'));
      el.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 Canvas 2D 上下文');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG 编码失败'));
      }, 'image/png');
    });
    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export function triggerBlobDownload(filename, contentOrBlob, mimeType = 'text/plain;charset=utf-8') {
  const blob =
    contentOrBlob instanceof Blob
      ? contentOrBlob
      : new Blob([contentOrBlob], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function renderInputPanel(state, allAnimals) {
  const draft = state.crisprDraft || createDefaultCrisprDraft();
  const isBatch = draft.mode === 'batch';
  const isCrispresso2 = draft.engine === 'crispresso2';
  const sf = crisprFileRuntime.single;
  const preview = draft.matchedPreview;

  return `
    <section class="lab-card">
      <div class="lab-card-subhead lab-wrap">
        <div>
          <h2 class="lab-title-md">CRISPR-Cas9 纳米孔扩增子测序离线解析</h2>
          <p class="lab-help-text">${
            isCrispresso2
              ? '通过 Windows WSL2 / Conda 调用本地 CRISPResso2（支持 NHEJ + 精准 Insert/HDR -e 模式），输出统一矢量报告并可同步至手机查看。'
              : '100% 本地浏览器解析 BGZF/BAM 与 FASTQ，原始测序文件绝不上传云端；仅轻量质控结果随工作区同步。'
          }</p>
        </div>
        <div class="lab-row-inline lab-wrap" style="gap: 8px;">
          <div class="lab-pill-group" role="group" aria-label="选择分析引擎">
            <button
              type="button"
              class="lab-pill ${!isCrispresso2 ? 'is-active' : ''}"
              data-action="crispr-set-engine"
              data-engine="local-js"
            >本地 JS (秒级)</button>
            <button
              type="button"
              class="lab-pill ${isCrispresso2 ? 'is-active' : ''}"
              data-action="crispr-set-engine"
              data-engine="crispresso2"
            >CRISPResso2 (权威复核)</button>
          </div>
          <div class="lab-pill-group">
            <button
              type="button"
              class="lab-pill ${!isBatch ? 'is-active' : ''}"
              data-action="crispr-set-mode"
              data-mode="single"
            >单样本解析</button>
            <button
              type="button"
              class="lab-pill ${isBatch ? 'is-active' : ''}"
              data-action="crispr-set-mode"
              data-mode="batch"
            >整批平铺目录分析</button>
          </div>
        </div>
      </div>

      ${
        !isBatch
          ? `
            <div class="lab-grid-3">
              <label class="lab-inset-box" style="cursor: pointer;">
                <div class="lab-label-sm">1. 比对文件 (.ref.sort.bam) *</div>
                <div class="lab-text-xs ${sf.bamFile ? 'lab-text-sage lab-mono' : 'lab-text-muted'}" style="margin-top: 4px;">
                  ${sf.bamFile ? escapeHtml(sf.bamFile.name) : '点击选择 .bam 文件'}
                </div>
                <input type="file" accept=".bam" data-action="crispr-pick-single" data-kind="bam" class="lab-sr-only" />
              </label>

              <label class="lab-inset-box" style="cursor: pointer;">
                <div class="lab-label-sm">2. 原始 reads (.fastq / .fastq.gz) *</div>
                <div class="lab-text-xs ${sf.fastqFile ? 'lab-text-sage lab-mono' : 'lab-text-muted'}" style="margin-top: 4px;">
                  ${sf.fastqFile ? escapeHtml(sf.fastqFile.name) : '点击选择 .fastq(.gz) 文件'}
                </div>
                <input type="file" accept=".fastq,.fq,.fastq.gz,.fq.gz,.gz" data-action="crispr-pick-single" data-kind="fastq" class="lab-sr-only" />
              </label>

              <label class="lab-inset-box" style="cursor: pointer;">
                <div class="lab-label-sm">3. 参考序列 (.seq / .fasta，可选)</div>
                <div class="lab-text-xs ${sf.seqFile ? 'lab-text-sage lab-mono' : 'lab-text-muted'}" style="margin-top: 4px;">
                  ${sf.seqFile ? escapeHtml(sf.seqFile.name) : '导入后自动填入下方序列框'}
                </div>
                <input type="file" accept=".seq,.fasta,.fa,.fna,.txt" data-action="crispr-pick-single" data-kind="seq" class="lab-sr-only" />
              </label>
            </div>
          `
          : `
            <div class="lab-inset-box">
              <div class="lab-row-between lab-wrap">
                <div>
                  <div class="lab-label-sm">整批平铺测序目录导入</div>
                  <div class="lab-text-xs lab-text-muted">自动按同前缀配对 <code>.ref.sort.bam</code> + <code>.fastq(.gz)</code> + 可选 <code>.seq</code>，支持 10–96 个样本一次性跑批。</div>
                </div>
                <div class="lab-btn-row lab-wrap">
                  <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
                    ${iconHtml('upload', 'w-4 h-4')} 选择测序文件夹
                    <input type="file" webkitdirectory directory multiple data-action="crispr-pick-batch" class="lab-sr-only" />
                  </label>
                  <label class="lab-btn lab-btn--ghost lab-btn--sm lab-file-label">
                    或平铺多选文件
                    <input type="file" multiple accept=".bam,.fastq,.fq,.fastq.gz,.fq.gz,.seq,.fasta,.fa,.fna" data-action="crispr-pick-batch" class="lab-sr-only" />
                  </label>
                </div>
              </div>

              ${
                preview
                  ? `
                    <div style="margin-top: 10px;">
                      <div class="lab-row-inline lab-wrap" style="margin-bottom: 8px;">
                        <span class="lab-badge lab-badge--sage">已匹配 ${preview.matched.length} 组样本</span>
                        ${
                          preview.incomplete.length > 0
                            ? `<span class="lab-badge lab-badge--amber">${preview.incomplete.length} 组缺少配对文件已跳过</span>`
                            : ''
                        }
                        <label class="lab-row-inline lab-text-xs" style="margin-left: auto;">
                          <span>批次名称：</span>
                          <input
                            type="text"
                            class="lab-input lab-input--sm"
                            data-action="crispr-draft-input"
                            data-field="batchName"
                            value="${escapeHtml(draft.batchName)}"
                            placeholder="如：F0 显微注射第 1 批"
                          />
                        </label>
                      </div>
                      <div class="lab-table-wrap" style="max-height: 220px; overflow-y: auto;">
                        <table class="lab-table">
                          <thead>
                            <tr>
                              <th>阴性对照</th>
                              <th>识别样本名</th>
                              <th>BAM 文件</th>
                              <th>FASTQ 文件</th>
                              <th>参考 .seq</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${preview.matched
                              .map(
                                (m) => `
                                  <tr>
                                    <td>
                                      <input
                                        type="radio"
                                        name="crispr-neg-ctrl-pick"
                                        data-action="crispr-pick-neg-stem"
                                        value="${escapeHtml(m.stem)}"
                                        ${draft.negCtrlStem === m.stem ? 'checked' : ''}
                                        aria-label="设 ${escapeHtml(m.sampleName)} 为阴性对照"
                                      />
                                    </td>
                                    <td class="lab-text-strong">${escapeHtml(m.sampleName)}</td>
                                    <td class="lab-mono lab-text-xs">${escapeHtml(m.bamName)}</td>
                                    <td class="lab-mono lab-text-xs">${escapeHtml(m.fastqName)}</td>
                                    <td class="lab-mono lab-text-xs">${escapeHtml(m.seqName || '共用下方序列')}</td>
                                  </tr>
                                `
                              )
                              .join('')}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  `
                  : `<div class="lab-text-xs lab-text-muted" style="margin-top: 8px;">提示：若全部样本文件都平铺在同一文件夹，直接选文件夹或多选文件即可自动配对；也可顺手勾选其中一管 WT 样本作为本批阴性对照扣除背景噪音。</div>`
              }
            </div>
          `
      }

      <div class="lab-grid-2" style="margin-top: 12px;">
        ${
          !isBatch
            ? `
              <label class="lab-field">
                <span class="lab-label-sm">样本名称（留空自动取文件名）</span>
                <input
                  type="text"
                  class="lab-input"
                  data-action="crispr-draft-input"
                  data-field="sampleName"
                  value="${escapeHtml(draft.sampleName)}"
                  placeholder="如：Embryo-01"
                />
              </label>
            `
            : `
              <label class="lab-field">
                <span class="lab-label-sm">已连接动物总数（分析后可在下方逐一绑定回写）</span>
                <div class="lab-text-xs lab-text-muted" style="padding: 9px 10px; background: var(--lab-surface-subtle); border-radius: 8px;">
                  当前档案共 ${allAnimals.length} 只实验动物 · 支持批量输出与单个体关联
                </div>
              </label>
            `
        }
        <label class="lab-field">
          <span class="lab-label-sm">sgRNA 序列（20 bp 或含 NGG 的 23 bp）*</span>
          <input
            type="text"
            class="lab-input lab-mono"
            data-action="crispr-draft-input"
            data-field="sgrna"
            value="${escapeHtml(draft.sgrna)}"
            placeholder="输入 20 bp protospacer（自动识别正/反链）"
          />
        </label>
      </div>

      <label class="lab-field" style="margin-top: 10px;">
        <span class="lab-label-sm">野生型参考扩增子全长序列（FASTA / .seq / 纯 ACGT${isBatch ? '；单样本若已有各自 .seq 则自动优先使用' : ''}）*</span>
        <textarea
          rows="3"
          class="lab-input lab-mono"
          data-action="crispr-draft-input"
          data-field="refSeq"
          placeholder="粘贴扩增子全长 DNA 序列（含 5' 与 3' 引物；也可由上方导入 .seq 文件自动填充）"
        >${escapeHtml(draft.refSeq)}</textarea>
      </label>

      ${
        isCrispresso2
          ? (() => {
              const refLenPreview = String(draft.refSeq || '').replace(/\s+/g, '').length;
              const autoEdge = suggestNanoporeEdgeMaskBp(refLenPreview);
              const envSt = draft.crispressoEnvStatus;
              const cmdPreview = buildCrispresso2CommandPreview({
                fastqPath: isBatch ? '<batch_sample.fastq.gz>' : (sf.fastqFile?.name || '<sample.fastq.gz>'),
                refSeq: draft.refSeq || '<AMPLICON_SEQ>',
                sgrna: draft.sgrna || '<SGRNA_20BP>',
                expectedHdrSeq: draft.expectedHdrSeq,
                minBpQualityOrN: draft.crispressoMinQ || 20,
                nProcesses: draft.crispressoNProcesses || 4,
                outputDir: '<output_dir>'
              });
              const installScript = buildCrispresso2WslInstallScript({
                envName: draft.crispressoEnvName || 'crispresso2'
              });
              const macInstallScript = buildCrispresso2MacInstallScript({
                envName: draft.crispressoEnvName || 'crispresso2'
              });
              return `
                <label class="lab-field" style="margin-top: 10px;">
                  <span class="lab-label-sm">可选：HDR / 预期 Insert 全长序列（<code>--expected_hdr_amplicon_seq</code>，留空仅测 Indel）</span>
                  <textarea
                    rows="2"
                    class="lab-input lab-mono"
                    data-action="crispr-draft-input"
                    data-field="expectedHdrSeq"
                    placeholder="检查精准 Knock-in / Insert 时，粘贴「WT 侧翼 + 预期插入片段」全长序列"
                  >${escapeHtml(draft.expectedHdrSeq)}</textarea>
                </label>

                <div class="lab-inset-box" style="margin-top: 10px;">
                  <div class="lab-row-between lab-wrap">
                    <div>
                      <div class="lab-label-sm">本地 CRISPResso2 环境（Windows WSL2 / macOS Conda）</div>
                      <div class="lab-text-xs ${envSt?.available ? 'lab-text-sage' : 'lab-text-muted'}" style="margin-top: 2px;">
                        ${
                          envSt
                            ? escapeHtml(`${envSt.available ? '✓ ' : ''}${envSt.version ? `${envSt.version} · ` : ''}${envSt.message}`)
                            : 'Windows 默认通过 WSL2 Ubuntu 调用，macOS 直接调用本地 Conda 环境（默认 4 核）。'
                        }
                      </div>
                    </div>
                    <div class="lab-btn-row lab-wrap">
                      <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="crispr-check-env">检测本地环境</button>
                      <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="crispr-copy-install-script" data-os="win">复制 Windows WSL2 脚本</button>
                      <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="crispr-copy-install-script" data-os="mac">复制 macOS 脚本</button>
                    </div>
                  </div>
                  <details style="margin-top: 8px;">
                    <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">
                      展开 CRISPResso2 纳米孔参数与 Win/Mac 安装命令预览（默认 Q≥${draft.crispressoMinQ || 20} · 首尾屏蔽 ${draft.crispressoEdgeMaskBp !== '' ? draft.crispressoEdgeMaskBp : `自动 ${autoEdge}`} bp · ${draft.crispressoNProcesses || 4} 核）
                    </summary>
                    <div class="lab-grid-4" style="margin-top: 10px;">
                      <label class="lab-field">
                        <span class="lab-label-sm">Conda 环境名</span>
                        <input type="text" class="lab-input lab-mono" data-action="crispr-draft-input" data-field="crispressoEnvName" value="${escapeHtml(draft.crispressoEnvName || 'crispresso2')}" />
                      </label>
                      <label class="lab-field">
                        <span class="lab-label-sm">min_bp_quality_or_N</span>
                        <input type="number" min="5" max="40" class="lab-input lab-mono" data-action="crispr-draft-input" data-field="crispressoMinQ" value="${escapeHtml(draft.crispressoMinQ || 20)}" />
                      </label>
                      <label class="lab-field">
                        <span class="lab-label-sm">首尾屏蔽 (bp，留空自动)</span>
                        <input type="number" min="0" max="200" class="lab-input lab-mono" data-action="crispr-draft-input" data-field="crispressoEdgeMaskBp" value="${escapeHtml(draft.crispressoEdgeMaskBp)}" placeholder="建议 ${autoEdge}" />
                      </label>
                      <label class="lab-field">
                        <span class="lab-label-sm">并发核数 (1–16)</span>
                        <input type="number" min="1" max="16" class="lab-input lab-mono" data-action="crispr-draft-input" data-field="crispressoNProcesses" value="${escapeHtml(draft.crispressoNProcesses || 4)}" />
                      </label>
                    </div>
                    <div class="lab-label-sm" style="margin-top: 10px;">命令预览</div>
                    <pre class="lab-mono lab-text-xs" style="background: var(--lab-surface-subtle); padding: 8px; border-radius: 6px; overflow-x: auto; margin-top: 4px;">${escapeHtml(cmdPreview)}</pre>
                    <div class="lab-label-sm" style="margin-top: 10px;">Windows WSL2 + Miniforge + CRISPResso2 安装脚本</div>
                    <pre class="lab-mono lab-text-xs" style="background: var(--lab-surface-subtle); padding: 8px; border-radius: 6px; overflow-x: auto; margin-top: 4px;">${escapeHtml(installScript)}</pre>
                    <div class="lab-label-sm" style="margin-top: 10px;">macOS (M 系列 / Intel) + Miniforge + CRISPResso2 安装脚本</div>
                    <pre class="lab-mono lab-text-xs" style="background: var(--lab-surface-subtle); padding: 8px; border-radius: 6px; overflow-x: auto; margin-top: 4px;">${escapeHtml(macInstallScript)}</pre>
                  </details>
                </div>
              `;
            })()
          : `
            <details style="margin-top: 10px;">
              <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">
                展开质控阈值与外显子 / 内含子模式参数（当前：${draft.isCodingExon ? '编码外显子模式' : '内含子/大片段模式'} · ReadQ≥${draft.minReadQ} · WinQ≥${draft.minWinQ}）
              </summary>
              <div class="lab-grid-4" style="margin-top: 10px;">
                <label class="lab-row-inline lab-text-sm" style="align-items: center;">
                  <input
                    type="checkbox"
                    data-action="crispr-draft-flag"
                    data-field="isCodingExon"
                    ${draft.isCodingExon ? 'checked' : ''}
                  />
                  <span>编码外显子（展示 FS/IF）</span>
                </label>
                <label class="lab-field">
                  <span class="lab-label-sm">minReadQ</span>
                  <input
                    type="number"
                    step="0.5"
                    min="5"
                    max="60"
                    class="lab-input lab-mono"
                    data-action="crispr-draft-input"
                    data-field="minReadQ"
                    value="${escapeHtml(draft.minReadQ)}"
                  />
                </label>
                <label class="lab-field">
                  <span class="lab-label-sm">minWinQ</span>
                  <input
                    type="number"
                    step="1"
                    min="5"
                    max="60"
                    class="lab-input lab-mono"
                    data-action="crispr-draft-input"
                    data-field="minWinQ"
                    value="${escapeHtml(draft.minWinQ)}"
                  />
                </label>
                <label class="lab-field">
                  <span class="lab-label-sm">maxLen (bp，留空=参考+27)</span>
                  <input
                    type="number"
                    step="1"
                    min="60"
                    class="lab-input lab-mono"
                    data-action="crispr-draft-input"
                    data-field="maxLen"
                    value="${escapeHtml(draft.maxLen)}"
                    placeholder="自动适配"
                  />
                </label>
              </div>
            </details>
          `
      }

      <div class="lab-row-between lab-wrap" style="margin-top: 14px;">
        <div class="lab-text-xs lab-text-muted">
          ${draft.running ? escapeHtml(draft.progressText || '正在本地高速解析，请稍候…') : '计算完全离线进行，结果保存于分子实验记录并随云端自动同步。'}
        </div>
        <div class="lab-btn-row lab-wrap">
          ${
            draft.running && isCrispresso2
              ? `<button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="crispr-cancel-run">取消任务</button>`
              : ''
          }
          <button
            type="button"
            class="lab-btn lab-btn--primary"
            data-action="${isBatch ? 'crispr-run-batch' : 'crispr-run-single'}"
            ${draft.running ? 'disabled' : ''}
          >
            ${iconHtml('dna', 'w-4 h-4')} ${
              draft.running
                ? '正在分析…'
                : isCrispresso2
                  ? isBatch
                    ? '调用 CRISPResso2 批量复核'
                    : '调用 CRISPResso2 单样本复核'
                  : isBatch
                    ? '开始批量解析并汇总'
                    : '开始单样本离线质控'
            }
          </button>
        </div>
      </div>
    </section>
  `;
}

function renderBatchComparisonCard(state, filteredAssays) {
  if (filteredAssays.length < 2) return '';
  const refSample = filteredAssays[0];
  const isCodingExon = refSample?.isCodingExon !== false;
  const negCtrlAssayId =
    filteredAssays.find((a) => a.assayId === refSample.negCtrlAssayId)?.assayId ||
    filteredAssays.find((a) => a.negCtrlAssayId && filteredAssays.some((x) => x.assayId === a.negCtrlAssayId))?.negCtrlAssayId ||
    null;
  const summary = summarizeBatchResults(filteredAssays, { negCtrlAssayId, isCodingExon });
  const batchSvg = renderBatchSummarySvg(filteredAssays, {
    negCtrlAssayId,
    isCodingExon,
    title: refSample.batchName || 'CRISPR Nanopore Batch Comparison'
  });

  return `
    <section class="lab-card">
      <div class="lab-card-subhead lab-wrap">
        <div>
          <h3 class="lab-title-md">多样本批量编辑效率汇总（${filteredAssays.length} 个样本）</h3>
          <p class="lab-help-text">
            ${
              summary.negCtrlSampleName
                ? `已指定阴性对照「${escapeHtml(summary.negCtrlSampleName)}」，自动扣减本底假阳性噪音 ${summary.baselineNoisePct.toFixed(2)}%。`
                : '可在右侧选择任意 WT 阴性对照样本，自动扣减测序本底噪音率。'
            }
          </p>
        </div>

        <div class="lab-row-inline lab-wrap">
          <label class="lab-row-inline lab-text-xs">
            <span>阴性对照样本：</span>
            <select class="lab-select lab-select--compact" data-action="crispr-set-neg-ctrl">
              <option value="">不扣减背景</option>
              ${filteredAssays
                .map(
                  (a) =>
                    `<option value="${escapeHtml(a.assayId)}" ${a.assayId === negCtrlAssayId ? 'selected' : ''}>${escapeHtml(a.sampleName)} (${Number(a.editingMetrics?.editingPct || 0).toFixed(2)}%)</option>`
                )
                .join('')}
            </select>
          </label>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="crispr-export-batch-csv">导出批量汇总 CSV</button>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="crispr-export-batch-png">导出对比 PNG</button>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="crispr-export-batch-svg">导出对比 SVG</button>
        </div>
      </div>

      <div class="lab-crispr-svg-viewport is-fit" data-crispr-batch-svg="true">
        ${batchSvg}
      </div>

      <div class="lab-table-wrap" style="margin-top: 12px;">
        <table class="lab-table">
          <thead>
            <tr>
              <th>样本</th>
              <th>Strict QC / Raw</th>
              <th>总编辑率 (Indel)</th>
              ${summary.negCtrlSampleName ? '<th>净编辑率（扣减对照）</th>' : ''}
              ${isCodingExon ? '<th>FS / IF</th>' : ''}
              <th>WT</th>
              <th>内源对照噪音</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${summary.rows
              .map(
                (r) => `
                  <tr class="${r.assayId === state.selectedCrisprId ? 'is-selected-row' : ''}">
                    <td class="lab-text-strong">
                      ${escapeHtml(r.sampleName)}
                      ${r.isNegCtrl ? '<span class="lab-badge lab-badge--neutral" style="margin-left: 4px;">阴性对照</span>' : ''}
                    </td>
                    <td class="lab-mono">${r.passedReads} / ${r.rawReads}</td>
                    <td class="lab-mono lab-text-strong">${r.editingPct.toFixed(2)}%</td>
                    ${
                      summary.negCtrlSampleName
                        ? `<td class="lab-mono lab-text-sage lab-text-strong">${r.isNegCtrl ? '0.00% (Ctrl)' : `${r.netEditingPct.toFixed(2)}%`}</td>`
                        : ''
                    }
                    ${isCodingExon ? `<td class="lab-mono">${r.frameshiftPct.toFixed(1)}% / ${r.inFramePct.toFixed(1)}%</td>` : ''}
                    <td class="lab-mono">${r.wtPct.toFixed(2)}%</td>
                    <td class="lab-mono">${r.controlNoisePct.toFixed(2)}%</td>
                    <td>
                      <button
                        type="button"
                        class="lab-btn lab-btn--ghost lab-btn--sm"
                        data-action="crispr-select-assay-btn"
                        data-assay-id="${escapeHtml(r.assayId)}"
                      >查看详情</button>
                    </td>
                  </tr>
                `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function renderCrisprQcView(state, crisprAssays) {
  const isMobileReadOnly = state.runtime?.platform === 'capacitor';
  const allAnimals = [];
  for (const c of state.cohorts) {
    for (const a of c.animals || []) {
      allAnimals.push({ cohortId: c.cohortId, cohortName: c.name, ...a });
    }
  }

  // Unique batch groups for filter
  const batchMap = new Map();
  for (const a of crisprAssays) {
    if (a.batchId) {
      batchMap.set(a.batchId, a.batchName || a.batchId);
    }
  }
  const activeBatchId =
    state.selectedCrisprBatchId && state.selectedCrisprBatchId !== 'all' && batchMap.has(state.selectedCrisprBatchId)
      ? state.selectedCrisprBatchId
      : 'all';
  const visibleAssays =
    activeBatchId === 'all' ? crisprAssays : crisprAssays.filter((a) => a.batchId === activeBatchId);

  const current =
    visibleAssays.find((a) => a.assayId === state.selectedCrisprId) || visibleAssays[0] || crisprAssays[0] || null;

  const negCtrlAssay = current?.negCtrlAssayId
    ? crisprAssays.find((a) => a.assayId === current.negCtrlAssayId) || null
    : null;

  const topSectionHtml = isMobileReadOnly
    ? `
      <div class="lab-tip-callout">
        <div class="lab-tip-icon">${iconHtml('dna', 'w-5 h-5')}</div>
        <div>
          <div class="lab-tip-title">Android 手机只读浏览模式</div>
          <div class="lab-tip-body">原始测序 .bam / .fastq 文件仅在桌面端 / 电脑浏览器本地离线解析，此处展示经云盘同步后的质控统计、1440×1000 三联图谱与 Top 等位基因明细。</div>
        </div>
      </div>
    `
    : renderInputPanel(state, allAnimals);

  if (!current) {
    return `
      <div class="lab-stack-lg">
        ${topSectionHtml}
        <section class="lab-card">
          <div class="lab-empty-inline">
            暂无 CRISPR 纳米孔测序质控结果。${
              isMobileReadOnly
                ? '请在电脑端分析样本并完成云端同步后，在此处查看完整三联图谱。'
                : '导入上方的 .bam + .fastq + 参考序列后，即可生成 1440×1000 横版三联图谱、IGV FASTA 与统计报表。'
            }
          </div>
        </section>
      </div>
    `;
  }

  const qc = current.qcSummary || {};
  const m = current.editingMetrics || {};
  const isCodingExon = current.isCodingExon !== false;
  const netEditPct = negCtrlAssay
    ? computeNetEditing(m.editingPct, negCtrlAssay.editingMetrics?.editingPct || 0)
    : null;
  const zoomMode = state.crisprZoomMode || 'fit'; // 'fit' | 'scroll'
  const svgReport = renderCrisprReportSvg(current, { isCodingExon, negCtrlAssay });

  return `
    <div class="lab-stack-lg">
      ${topSectionHtml}

      <section class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          ${
            batchMap.size > 0
              ? `
                <select class="lab-select" data-action="crispr-select-batch" aria-label="筛选测序批次">
                  <option value="all" ${activeBatchId === 'all' ? 'selected' : ''}>全部结果 (${crisprAssays.length})</option>
                  ${Array.from(batchMap.entries())
                    .map(
                      ([bid, bname]) =>
                        `<option value="${escapeHtml(bid)}" ${bid === activeBatchId ? 'selected' : ''}>批次：${escapeHtml(bname)}</option>`
                    )
                    .join('')}
                </select>
              `
              : ''
          }
          <select class="lab-select" data-action="crispr-select-assay" aria-label="选择测序样本">
            ${visibleAssays
              .map(
                (a) =>
                  `<option value="${escapeHtml(a.assayId)}" ${a.assayId === current.assayId ? 'selected' : ''}>${escapeHtml(a.sampleName)} (${Number(a.editingMetrics?.editingPct || 0).toFixed(1)}% 编辑)</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--sage">${current.sgInfo?.strand === '-' ? '反链' : '正链'} · Cut ${current.sgInfo?.cutAfter1Based || ''}|${(current.sgInfo?.cutAfter1Based || 0) + 1}</span>
          <span class="lab-badge lab-badge--neutral">${current.engine === 'crispresso2' ? 'CRISPResso2 (WSL2)' : '本地 JS 离线'}</span>
        </div>

        <div class="lab-btn-row lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--sm"
            data-action="crispr-toggle-coding-exon"
            data-assay-id="${escapeHtml(current.assayId)}"
          >
            ${isCodingExon ? '当前：编码外显子 (点此切内含子模式)' : '当前：内含子模式 (点此切外显子 FS/IF)'}
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="assays"
            data-entity-id="${escapeHtml(current.assayId)}"
            data-label="测序结果「${escapeHtml(current.sampleName)}」"
          >
            删除此记录
          </button>
        </div>
      </section>

      ${renderBatchComparisonCard(state, visibleAssays)}

      <section class="lab-card">
        <div class="lab-crispr-kpi-grid">
          <div class="lab-dilution-metric">
            <span class="lab-label-sm">Strict QC 通过 reads</span>
            <span class="lab-dilution-metric-val lab-mono">${qc.strictQcPassedReads || 0} / ${qc.rawFastqReads || 0}</span>
            <span class="lab-text-xs lab-text-muted">通过率 ${Number(qc.passRatePct || 0).toFixed(1)}% · ReadQ≥${current.thresholds?.minReadQ ?? 25} · WinQ≥${current.thresholds?.minWinQ ?? 20}</span>
          </div>
          <div class="lab-dilution-metric is-sage">
            <span class="lab-label-sm">${current.hdrMetrics?.enabled ? 'HDR 精准插入率' : '总编辑效率 (Indel)'}</span>
            <span class="lab-dilution-metric-val lab-mono">${Number(current.hdrMetrics?.enabled ? current.hdrMetrics.hdrPct : m.editingPct || 0).toFixed(2)}%</span>
            <span class="lab-text-xs lab-text-muted">${
              current.hdrMetrics?.enabled
                ? `${current.hdrMetrics.hdrReads || 0} HDR · ${current.hdrMetrics.nhejReads || 0} NHEJ (${Number(current.hdrMetrics.nhejPct || 0).toFixed(1)}%)`
                : `${m.editedReads || 0} / ${qc.strictQcPassedReads || 0} reads${netEditPct !== null ? ` · 净编辑 ${netEditPct.toFixed(2)}%` : ''}`
            }</span>
          </div>
          <div class="lab-dilution-metric">
            <span class="lab-label-sm">${isCodingExon ? '移码 (FS) / 框内 (IF)' : '野生型占比 (WT)'}</span>
            <span class="lab-dilution-metric-val lab-mono">${
              isCodingExon
                ? `${Number(m.frameshiftPct || 0).toFixed(1)}% / ${Number(m.inFramePct || 0).toFixed(1)}%`
                : `${Number(m.wtPct || 0).toFixed(1)}%`
            }</span>
            <span class="lab-text-xs lab-text-muted">${
              isCodingExon
                ? `${m.frameshiftReads || 0} FS | ${m.inFrameReads || 0} IF | ${m.wtReads || 0} WT`
                : `${m.wtReads || 0} WT | ${m.editedReads || 0} Edited`
            }</span>
          </div>
          <div class="lab-dilution-metric">
            <span class="lab-label-sm">${current.engine === 'crispresso2' ? '首尾屏蔽 (Edge Mask)' : '内源对照背景噪音'}</span>
            <span class="lab-dilution-metric-val lab-mono">${
              current.engine === 'crispresso2'
                ? `${current.thresholds?.edgeMaskBp ?? 0} bp`
                : `${Number(m.controlNoisePct || 0).toFixed(2)}%`
            }</span>
            <span class="lab-text-xs lab-text-muted">${
              current.engine === 'crispresso2'
                ? `min_bp_quality_or_N=${current.thresholds?.minReadQ ?? 20}`
                : `${m.controlNoiseReads || 0} reads @ ${(current.windows?.ctrlWs0 || 0) + 1}-${current.windows?.ctrlWe0 || 0} bp`
            }</span>
          </div>
        </div>

        <div class="lab-inset-box" style="margin-top: 12px;">
          <div class="lab-row-between lab-wrap">
            <div class="lab-text-xs lab-mono">
              质控漏斗：Raw ${qc.rawFastqReads || 0} → 短片段(&lt;100bp) ${qc.shortReadsLt100 || 0} → 多联体(&gt;${current.thresholds?.maxLen ?? 260}bp) ${qc.concatemersGtMaxlen || 0} → 低质量 ${qc.lowQualityReadsLtMinQ || 0} → Primary BAM ${qc.primaryBamReads || 0} → Strict QC ${qc.strictQcPassedReads || 0}
              · 峰值 ${Number(m.peakIndelRatePct || 0).toFixed(1)}% @ ${m.peakIndelPos1 || 1} bp
            </div>
          </div>
        </div>

        <div class="lab-inset-box" style="margin-top: 12px;">
          <div class="lab-row-between lab-wrap">
            <div>
              <div class="lab-label-sm">动物个体基因型档案联动</div>
              <div class="lab-text-xs lab-text-muted">将该测序样本关联至对应小鼠个体，一键写入定量编辑结论到「动物」档案页。</div>
            </div>
            ${current.syncedToAnimal ? '<span class="lab-badge lab-badge--sage">已回写动物档案</span>' : ''}
          </div>
          <div class="lab-row-inline lab-wrap" style="margin-top: 8px;">
            <select
              class="lab-select"
              style="flex: 1; min-width: 190px;"
              data-action="crispr-link-animal"
              data-assay-id="${escapeHtml(current.assayId)}"
            >
              <option value="">暂不关联动物个体</option>
              ${allAnimals
                .map(
                  (a) =>
                    `<option value="${escapeHtml(a.animalId)}" data-cohort-id="${escapeHtml(a.cohortId)}" ${current.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} · ${escapeHtml(a.cohortName)} (${escapeHtml(a.genotype || '未标定')})</option>`
                )
                .join('')}
            </select>
            <input
              type="text"
              class="lab-input lab-mono"
              style="flex: 1.5; min-width: 220px;"
              data-action="crispr-genotype-input"
              data-assay-id="${escapeHtml(current.assayId)}"
              value="${escapeHtml(current.calledGenotypeSummary || '')}"
              placeholder="编辑结论 / 基因型文本"
            />
            <button
              type="button"
              class="lab-btn lab-btn--primary lab-btn--sm"
              data-action="crispr-write-back-genotype"
              data-assay-id="${escapeHtml(current.assayId)}"
            >回写至动物档案</button>
          </div>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h3 class="lab-title-md">横版三联矢量图谱 (1440 × 1000)</h3>
            <p class="lab-help-text">含 Top 7 等位基因网格对齐图（Panel A）、全长逐碱基 Indel 分布与内源阴性对照对比曲线（Panel B）及 Indel 尺寸分布柱状图（Panel C）。</p>
          </div>
          <div class="lab-pill-group">
            <button
              type="button"
              class="lab-pill ${zoomMode === 'fit' ? 'is-active' : ''}"
              data-action="crispr-set-zoom"
              data-mode="fit"
            >适应屏宽</button>
            <button
              type="button"
              class="lab-pill ${zoomMode === 'scroll' ? 'is-active' : ''}"
              data-action="crispr-set-zoom"
              data-mode="scroll"
            >1440px 原尺寸横滑</button>
          </div>
        </div>

        <div class="lab-btn-row lab-wrap" style="margin-bottom: 12px;">
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="crispr-export-png" data-assay-id="${escapeHtml(current.assayId)}">导出 2× Retina PNG (2880×2000)</button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="crispr-export-svg" data-assay-id="${escapeHtml(current.assayId)}">导出矢量 SVG</button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="crispr-export-qc-csv" data-assay-id="${escapeHtml(current.assayId)}">质控汇总 CSV</button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="crispr-export-alleles-csv" data-assay-id="${escapeHtml(current.assayId)}">Top 等位基因 CSV</button>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="crispr-export-fasta" data-assay-id="${escapeHtml(current.assayId)}">IGV Reference.fasta</button>
        </div>

        <div class="lab-crispr-svg-viewport ${zoomMode === 'fit' ? 'is-fit' : 'is-scroll'}" data-crispr-report-svg="true">
          ${svgReport}
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead">
          <div>
            <h3 class="lab-title-md">Top ${current.topAlleles?.length || 0} 等位基因明细（展示窗口 ${(current.windows?.dispWs0 || 0) + 1}–${current.windows?.dispWe0 || 0} bp）</h3>
            <p class="lab-help-text">插入突变会在规范序列中以 <code>+碱基</code> 标注，支持完整导出 CSV。</p>
          </div>
        </div>
        <div class="lab-table-wrap">
          <table class="lab-table">
            <thead>
              <tr>
                <th>#</th>
                <th>等位基因序列（规范化）</th>
                <th>净 Indel</th>
                <th>分型</th>
                <th>Reads</th>
                <th>占比</th>
              </tr>
            </thead>
            <tbody>
              ${(current.topAlleles || [])
                .map(
                  (a) => `
                    <tr>
                      <td class="lab-mono">${a.rank}</td>
                      <td class="lab-mono lab-text-xs">${escapeHtml(a.canonicalAlleleSeq)}</td>
                      <td class="lab-mono">${a.netIndelBp === 0 ? '0 bp' : `${a.netIndelBp > 0 ? '+' : ''}${a.netIndelBp} bp`}</td>
                      <td>
                        <span class="lab-badge ${
                          a.class === 'WT' ? 'lab-badge--sage' : a.class === 'FS' || !isCodingExon ? 'lab-badge--danger' : 'lab-badge--amber'
                        }">
                          ${isCodingExon ? escapeHtml(a.class) : a.class === 'WT' ? 'WT' : 'Indel'}
                        </span>
                      </td>
                      <td class="lab-mono">${a.count}</td>
                      <td class="lab-mono">${Number(a.percentage || 0).toFixed(2)}%</td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}
