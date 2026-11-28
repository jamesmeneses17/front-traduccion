// Reconocimiento de gestos a partir de los 21 puntos de cada mano (una o dos manos).
// Los gestos vienen del backend con este formato:
//   tipo 'una'    -> patron (dedos extendidos: pulgar, índice, medio, anular, meñique)
//   tipo 'dos'    -> par: ids de dos gestos de una mano
//   tipo 'propia' -> puntos (y puntos2 si es de dos manos): seña enseñada con la cámara

const MATCH_DISTANCE = 0.22; // qué tan parecida debe ser una seña enseñada

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Qué dedos están extendidos y qué tan clara es la forma
export function fingerInfo(lm) {
  const palm = D(lm[0], lm[9]) || 1e-6;
  const ratio = (tip, pip) => D(lm[0], lm[tip]) / (D(lm[0], lm[pip]) || 1e-6);
  const r = [D(lm[4], lm[9]) / palm, ratio(8, 6), ratio(12, 10), ratio(16, 14), ratio(20, 18)];
  const thr = [0.85, 1.12, 1.12, 1.12, 1.12];
  const on = r.map((v, i) => v > thr[i]);
  const margin = Math.min(...r.map((v, i) => Math.abs(v - thr[i]) / (i ? 0.35 : 0.4)));
  return {
    on,
    pat: on.map((b) => (b ? '1' : '0')).join(''),
    clarity: Math.max(0, Math.min(1, margin)),
    palm,
  };
}

// Normaliza la mano: muñeca en el origen, tamaño de la palma = 1 y dedo medio hacia arriba.
export function normalize(lm) {
  const o = lm[0];
  const v = { x: lm[9].x - o.x, y: lm[9].y - o.y };
  const s = Math.hypot(v.x, v.y) || 1e-6;
  const phi = -Math.PI / 2 - Math.atan2(v.y, v.x);
  const c = Math.cos(phi);
  const sn = Math.sin(phi);
  return lm.map((p) => {
    const x = (p.x - o.x) / s;
    const y = (p.y - o.y) / s;
    return [+(x * c - y * sn).toFixed(4), +(x * sn + y * c).toFixed(4)];
  });
}

// Distancia promedio entre dos manos normalizadas (prueba también la mano espejo)
export function distance(a, b) {
  let d1 = 0;
  let d2 = 0;
  for (let i = 0; i < 21; i++) {
    d1 += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
    d2 += Math.hypot(-a[i][0] - b[i][0], a[i][1] - b[i][1]);
  }
  return Math.min(d1, d2) / 21;
}

const confFromDistance = (d) => Math.max(0.5, Math.min(0.99, 1 - d / 0.45));

// Una mano: primero las señas enseñadas, luego las reglas de los gestos de prueba
function classifyHand(lmPx, propias, unaMano) {
  const f = fingerInfo(lmPx);
  const n = normalize(lmPx);
  let best = null;
  for (const g of propias) {
    const d = distance(n, g.puntos);
    if (!best || d < best.d) best = { d, gesto: g };
  }
  if (best && best.d < MATCH_DISTANCE) return { gesto: best.gesto, conf: confFromDistance(best.d), norm: n, base: null };

  let pat = f.pat;
  // "Pulgar arriba" solo si la punta del pulgar está por encima de su base
  if (pat === '10000' && !(lmPx[4].y < lmPx[2].y - 0.35 * f.palm)) pat = 'x';
  const base = unaMano.find((g) => g.patron === pat) || null;
  return { gesto: base, conf: base ? 0.6 + 0.38 * f.clarity : 0, norm: n, base };
}

// hands = [{px}] ordenadas de izquierda a derecha. gestos = lista que entrega el backend.
export function classify(hands, gestos) {
  const unaMano = gestos.filter((g) => g.tipo === 'una');
  const dosManos = gestos.filter((g) => g.tipo === 'dos');
  const propias = gestos.filter((g) => g.tipo === 'propia' && Array.isArray(g.puntos));
  const propiasUna = propias.filter((g) => !g.puntos2);
  const propiasDos = propias.filter((g) => g.puntos2);

  const results = hands.map((h) => classifyHand(h.px, propiasUna, unaMano));

  if (results.length === 2) {
    const [a, b] = results;
    let best = null;
    for (const g of propiasDos) {
      const d = Math.min(
        (distance(a.norm, g.puntos) + distance(b.norm, g.puntos2)) / 2,
        (distance(a.norm, g.puntos2) + distance(b.norm, g.puntos)) / 2
      );
      if (!best || d < best.d) best = { d, gesto: g };
    }
    if (best && best.d < MATCH_DISTANCE) return { gesto: best.gesto, conf: confFromDistance(best.d), norms: [a.norm, b.norm] };
    if (a.base && b.base) {
      const dos = dosManos.find((g) => g.par &&
        ((g.par[0] === a.base.id && g.par[1] === b.base.id) || (g.par[0] === b.base.id && g.par[1] === a.base.id)));
      if (dos) return { gesto: dos, conf: Math.min(a.conf, b.conf), norms: [a.norm, b.norm] };
    }
  }

  // Una mano, o dos sin combinación conocida: la más segura
  const top = results.filter((r) => r.gesto).sort((x, y) => y.conf - x.conf)[0];
  return { gesto: top ? top.gesto : null, conf: top ? top.conf : 0, norms: results.map((r) => r.norm) };
}

// Patrones de dedos de un gesto, para su dibujo (uno o dos)
export function patronesDe(g, gestos) {
  if (g.tipo === 'dos') {
    const p = (id) => (gestos.find((x) => x.id === id) || {}).patron || '00000';
    return [p(g.par[0]), p(g.par[1])];
  }
  return g.patron2 ? [g.patron || '00000', g.patron2] : [g.patron || '00000'];
}

// Promedia varias muestras normalizadas (para enseñar una seña de forma estable)
export function averageSamples(samples) {
  return samples[0].map((_, i) =>
    [0, 1].map((k) => +(samples.reduce((s, q) => s + q[i][k], 0) / samples.length).toFixed(4))
  );
}
