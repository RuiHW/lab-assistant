import {
  DEFAULT_MARKER_PROFILES,
  defaultLabelPoint,
  distance,
  measureStripDensitometry,
  projectOnLane,
  relabelBands,
  sideAnchorOnLane
} from '../../../gelnote-core/src/index.js';
import { uid } from '../utils/dom.js';
import { getAllDnaMarkerProfiles, getGelRuntime, handleDetectMarkerBox } from '../components/GelAnnotator.js';
import { getWbStripRawImageData, hitTestWbRoi } from '../components/WbWorkbench.js';

export function bindCanvasPointerHandlers(ctx) {
  const {
    rootEl,
    store,
    render,
    updateGelSidecar,
    scheduleGelPaint,
    scheduleWbRoiPaint,
    getGelDragState,
    setGelDragState,
    getWbRoiDragState,
    setWbRoiDragState,
    getCanvasPoint
  } = ctx;

  rootEl.addEventListener('pointerdown', (event) => {
    const roiCanvas = event.target.closest('#wb-roi-canvas');
    if (roiCanvas) {
      if (event.button && event.button !== 0) return;
      const assayId = roiCanvas.dataset.assayId;
      const stripId = roiCanvas.dataset.stripId;
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === stripId);
      if (!wb || !strip) return;
      const pt = getCanvasPoint(roiCanvas, event);
      const hit = hitTestWbRoi(roiCanvas, strip, pt);
      if (!hit) return;
      try {
        roiCanvas.setPointerCapture?.(event.pointerId);
      } catch (_err) {
        // Ignore synthetic/unsupported pointer capture
      }
      setWbRoiDragState({
        assayId,
        stripId,
        roiId: hit.id,
        pointerId: event.pointerId,
        startPt: pt,
        origXPct: hit.xPct,
        origYPct: hit.yPct
      });
      scheduleWbRoiPaint(getWbRoiDragState());
      return;
    }

    const canvas = event.target.closest('#gelnote-canvas');
    if (!canvas) return;
    if (event.button && event.button !== 0) return;
    const tool = canvas.dataset.tool || store.state.gelNoteTool || 'marker';
    if (tool !== 'marker') return;
    const pt = getCanvasPoint(canvas, event);
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch (_err) {
      // Ignore synthetic/unsupported pointer capture
    }
    setGelDragState({
      assayId: canvas.dataset.assayId,
      pointerId: event.pointerId,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y
    });
    scheduleGelPaint(getGelDragState());
  });

  rootEl.addEventListener('pointermove', (event) => {
    if (getWbRoiDragState()) {
      const roiCanvas = rootEl.querySelector('#wb-roi-canvas');
      if (!roiCanvas) {
        setWbRoiDragState(null);
        return;
      }
      const pt = getCanvasPoint(roiCanvas, event);
      const wb = store.state.assays.find((a) => a.assayId === getWbRoiDragState().assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === getWbRoiDragState().stripId);
      const roi = strip?.rois?.find((r) => r.id === getWbRoiDragState().roiId);
      if (roi && roiCanvas.width > 0 && roiCanvas.height > 0) {
        const dxPct = (pt.x - getWbRoiDragState().startPt.x) / roiCanvas.width;
        const dyPct = (pt.y - getWbRoiDragState().startPt.y) / roiCanvas.height;
        roi.xPct = Math.max(0, Math.min(1 - roi.wPct, Math.round((getWbRoiDragState().origXPct + dxPct) * 10000) / 10000));
        roi.yPct = Math.max(0, Math.min(1 - roi.hPct, Math.round((getWbRoiDragState().origYPct + dyPct) * 10000) / 10000));
      }
      scheduleWbRoiPaint(getWbRoiDragState());
      return;
    }

    if (!getGelDragState()) return;
    const canvas = rootEl.querySelector('#gelnote-canvas');
    if (!canvas) {
      setGelDragState(null);
      return;
    }
    const pt = getCanvasPoint(canvas, event);
    getGelDragState().x2 = pt.x;
    getGelDragState().y2 = pt.y;
    scheduleGelPaint(getGelDragState());
  });

  const finishGelDrag = async (event) => {
    if (getWbRoiDragState()) {
      const drag = { ...getWbRoiDragState() };
      setWbRoiDragState(null);
      try {
        rootEl.querySelector('#wb-roi-canvas')?.releasePointerCapture?.(event.pointerId);
      } catch (_err) {
        // Ignore
      }
      const wb = store.state.assays.find((a) => a.assayId === drag.assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === drag.stripId);
      if (wb && strip) {
        const rawImg = getWbStripRawImageData(strip.mediaId);
        const measurements = rawImg
          ? measureStripDensitometry(rawImg, strip.rois || [], { polarity: strip.polarity || 'dark_on_light' })
          : strip.measurements || [];
        await store.saveWbStripRoisAndMeasurements(drag.assayId, drag.stripId, {
          rois: strip.rois || [],
          measurements
        });
      }
      return;
    }

    if (!getGelDragState()) return;
    const box = { ...getGelDragState() };
    setGelDragState(null);
    try {
      rootEl.querySelector('#gelnote-canvas')?.releasePointerCapture?.(event.pointerId);
    } catch (_err) {
      // Ignore releasePointerCapture errors
    }
    if (event.type === 'pointercancel') {
      scheduleGelPaint(null);
      return;
    }
    const w = Math.abs(box.x2 - box.x1);
    const h = Math.abs(box.y2 - box.y1);
    if (w < 8 || h < 24) {
      scheduleGelPaint(null);
      store.toast('框选区域过小，请按住左键拖拽覆盖完整 Marker 泳道', 'info');
      return;
    }
    const entry = getGelRuntime(box.assayId);
    if (!entry) return;
    let newMarkerId = null;
    let detectedRes = null;
    await store.saveGelAssay(box.assayId, (gel) => {
      detectedRes = handleDetectMarkerBox(
        gel,
        box,
        store.state.gelNoteProfileId,
        entry,
        getAllDnaMarkerProfiles(store.state)
      );
      newMarkerId = detectedRes?.id || null;
      updateGelSidecar(gel, null, null);
    });
    if (newMarkerId) {
      store.setState({
        gelNoteSelectedMarkerId: newMarkerId,
        gelNoteSelectedTarget: { kind: 'marker', id: newMarkerId }
      });
      if (detectedRes?.warning) {
        store.toast(`检测到 ${detectedRes.bands.length} 条带（与预设型号数量不一致，请补点或删点）`, 'info');
      } else {
        store.toast(`已检测并匹配 ${detectedRes.bands.length} 条 Marker 条带`, 'success');
      }
    }
  };

  rootEl.addEventListener('pointerup', finishGelDrag);
  rootEl.addEventListener('pointercancel', finishGelDrag);
}
