// Hilo aparte (Web Worker) que ejecuta el detector de manos de MediaPipe.
// Así el análisis no bloquea la pantalla y el video no se traba.
import { VISION_BUNDLE, WASM_BASE, LOCAL_MODEL, REMOTE_MODEL, POSE_MODEL } from './config.js?v=6';

let landmarker = null;
let visionFiles = null;
let poseLandmarker = null;
let poseTs = -1;
let lastTs = -1;

// Detector de pose (brazos). Se crea solo cuando se analiza un video; siempre en CPU
// para no pelear la tarjeta gráfica con el detector de manos.
async function initPose() {
  if (poseLandmarker) return;
  const { PoseLandmarker } = await import(VISION_BUNDLE);
  poseLandmarker = await PoseLandmarker.createFromOptions(visionFiles, {
    baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
}

async function exists(url) {
  try {
    const r = await fetch(url, { method: 'HEAD' });
    return r.ok;
  } catch (e) {
    return false;
  }
}

// Crea el detector con la tarjeta gráfica (GPU) o el procesador (CPU).
// Cada hilo crea un solo detector; la aplicación decide cuál conviene.
async function init(delegate) {
  const { FilesetResolver, HandLandmarker } = await import(VISION_BUNDLE);
  // true = cargar los archivos WASM como módulos ES (necesario dentro de un worker de tipo módulo)
  const vision = await FilesetResolver.forVisionTasks(WASM_BASE, true);
  visionFiles = vision;
  if (delegate === 'GPU' && typeof OffscreenCanvas === 'undefined') throw new Error('Sin OffscreenCanvas');

  const localUrl = new URL('../' + LOCAL_MODEL, import.meta.url).href;
  const model = (await exists(localUrl)) ? localUrl : REMOTE_MODEL;
  landmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: model, delegate },
    ...(delegate === 'GPU' ? { canvas: new OffscreenCanvas(1, 1) } : {}),
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  return { delegate, model: model === REMOTE_MODEL ? 'Google' : 'local', benchMs: benchmark(landmarker) };
}

// Mide cuánto tarda el detector con una imagen de prueba (milisegundos por análisis)
function benchmark(lm) {
  if (typeof OffscreenCanvas === 'undefined') return 0;
  const c = new OffscreenCanvas(384, 288);
  const g = c.getContext('2d');
  if (!g) return 0;
  g.fillStyle = '#7a8a8c';
  g.fillRect(0, 0, 384, 288);
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    lastTs += 1;
    lm.detectForVideo(c, lastTs);
    if (i >= 2) total += performance.now() - t0; // los 2 primeros son de calentamiento
  }
  return total / 5;
}

self.onmessage = async (event) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const info = await init(msg.delegate === 'GPU' ? 'GPU' : 'CPU');
      self.postMessage({ type: 'ready', ...info });
    } catch (e) {
      self.postMessage({ type: 'error', message: String((e && e.message) || e) });
    }
    return;
  }

  if (msg.type === 'initPose') {
    try {
      await initPose();
      self.postMessage({ type: 'poseReady' });
    } catch (e) {
      self.postMessage({ type: 'poseError', message: String((e && e.message) || e) });
    }
    return;
  }

  if (msg.type === 'frame') {
    const t0 = performance.now();
    let hands = [];
    let arms = null;
    try {
      // MediaPipe exige marcas de tiempo siempre crecientes
      const ts = Math.max(Math.round(msg.ts), lastTs + 1);
      lastTs = ts;
      const result = landmarker.detectForVideo(msg.bitmap, ts);
      hands = (result.landmarks || []).map((lm) => lm.map((p) => [p.x, p.y]));
      if (msg.pose && poseLandmarker) {
        poseTs = Math.max(ts, poseTs + 1);
        const pr = poseLandmarker.detectForVideo(msg.bitmap, poseTs);
        const lm = pr.landmarks && pr.landmarks[0];
        // Hombros, codos, muñecas, nariz y caderas -> [x, y, visibilidad]
        if (lm) arms = [11, 12, 13, 14, 15, 16, 0, 23, 24].map((i) => [lm[i].x, lm[i].y, lm[i].visibility ?? 1]);
      }
    } catch (e) {
      // un cuadro fallido no detiene el análisis
    } finally {
      msg.bitmap.close();
    }
    self.postMessage({ type: 'result', hands, arms, ms: performance.now() - t0 });
  }
};
