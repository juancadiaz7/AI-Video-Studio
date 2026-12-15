# AI Video Studio

Motor reutilizable de producción audiovisual automatizada. Cada vídeo es un **proyecto declarativo** (`projects/<id>/project.json`, validado con JSON Schema y versionado). Un **orquestador** con caché por hashes lo convierte en un MP4 verificado. El motor no contiene ninguna referencia a la temática de los vídeos.

Objetivo comercial inicial: dos vídeos originales diarios para Instagram Reels, TikTok y YouTube Shorts. Hoja de ruta en [ROADMAP.md](ROADMAP.md).

## Uso rápido

Requisitos: Node.js 20 o posterior y `npm install`. FFmpeg viene incluido mediante `ffmpeg-static`.

```powershell
npm run studio -- list                          # proyectos disponibles
npm run studio -- validate amistad-faro         # valida el proyecto sin ejecutar nada
npm run studio -- run amistad-faro --preview    # voz + composiciones estáticas (rápido)
npm run studio -- run amistad-faro              # vídeo completo, reanudable
npm run studio -- status amistad-faro           # qué pasos están al día o desactualizados
npm run studio -- run amistad-faro --force=video.render   # rehace un paso y lo que dependa de él
npm run studio -- skills | providers | costs | runs
npm test                                        # pruebas unitarias, de flujo y de regresión
```

Los resultados se guardan en `output/<id>/`, salvo que `export.dir` indique otra carpeta. Incluyen el MP4, `subtitulos.ass` y `subtitulos.srt`, las composiciones, los fotogramas de revisión, `verificacion.json`, `comprobacion.json` y `niveles-audio.txt`. Los ficheros intermedios están en `.studio/work/<id>/` y las cachés en `.studio/cache/`. Ninguna de esas carpetas se versiona.

## Proyectos incluidos

| Proyecto | Formato | Demuestra |
|---|---|---|
| `tierra-cinco-segundos` | 16:9, narración grabada por el usuario | Sincronización con audio real, subtítulos por frases, regresión pixel a pixel |
| `tierra-grafica-60s` | 16:9, voz sintética ajustada a ranuras fijas | Karaoke por palabras y ajuste de tempo acotado |
| `tierra-cinematica` | 16:9, imágenes con movimientos de cámara | Motor `still`, fundidos y mezcla con *sidechain* |
| `amistad-faro` | 9:16, historia animada | Personajes con voz propia, bocadillos y karaoke en mayúsculas |
| `finanzas-50-30-20` | 9:16, divulgación con datos | Gráficos de anillo y barras animados, transiciones deslizadas |

Los dos últimos validan la fase B: el mismo motor genera dos temáticas sin modificar su código.

## Documentación

- [CLAUDE.md](CLAUDE.md): guía para agentes de desarrollo.
- [ARCHITECTURE.md](ARCHITECTURE.md): motor, orquestador, adaptadores y persistencia.
- [ROADMAP.md](ROADMAP.md): fases y requisitos de las plataformas.
- [DECISIONS.md](DECISIONS.md): registro de decisiones.
- [AI_SYSTEM.md](AI_SYSTEM.md): capa LLM, aprendizaje y costes.
- [SKILLS.md](SKILLS.md): habilidades funcionales y de desarrollo.

La documentación original del vídeo de la Tierra (supuestos científicos y fuentes) está en [docs/tierra-README-original.md](docs/tierra-README-original.md). Los scripts originales (`graphics.cjs`, `render.cjs`, `voice.cjs`, `sync-narration.cjs`, `transcribe.mjs`) se conservan sin cambios y se pueden ejecutar con `npm run legacy:*`.

## Costes

Todo lo que existe hoy es local o gratuito: Edge TTS, Whisper local, música procedimental y el *placeholder* de imágenes. Los proveedores de pago están registrados como *stubs* que se niegan a ejecutarse. Cualquier gasto exige un precio configurado en `studio.config.json`, la opción `--allow-spend` y quedar dentro de los límites por proyecto, por ejecución y mensual (100 € por defecto).

## Supabase
Persistencia opcional local-first (STUDIO_STORE_DRIVER=supabase). Ver .env.example, [ARCHITECTURE.md](ARCHITECTURE.md) y supabase/migrations/. Las operaciones de pago requieren sincronización y un único ejecutor autorizado.

## Investigación de tendencias

`node studio/cli.js trends research` investiga seis temas en español e inglés mediante YouTube Data API v3 (`YOUTUBE_API_KEY`); `trends top` consulta las instantáneas por reproducciones y `trends status` informa de cuota, caducidad y réplica. `trends analyze` añade clasificación editorial, agrupación semántica y diez ideas en español mediante el proveedor LLM existente: muestra un plan gratuito por defecto y exige `--allow-spend` para nuevas llamadas. No genera vídeos. Uso, caché, presupuesto, migraciones locales pendientes y mantenimiento de retención en [docs/trends.md](docs/trends.md). La hoja de ruta oficial no se modifica.


## Publicación en YouTube

`node studio/cli.js youtube auth` autoriza el canal PlotRush en el navegador (OAuth con PKCE; tokens en `.secrets/`). `youtube status` muestra el estado sin datos sensibles; `youtube channel` verifica el canal y sus estadísticas; `youtube videos` lista las subidas. `youtube publish <proyecto|archivo.mp4> --made-for-kids=no --synthetic=no` muestra el plan y solo sube con `--apply` (privado por defecto, subida reanudable). Detalles en [ARCHITECTURE.md](ARCHITECTURE.md).