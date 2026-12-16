# Producción de la Parte 2

[Storyboard HD actual](parte-2-hd.json) · [Storyboard de r2](parte-2-hd-r2.json) · [Guion definitivo](parte-2-definitiva.md) · Parte 3: [borrador](parte-3-borrador.md) (no producir).

La versión anterior de la Parte 2 se conserva como histórica en `reflejo-dos.json`; el storyboard que precedió al pulido r3 se conserva como `parte-2-hd-r2.json`. El storyboard nuevo usa la narración por escenas del apartado definitivo: 157 palabras, 875 caracteres, una sola toma de ElevenLabs, 8 escenas y 19 planos (general, medio, primer plano, detalle y cenital del cuaderno), 1080 × 1920 a 30 fps.

La entrega r3 añade alto contraste a números/fechas, cuatro retratos diferenciados con la misma sonrisa, miradas y expresiones dirigidas, más profundidad en los SVG y opciones físicas más legibles. La cuenta visible 1–2–3 sigue las palabras «uno», «dos» y la pausa silenciosa de tres segundos. El archivo r2 no se sobrescribe.

- Protagonista, baño, espejo, voz y subtítulos de la Parte 1. La camiseta se mantiene coral (`#C75C52`) aunque el documento diga gris, para conservar el diseño exacto.
- «Ya casi» se recupera del fragmento archivado de la Parte 1 (`ya-casi.pcm`, comprobado por SHA-256).
- Cuenta atrás de tres segundos (palabra 110) con silencio total: sin voz ni música; los títulos 3, 2, 1 se anclan a los bordes de las palabras.
- MARTILLO y SÁBANA se muestran como títulos y objetos tomados con cada mano. El reflejo se retrasa 0,5 s y en el giro final se adelanta (retardo −1,4 s).
- Las pausas dramáticas se añaden sin acelerar la voz. La duración real la fija la voz.
- Límite: «voz muy baja» (escena 7) no es controlable en ElevenLabs y no se vocaliza.

## Simulación sin gasto

```powershell
node studio/cli.js produce --storyboard=editorial/series/reflejo/parte-2-hd.json --id=reflejo-parte-2-hd-r3 --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --budget=0.25 --dry-run --offline --loudnorm
```

Estimación histórica de la toma: 0,1750 €. La locución ya está en caché, por lo que la reexportación offline cuesta 0 €. La normalización maestra de dos pasadas en `audio.mix` apunta a −15 LUFS y −1,5 dBTP. El MP4 final r3 midió −15,3 LUFS integrados y −1,2 dBFS true-peak; pasó el verificador de calidad, conserva los 68,30 s narrativos, 1080 × 1920 y 30 fps. No se hicieron llamadas de proveedor.

## Producción manual (requiere autorización expresa)

```powershell
node studio/cli.js produce --storyboard=editorial/series/reflejo/parte-2-hd.json --id=reflejo-parte-2-hd-r3 --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --budget=0.25 --allow-spend --loudnorm
```

Salida en `output/reflejo-parte-2-hd-r3/`. `comprobacion.json` registra la validación correcta con intervalos reales de palabras. La reexportación r3 se ejecutó desde caché offline: no requirió la bandera de gasto ni nuevas llamadas.
