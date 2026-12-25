import { STORAGE_ZONES, formatCoord, parseCoord } from '../../../shared/src/index.js';

export const LS_VISION_KEY = 'lab_assistant_vision_ai_v1';

export const VISION_PROVIDER_PRESETS = [
  {
    id: 'gemini',
    label: 'Google Gemini (推荐 · gemini-2.5-flash)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    keyPlaceholder: 'AIza...'
  },
  {
    id: 'qwen',
    label: '通义千问 VL (Qwen-VL · 兼容 OpenAI)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-vl-max-latest',
    keyPlaceholder: 'sk-...'
  },
  {
    id: 'openai',
    label: 'OpenAI / 自定义兼容接口',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    keyPlaceholder: 'sk-...'
  }
];

export function getVisionProviderPreset(providerId) {
  return VISION_PROVIDER_PRESETS.find((p) => p.id === providerId) || VISION_PROVIDER_PRESETS[0];
}

export function loadVisionConfig() {
  const def = VISION_PROVIDER_PRESETS[0];
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_VISION_KEY) : null;
    if (!raw) {
      return { provider: def.id, baseUrl: def.baseUrl, model: def.model, apiKey: '' };
    }
    const parsed = JSON.parse(raw);
    const preset = getVisionProviderPreset(parsed?.provider || def.id);
    return {
      provider: preset.id,
      baseUrl: String(parsed?.baseUrl || preset.baseUrl).trim(),
      model: String(parsed?.model || preset.model).trim(),
      apiKey: String(parsed?.apiKey || '').trim()
    };
  } catch (_err) {
    return { provider: def.id, baseUrl: def.baseUrl, model: def.model, apiKey: '' };
  }
}

export function saveVisionConfig(patch = {}) {
  const cur = loadVisionConfig();
  const preset = getVisionProviderPreset(patch.provider || cur.provider);
  const next = {
    provider: preset.id,
    baseUrl: String(patch.baseUrl ?? cur.baseUrl ?? preset.baseUrl).trim() || preset.baseUrl,
    model: String(patch.model ?? cur.model ?? preset.model).trim() || preset.model,
    apiKey: String(patch.apiKey ?? cur.apiKey ?? '').trim()
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_VISION_KEY, JSON.stringify(next));
    }
  } catch (_err) {
    // Ignore storage quota errors
  }
  return next;
}

export function clearVisionConfig() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LS_VISION_KEY);
    }
  } catch (_err) {
    // Ignore
  }
  return loadVisionConfig();
}

export function isVisionConfigured(cfg = loadVisionConfig()) {
  return Boolean(cfg && String(cfg.apiKey || '').trim() && String(cfg.model || '').trim());
}

/**
 * Strip markdown fences and parse structured JSON returned by a vision model.
 * Pure function suitable for unit testing without network or browser APIs.
 */
export function parseVisionCryoJson(rawText, { maxRows = 16, maxCols = 24 } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, error: '模型返回内容为空' };

  let candidate = text;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    candidate = fenced[1].trim();
  } else {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      candidate = text.slice(start, end + 1);
    }
  }

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    return { ok: false, error: `JSON 解析失败：${err?.message || String(err)}` };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: '识别结果不是有效的 JSON 对象' };
  }

  const rawRows = Number.parseInt(parsed.rows, 10);
  const rawCols = Number.parseInt(parsed.cols, 10);
  const rows = Number.isInteger(rawRows) && rawRows >= 1 && rawRows <= maxRows ? rawRows : null;
  const cols = Number.isInteger(rawCols) && rawCols >= 1 && rawCols <= maxCols ? rawCols : null;
  const zoneRaw = String(parsed.storageZone || '').trim();
  const storageZone = STORAGE_ZONES.includes(zoneRaw) ? zoneRaw : '';

  const slotsMap = {};
  const list = Array.isArray(parsed.slots) ? parsed.slots : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const coordParsed = parseCoord(item.coord);
    if (!coordParsed) continue;
    if (coordParsed.row >= maxRows || coordParsed.col >= maxCols) continue;
    if (rows && coordParsed.row >= rows) continue;
    if (cols && coordParsed.col >= cols) continue;
    const label = String(item.label || '').trim();
    const tissueType = String(item.tissueType || '').trim();
    const animalId = String(item.animalId || '').trim();
    if (!label && !tissueType && !animalId) continue;
    const confRaw = Number(item.confidence);
    const confidence = Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0.85;
    const canonical = formatCoord(coordParsed.row, coordParsed.col);
    slotsMap[canonical] = {
      coord: canonical,
      label: label || `${animalId} ${tissueType}`.trim(),
      tissueType,
      animalId,
      harvestDate: String(item.harvestDate || '').trim(),
      notes: String(item.notes || '').trim(),
      confidence
    };
  }

  return {
    ok: true,
    boxName: String(parsed.boxName || '').trim(),
    storageZone,
    freezerName: String(parsed.freezerName || '').trim(),
    shelfRack: String(parsed.shelfRack || '').trim(),
    rows,
    cols,
    notes: String(parsed.notes || '').trim(),
    slots: slotsMap,
    count: Object.keys(slotsMap).length
  };
}

export async function compressImageFileToJpegDataUrl(file, { maxDim = 1600, quality = 0.84 } = {}) {
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片文件'));
      el.src = objUrl;
    });
    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    return {
      dataUrl,
      base64Jpeg: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '',
      width: dstW,
      height: dstH
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export async function recognizeCryoboxPhoto({
  base64Jpeg,
  config,
  mode = 'new',
  rows = 9,
  cols = 9,
  existingBoxName = ''
} = {}) {
  const cfg = config || loadVisionConfig();
  if (!isVisionConfigured(cfg)) {
    return { ok: false, error: '尚未配置视觉模型 API Key，请先在右上角「设置」中填写，或直接使用下方离线原图对照录入。' };
  }
  if (!base64Jpeg) {
    return { ok: false, error: '请先选择或拍摄冻存盒照片' };
  }

  const prompt = [
    '你是一名湿实验冻存盒整理助手。请识别这张冻存盒照片（可能是实体盒盖/冻存管盖俯拍，或手写/打印的格子清单），并严格只输出一个 JSON 对象，不要附加解释文字。',
    mode === 'append'
      ? `当前是向已有冻存盒「${existingBoxName}」（${rows}行×${cols}列，行号 A..，列号 1..）补充导入。`
      : `当前是新建冻存盒，请尽可能识别盒子名称、温区（-80℃ / -20℃ / 4℃ / LN2）、冰箱/架层位置以及行列规格（默认参考 ${rows}×${cols}）。`,
    'JSON 格式：',
    '{',
    '  "boxName": "盒子名称或留空",',
    '  "storageZone": "-80℃ | -20℃ | 4℃ | LN2 | 留空",',
    '  "freezerName": "冰箱名称或留空",',
    '  "shelfRack": "架层编号或留空",',
    `  "rows": ${rows},`,
    `  "cols": ${cols},`,
    '  "notes": "识别备注或留空",',
    '  "slots": [',
    '    { "coord": "A1", "label": "管盖完整文字", "animalId": "动物/样本号或留空", "tissueType": "组织或样本类型（如肝脏/血清/RNA）", "harvestDate": "YYYY-MM-DD或留空", "notes": "其他信息", "confidence": 0.9 }',
    '  ]',
    '}',
    '规则：空槽位不要输出；看不清的字请尽最大努力猜写并将 confidence 设为 0.3~0.7（清晰设为 0.8~0.98）。'
  ].join('\n');

  try {
    let rawText = '';
    if (cfg.provider === 'gemini') {
      const base = String(cfg.baseUrl || VISION_PROVIDER_PRESETS[0].baseUrl).replace(/\/+$/, '');
      const url = `${base}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } }
              ]
            }
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
        })
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        return { ok: false, error: `Gemini 接口错误 (${resp.status})：${body.slice(0, 180) || resp.statusText}` };
      }
      const data = await resp.json();
      rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    } else {
      const resp = await fetch(cfg.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.1,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } }
              ]
            }
          ]
        })
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        return { ok: false, error: `视觉接口错误 (${resp.status})：${body.slice(0, 180) || resp.statusText}` };
      }
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content;
      rawText = Array.isArray(content) ? content.map((p) => p?.text || '').join('') : String(content || '');
    }

    return parseVisionCryoJson(rawText, {
      maxRows: mode === 'append' ? rows : 16,
      maxCols: mode === 'append' ? cols : 24
    });
  } catch (err) {
    return { ok: false, error: `网络请求失败（已支持切为离线原图手动对照录入）：${err?.message || String(err)}` };
  }
}
