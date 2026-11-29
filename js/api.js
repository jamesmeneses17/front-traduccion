// Comunicación con el backend (API REST).
import { API_URL } from './config.js?v=8';

const KEY_URL = 'lsc-api-url';
const KEY_CLAVE = 'lsc-api-clave';
const leer = (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const escribir = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} };

// La dirección se puede cambiar desde la página (panel "Servidor") sin editar el código
let base = (leer(KEY_URL) || API_URL).replace(/\/+$/, '');
let clave = leer(KEY_CLAVE);

export class ErrorApi extends Error {
  constructor(mensaje, status) {
    super(mensaje);
    this.status = status;
  }
}

async function pedir(ruta, { method = 'GET', body, timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (clave) headers['X-API-Key'] = clave;
    const res = await fetch(base + ruta, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl.signal });
    if (res.status === 204) return null;
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) throw new ErrorApi(datos.error || `Error ${res.status}`, res.status);
    return datos;
  } catch (e) {
    if (e instanceof ErrorApi) throw e;
    throw new ErrorApi(e.name === 'AbortError' ? 'El servidor no respondió a tiempo.' : 'No hay conexión con el servidor.', 0);
  } finally {
    clearTimeout(t);
  }
}

export const api = {
  direccion: () => base,
  tieneClave: () => Boolean(clave),
  configurar(nuevaDireccion, nuevaClave) {
    base = (nuevaDireccion || API_URL).trim().replace(/\/+$/, '');
    clave = (nuevaClave || '').trim();
    escribir(KEY_URL, base === API_URL.replace(/\/+$/, '') ? '' : base);
    escribir(KEY_CLAVE, clave);
  },
  // El servidor gratuito puede tardar hasta un minuto en despertar: se espera más la primera vez
  salud: () => pedir('/api/salud', { timeout: 75000 }),
  gestos: async () => (await pedir('/api/gestos')).gestos,
  cambiarFrase: (id, frase) => pedir('/api/gestos/' + encodeURIComponent(id), { method: 'PATCH', body: { frase } }),
  crearSena: (datos) => pedir('/api/gestos', { method: 'POST', body: datos }),
  borrarSena: (id) => pedir('/api/gestos/' + encodeURIComponent(id), { method: 'DELETE' }),
  restablecer: async () => (await pedir('/api/gestos/restablecer', { method: 'POST' })).gestos,
  registrarTraduccion: (frase, gestoId) => pedir('/api/traducciones', { method: 'POST', body: { frase, gestoId } }),
};
