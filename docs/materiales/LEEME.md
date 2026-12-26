# Tabla de materiales de Aries

- `src/data/materiales.json`: 334 materiales, cada uno con su fuente (`s`) y nivel de confianza. Se genera con `crear.py`.
- `src/data/usos.js`: guía de qué se usa para fabricar cada cosa. Redactada por Claude con práctica común de ingeniería.
- `novedades.json`: lo llena la búsqueda semanal. La app lo lee de la rama `main`. Cambiarlo no genera una versión nueva.

Fuentes: Open Materials Database (CC0), FreeCAD (LGPL y CC-BY, Juergen Riegel y colaboradores), USDA Wood Handbook (dominio público), CoorsTek, Universidad de Bohemia Occidental, MIT 3.11 (D. Roylance), Engineering ToolBox, Walker Rubber y SpoolmanDB (MIT).

En el PC se suma la biblioteca de SolidWorks instalada (`electron/swmat.cjs`). Se lee de ahí cada vez y **no se copia al repositorio ni a otros dispositivos**, porque tiene derechos de autor.

## Formato de `novedades.json`

```json
{"actualizado":"AAAA-MM-DD","novedades":[
  {"id":"slug-unico","nombre":"…","fecha":"AAAA-MM-DD","estado":"comprable|laboratorio","categoria":"metal|plástico|impresión 3D|compuesto|cerámica|caucho|madera|otro",
   "resumen":"qué es y qué lo hace distinto, máximo 300 letras","para_que":"para qué le serviría a un estudiante de mecánica que imprime en 3D, máximo 200",
   "url":"https://…","fuente":"revista o fabricante","densidad":1.24,"resistencia":60,"temp_max":120,"modulo":3}]}
```

Los cuatro números son opcionales (g/cm³, MPa a tracción, °C, GPa) y solo van si la fuente los dice. Lo más nuevo primero, máximo 40.
