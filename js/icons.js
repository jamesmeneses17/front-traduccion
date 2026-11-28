// Dibujos sencillos de la mano para cada gesto, a partir del patrón de dedos
// (pulgar, índice, medio, anular, meñique; 1 = extendido).

const FILL = '#FBE3CF';
const STROKE = '#7A4E33';

function oneHand(pat, mirror) {
  const on = [...(pat || '00000')].map((b) => b === '1');
  const thumbOnly = on[0] && !on[1] && !on[2] && !on[3] && !on[4];
  // dedos índice, medio, anular y meñique: posición x y punta cuando está extendido
  const fingers = [
    { x: 17, top: 9 },
    { x: 25, top: 5 },
    { x: 33, top: 8 },
    { x: 41, top: 15 },
  ];
  let back = '';
  let front = '';
  // pulgar: hacia arriba (pulgar arriba), hacia un lado (extendido) o doblado sobre la palma
  if (thumbOnly) back += '<rect x="12" y="9" width="8" height="28" rx="4"/>';
  else if (on[0]) back += '<rect x="9" y="27" width="7.5" height="21" rx="3.75" transform="rotate(-28 12.75 48)"/>';
  else front += '<rect x="19" y="42" width="18" height="7" rx="3.5"/>';
  fingers.forEach((f, i) => {
    const up = on[i + 1];
    const y = up ? f.top : 25;
    const h = up ? 40 - f.top : 12;
    back += `<rect x="${f.x}" y="${y}" width="7" height="${h}" rx="3.5"/>`;
  });
  const palm = '<rect x="15" y="31" width="35" height="27" rx="9"/>';
  const t = mirror ? ' transform="translate(62 0) scale(-1 1)"' : '';
  return `<g${t} fill="${FILL}" stroke="${STROKE}" stroke-width="1.6" stroke-linejoin="round">${back}${palm}${front}</g>`;
}

// pats: uno o dos patrones. Devuelve el código SVG del dibujo.
export function handIcon(pats, label) {
  const list = Array.isArray(pats) ? pats : [pats];
  const w = list.length === 2 ? 128 : 62;
  const body = list.length === 2
    ? `<g>${oneHand(list[0], true)}</g><g transform="translate(66 0)">${oneHand(list[1], false)}</g>`
    : oneHand(list[0], false);
  return `<svg viewBox="0 0 ${w} 62" role="img" aria-label="${label.replace(/[&<>"']/g, '')}">${body}</svg>`;
}
