# Skills

En este proyecto hay dos tipos de *skills* que no deben confundirse:

| | Skills de desarrollo (Claude como agente) | Skills funcionales (AI Video Studio) |
|---|---|---|
| Quién las ejecuta | El agente de desarrollo, en el IDE o la CLI | La propia aplicación, en producción |
| Para qué | Programar, probar y documentar el motor | Producir vídeos |
| Dónde se definen | `CLAUDE.md` y, en el futuro, `.claude/skills/` | `studio/steps/*.js` y, en la fase D, `studio/skills/` |
| Permisos | Los del desarrollador, bajo las reglas de `CLAUDE.md` | Declarados por cada skill y limitados por el orquestador |
| Pueden modificar el código | Sí, con revisión | **No, nunca** |

## Contrato de una skill funcional

Cada skill declara: `id`, `version`, `title`, `description`, entradas (`deps` y la parte del proyecto que lee en `key()`), salidas (`outputs()` y el resultado), validaciones (dentro de `run` y del esquema), `permissions`, coste (`cost`: local o proveedor, y `estimate()`) y pruebas.

`npm run studio -- skills` muestra el catálogo vivo.

## Skills implementadas (pasos del orquestador)

| Skill | Versión | Entradas | Salidas | Validaciones clave | Coste | Pruebas |
|---|---|---|---|---|---|---|
| `audio.inspect` | 1 | Narración grabada | PCM de 16 kHz, intervalos de voz y sha256 (en el resultado del paso) | Umbral y pausa mínimos; descarta ruidos breves | Local | unit |
| `asr.transcribe` | 1 | Análisis del audio | Transcripción por intervalos | Similitud con el guion por palabras | Local (CPU) | unit |
| `tts.synthesize` | 1 | Textos de las escenas, voz por escena o personaje | Clips en caché por frase y tiempos por palabra | Audio vacío ⇒ reintento; voz y tono válidos | Proveedor (Edge: 0 €) | workflow |
| `narration.sync` | 1 | Análisis o clips TTS | `timeline.json` y `narration.wav` | Frases e intervalos deben coincidir; tempo dentro de los límites | Local | unit, regression |
| `music.generate` | 1 | Timeline y parámetros | `music.wav` | Duración ≥ timeline | Local | regression |
| `captions.build` | 1 | Timeline | ASS y SRT | Escapado de texto y eventos dentro de su escena | Local | unit, regression |
| `audio.mix` | 2 | Voz y música | `mix.wav` | Duración exacta del timeline | Local | workflow |
| `assets.generate` | 1 | Escenas `ai-*` | Imágenes o clips en caché | Presupuesto, proveedor configurado y tamaño del clip | Proveedor | workflow |
| `video.preview` | 1 | Timeline y recursos | Composiciones PNG | — | Local | — |
| `video.render` | 1 | Proyecto (parte visual), timeline, subtítulos y recursos | `video.mp4` | Número de fotogramas exacto | Local (CPU) | regression, workflow |
| `video.mux` | 1 | Vídeo y mezcla | MP4 final | Copia del vídeo sin recodificar | Local | workflow |
| `quality.verify` | 1 | MP4 final | `verificacion.json`, `comprobacion.json`, fotogramas | Resolución, duraciones, nivel, subtítulos y correlación de voz | Local | unit |

## Correspondencia con las skills solicitadas

| Skill solicitada | Estado | Implementación |
|---|---|---|
| Generación de narraciones | ✅ | `tts.synthesize` (voz por personaje) |
| Sincronización de audio | ✅ | `audio.inspect`, `asr.transcribe`, `narration.sync`, `audio.mix` |
| Generación de subtítulos | ✅ | `captions.build` (frases o karaoke) |
| Animación | ✅ | Componentes y motores visuales (`graphics`, `still`, `clip`) |
| Renderizado | ✅ | `video.preview`, `video.render`, `video.mux` |
| Control de calidad | ✅ | `quality.verify` |
| Gestión de personajes | 🟡 | Personajes declarativos con apariencia y voz consistentes. Falta la generación por LLM (fase D). |
| Consistencia visual | 🟡 | Estilo y paleta por proyecto y personajes reutilizables. Falta la consistencia entre imágenes de IA (fase D). |
| Optimización de costes | 🟡 | Presupuestos, registro y prioridad local. Falta el router de modelos (fase D). |
| Interpretación de instrucciones | ⬜ | Fase D: intérprete hacia acciones validadas ([AI_SYSTEM.md](AI_SYSTEM.md)) |
| Generación de ideas | ⬜ | Fase D |
| Investigación de temáticas | ⬜ | Fase D. Solo fuentes citadas y sin inventar datos; requiere una herramienta de búsqueda autorizada. |
| Generación de guiones | 🟡 | `script draft`: narración completa con arco y evaluación; pendiente validar calidad con producciones reales |
| Creación de storyboards | 🟡 | `script storyboard` tras evaluación: contrato `PLAN_SCHEMA` existente y narración literal |
| Análisis de resultados | ⬜ | Fases C y D: sobre `metrics` |
| Extracción de aprendizajes | ⬜ | Fase C: memorias candidatas a confirmar ([AI_SYSTEM.md](AI_SYSTEM.md#aprendizaje)) |

Las skills generativas de la fase D seguirán el mismo contrato y, además:
- `schema` de salida;
- `promptVersion`;
- `route` (tarea para el router LLM);
- pruebas con el adaptador `mock`, que no gasta nada.

## Guías editoriales adaptadas

La iteración audiovisual añade adaptaciones MIT de GiveMotion (subtítulos equilibrados, composición y revisión de fotogramas) y Schu (poses, expresiones y cinemática), activas en las capas `captions` y `character`. Motion Canvas queda como exportador opcional separado. `editorial demo` genera una prueba local con recursos existentes y SVG programáticos, sin APIs. Véase [docs/editorial-audiovisual.md](docs/editorial-audiovisual.md).

`editorial/skills/narrative`, `art-direction` y `editorial-review` incorporan recetas MIT de ManimVox y animation-skills para arco causal, promesa/cierre, progresión visual, continuidad y crítica con evidencia. Son conocimiento para `script`, sin nuevos pasos de render ni ejecución de herramientas externas. Originales, atribución, versiones fijadas y licencias en `editorial/vendor/` y [NOTICE.md](editorial/NOTICE.md). La biblioteca local separa ejemplos de calibración y fuentes factuales. Ver [docs/editorial.md](docs/editorial.md) para flujo, evaluación y límites; no cambia el estado de la hoja de ruta oficial.

## Investigación de tendencias (servicio independiente)

`trends research|top|status` utiliza el proveedor `research:youtube`, con búsquedas bilingües en seis temas, estadísticas por lotes, filtros, cuota reservada, instantáneas locales y réplica Supabase. Esos comandos no invocan LLM. La capa opcional `trends analyze` utiliza el proveedor de texto existente para clasificar relevancia, agrupar temas y posibles duplicados y proponer diez ideas en español con referencias, presupuesto y caché con caducidad. Ninguno produce vídeos ni calcula puntuaciones de viralidad. Documentación, limitaciones y mantenimiento manual en [docs/trends.md](docs/trends.md). El estado de la hoja de ruta oficial se mantiene intacto.
