# La Tierra: cinco segundos

## Versión actual: narración del usuario

Entrega: `output/demo-grafica-narracion/tierra-demo-narracion.mp4`. Usa directamente `public/audio/narracion.mp3`, sin cambios de velocidad ni cortes de pausas. El audio decodificado dura **65,724 segundos**; el vídeo dura **67 segundos**, con **1,276 segundos** de margen después del MP3. La música baja automáticamente durante la voz.

Se transcribió la grabación completa y cada uno de sus 20 intervalos de voz con Whisper-base local. Se corrigieron errores de reconocimiento contrastando ambas transcripciones y el guion. Los subtítulos se regeneraron por frases: las pausas de al menos 0,30 s por debajo de −32 dB delimitan los intervalos acústicos, con pequeños márgenes de lectura. **No hay alineación de palabras ni karaoke con tiempos supuestos.** El énfasis rojo dentro de una frase es estático.

Las seis escenas se cortan en las pausas entre párrafos, aproximadamente en 00:09,16; 00:17,99; 00:29,00; 00:40,84 y 00:52,25. La última escena se mantiene hasta 01:07,00. Las animaciones se adaptan a esas duraciones.

En la carpeta de entrega:

- `subtitulos.srt` y `subtitulos.ass`: nuevos subtítulos.
- `sincronizacion.json`: intervalos acústicos, texto original reconocido, correcciones, seis escenas y hash del MP3.
- `transcripcion.txt`: texto revisado.
- `comprobacion-audio.json`: nivel del audio exportado, comprobación de la presencia de la voz en las seis escenas y la última frase mediante correlación de las formas de onda, y comprobación del margen final.
- `verificacion.json`: formato y duración del MP4.

Para repetir el montaje con esta misma grabación: `npm run render:graphics`. Si cambia el MP3, ejecutar en orden `npm run inspect:audio`, `npm run transcribe:audio`, `npm run transcribe:phrases` y `npm run sync:audio`, revisar las correcciones de transcripción y volver a renderizar. El transcriptor descarga un modelo la primera vez y procesa el audio localmente; su caché está en `tmp/models`. La comprobación de audio detecta si el MP3 ha cambiado después de sincronizarlo.

## Demo con animación gráfica

Nueva dirección visual independiente de la versión cinematográfica. La entrega está en `output/demo-grafica/tierra-demo-grafica.mp4`; `composiciones.png` permite revisar las seis escenas de un vistazo. Se conservan el montaje original, el guion, las imágenes y el audio existentes.

La demo usa papel beige con textura estacionaria, títulos negros, énfasis rojo, tarjetas blancas con sombras, una Tierra ilustrada en proyección esférica, flechas de rotación y desplazamiento, velocímetro y cuenta atrás. Las transiciones tienen aceleración y frenado suaves. La detención del suelo se representa por separado del aire y el agua; el contador no implica que las consecuencias terminen al llegar a cero. No hay presentador.

`npm run preview:graphics` genera las seis composiciones estáticas de la versión actual. `npm run render:graphics:legacy` reproduce la demo previa de 60 segundos, con la narración sintética inicial, a 1920 × 1080 y 24 fps. La implementación está en `graphics.cjs`; se conservan el montaje de imágenes hiperrealistas, `render.cjs` y los MP4 anteriores.

Documental especulativo de 60 segundos en español de España, formato horizontal 16:9. Visuales hiperrealistas generados con IA y animados con acercamientos de cámara; voz sintética masculina Álvaro; banda instrumental original sintetizada; subtítulos con resaltado sincronizado de palabras.

## Entrega

- `output/tierra-cinco-segundos.mp4`: vídeo Full HD, H.264, audio AAC y subtítulos integrados.
- `output/subtitulos.srt`: subtítulos externos.
- `output/subtitulos.ass`: subtítulos dinámicos editables.
- `output/musica-original.wav`: música sin narración.
- `script.json`: guion de las seis escenas.

## Supuesto científico

El suelo se detiene instantáneamente, pero el aire, el agua y los objetos no sujetos conservan inicialmente su velocidad. Tras cinco segundos, el suelo recupera instantáneamente su rotación. Es un experimento mental: no existe un mecanismo natural conocido capaz de imponer esas condiciones. La severidad depende de la latitud, la desaceleración y de qué componentes se detienen. Las imágenes de destrucción son ilustrativas y no corresponden a una simulación física ni establecen un plazo para la llegada de olas.

La velocidad ecuatorial es aproximadamente 1.670 km/h. El guion evita atribuir a una pausa de cinco segundos efectos de una detención permanente, como años de día y noche o redistribución estable de los océanos.

Fuentes consultadas:

- NASA: https://www.nasa.gov/space-science-and-astrobiology-at-ames/interesting-fact-of-the-month-current/interesting-fact-of-the-month-2020/
- Smithsonian: https://www.smithsonianmag.com/history/what-happen-earth-stopped-rotating-180970312/

## Reproducir el montaje

Node.js 20 o posterior. Instalar dependencias con `npm install`. Ejecutar `node voice.cjs` para generar la narración (requiere conexión al servicio de lectura de Microsoft Edge). Ejecutar `node render.cjs` para componer la música, sincronizar los subtítulos, animar los planos y exportar el vídeo usando FFmpeg. Las imágenes ya están guardadas en `assets/storyboard.png`.

La voz se ajusta al tiempo de cada escena. La música baja automáticamente durante la narración. `output/verificacion.json` contiene los datos de duración y formato del archivo final.
