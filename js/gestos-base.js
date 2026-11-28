// Copia de los gestos de prueba. Se usa solo si el backend no responde,
// para que la página funcione igual sin conexión. La lista oficial está en la
// base de datos del backend (backend/src/seed.js).
export const GESTOS_BASE = [
  { id: 'abierta', tipo: 'una', nombre: 'Mano abierta', patron: '11111', frase: 'Hola, buenos días.' },
  { id: 'l', tipo: 'una', nombre: 'Forma de L', patron: '11000', frase: 'Quisiera pedir una cita médica, por favor.' },
  { id: 'y', tipo: 'una', nombre: 'Forma de Y', patron: '10001', frase: 'Soy una persona sorda. ¿Me puede escribir, por favor?' },
  { id: 'pulgar', tipo: 'una', nombre: 'Pulgar arriba', patron: '10000', frase: 'Sí, de acuerdo. Muchas gracias.' },
  { id: 'puno', tipo: 'una', nombre: 'Puño', patron: '00000', frase: 'Tengo dolor y necesito que me atiendan.' },
  { id: 'indice', tipo: 'una', nombre: 'Índice arriba', patron: '01000', frase: '¿Me puede indicar dónde queda urgencias?' },
  { id: 'v', tipo: 'una', nombre: 'Dos dedos (V)', patron: '01100', frase: 'Vengo a reclamar mis medicamentos.' },
  { id: 'tres', tipo: 'una', nombre: 'Tres dedos', patron: '01110', frase: 'Traigo la orden del médico para la autorización.' },
  { id: 'cuatro', tipo: 'una', nombre: 'Cuatro dedos', patron: '01111', frase: '¿Cuánto tiempo tengo que esperar?' },
  { id: 'dos-abiertas', tipo: 'dos', nombre: 'Las dos manos abiertas', par: ['abierta', 'abierta'], frase: 'Necesito un intérprete de lengua de señas, por favor.' },
  { id: 'dos-punos', tipo: 'dos', nombre: 'Los dos puños', par: ['puno', 'puno'], frase: 'Es una urgencia, por favor ayúdeme.' },
  { id: 'dos-pulgares', tipo: 'dos', nombre: 'Los dos pulgares arriba', par: ['pulgar', 'pulgar'], frase: 'Muchas gracias por su atención, que tenga un buen día.' },
  { id: 'abierta-indice', tipo: 'dos', nombre: 'Mano abierta e índice arriba', par: ['abierta', 'indice'], frase: '¿Dónde puedo pagar la cuota moderadora?' },
];
