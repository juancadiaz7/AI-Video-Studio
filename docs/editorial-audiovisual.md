# Iteración audiovisual local

Rama `feat/editorial-intelligence`. La copia previa del código y el inventario de integridad se guardaron en `.studio/backups/editorial-2026-12-15T20-45-57-628Z/`. No se modifica `main`, `.env`, la hoja de ruta ni las dependencias del motor.

## Comprobar el resultado

```powershell
node studio/cli.js editorial demo
node studio/cli.js editorial diagnose la-vida-recordada-v2
node studio/cli.js editorial review output/<demo>/demo.mp4
node studio/cli.js editorial backends
node studio/cli.js editorial export-motion-canvas output/<demo>/scene.json
```

Cada ejecución crea un directorio nuevo. `demo` tiene presupuesto de APIs fijo de **0 €** y reutiliza una grabación continua existente del proyecto `gravedad-cinco-segundos` (escena `giro`): 14,24 s, con sus tiempos por palabra. No hay TTS nuevo ni generación de imágenes. Los dibujos son SVG programáticos y un personaje vectorial articulado. El MP4 tiene 428 fotogramas, 540×960, 30 fps y 14,27 s; los pocos milisegundos finales completan el último fotograma. Incluye HTML de reproducción, fotogramas, revisión de transiciones, mediciones de audio y manifiesto con hash de la grabación. La calidad artística queda pendiente de valoración humana.

Demostración realizada: `output/editorial-demo-local-1797368905051/demo.mp4`. Comparación PNG original / MP4 anterior / render corregido: `output/editorial-demo-local-1797368417510/source-comparison/png-original-render-fixed.png`.

## Cambios funcionales

- **Resplandor:** `director.js` generaba siete luces sin `from/to`, activas durante toda la producción de v2, incluidas las de escenas futuras. Su mezcla aditiva quemaba el centro. Ahora cada luz queda dentro de su plano, es blanca y de baja intensidad; `minimal-cartoon-v1` excluye luz, partículas y viñeta. Se revisaron las escenas 6, 13 y 23 contra sus PNG y el MP4 existentes.
- **Voz:** v2 utilizó 24 clips, 7,2 s de relleno explícito por escena y 14 instrucciones de pausa en `delivery`; había separaciones entre palabras al cruzar escenas de aproximadamente 0,41–1,08 s. El modo `narration.tts.mode: "continuous"` solicita todo el texto una sola vez, sin etiquetas/ellipsis por plano. El alineamiento real determina los cortes visuales; el audio se decodifica una sola vez, sin concatenación ni velocidad por escena. Se conserva el modo anterior y sus claves de caché. Los guiones dirigidos nuevos seleccionan el modo continuo. No se regeneró la voz de v2: esa prosodia ya grabada no puede repararse mediante instrucciones futuras.
- **GiveMotion:** port MIT del agrupador equilibrado de subtítulos; respeta puntuación, pausas, palabras completas y evita huérfanas. La modalidad `captions.mode: "dynamic"` produce ASS/SRT; los grupos pueden atravesar cortes visuales. La capa Canvas `captions` añade píldora activa y entrada breve. Composición con zonas seguras y detección de oclusión; revisión local con vistas generales, planos de lectura y fotogramas de transición.
- **Schu:** port MIT de poses, expresiones y cinemática de dos segmentos. Nueva capa `character` con `cues: [{at, pose, expression, transition?}]`, parpadeo, respiración y apertura de boca por palabras medidas. Poses y caras son independientes. No es sincronía fonética. Las capas existentes siguen funcionando.
- **Arte y crítico:** guías y prompts versionados exigen contornos definidos, colores planos, gestos y fondos simples. Doce criterios incluyen entretenimiento, curiosidad, ritmo, claridad y desenlace; entretenimiento, originalidad, curiosidad y calidad del desenlace requieren 4/5. La coherencia sola no aprueba un texto. La referencia negativa permanente de v2 registra la decisión del usuario y hashes del original; copiarla con otro id sigue bloqueado.
- **Motion Canvas:** registro opcional y exportador de proyecto vectorial con SVG, datos, actuación, resolución, tiempos y audio existente. Paquete independiente con versiones fijadas; no se instala automáticamente ni sustituye `layers`. Preparado para editor y previsualización, **no instalado ni renderizado**. Primera exportación: fills, imágenes/SVG, personajes y subtítulos; cámaras y efectos complejos se rechazan. La vista vectorial no promete paridad píxel a píxel.

## Fuentes y pruebas

Autores, licencias MIT completas, avisos y hashes de commits en [studio/integrations/vendor/NOTICE.md](../studio/integrations/vendor/NOTICE.md) y su `provenance.json`. Se archivan originales revisados; el runtime ejecuta adaptaciones locales. No se incorporan motores Python, servicios ni modelos de terceros. La consulta de documentación pública y repositorios no utiliza APIs de pago. Referencia oficial de ElevenLabs: [with-timestamps](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps); sus campos de continuidad ayudan entre peticiones, pero no convierten clips independientes en una misma toma. Los enlaces TikTok no fueron accesibles para inspección directa; no se atribuyen detalles visuales no observados a esas referencias.

`tests/editorial.audiovisual.test.js` cubre luces fuera de plano, perfiles sin overlays, independencia de cortes/voz, alineamiento, rechazo de múltiples voces, subtítulos seguros, composición, gestos, cinemática, rechazo humano y exportación aislada. Las demás suites conservan las regresiones de Tierra. La demostración se renderiza y revisa localmente, sin facturar modelos. No se borran proyectos, cachés ni costes anteriores, no se publican recursos y no se hacen commits ni merge.
