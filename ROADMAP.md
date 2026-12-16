# Hoja de ruta

Estado: ✅ hecho · 🟡 en curso · ⬜ pendiente. Cada fase se valida con pruebas, regresión, documentación, lista de pendientes y una demostración real antes de pasar a la siguiente.

## Fase A: Estabilización ✅

- ✅ `.gitignore` para los ficheros generados (output, tmp, `.studio`, `node_modules` y `.env`) y commit inicial de seguridad `ad6211a`, hecho tras revisar credenciales.
- ✅ Invalidación de cachés por hash de las entradas, en lugar de fechas o nombres de fichero.
- ✅ Datos sin duplicar: el guion y los textos viven en el proyecto y la sincronización se calcula una sola vez, en `timeline.json`.
- ✅ Escapado de caracteres especiales en ASS (`{}`, `\`, saltos de línea) y SRT.
- ✅ `--repair-captions` resuelto por diseño: `video.mux` copia el vídeo sin recodificar, así que reparar los subtítulos solo repite `captions.build`, `video.render` y `video.mux`.
- ✅ Reintentos acotados solo para errores marcados como `retryable` (red y TTS).
- ✅ Validación de parámetros: JSON Schema, reglas semánticas y CLI que rechaza opciones desconocidas.
- ✅ Límites del tempo de narración (`tts.tempo.min/max`, entre 0,5 y 2). Si se sale del rango, falla con un mensaje claro en lugar de deformar la voz.
- ✅ Errores uniformes con `StudioError` (código, sugerencia y si se puede reintentar).
- ✅ 23 pruebas automatizadas: unitarias, de flujo y de regresión píxel a píxel y byte a byte frente a las salidas originales.
- ✅ Utilidades compartidas en `studio/core/`.
- ✅ Se conservan la correlación de voz, la sincronización y la verificación de resultados.

## Fase B: Motor audiovisual reutilizable ✅

- ✅ Esquema de proyecto versionado (`schemaVersion: 1`) con todos los campos solicitados.
- ✅ Motor sin dependencias de la temática: los tres proyectos Tierra se migraron a `projects/`.
- ✅ Orquestador reanudable con detección de pasos desactualizados (`status`) y regeneración selectiva.
- ✅ Adaptadores de motor para los seis modos. Los modos de IA usan, por ahora, un proveedor local gratuito.
- ✅ Validación: `amistad-faro` (historia con personajes) y `finanzas-50-30-20` (divulgación con gráficos) generados con el mismo motor.
- ⬜ Pendiente menor: biblioteca de plantillas de escena reutilizables (gancho, dato, cierre) para que los proyectos sean más cortos.

## Fase C: Persistencia y aprendizaje 🟡 (paso 1: Supabase aplicado, backfill `--apply` disponible; ElevenLabs integrado como TTS de pago)

1. Driver `supabase` para el puerto `store`, con el esquema de [ARCHITECTURE.md](ARCHITECTURE.md#persistencia-studiostore). Migraciones SQL versionadas en `db/migrations/`. Requiere autorización para crear el proyecto de Supabase; el plan gratuito basta al principio.
2. Herramienta para migrar `.studio/store/*.jsonl` a PostgreSQL.
3. Registro de feedback: correcciones, aceptado o rechazado, y preferencias confirmadas. Ver [AI_SYSTEM.md](AI_SYSTEM.md#aprendizaje).
4. Calidad por vídeo: puntuación humana y automática enlazada al coste.

## Producción automática 🟡
`produce` (tema → MP4 vertical de 45–60 s) implementado y probado con HTTP simulado; planificación guiada por escenas (15-20 ilustraciones, D-016). Pendiente el primer vídeo real con ella.

Investigación de temas: `trends research|top|status` (YouTube Data API) y `trends analyze` (capa editorial con el proveedor LLM: relevancia, duplicados semánticos y 10 ideas en español con fuentes; ver `docs/trends.md`). Probado con HTTP simulado; pendiente la primera ejecución real con `--allow-spend`.

## Fase D: Capa de IA ⬜

1. Interfaz común de LLM y adaptadores (Anthropic, OpenAI, Gemini y Ollama), con selección por tarea, coste, calidad y disponibilidad.
2. Intérprete de instrucciones: de lenguaje natural a acciones JSON validadas, como crear un proyecto, derivar una secuela, modificar la duración, aplicar un estilo o lanzar un lote con presupuesto.
3. Skills generativas: ideas, guion, storyboard (genera `scenes` y `components` válidos), personajes y consistencia visual.
4. Integración del primer proveedor de imagen de pago, solo con autorización y precio configurado.

### Producción autónoma desde Markdown 🟡

- ✅ Importación por episodio, separación entre narración aprobada e instrucciones, pausas, crítica narrativa, inventario de recursos, dirección de storyboard v2, continuidad de serie y validación con reparación acotada.
- ✅ Reutiliza el proveedor LLM, caché, contabilidad, guardián de presupuesto, catálogo, TTS y producción existentes; incluye un modo `--dry-run` sin llamadas.
- ✅ Pruebas simuladas de fidelidad de narración y continuidad con Reflejo Parte 1; la narración definitiva de Parte 2 coincide palabra por palabra y conserva sus anclajes temporales.
- ✅ Suite completa: `npm test` (239 correctas, 1 prueba de Supabase live omitida por falta de credenciales de integración).
- ⬜ Pendiente: demostración audiovisual de extremo a extremo desde Markdown con autorización explícita; no se ha hecho ninguna llamada externa como parte de esta implementación.

## Fase E: Documentación 🟡 (continua)

README, CLAUDE, ARCHITECTURE, ROADMAP, DECISIONS, AI_SYSTEM y SKILLS. Se actualizan en cada fase.

## Automatización futura ⬜

- **Generación programada.** Al principio bastará el Programador de tareas de Windows o un cron que ejecute un lote. Un planificador propio solo se justifica con varios canales.
- **Publicación con mecanismos autorizados:**
  - en una primera etapa, exportación lista para subir a mano (vídeo, título, descripción, hashtags y portada);
  - después, las APIs oficiales.
- **Estadísticas y retención:** importación periódica de métricas a `metrics` y comparación por formato, duración, gancho y estilo.
- **Experimentos A/B:** variantes de gancho o portada asignadas a publicaciones distintas, porque las plataformas no ofrecen A/B nativo para Shorts y Reels de forma general.

### Requisitos y limitaciones de las plataformas

Hay que comprobarlos en la documentación oficial en el momento de integrar, porque cambian con frecuencia.

| Plataforma | API | Requisitos | Limitaciones relevantes |
|---|---|---|---|
| YouTube Shorts | YouTube Data API v3 (`videos.insert`) + YouTube Analytics API | Proyecto de Google Cloud, OAuth 2.0 del canal y verificación de la app para producción | Cuota diaria por proyecto (10.000 unidades por defecto). El coste de `videos.insert` históricamente era de 1.600 unidades, unas 6 subidas al día, y fuentes recientes indican una cuota de subida separada. Las apps sin auditar suben los vídeos como privados. Un Short es vertical y dura ≤ 3 min. La retención (`audienceWatchRatio`) está disponible en Analytics. |
| TikTok | Content Posting API (Direct Post o Upload) + Display API | App en TikTok for Developers, aprobación de los permisos `video.publish` y `video.upload`, y **auditoría** para publicar en público | Sin auditoría las publicaciones solo son privadas (`SELF_ONLY`). Hay límites de peticiones por usuario y de publicaciones diarias por creador. Las métricas de retención detalladas no están disponibles en la API pública. |
| Instagram Reels | Instagram Graph API (Content Publishing) | Cuenta profesional (Business o Creator), app de Meta con revisión del permiso `instagram_content_publish`, y el vídeo accesible mediante una **URL pública** | Unas 100 publicaciones por API cada 24 h. Insights de Reels (reproducciones, alcance, guardados) con un retraso y una ventana de retención limitados. |

**Implicación:** el vídeo final necesita alojamiento temporal en una URL pública (por ejemplo, Supabase Storage) para Instagram. La publicación automática pública en TikTok depende de una auditoría que no está garantizada. El sistema debe funcionar igual de bien en modo «preparar y publicar a mano».
