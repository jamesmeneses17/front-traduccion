// Aplicación principal (frontend): cámara, envío de cuadros al detector, traducción en vivo
// con una o dos manos, voz, enseñanza de señas y guía de gestos.
// Los gestos y frases se guardan en el backend; si no responde, se usa una copia local.
import { QUALITY, VIDEO_WIDTH, VIDEO_SRC, HOLD_MS, GAP_MS, STORE_KEY } from './config.js?v=9';
import { classify, fingerInfo, averageSamples, patronesDe } from './classifier.js?v=9';
import { handIcon } from './icons.js?v=9';
import { GESTOS_BASE } from './gestos-base.js?v=9';
import { api } from './api.js?v=9';

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const setStatus = (t) => { $('status').textContent = t; };

/* ---------------- Datos: backend o copia local ---------------- */
let local = { gestos: null, voz: '' };
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved) local = { gestos: Array.isArray(saved.gestos) ? saved.gestos : null, voz: saved.voz || '' };
} catch (e) { /* sin almacenamiento: se trabaja en memoria */ }
const guardarLocal = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(local)); } catch (e) {} };

let gestos = local.gestos || GESTOS_BASE.map((g) => ({ ...g }));
let online = false;

async function conectar() {
  try {
    await api.salud();
    gestos = await api.gestos();
    online = true;
    local.gestos = gestos;
    guardarLocal();
    renderDb();
  } catch (e) {
    online = false; // sin conexión: se usan los gestos guardados en este navegador
  }
}

// Cambios en los datos: en el servidor si hay conexión; si no, solo en este navegador
async function guardarCambio(accionServidor, accionLocal) {
  if (online) {
    try {
      await accionServidor();
      local.gestos = gestos;
      guardarLocal();
      return true;
    } catch (e) {
      setStatus(e.status === 401 ? 'Clave incorrecta: escríbala en el panel “Administrador”.' : 'No se pudo guardar el cambio: ' + e.message);
      return false;
    }
  }
  accionLocal();
  local.gestos = gestos;
  guardarLocal();
  return true;
}

/* ---------------- Detector en un hilo aparte ---------------- */
// Se prueba primero la tarjeta gráfica (GPU). Si es lenta en este equipo, se prueba el
// procesador (CPU) en otro hilo y se queda el más rápido. Agregue ?cpu a la dirección
// para usar directamente el procesador.
let detectorReady = false;
let delegate = '';
let worker = null;
const FAST_MS = 45;

function spawn(kind) {
  return new Promise((resolve) => {
    let w;
    try { w = new Worker(new URL('./detector.worker.js?v=9', import.meta.url), { type: 'module' }); }
    catch (e) { resolve(null); return; }
    const done = (value) => { clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { w.terminate(); done(null); }, 60000);
    w.onmessage = (event) => {
      const m = event.data;
      if (m.type === 'ready') done({ w, info: m });
      else if (m.type === 'error') { console.warn('Detector ' + kind + ':', m.message); w.terminate(); done(null); }
    };
    w.onerror = (e) => { console.warn('Detector ' + kind + ':', e.message); w.terminate(); done(null); };
    w.postMessage({ type: 'init', delegate: kind });
  });
}

async function startDetector() {
  const forceCpu = new URLSearchParams(location.search).has('cpu');
  let best = forceCpu ? null : await spawn('GPU');
  if (!best || best.info.benchMs >= FAST_MS) {
    $('loadMsg').textContent = 'Ajustando el detector a este equipo…';
    const cpu = await spawn('CPU');
    if (cpu && (!best || cpu.info.benchMs < best.info.benchMs)) {
      if (best) best.w.terminate();
      best = cpu;
    } else if (cpu) {
      cpu.w.terminate();
    }
  }
  if (!best) {
    $('loadMsg').textContent = 'No se pudo cargar el detector. Revise la conexión a internet y use un navegador actualizado.';
    return;
  }
  worker = best.w;
  delegate = best.info.delegate;
  worker.onmessage = (event) => {
    const m = event.data;
    if (m.type === 'result') onResult(m);
  };
  worker.onerror = () => { busy = false; };
  detectorReady = true;
  $('loadMsg').textContent = 'Listo.';
  $('startBtn').disabled = false;
  if (mode === 'video') setStatus('');
  $('videoFile').disabled = false;
  $('videoLabel').setAttribute('aria-disabled', 'false');
}

/* ---------------- Cámara ---------------- */
let stream = null;
let running = false;
let cameras = [];
let cameraIndex = -1;

let facing = 'environment'; // lado de la cámara en uso: 'user' (frontal) o 'environment' (trasera)
let currentDeviceId = '';

// Abre la cámara. Con deviceId abre esa cámara; con facingExact exige ese lado;
// sin nada pide la trasera (o la única que haya). Devuelve true si se abrió.
async function startCamera(deviceId, facingExact) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus('La cámara solo funciona si la página se abre con https o desde localhost.');
    return false;
  }
  if (mode === 'video') leaveVideo();
  const base = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } };
  let video_;
  if (deviceId) video_ = { ...base, deviceId: { exact: deviceId } };
  else if (facingExact) video_ = { ...base, facingMode: { exact: facingExact } };
  else video_ = { ...base, facingMode: 'environment' };
  try {
    // Hay que soltar la cámara actual antes de pedir otra (en móviles solo una puede estar abierta)
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: video_ });
    video.srcObject = stream;
    await video.play();

    const settings = stream.getVideoTracks()[0].getSettings();
    cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    currentDeviceId = settings.deviceId || deviceId || '';
    cameraIndex = Math.max(0, cameras.findIndex((d) => d.deviceId === currentDeviceId));

    // Lado real de la cámara: lo que informa el navegador o, si no, lo que se pidió o el nombre
    const label = stream.getVideoTracks()[0].label || '';
    facing = settings.facingMode
      || facingExact
      || (/back|rear|trasera|posterior|environment/i.test(label) ? 'environment'
        : /front|frontal|user|facetime/i.test(label) ? 'user'
        : (deviceId ? facing : 'environment'));
    // Espejo para la cámara frontal o la webcam del computador; la trasera se ve tal cual
    $('stage').classList.toggle('mirror', facing !== 'environment');

    $('start').hidden = true;
    $('now').hidden = false;
    $('fps').hidden = false;
    $('live').classList.add('on');
    $('liveText').textContent = 'En vivo';
    $('flipBtn').disabled = false;
    $('stopBtn').disabled = false;
    $('teachBtn').disabled = false;
    $('stopBtn').textContent = 'Pausar';
    setStatus('Haga un gesto con una o dos manos y sosténgalo medio segundo.');
    running = true;
    schedule();
    return true;
  } catch (e) {
    if (facingExact && e && (e.name === 'OverconstraintError' || e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
      return false; // ese lado no existe en este dispositivo; quien llama prueba otra forma
    }
    setStatus(e && e.name === 'NotAllowedError'
      ? 'No se dio permiso para la cámara. Actívelo en la configuración del navegador.'
      : 'No se pudo abrir la cámara. Verifique que ninguna otra aplicación la esté usando.');
    return false;
  }
}

// Cambia de lado: primero por frontal/trasera (celulares) y, si no se puede, rota entre las cámaras listadas
async function flipCamera() {
  const flipBtn = $('flipBtn');
  flipBtn.disabled = true;
  const prevId = currentDeviceId;
  const prevFacing = facing;
  const wanted = facing === 'user' ? 'environment' : 'user';
  let ok = await startCamera(null, wanted);
  if (ok && currentDeviceId && currentDeviceId === prevId) ok = false; // abrió la misma cámara
  if (!ok) {
    cameras = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
    const others = cameras.filter((d) => d.deviceId && d.deviceId !== prevId);
    if (others.length) {
      const i = Math.max(0, cameras.findIndex((d) => d.deviceId === prevId));
      const next = cameras[(i + 1) % cameras.length];
      ok = await startCamera(next.deviceId);
    }
  }
  if (!ok) {
    // No hay otra cámara: se vuelve a la anterior para no dejar la pantalla sin imagen
    facing = prevFacing;
    await startCamera(prevId || undefined);
    setStatus('Este dispositivo solo tiene una cámara.');
  }
  flipBtn.disabled = false;
}

/* ---------------- Video subido ---------------- */
let mode = 'camera'; // 'camera' o 'video'
let videoUrl = '';
let poseReady = false;
let poseLoading = false;
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function leaveVideo() {
  mode = 'camera';
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (videoUrl) { URL.revokeObjectURL(videoUrl); videoUrl = ''; }
  $('stage').classList.remove('vid');
  document.body.classList.remove('modo-video');
  lastArms = null;
  video.muted = true;
  fitStage();
  $('vctl').hidden = true;
  $('armRow').hidden = true;
  $('vidNote').hidden = true;
  $('backCam').hidden = true;
  $('flipBtn').hidden = false;
  $('stopBtn').textContent = 'Pausar';
}

function openVideo(file) {
  if (!file) return;
  if (!file.type.startsWith('video/')) { setStatus('Elija un archivo de video.'); return; }
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = URL.createObjectURL(file);
  playVideo(videoUrl, false);
}

// Reproduce un video (archivo subido o el video fijo de la página) en el recuadro principal
function playVideo(src, loop) {
  // Se suelta la cámara y se reproduce el video en el mismo recuadro
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  video.src = src;
  video.muted = false; // audio original del video
  $('vidMute').textContent = 'Sonido: sí';
  video.loop = loop;
  document.body.classList.add('modo-video');
  applySpeed();
  mode = 'video';
  words = [];
  lastArms = null;
  renderCaption();
  committed = null; cand = null; smooth = [];
  octx.clearRect(0, 0, overlay.width, overlay.height);
  $('stage').classList.add('vid');
  $('stage').classList.remove('mirror');
  $('start').hidden = true;
  $('now').hidden = false;
  $('fps').hidden = false;
  $('flipBtn').hidden = true;
  $('vctl').hidden = false;
  $('armRow').hidden = false;
  $('vidNote').hidden = false;
  $('backCam').hidden = false;
  $('stopBtn').disabled = false;
  $('teachBtn').disabled = false;
  $('live').classList.add('on');
  $('liveText').textContent = 'Video';
  setStatus(detectorReady ? '' : 'Preparando el análisis de manos y brazos…');
  running = true;
  video.play().catch(() => {
    // Si el navegador no deja iniciar con sonido, arranca en silencio y se puede activar el sonido
    video.muted = true;
    $('vidMute').textContent = 'Sonido: no';
    video.play().catch(() => setStatus('Toque “Reproducir” para iniciar el video.'));
  });
  schedule();
  ensurePose();
}

let poseWorker = null;
let poseBusy = false;
let poseBusySince = 0;
let lastArms = null;
function ensurePose() {
  if (poseWorker || poseLoading || !$('armChk').checked) return;
  poseLoading = true;
  setStatus('Cargando el detector de brazos (primera vez)…');
  try { poseWorker = new Worker(new URL('./pose.worker.js?v=9', import.meta.url), { type: 'module' }); }
  catch (e) { poseLoading = false; setStatus('Este navegador no puede mostrar los brazos; se muestran solo las manos.'); return; }
  poseWorker.onmessage = (event) => {
    const m = event.data;
    if (m.type === 'ready') { poseReady = true; poseLoading = false; setStatus('Brazos listos.'); }
    else if (m.type === 'arms') { poseBusy = false; lastArms = m.arms; }
    else if (m.type === 'error') {
      console.warn('Brazos:', m.message);
      poseLoading = false; poseWorker.terminate(); poseWorker = null;
      setStatus('No se pudieron cargar los brazos (' + m.message.slice(0, 120) + '); se muestran solo las manos.');
    }
  };
  poseWorker.onerror = () => { poseLoading = false; };
  poseWorker.postMessage({ type: 'init' });
}

$('videoFile').addEventListener('change', (ev) => {
  openVideo(ev.target.files[0]);
  ev.target.value = ''; // permite volver a elegir el mismo archivo
});
$('backCam').addEventListener('click', () => startCamera());
$('armChk').addEventListener('change', ensurePose);
// Velocidad: por defecto media velocidad, porque la gente seña rápido
function applySpeed() {
  const r = Number($('vidSpeed').value) || 0.5;
  video.defaultPlaybackRate = r;
  video.playbackRate = r;
}
$('vidSpeed').addEventListener('change', applySpeed);
$('vidMute').addEventListener('click', () => {
  video.muted = !video.muted;
  $('vidMute').textContent = 'Sonido: ' + (video.muted ? 'no' : 'sí');
});
// El recuadro toma la forma del video (los de WhatsApp suelen ser verticales)
function fitStage() {
  const st = $('stage');
  if (mode === 'video' && video.videoWidth) {
    const r = video.videoWidth / video.videoHeight;
    st.style.aspectRatio = String(r);
    st.style.maxWidth = `calc(72vh * ${r})`;
    st.style.marginInline = 'auto';
  } else {
    st.style.aspectRatio = st.style.maxWidth = st.style.marginInline = '';
  }
}
video.addEventListener('loadedmetadata', fitStage);
video.addEventListener('loadedmetadata', () => { if (mode === 'video') applySpeed(); });
$('vidPlay').addEventListener('click', () => {
  if (video.ended) video.currentTime = 0;
  if (video.paused) video.play(); else video.pause();
});
video.addEventListener('play', () => { if (mode === 'video') { $('vidPlay').textContent = 'Pausar'; $('stopBtn').textContent = 'Pausar'; schedule(); } });
video.addEventListener('pause', () => { if (mode === 'video') { $('vidPlay').textContent = video.ended ? 'Repetir' : 'Reproducir'; $('stopBtn').textContent = 'Reanudar'; } });
video.addEventListener('ended', () => { if (mode === 'video') $('vidPlay').textContent = 'Repetir'; });
video.addEventListener('timeupdate', () => {
  if (mode !== 'video' || !video.duration) return;
  $('seek').value = Math.round((video.currentTime / video.duration) * 1000);
  $('vtime').textContent = fmtTime(video.currentTime);
});
$('seek').addEventListener('input', () => {
  if (mode === 'video' && video.duration) { video.currentTime = (Number($('seek').value) / 1000) * video.duration; schedule(); }
});
video.addEventListener('seeked', () => { if (mode === 'video') schedule(); });
video.addEventListener('error', () => {
  if (mode === 'video') setStatus('El navegador no pudo abrir este video. Pruebe con un archivo MP4 (H.264) o WebM.');
});

function stopCamera() {
  running = false;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('live').classList.remove('on');
  $('liveText').textContent = 'En pausa';
  $('stopBtn').textContent = 'Reanudar';
  octx.clearRect(0, 0, overlay.width, overlay.height);
  showNow(null, 0);
}

/* ---------------- Envío de cuadros (sin trabar el video) ---------------- */
const small = document.createElement('canvas');
const sctx = small.getContext('2d');
let busy = false;
let busySince = 0;
let lastSend = 0;
const quality = () => QUALITY[$('quality').value] || QUALITY.normal;
const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

let pumpHandle = 0;
function schedule() {
  if (!running) return;
  // Una sola cadena de cuadros a la vez (al cambiar entre cámara y video no se duplican)
  if (pumpHandle) { if (hasRVFC) video.cancelVideoFrameCallback(pumpHandle); else cancelAnimationFrame(pumpHandle); }
  pumpHandle = hasRVFC ? video.requestVideoFrameCallback(pump) : requestAnimationFrame(pump);
}

async function pump() {
  pumpHandle = 0;
  const now = performance.now();
  if (busy && now - busySince > 3000) busy = false; // seguridad si un cuadro se perdió
  const q = quality();
  if (running && detectorReady && !busy && video.videoWidth && now - lastSend >= 1000 / q.maxFps) {
    busy = true;
    busySince = now;
    lastSend = now;
    const w = mode === 'video' ? (VIDEO_WIDTH[$('quality').value] || VIDEO_WIDTH.normal) : q.width;
    const h = Math.round((w * video.videoHeight) / video.videoWidth);
    if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
    sctx.drawImage(video, 0, 0, w, h);
    try {
      const bitmap = await createImageBitmap(small);
      if (poseBusy && performance.now() - poseBusySince > 3000) poseBusy = false;
      if (mode === 'video' && poseReady && !poseBusy && $('armChk').checked) {
        poseBusy = true; poseBusySince = performance.now();
        poseWorker.postMessage({ type: 'frame', bitmap, ts: performance.now() }); // copia: el original va al detector de manos
      }
      worker.postMessage({ type: 'frame', bitmap, ts: performance.now() }, [bitmap]);
    } catch (e) {
      busy = false;
    }
  }
  schedule();
}

/* ---------------- Resultados y traducción ---------------- */
const LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
const HAND_COLORS = ['#F2A93B', '#2E9C8F'];
let smooth = [];
let cand = null;
let candSince = 0;
let committed = null;
let lastHand = 0;
let teach = null;
let words = [];
let stat = { n: 0, ms: 0, since: performance.now() };
let slowWindows = 0;

function onResult(m) {
  busy = false;
  updateStats(m.ms);
  if (!running) return;
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  octx.clearRect(0, 0, w, h);
  if (mode === 'video' && lastArms && $('armChk').checked) drawArms(lastArms, w, h);
  const now = performance.now();

  if (!m.hands || !m.hands.length) {
    smooth = [];
    if (now - lastHand > GAP_MS) { committed = null; cand = null; }
    showNow(null, 0);
    return;
  }
  lastHand = now;
  // Manos en píxeles, ordenadas de izquierda a derecha para que no se intercambien
  const hands = m.hands
    .map((lm) => ({ px: lm.map(([x, y]) => ({ x: x * w, y: y * h })) }))
    .sort((a, b) => a.px[0].x - b.px[0].x);

  // Suavizado para que los puntos no tiemblen
  if (smooth.length !== hands.length) smooth = hands.map((hd) => hd.px);
  else smooth = smooth.map((prev, k) => prev.map((p, i) => ({
    x: p.x + (hands[k].px[i].x - p.x) * 0.6,
    y: p.y + (hands[k].px[i].y - p.y) * 0.6,
  })));
  smooth.forEach((px, k) => drawHand(px, w, h, HAND_COLORS[k % 2]));

  const c = classify(hands, gestos);
  if (teach) teach.samples.push(c.norms);
  showNow(c.gesto, c.conf, hands.length);

  const id = c.gesto ? c.gesto.id : null;
  if (id !== cand) { cand = id; candSince = now; }
  else if (id && id !== committed && now - candSince >= HOLD_MS) { committed = id; addWord(c.gesto); }
}

// Brazos de la persona del video: hombros, codos y muñecas (puntos 11 a 16 de la pose)
// Orden de los puntos: 0-1 hombros, 2-3 codos, 4-5 muñecas, 6 nariz, 7-8 caderas
const ARM_LINKS = [[0, 1], [0, 2], [2, 4], [1, 3], [3, 5], [0, 7], [1, 8], [7, 8]];
function drawArms(arms, w, h) {
  const u = Math.max(w, h) / 320;
  const ok = (a) => a[2] >= 0.25;
  octx.lineCap = 'round';
  octx.strokeStyle = 'rgba(255, 255, 255, .9)';
  octx.lineWidth = 5.5 * u;
  octx.beginPath();
  for (const [a, b] of ARM_LINKS) {
    if (!ok(arms[a]) || !ok(arms[b])) continue;
    octx.moveTo(arms[a][0] * w, arms[a][1] * h);
    octx.lineTo(arms[b][0] * w, arms[b][1] * h);
  }
  octx.stroke();
  octx.strokeStyle = '#1B6B62';
  octx.lineWidth = 3 * u;
  octx.beginPath();
  for (const [a, b] of ARM_LINKS) {
    if (!ok(arms[a]) || !ok(arms[b])) continue;
    octx.moveTo(arms[a][0] * w, arms[a][1] * h);
    octx.lineTo(arms[b][0] * w, arms[b][1] * h);
  }
  octx.stroke();
  octx.fillStyle = '#F2A93B';
  for (let i = 0; i < arms.length; i++) {
    const a = arms[i];
    if (!ok(a)) continue;
    octx.beginPath();
    octx.arc(a[0] * w, a[1] * h, (i === 6 ? 8 : 4) * u, 0, Math.PI * 2); // la nariz marca la cabeza
    octx.fill();
  }
}

function drawHand(px, w, h, color) {
  const u = Math.max(w, h) / 320;
  octx.strokeStyle = color;
  octx.lineWidth = 2.4 * u;
  octx.lineCap = 'round';
  octx.beginPath();
  for (const [a, b] of LINKS) { octx.moveTo(px[a].x, px[a].y); octx.lineTo(px[b].x, px[b].y); }
  octx.stroke();
  octx.fillStyle = '#FFFFFF';
  octx.lineWidth = 1.4 * u;
  for (const p of px) { octx.beginPath(); octx.arc(p.x, p.y, 3.4 * u, 0, Math.PI * 2); octx.fill(); octx.stroke(); }
}

function updateStats(ms) {
  stat.n += 1;
  stat.ms += ms;
  const now = performance.now();
  if (now - stat.since >= 1000) {
    const fps = Math.round((stat.n * 1000) / (now - stat.since));
    const avg = Math.round(stat.ms / stat.n);
    $('fps').textContent = `${fps} análisis/s · ${delegate === 'GPU' ? 'GPU' : 'CPU'} · ${avg} ms`;
    slowWindows = avg > 90 ? slowWindows + 1 : 0;
    if (slowWindows === 3 && $('quality').value === 'normal' && running && mode === 'camera') {
      setStatus('El análisis va lento en este equipo. Pruebe con Calidad: Ligero.');
    }
    stat = { n: 0, ms: 0, since: now };
  }
}

let shownKey = undefined;
let shownConf = -1;
function showNow(gesto, conf, count = 0) {
  const key = (gesto ? gesto.id : '-') + count;
  if (key !== shownKey) {
    shownKey = key;
    const text = gesto ? gesto.frase : (count ? 'Gesto no guardado' : '—');
    $('word').textContent = text;
    $('word').classList.toggle('long', text.length > 28);
    $('handsSeen').textContent = count === 2 ? 'Veo dos manos' : count === 1 ? 'Veo una mano' : 'Seña que veo ahora';
    $('nowIcon').innerHTML = gesto ? handIcon(patronesDe(gesto, gestos), gesto.nombre) : '';
    document.querySelectorAll('ul.db li').forEach((li) => li.classList.toggle('hit', !!gesto && li.dataset.id === gesto.id));
  }
  const pct = Math.round(conf * 20) * 5; // se actualiza en pasos de 5 % para no recargar la pantalla
  if (pct !== shownConf) { shownConf = pct; $('meter').style.width = pct + '%'; }
}

/* ---------------- Voz natural ---------------- */
let voiceOn = true;
let voices = [];
function scoreVoice(v) {
  let s = 0;
  if (/natural|neural|online|enhanced|premium/i.test(v.name)) s += 6;
  if (/google/i.test(v.name)) s += 4;
  if (/salome|gonzalo|dalia|jorge|paulina|monica|mónica|sabina|elena|helena|laura/i.test(v.name)) s += 2;
  if (/es[-_]CO/i.test(v.lang)) s += 3;
  else if (/es[-_](MX|US|419|AR|CL|PE)/i.test(v.lang)) s += 2;
  else if (/es[-_]ES/i.test(v.lang)) s += 1;
  if (v.localService === false) s += 1;
  return s;
}
function loadVoices() {
  if (!('speechSynthesis' in window)) { $('voiceRow').hidden = true; return; }
  voices = speechSynthesis.getVoices().filter((v) => /^es/i.test(v.lang)).sort((a, b) => scoreVoice(b) - scoreVoice(a));
  const sel = $('voiceSel');
  sel.textContent = '';
  voices.forEach((v, i) => {
    const o = document.createElement('option');
    o.value = v.name;
    o.textContent = `${v.name} (${v.lang})`;
    if (local.voz ? v.name === local.voz : i === 0) o.selected = true;
    sel.appendChild(o);
  });
  $('voiceRow').hidden = voices.length === 0;
}
const currentVoice = () => voices.find((v) => v.name === $('voiceSel').value) || voices[0] || null;
function say(text) {
  if (!voiceOn || mode === 'video' || !('speechSynthesis' in window)) return; // con un video se oye su audio original
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = currentVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'es-CO'; }
    u.rate = 0.95;
    u.pitch = 1;
    speechSynthesis.speak(u);
  } catch (e) {}
}
if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}
$('voiceSel').addEventListener('change', () => { local.voz = $('voiceSel').value; guardarLocal(); say('Hola, así suena esta voz.'); });
$('voiceTest').addEventListener('click', () => say('Hola, buenos días. Quisiera pedir una cita médica, por favor.'));

/* ---------------- Texto traducido ---------------- */
function addWord(gesto) {
  words.push(gesto.frase);
  renderCaption();
  say(gesto.frase);
  if (online) api.registrarTraduccion(gesto.frase, gesto.id).catch(() => {}); // historial en el servidor
}
function renderCaption() {
  const cap = $('caption');
  cap.textContent = '';
  if (!words.length) {
    const ph = document.createElement('p');
    ph.className = 'ph';
    ph.textContent = 'Aquí aparece el texto a medida que la persona hace los gestos. Cada gesto se escribe cuando se sostiene medio segundo.';
    cap.appendChild(ph);
    return;
  }
  words.slice(-30).forEach((w, i, arr) => {
    const line = document.createElement('p');
    line.textContent = w;
    if (i === arr.length - 1) line.className = 'last';
    cap.appendChild(line);
  });
  cap.scrollTop = cap.scrollHeight;
}

/* ---------------- Botones ---------------- */
$('startBtn').addEventListener('click', () => {
  try { speechSynthesis.speak(new SpeechSynthesisUtterance(' ')); } catch (e) {} // habilita la voz en iPhone
  startCamera();
});
$('flipBtn').addEventListener('click', flipCamera);
$('stopBtn').addEventListener('click', () => {
  if (mode === 'video') { $('vidPlay').click(); return; }
  if (running) stopCamera();
  else startCamera(currentDeviceId || undefined);
});
$('voiceBtn').addEventListener('click', () => {
  voiceOn = !voiceOn;
  $('voiceBtn').textContent = 'Voz: ' + (voiceOn ? 'sí' : 'no');
  $('voiceBtn').setAttribute('aria-pressed', String(voiceOn));
  if (!voiceOn) try { speechSynthesis.cancel(); } catch (e) {}
});
$('clearBtn').addEventListener('click', () => { words = []; committed = null; renderCaption(); });
$('copyBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(words.join('\n')); setStatus('Texto copiado.'); }
  catch (e) { setStatus('No se pudo copiar; mantenga presionado el texto para copiarlo.'); }
});
$('quality').addEventListener('change', () => setStatus('Calidad: ' + $('quality').selectedOptions[0].text + '.'));

/* ---------------- Enseñar una seña (una o dos manos) ---------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
$('teachForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const frase = $('teachName').value.trim();
  if (!frase) { $('teachName').focus(); return; }
  if (!running) { setStatus('Primero active la cámara.'); return; }
  $('teachBtn').disabled = true;
  const count = $('count');
  count.hidden = false;
  for (const n of ['3', '2', '1']) { count.textContent = n; await sleep(700); }
  count.textContent = '●';
  teach = { samples: [] };
  await sleep(1000);
  const samples = teach.samples;
  teach = null;
  count.hidden = true;
  $('teachBtn').disabled = false;
  if (samples.length < 3) { setStatus('No se vio bien la mano. Acérquela, con buena luz, e intente de nuevo.'); return; }

  // Si en la mayoría de cuadros se vieron dos manos, se guarda como seña de dos manos
  const two = samples.filter((s) => s.length === 2);
  const one = samples.filter((s) => s.length >= 1);
  const datos = { nombre: frase.slice(0, 80), frase };
  if (two.length >= 3 && two.length >= one.length / 2) {
    datos.puntos = averageSamples(two.map((s) => s[0]));
    datos.puntos2 = averageSamples(two.map((s) => s[1]));
    datos.patron2 = fingerInfo(datos.puntos2.map(([x, y]) => ({ x, y }))).pat;
  } else {
    datos.puntos = averageSamples(one.map((s) => s[0]));
  }
  datos.patron = fingerInfo(datos.puntos.map(([x, y]) => ({ x, y }))).pat;

  const ok = await guardarCambio(
    async () => { gestos.push(await api.crearSena(datos)); },
    () => { gestos.push({ id: 'local-' + Date.now(), tipo: 'propia', ...datos }); }
  );
  if (!ok) return;
  renderDb();
  $('teachName').value = '';
  setStatus('Seña guardada' + (datos.puntos2 ? ' (dos manos)' : '') + (online ? ' en el servidor' : ' en este navegador') + '. Hágala de nuevo para ver cómo la traduce.');
});

/* ---------------- Guía de gestos ---------------- */
function renderDb() {
  const ul = $('db');
  ul.textContent = '';
  const strip = $('guideStrip');
  strip.textContent = '';
  for (const g of gestos) {
    const li = document.createElement('li');
    li.dataset.id = g.id;
    const pats = patronesDe(g, gestos);
    const icon = document.createElement('div');
    icon.className = 'icon' + (pats.length === 2 ? ' two' : '');
    icon.innerHTML = handIcon(pats, g.nombre);
    const info = document.createElement('div');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = g.frase;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = g.tipo === 'propia'
      ? 'Enseñada' + (g.puntos2 ? ' · dos manos' : '')
      : 'Gesto: ' + g.nombre.charAt(0).toLowerCase() + g.nombre.slice(1);
    info.append(name, tag);
    const tools = document.createElement('div');
    tools.className = 'tools';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.dataset.act = 'edit';
    edit.textContent = 'Editar';
    tools.appendChild(edit);
    if (g.tipo === 'propia') {
      const del = document.createElement('button');
      del.type = 'button';
      del.dataset.act = 'del';
      del.textContent = 'Borrar';
      tools.appendChild(del);
    }
    li.append(icon, info, tools);
    ul.appendChild(li);

    // Tira pequeña de iconos arriba de la página
    const mini = document.createElement('li');
    const miniIcon = document.createElement('div');
    miniIcon.className = icon.className;
    miniIcon.innerHTML = handIcon(pats, g.nombre);
    const miniText = document.createElement('span');
    miniText.textContent = g.frase;
    mini.title = g.frase;
    mini.append(miniIcon, miniText);
    strip.appendChild(mini);
  }
  shownKey = undefined;
}
$('db').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  const li = b.closest('li');
  const id = li.dataset.id;
  const g = gestos.find((x) => x.id === id);
  if (!g) return;
  if (b.dataset.act === 'del') {
    const ok = await guardarCambio(
      async () => { await api.borrarSena(id); gestos = gestos.filter((x) => x.id !== id); },
      () => { gestos = gestos.filter((x) => x.id !== id); }
    );
    if (ok) renderDb();
    return;
  }
  if (b.dataset.act === 'edit' && !li.querySelector('.edit')) {
    const f = document.createElement('form');
    f.className = 'edit';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 200;
    input.value = g.frase;
    input.setAttribute('aria-label', 'Frase que dice este gesto');
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = 'Guardar';
    f.append(input, ok);
    f.addEventListener('submit', async (se) => {
      se.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      const guardado = await guardarCambio(
        async () => { const nuevo = await api.cambiarFrase(id, v); g.frase = nuevo.frase; },
        () => { g.frase = v; }
      );
      if (guardado) renderDb();
    });
    li.appendChild(f);
    input.focus();
  }
});

/* ---------------- Panel del servidor ---------------- */
$('serverForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  api.configurar(api.direccion(), $('apiKey').value);
  $('apiKey').value = '';
  setStatus('Clave guardada.');
  conectar();
});
$('resetBtn').addEventListener('click', async () => {
  if (!online) { setStatus('Para restablecer las frases se necesita conexión.'); return; }
  try { gestos = await api.restablecer(); local.gestos = gestos; guardarLocal(); renderDb(); setStatus('Frases originales restablecidas.'); }
  catch (e) { setStatus(e.status === 401 ? 'Clave incorrecta: escríbala en el panel “Administrador”.' : e.message); }
});

/* ---------------- Inicio ---------------- */
// Con VIDEO_SRC la página muestra ese video fijo y no abre la cámara
if (VIDEO_SRC) {
  document.body.classList.add('solo-video');
  playVideo(VIDEO_SRC, true);
}
renderDb();
renderCaption();
startDetector();
conectar();
if (!window.isSecureContext) {
  setStatus('Aviso: la cámara solo funciona si la página se abre con https o desde localhost.');
}
