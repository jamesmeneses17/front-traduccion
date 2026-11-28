# Frontend — página del traductor LSC

Página estática (HTML, CSS y JavaScript con módulos, sin compilar). Se puede publicar en Netlify,
Vercel, GitHub Pages o cualquier hosting de archivos.

Antes de publicar, ponga la dirección del backend en `js/config.js`:

```js
export const API_URL = 'https://traductor-lsc-api.onrender.com';
```

También se puede cambiar después desde la página, en el panel **Servidor**.

| Archivo | Qué hace |
|---|---|
| `index.html` | Estructura de la página |
| `css/styles.css` | Estilos (tema claro) |
| `js/config.js` | Dirección del backend, versión de MediaPipe, calidad y tiempos |
| `js/app.js` | Cámara, traducción en vivo, voz, enseñar señas, guía de gestos y conexión con el servidor |
| `js/api.js` | Llamadas a la API del backend |
| `js/detector.worker.js` | Detector de manos (MediaPipe) en un hilo aparte |
| `js/classifier.js` | Reconocimiento de gestos de una y dos manos |
| `js/icons.js` | Dibujo de la mano de cada gesto |
| `js/gestos-base.js` | Copia de los gestos para cuando no hay conexión con el servidor |

Para probar en su computador: `python -m http.server 8000` dentro de esta carpeta y abra
<http://localhost:8000>.
