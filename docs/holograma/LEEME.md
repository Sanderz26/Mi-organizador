# Aries y la Pantalla Holográfica

Acuerdo entre las dos apps (versión 1). Las dos corren en el mismo PC con Windows.

- **Canal:** tubería con nombre `\\.\pipe\pantalla-holografica-aries`. El holograma es el servidor y Aries se conecta. No usa internet ni puertos.
- **Mensajes:** una línea de JSON por pedido y una por respuesta. Aries abre una conexión por orden.
- **Pedido:** `{"v":1,"id":7,"orden":"ocultar","pieza":"biela","nombre":"","valor":""}`
- **Respuesta:** `{"v":1,"id":7,"ok":true,"dice":"Oculté la biela."}`. `dice` es opcional: Aries lo lee en voz alta.
- **Si falla:** `{"ok":false,"codigo":"no-esta","dice":"No encontré esa pieza."}`. Si la orden no existe: `codigo: "desconocida"`.
- **Tiempo:** `estado` en menos de 0,7 s; las demás en menos de 8 s. Lo que tarde más (SolidWorks) responde `ok` al empezar.

| orden | qué hace |
|---|---|
| `estado` | responde `"estado":{"modelo":"A07 ENGINE","piezas":["Biela","Pistón"],"modelos":["A07 ENGINE","Panel"]}` (nombres sin repetir; `modelos` es lo que se puede abrir) |
| `desarmar` / `armar` | igual que los botones |
| `corte` / `quitar_corte` / `invertir_corte` | corte transversal. `corte` acepta `valor`: `lado`, `arriba` o `frente`; sin valor lo activa o pasa a la siguiente dirección |
| `girar` / `detener_giro` | giro automático |
| `acercar` / `alejar` / `centrar` | zoom por pasos; `centrar` vuelve a la vista inicial |
| `ocultar` / `mostrar` / `senalar` | la pieza cuyo nombre contenga `pieza` (sin tildes ni mayúsculas; acepta plural) |
| `mostrar_todo` | todas las piezas visibles |
| `estilo` | `valor`: `holograma`, `solido` o `lineas` |
| `siguiente` / `anterior` | cambia de modelo |
| `abrir` | modelo de Mis archivos cuyo nombre contenga `nombre` |
| `traer_solidworks` | igual que el botón "Traer lo abierto en SolidWorks" |

## Códigos cuando algo falla

Todos traen `dice`, y Aries lo lee en voz alta.

`iniciando`, `ocupado`, `sin-modelo`, `sin-piezas`, `no-esta`, `no-aplica`, `sin-corte`, `uno-solo`, `no-abre`, `falta-pieza`, `falta-nombre`, `valor`, `sin-solidworks`, `solidworks`, `desconocida`, `error`.

Los pone Aries cuando no hay respuesta: `cerrada`, `tarde`, `permiso`.

## Lado del holograma

`aries.cjs` es el servidor ya hecho: se copia en `app/aries.cjs` del holograma. Falta conectar cada orden con las funciones de su ventana.
Al abrir, anota la ruta del programa en `%APPDATA%\Pantalla Holografica\aries.json`, para que "Aries, abre el holograma" funcione.
