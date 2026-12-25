# Aries y la Pantalla Holográfica

Acuerdo entre las dos apps (versión 1, ampliada con la Pantalla Holográfica 1.4). Las dos corren en el mismo PC con Windows.

- **Canal:** tubería con nombre `\\.\pipe\pantalla-holografica-aries`. El holograma es el servidor y Aries se conecta. No usa internet ni puertos.
- **Mensajes:** una línea de JSON por pedido y una por respuesta. Aries abre una conexión por orden.
- **Pedido:** `{"v":1,"id":7,"orden":"ocultar","pieza":"biela","nombre":"","valor":""}`
- **Respuesta:** `{"v":1,"id":7,"ok":true,"dice":"Oculté la biela."}`. `dice` es opcional: Aries lo lee en voz alta.
- **Si falla:** `{"ok":false,"codigo":"no-esta","dice":"No encontré esa pieza."}`. Si la orden no existe: `codigo: "desconocida"`.
- **Tiempo:** `estado` en menos de 0,7 s; las demás en menos de 8 s. Lo que tarde más (SolidWorks) responde `ok` al empezar.

| orden | qué hace |
|---|---|
| `estado` | responde `"estado":{"modelo":"A07 ENGINE","piezas":["Biela","Pistón"],"modelos":["A07 ENGINE","Panel"]}` (nombres sin repetir; `modelos` es lo que se puede abrir). Si hay algo resaltado trae también `"resaltada":"Biela"` |
| `desarmar` / `armar` | igual que los botones |
| `corte` / `quitar_corte` / `invertir_corte` | corte transversal. `corte` acepta `valor`: `lado`, `arriba` o `frente`; sin valor lo activa o pasa a la siguiente dirección |
| `girar` / `detener_giro` | giro automático |
| `acercar` / `alejar` / `centrar` | zoom por pasos; `centrar` vuelve a la vista inicial |
| `ocultar` / `mostrar` | la pieza cuyo nombre contenga `pieza` (sin tildes ni mayúsculas; acepta plural) |
| `senalar` | acerca la pieza, la pinta de naranja y deja las demás casi transparentes. **Se queda así** hasta otra `senalar`, `quitar_resaltado`, `centrar` o cambiar de modelo. Si hay varias iguales, resalta todas y `dice` cuántas son |
| `quitar_resaltado` | devuelve los colores y la vista de antes |
| `datos` | con `pieza`: sus datos. Con `pieza` vacía: todo el modelo. Responde en `datos` (ver abajo) |
| `material` | asigna `valor` a `pieza` y lo guarda para ese modelo. Ejemplos de `valor`: `acero 1045`, `PLA`, `aleación rara 6,2 g/cm3`. Con `ninguno` borra lo asignado. Responde también `datos` |
| `mostrar_todo` | todas las piezas visibles |
| `estilo` | `valor`: `holograma`, `solido` o `lineas` |
| `siguiente` / `anterior` | cambia de modelo |
| `abrir` | modelo de Mis archivos cuyo nombre contenga `nombre` |
| `traer_solidworks` | igual que el botón "Traer lo abierto en SolidWorks" |

## Respuesta `datos`

Una pieza (los números son **de una sola unidad**):

```json
{"nombre":"Biela","cantidad":1,
 "medidas":{"ancho":61.975,"fondo":22,"alto":191},
 "volumen":157.59,"area":283.17,
 "material":"Acero 1045","densidad":7.85,"masa":1237.1,"masa_total":1237.1,
 "confiable":true,
 "origen":{"medidas":"calculado","volumen":"calculado","area":"calculado","material":"asignado","densidad":"asignado","masa":"calculado"},
 "nota":"Densidad típica de ese material."}
```

- Unidades: medidas en mm, volumen en cm³, área en cm², densidad en g/cm³, masa en g. `masa_total` = masa × cantidad.
- `origen` de cada dato: `solidworks`, `calculado`, `asignado`, `mixto` (en totales) o vacío si no hay dato.
- Si falta el material: `material` es `""`, y `densidad` y `masa` son `null`. No se inventan.
- `confiable: false`: la malla está abierta y el volumen y la masa no son de fiar. `nota` explica cualquier aviso.
- Todo el modelo, o un nombre que coincide con piezas distintas: trae los totales, `piezas` (una ficha como la de arriba por cada nombre, de la más pesada a la más liviana, máximo 300), `masa_conocida` y `sin_material` (cuántas piezas no tienen material). Si a alguna le falta, `masa` es `null`.
- `dice` ya resume lo principal con su origen.

## Códigos cuando algo falla

Todos traen `dice`, y Aries lo lee en voz alta.

`iniciando`, `ocupado`, `sin-modelo`, `sin-piezas`, `no-esta`, `no-aplica`, `sin-corte`, `uno-solo`, `no-abre`, `falta-pieza`, `falta-nombre`, `falta-material`, `falta-densidad` (no conoce ese material: hay que decir la densidad), `calculando` (todavía mide un modelo grande: repetir en unos segundos), `valor`, `sin-solidworks`, `solidworks`, `desconocida`, `error`.

Los pone Aries cuando no hay respuesta: `cerrada`, `tarde`, `permiso`.

## Lado del holograma

`aries.cjs` es el servidor ya hecho: se copia en `app/aries.cjs` del holograma. Falta conectar cada orden con las funciones de su ventana.
Al abrir, anota la ruta del programa en `%APPDATA%\Pantalla Holografica\aries.json`, para que "Aries, abre el holograma" funcione.
