// Hilo aparte para los brazos y el cuerpo (detector de pose de MediaPipe).
// Va separado del detector de manos porque MediaPipe no deja crear dos detectores
// en el mismo hilo ("ModuleFactory not set"). Solo se usa al analizar un video.
import { VISION_BUNDLE, WASM_BASE, POSE_MODEL } from './config.js?v=9';

let pose = null;
let lastTs = -1;

self.onmessage = async (event) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const { FilesetResolver, PoseLandmarker } = await import(VISION_BUNDLE);
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE, true);
      pose = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      self.postMessage({ type: 'ready' });
    } catch (e) {
      self.postMessage({ type: 'error', message: String((e && e.message) || e) });
    }
    return;
  }

  if (msg.type === 'frame') {
    let arms = null;
    try {
      const ts = Math.max(Math.round(msg.ts), lastTs + 1);
      lastTs = ts;
      const lm = pose.detectForVideo(msg.bitmap, ts).landmarks?.[0];
      // Hombros, codos, muñecas, nariz y caderas -> [x, y, visibilidad]
      if (lm) arms = [11, 12, 13, 14, 15, 16, 0, 23, 24].map((i) => [lm[i].x, lm[i].y, lm[i].visibility ?? 1]);
    } catch (e) {
      // un cuadro fallido no detiene el análisis
    } finally {
      msg.bitmap.close();
    }
    self.postMessage({ type: 'arms', arms });
  }
};
