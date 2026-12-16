# Producción de la Parte 1

Base audiovisual aprobada por el usuario para esta serie · [reflejo-gancho-v2](../../../output/reflejo-gancho-v2/preview.mp4), SHA-256 `DEF25D3EF2DE6B23E48865D94AA270B0CDA3FBD1C3CE63ED095BE8D329527A62`. La aprobación corresponde al estilo del gancho. El episodio completo queda pendiente de producción y revisión.

[Storyboard HD](parte-1-hd.json) · [Guion fuente](original.md) · [Encuadres simulados](../../../output/reflejo-preflight/planos.png)

El storyboard conserva las seis intervenciones de Claude en una sola toma de 528 caracteres. La imagen se compone en layers a 1080 × 1920 y 30 fps. Los trece planos usan cámara fija. Los gestos se anclan a palabras y se permite prolongar un corte visual para completar una réplica sin desplazar el sonido.

El motor conserva los silencios naturales. Solo completa el tiempo que falte en las cinco pausas señaladas por la puntuación del texto, sin acelerar la voz. El último plano mantiene el negro durante la cola de audio. La duración real se resolverá con los tiempos de ElevenLabs.

## Simulación local sin gasto

```powershell
node studio/cli.js produce --storyboard=editorial/series/reflejo/parte-1-hd.json --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --budget=0.25 --dry-run --offline
```

La tarifa local de 0,0002 €/carácter da 0,1056 € antes de caché. El límite de 0,25 € lo aplica el motor a su cálculo de costes. La cuenta y la tarifa del proveedor no se han consultado. El comando de producción requiere autorización expresa del propietario.

## Producción manual

```powershell
node studio/cli.js produce --storyboard=editorial/series/reflejo/parte-1-hd.json --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --budget=0.25 --allow-spend
```

Salida prevista en `output/reflejo-parte-1-hd/reflejo-parte-1-hd.mp4`. Comprobar `comprobacion.json`, los fotogramas de revisión y las acciones resueltas en `.studio/work/reflejo-parte-1-hd/catalog-scene.json`. Si una toma no deja margen para completar un gesto, se bloquea el render y se conserva la síntesis en caché.
