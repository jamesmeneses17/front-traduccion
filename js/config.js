// Configuración general del traductor (frontend).

// Dirección del backend (API). En su computador: http://localhost:3000
// Al publicar, cámbiela por la dirección de su servicio en Render,
// por ejemplo: https://traductor-lsc-api.onrender.com
// También se puede cambiar desde la página, en el panel "Servidor".
export const API_URL = 'https://apitraductor.disemsas.com';

// Si cambia la versión de MediaPipe, cambie solo MEDIAPIPE_VERSION.

export const MEDIAPIPE_VERSION = '1.2.3';
export const CDN_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
export const VISION_BUNDLE = `${CDN_BASE}/vision_bundle.mjs`;
export const WASM_BASE = `${CDN_BASE}/wasm`;

// Modelo de detección de manos. Primero se busca una copia local en /models
// (opcional, ver README); si no existe, se descarga del servidor oficial de Google.
export const LOCAL_MODEL = 'models/hand_landmarker.task';
export const REMOTE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Calidad del análisis. "ligero" reduce el tamaño de la imagen y los cuadros por segundo
// para celulares lentos. El video en pantalla siempre se ve fluido: lo que cambia es
// cuántas veces por segundo se analiza la mano.
export const QUALITY = {
  normal: { width: 384, maxFps: 30 },
  ligero: { width: 256, maxFps: 12 },
};

// Tiempo que una seña debe sostenerse para escribirse, y pausa sin mano para
// permitir repetir la misma palabra.
export const HOLD_MS = 550;
export const GAP_MS = 900;

// Copia local de los gestos (se usa si el backend no responde) y voz elegida.
export const STORE_KEY = 'lsc-datos-v2';
