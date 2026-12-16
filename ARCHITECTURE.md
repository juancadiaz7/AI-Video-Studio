# Arquitectura

## Visión general

```
 instrucción en lenguaje natural ──(fase D: capa LLM → acciones validadas)──┐
                                                                            ▼
 projects/<id>/project.json ──► load + validate ──► orquestador ──► pasos (skills) ──► output/<id>/
         (esquema v1)              (ajv + reglas)     (DAG, caché,       │
                                                      presupuesto)       ├─ providers (TTS, ASR, imagen, vídeo)
                                                           │             └─ visual (compositor + motores)
                                                           ▼
                                                   store (runs, costs…)  ← fase C: Supabase
```

Principio rector: **el motor no sabe de qué trata el vídeo**. Todo lo específico de un vídeo (texto, colores, personajes, composiciones, música, mezcla y exportación) está en el proyecto. El motor solo ofrece capacidades genéricas.

## Proyecto (`studio/project/`)

`project.schema.json` (JSON Schema draft-07, `schemaVersion: 1`) define:
- identificador, título, temática, audiencia, idioma, duración objetivo, plataformas y serie;
- formato (resolución y fps) y estilo (fuente, paleta, fondo, *layout*, *chrome* superpuesto y formato numérico);
- personajes (apariencia y voz), guion, narración (`file` | `tts` | `none`), sincronización (`narration` | `fixed`);
- escenas: motor, narración, variables, componentes, imagen, clip, IA y transición;
- transiciones, subtítulos (`phrases` | `karaoke` | `none`), música (`procedural` | `file` | `none`), mezcla, efectos, presupuesto, exportación y verificación.

`load.js` añade reglas que el esquema no puede expresar: identificadores de escena únicos, coherencia entre motor y datos (`still` ⇒ `image.src`), karaoke solo con TTS, `slot` solo con `timing.fixed`, personajes existentes, rutas de ficheros que existen, y valores por defecto. Los errores llevan la ruta exacta (`/scenes/3 …`).

**Versionado:** cualquier cambio incompatible del esquema incrementa `schemaVersion` y añade una migración en `load.js`.

## Orquestador (`studio/orchestrator/`)

- **DAG de pasos** declarado por cada paso (`deps`). Un paso puede desactivarse según el proyecto (`enabled`), por ejemplo `asr.transcribe` sin `--asr`, o `tts.synthesize` con narración grabada.
- **Clave de caché:** `hash(id, version, key(ctx), outputHash de las dependencias)`. Un paso se considera fresco si su clave coincide **y** sus salidas existen con el mismo tamaño y fecha. Así se detecta tanto un cambio de entrada como un fichero borrado o tocado a mano.
- **Reanudación:** si falla un paso, los anteriores quedan en caché y la siguiente ejecución continúa desde el fallo.
- **Regeneración selectiva:** si se cambia el texto de una escena, solo se repiten esa síntesis (la caché de TTS es por frase), la sincronización y lo que dependa de ella. Si se cambia un color, solo se repiten render, mux y verificación.
- `--force[=pasos]` y `--only pasos` (ejecuta también las dependencias necesarias).
- **Bloqueo por proyecto** (`.studio/locks/`) con detección de PID muerto.
- **Presupuesto:** antes de cada paso se pide `estimate()` y se aplica `cost.checkBudget`. Un coste desconocido o no autorizado se rechaza antes de gastar.
- **Reintentos:** se usa `config.retries` (sin reintentos si el error no es `retryable`).
- **Registro:** cada ejecución guarda en `store.runs` sus pasos, duraciones, estados y coste, y cada gasto en `store.costs`.

## Pasos (skills funcionales)

`audio.inspect` → `asr.transcribe` → `tts.synthesize` → `narration.sync` → `music.generate` · `captions.build` · `audio.mix` · `assets.generate` → `video.preview` · `video.render` → `video.mux` → `quality.verify`. El detalle de cada paso (entradas, salidas, permisos, coste y validaciones) está en [SKILLS.md](SKILLS.md).

El **timeline** (`.studio/work/<id>/timeline.json`) es el contrato central: duración, escenas (inicio y fin), frases (texto, tiempos y palabras con sus tiempos cuando existen). Lo produce `narration.sync` y lo consumen subtítulos, música, mezcla, render y verificación.

## Capa visual (`studio/visual/`)

- **Compositor:** fondo (`color` | `gradient` | `paper`), *chrome* bajo y sobre la escena, transiciones (`cut`, `fade`, `crossfade`, `slide-fade`) y hoja de composiciones.
- **Componentes declarativos:** `text`, `paragraph`, `title`, `stat`, `panel`, `card`, `rect`, `pill`, `line`, `dot`, `arrow`, `flowArrows`, `orbit`, `globe`, `gauge`, `waves`, `polygon`, `bars`, `donut`, `icon`, `bubble`, `character`, `image`, `group`, `sceneCounter`, `sceneName` y `sceneProgress`.
  - Cualquier propiedad numérica y la opacidad admiten expresiones seguras con las variables `t`, `d`, `p`, `T`, `n`, `sceneIndex` y las `vars` de la escena.
- **Adaptadores de motor por escena** (se pueden mezclar en un mismo vídeo, es decir, en modo híbrido):

| Modo | Motor | Estado |
|---|---|---|
| 1. Animación por código | `graphics` | Operativo |
| 2. Imagen estática con cámara | `still` (zoom, encuadre, filtro, recorte de cuadrícula) | Operativo |
| 3. Imagen generada por IA | `ai-image` → `assets.generate` → `still` | Interfaz lista; proveedor `placeholder` gratuito; de pago sin integrar |
| 4. Animación de imagen por IA | `ai-animate` → `clip` | Ídem |
| 5. Clip generado por IA | `ai-clip` → `clip` | Ídem |
| 6. Híbrido | Cualquier combinación por escena | Operativo (probado con `graphics` + `ai-image`) |

Los motores de IA nunca llaman a proveedores mientras dibujan. Los recursos se generan antes, en `assets.generate`, con caché y presupuesto, y después se dibujan con `still` o `clip`.

## Animación 2D por capas (`studio/animation/`)

Base reutilizable e independiente del contenido; no genera imágenes ni gasta. Una escena es un JSON (`projects/<id>/animation/<escena>.json`, versión 1) con `assets`, `camera`, `cuts` y `layers`.

- **Pistas** (`timeline.js`): cada propiedad es un número o keyframes `[t, valor, ease]` (x, y, scale, scaleX/Y, rotation, opacity…). Dos keyframes con el mismo `t` forman un corte seco.
- **Capas**: `null` (nodo de transformación), `image` (respiración, balanceo, sombreado `lit` + luz de borde), `fill`, `vignette`, `light`, `cone`, `shadow`, `particles` (determinista por semilla). `parent` hereda x/y/opacidad; `depth` da paralaje.
- **Cámara**: x, y, zoom, rotation, shake.
- **Variantes exclusivas**: capas con el mismo `group` nunca se solapan y solo se intercambian en un instante listado en `cuts` (`ANIM_SWAP_OUTSIDE_CUT`); así los cortes de cámara ocultan el cambio de expresión.
- **CLI**: `node studio/cli.js animate <proyecto>/<escena> [--frame=<s>]` (con `--frame` escribe un PNG de revisión). Salida: `.studio/animation/<proyecto>/<escena>.mp4` (solo vídeo, escritura atómica vía `encodeFrames`).

## Producción automática (`studio/ai/produce.js`)

Iteración audiovisual: `narration.tts.mode=continuous` mantiene una toma de voz completa independiente de los cortes; el modo anterior y sus claves se conservan. `captions.mode=dynamic` adapta el paginador de GiveMotion a ASS/SRT. Las nuevas capas `character` (Schu) y `captions` (GiveMotion/Canvas) se añaden al motor existente. El director limita cada luz a su plano y el perfil `minimal-cartoon-v1` excluye overlays cinematográficos. El registro `animation/backends.js` mantiene `layers` por defecto y permite exportar una previsualización vectorial opcional a Motion Canvas, en paquete separado. Demo y revisión de medios funcionan con `editorial demo|diagnose|review`; véase [docs/editorial-audiovisual.md](docs/editorial-audiovisual.md).

`node studio/cli.js produce "<tema>" | --storyboard=<archivo.json> [--only=2,9] [--id=<id>] [--budget=1] [--seconds=52] [--tts=elevenlabs|edge] [--voice=<id|nombre>] [--voice-model=<modelo>] [--allow-spend] [--dry-run] [--plan-only]`.

**Narración antes que storyboard** (`studio/ai/script.js`, `studio/editorial/`): `script draft "<idea>"` planifica gratis por defecto y, con autorización, guarda primero `narracion.json`, después `evaluacion.json` y solo si pasa genera `direccion.json` y `guion.json` (`PLAN_SCHEMA`). Hasta tres llamadas de texto reutilizan caché, sesiones y guardián de costes existentes. `script evaluate` permite revisar la voz editada y `script storyboard` continuar una evaluación vigente. El storyboard conserva literalmente la narración; una crítica rechazada bloquea su generación. `script show` presenta texto, crítica, referencias, dirección y costes; `script approve` vincula la decisión humana al conjunto de artefactos, conocimiento y versiones de prompts. `script produce` entrega el mismo `guion.json` al motor sin replanificarlo. Los guiones antiguos conservan aprobación manual. Objetivo habitual 60–90 s (`--seconds`, 45–110). Biblioteca local con documentos MIT fijados de ManimVox/animation-skills, ejemplos y procedencia; Promptfoo queda en un paquete de desarrollo independiente con Node 24.15+, sin cambiar Node 20 del motor. Detalles, límites y comandos en [docs/editorial.md](docs/editorial.md).

**Producción desde Markdown** (`studio/editorial/markdown.js`, `markdown-produce.js`): `produce --document=<ruta.md>` separa la narración aprobada de las instrucciones creativas y encadena interpretación, revisión semántica, inventario, dirección v2, validación y producción con el catálogo existente. Los artefactos quedan en `projects/<id>/`; cada etapa editorial se identifica por hash y registra modelo, caché y coste. `--dry-run` solo estima; `--plan-only` crea el plan editorial sin medios; `--offline` prohíbe llamadas externas y exige caché. Los storyboards se validan contra el catálogo cargado y solo permiten un intento de reparación. La continuidad recupera el registro de serie y el storyboard del episodio anterior. Recursos solicitados por el modelo se construyen desde un DSL limitado de formas y primitivas SVG; no se ejecuta código generado. Encabezados y pausas admitidos, comandos y límites en [docs/editorial.md](docs/editorial.md).

**Modo guion** (`produce --storyboard=<archivo.json>`): un storyboard escrito por una persona, con la misma forma que el plan del LLM (`PLAN_SCHEMA`), sustituye a la llamada de planificación. `loadStoryboard` valida campos, tipos y valores permitidos (`PRODUCE_STORYBOARD_INVALID`), y `checkPlan` aplica las mismas reglas editoriales salvo el rango de palabras, porque el texto escrito fija la duración: 30–120 s y 10–40 beats (`LIMITS.storyboard`). `--seconds` no se admite en este modo. El estado se identifica por el contenido del storyboard, así que editarlo crea un plan nuevo. `--only=2,9,17` genera solo esas ilustraciones como prueba de estilo, sin narración ni render. Al repetir sin `--only` solo se pagan las que faltan. En modo guion, `--dry-run` calcula también las calidades y la narración exacta, y no escribe estado, proyecto ni registros.

`--voice` y `--voice-model` eligen la voz y el modelo de cada producción. Con ElevenLabs, `--voice` es un id de voz y `--voice-model` un modelo conocido (`eleven_v4`, `eleven_v3`, `eleven_multilingual_v2` o `eleven_flash_v2_5`). Con Edge, `--voice` es un nombre de voz. Sin opciones se usan los valores de `.env`. Ambos se guardan en el estado, así que una reanudación sin opciones conserva la voz.

Enfoque **guiado por escenas y alineado con la narración** (no por personaje): el guion se divide en 15-20 *beats* (una frase de 4-8 palabras, 2-3 s en pantalla) y cada beat tiene su propia ilustración, que muestra literalmente lo que se dice. Sin mascota ni presentador: un sujeto recurrente (`entities`, p. ej. un personaje histórico) solo existe si la narración lo necesita y se dibuja siempre con la misma descripción.

1. **Storyboard** (una llamada de texto con esquema, más un reintento de reparación). Por beat: `narration` (qué se dice), `visual` + `elements` (qué debe verse y qué elementos aparecen), `emotion`, `shotType` (composición/perspectiva), `camera`, `focusX/focusY` (hacia dónde se mueve la cámara), transición, efecto y segundos estimados. Reglas comprobadas: 15-20 beats, gancho ≤ 8 palabras (3 s), 3-11 palabras por beat, descripción visual concreta, ≥ 2 elementos, sin visuales repetidos, ≥ 5 tipos de plano (nunca 3 seguidos iguales), ≥ 3 cámaras, ninguna entidad en más de la mitad de los beats. Las transiciones distintas del corte se limitan a 1 de cada 4 beats. Estado en `.studio/production/<id>/state.json`: con el mismo tema se reanuda sin nueva llamada.
2. **Presupuesto conjunto**: antes de gastar, el máximo de ilustraciones se deduce de lo que queda tras plan y narración (precio *low*); si no caben 15, `BUDGET_PRODUCTION_EXCEEDED` sin cobrar nada. Después `allocateQuality` reparte la calidad (*medium* para el gancho, el final y las primeras que quepan; *low* para el resto) y la guarda en el estado para que una reanudación pida las mismas imágenes (caché). `--dry-run` solo estima.
3. **Ilustraciones**: una por beat (`creative.renderIllustration`, 1024x1536, 3 en paralelo), con dirección de arte común (`style.look` + paleta), composición segura para subtítulos (tercio inferior simple) y sin texto.
4. **Proyecto** `projects/<id>/project.json` (una escena por beat: cada frase se narra por separado y su imagen aparece justo mientras se dice; bloque `production` con `engine: layers`) y `projects/<id>/storyboard.json` editable (dice / muestra / elementos / emoción / duración; con tiempos reales tras la narración).
5. **Flujo del orquestador**: narración → comprobación de duración (45–60 s) → música, subtítulos, mezcla → `animation.render` (`animation/director.js`: cámara con foco, cortes secos por beat, transiciones, efectos) → mux → verificación. Los pasos `video.render`/`video.preview` clásicos se desactivan en proyectos `layers`.
6. **Verificación** del MP4 (1080x1920, 45–60 s, audio, `comprobacion.json`) y `output/<id>/produccion.json` con costes. Nunca se reintenta automáticamente tras un fallo.

**Aislamiento y recuperación.**
- `--id` (como `--id=x` o `--id x`; en el CLI, las opciones con valor sin valor dan `CLI_USAGE`) fija las rutas `projects/<id>`, `.studio/production/<id>`, `.studio/ai/<id>`, `.studio/work/<id>` y `output/<id>/<id>.mp4`.
- El gasto y el presupuesto se cuentan por id. Las cachés de proveedor son por contenido y se comparten: el mismo tema con otro id reutiliza gratis lo que ya se pagó.
- Un id que ya contiene otro tema, o un proyecto no creado por `produce`, se rechaza con `PRODUCE_ID_TAKEN` sin tocar nada.
- El plan se guarda en el estado justo después de pagarse. Si falla el presupuesto, una imagen o el render, repetir el mismo comando no vuelve a pedir el plan y solo paga las ilustraciones que faltan.
- El MP4 final se escribe en `*.partial.mp4` y se renombra con reintentos (`fsx.replaceFile`), porque en Windows el destino puede estar bloqueado por un reproductor, la vista previa, el antivirus o el indexador (`EPERM`/`EBUSY`).
- Si el destino sigue bloqueado, se borra el parcial y se lanza `OUTPUT_LOCKED`. Basta con cerrarlo y repetir: solo se rehace el mux.

## Proveedores (`studio/providers/`)

Un proveedor es un adaptador con `id`, `kind`, `local`, `network`, `estimate()` y sus métodos (`synthesize`, `transcribeSegments`, `image` o `clip`).

- **Operativos:** `edge` (TTS gratuito), `whisper-local` (ASR en CPU) y `placeholder` (imagen y clip locales).
- **Stubs de pago:** `openai-image`, `stability-image`, `runway-video` y `luma-video`. Se niegan a ejecutarse con `PROVIDER_NOT_CONFIGURED`.

Para integrar uno real hay que implementar sus métodos, poner las credenciales en `.env`, fijar su precio en `studio.config.json` y obtener autorización expresa.

## Persistencia (`studio/store/`)

Es un puerto con dos tipos de colección:
- **eventos en modo solo-añadir:** `append` y `list`;
- **documentos:** `put`, `get` y `all`.

El motor solo depende de esta interfaz.

- **Driver `local`** (actual): JSONL y JSON en `.studio/store/`. Se puede redirigir con `STUDIO_STORE_DIR`, como hacen las pruebas.
- **Driver `supabase`** (fase C): las mismas operaciones sobre PostgreSQL. Esquema previsto:

| Tabla | Contenido |
|---|---|
| `projects`, `videos`, `scenes`, `assets`, `characters` | Catálogo de contenido (el JSON del proyecto se guarda en `jsonb` y se versiona) |
| `workflows`, `runs`, `run_steps` | Ejecuciones, estado, duración, reintentos y error |
| `costs` | Proveedor, modelo, unidades y tokens, coste estimado y real, segundos de vídeo, `run_id` y `video_id` |
| `publications`, `metrics`, `revenue` | Publicaciones por plataforma, métricas periódicas e ingresos |
| `experiments`, `experiment_variants` | Pruebas A/B y su resultado |
| `feedback`, `preferences`, `memories`, `skills`, `prompt_versions` | Aprendizaje trazable (ver [AI_SYSTEM.md](AI_SYSTEM.md)) |

Todas las tablas incluyen `id`, `created_at`, `owner_id` (preparado para un futuro SaaS con RLS) y `source`, que indica el origen del dato (usuario, sistema o LLM).

### Narración con ElevenLabs
- `studio/providers/elevenlabs.js`: API REST oficial (`/v1/text-to-speech/{voice}/with-timestamps`) con `fetch` nativo. Los tiempos por palabra se derivan de la alineación por carácter, así que sincronización y subtítulos funcionan igual que con Edge TTS.
- Selección: `narration.tts.engine: "elevenlabs"` en `project.json` (opcionales `voiceId`, `modelId`; por defecto `ELEVENLABS_VOICE_ID` / `ELEVENLABS_MODEL_ID` de `.env`). Edge sigue siendo el motor por defecto y gratuito.
- Dinero: caché por texto, voz, modelo y velocidad (una escena sin cambios nunca se vuelve a cobrar); la estimación solo cuenta las escenas sin caché; precio en `studio.config.json` → `pricing.elevenlabs` (EUR por carácter), sin precio el presupuesto bloquea la ejecución; solo se reintentan fallos que no se pueden haber cobrado (429, 503, sin conexión); cada petición cobrada se registra en el libro de costes (y se replica a Supabase) en cuanto ocurre.
- **Interpretación** (`studio/core/performance.js`). Cada escena puede tener `narration.delivery`, que indica cómo se dice la frase:
  - `emotion`, `intonation` y `pause` se eligen de un vocabulario cerrado;
  - `emphasis` admite 0-2 palabras de la propia frase.

  En `produce`, la rellena el director creativo. Solo los modelos con etiquetas de audio (`eleven_v3` y `eleven_v4`) la reciben, compilada en el texto enviado:
  - las etiquetas van en inglés, p. ej. `[suspenseful] [trailing off]`;
  - el énfasis se marca con MAYÚSCULAS;
  - las pausas, con `…` o `… [pauses]`.

  Los demás modelos reciben el texto tal cual, porque leerían las etiquetas en voz alta. Los tiempos por palabra se devuelven sobre las palabras originales (`restoreWords`), así que las etiquetas, las mayúsculas y las pausas nunca llegan a los subtítulos. Si no encajan, se lanza `ELEVENLABS_BAD_RESPONSE`.
- `narration.tts.performance` controla el resto de la interpretación:
  - `tags` activa o desactiva las etiquetas;
  - `continuity` envía las frases vecinas como `previous_text`/`next_text`;
  - `stability`, `similarity` y `seed` ajustan la voz.

  Cada opción solo se envía si el modelo la admite. `MODELS` en `elevenlabs.js` recoge las capacidades:
  - v3 no admite continuidad ni velocidad, y su `stability` solo acepta 0, 0,5 o 1;
  - v4 no admite velocidad ni estilo.

  Las opciones incompatibles se rechazan antes de llamar (`ELEVENLABS_UNSUPPORTED`). El texto interpretado, la voz, el modelo, los ajustes y el contexto forman parte de la clave de caché. Las peticiones sin estas opciones conservan su hash anterior. Las etiquetas también se facturan como caracteres, así que se incluyen en la estimación y en la reserva previa de `produce`.

## Costes (`studio/cost/`)

- `checkBudget` rechaza un gasto en estos casos:
  - el coste es desconocido (`BUDGET_UNKNOWN_COST`);
  - falta `--allow-spend` (`BUDGET_SPEND_NOT_ALLOWED`);
  - se supera `project.budget.maxEur`, `budget.perRunMaxEur` o `budget.monthlyMaxEur` (100 € por defecto).
- `record` guarda cada gasto, incluidos los de coste 0, para poder calcular el coste por vídeo.
- `summary` agrega los gastos por mes y por proveedor.

## Calidad

`quality.verify` comprueba en el archivo final:
- resolución;
- duración de vídeo y audio;
- nivel medio;
- número de eventos de subtítulos;
- que la narración original no ha cambiado (sha256);
- **presencia de la voz por correlación de forma de onda** en la frase más larga de cada escena y en la última frase.

Además, extrae fotogramas de revisión. Si algo falla, el paso falla (`QUALITY_FAILED`).

## Diferencias conocidas respecto a los scripts originales

- **`tierra-cinematica`:** la corrección de color se aplica con `ctx.filter` en sRGB, mientras el original usaba `eq` de ffmpeg en YUV. El resultado tiene un contraste ligeramente distinto (PSNR 30 dB) con la misma composición. Además, la etiqueta de escena no tiene espaciado entre letras.
- **`tierra-grafica-60s`:** el karaoke redondea los tiempos de palabra de forma distinta al original en algunos casos, lo que produce diferencias en fotogramas con subtítulos. Los fotogramas sin subtítulos son idénticos píxel a píxel.

### Replicación a Supabase (Fase C, paso 1)
- `studio/store/supabase.js`: cola de salida local + cliente REST (`fetch`), `flush` ordenado (projects → runs → costs), reintentos acotados, cuarentena de filas rechazadas (`_outbox/rejected`), recuperación tras cierre inesperado (bloqueo con PID obsoleto) y paginación por keyset de costes remotos.
- `studio/store/mapping.js`: lista blanca explícita colección → tabla; `studio/store/backfill.js`: informe `--dry-run` e importación idempotente `--apply` (cola + insert-ignore/upsert; omite y reporta lo que la BD rechazaría).
- Esquema: `supabase/migrations/*.sql` (fuente de verdad), RLS activado sin políticas, acceso solo para `service_role` con mínimo privilegio. Verificación: `tests/migrations.lint.test.js` (estática), `supabase/tests/privileges.sql` y `npm run test:supabase:live` (contra la BD real).
- Limitación: sin reservas atómicas, un único ejecutor de pago (D-012).

## Investigación de tendencias (`studio/trends/`)

Servicio independiente del DAG audiovisual, accesible mediante `trends research|top|status`. El proveedor `research:youtube` (`studio/providers/youtube.js`) encapsula búsqueda y metadatos públicos, incluida la descripción disponible; el servicio coordina consultas bilingües, deduplicación, lotes, filtros de duración/reproducciones, paginación y errores. Estos tres comandos no llaman a proveedores generativos ni añaden puntuaciones derivadas. `shortsStatus` queda sin verificar; las estadísticas ausentes son `null` y los contadores se guardan como cadenas exactas.

Persistencia mediante las colecciones `trend_videos` y `trend_research_runs`, con mapeo explícito, cola existente, sincronización `syncTrends` y migración local separada. Las sincronizaciones de investigación y del libro de producción tienen ámbitos separados. Las reservas de cuota (`trends_quota`) son locales, se escriben antes de cada intento y están protegidas por un bloqueo de proceso; no representan el saldo global de Google Cloud. Los cupos Search Queries y general se contabilizan por separado y cambian de día a medianoche Pacific.

`store/retention.js` borra instantáneas vencidas y copias de la cola/cuarentena. TTL de 29 días; la sincronización elimina filas remotas vencidas y la base rechaza reinsertarlas. No se programa mantenimiento: es necesario ejecutar limpieza manual periódica o borrar los datos antes de inactividad prolongada. Contratos, configuración, cumplimiento y limitaciones en [docs/trends.md](docs/trends.md). La hoja de ruta oficial permanece intacta.

`trends analyze` (`trends/editorial.js`, esquemas y prompts separados) consume el conjunto local vigente, nunca las estadísticas. Clasifica títulos/extractos por lotes, consolida grupos jerárquicos y propone diez ideas originales en español con referencias validadas y tratamiento cartoon 2D. No genera guiones ni ejecuta el DAG. Reutiliza `createSession` y el presupuesto/libro de costes existentes con una identidad contable independiente. La caché del proveedor admite un ámbito editorial local con caducidad y lectura `cacheOnly`; la caché creativa conserva su formato y sus claves anteriores. Los informes locales y las respuestas caducan con la fuente más próxima a vencer. No se replican textos editoriales en tablas financieras ni se añaden métricas de rendimiento. La retención del procesador externo requiere configuración compatible; `store:false` no equivale a retención cero. La columna de descripción tiene una migración local separada, sin aplicar.

## Publicación en YouTube (`studio/youtube/`)

Integración OAuth con el canal propio (PlotRush), separada del cliente de solo lectura con clave de API que usa el investigador de tendencias (`providers/youtube.js`, sin cambios). Comandos: `youtube auth|status|channel|videos|publish`.

- `auth.js`: cliente OAuth «Desktop app» de `.secrets/youtube-oauth-client.json` mediante `google-auth-library`. Autorización en el navegador local con redirección *loopback* a `127.0.0.1` y puerto aleatorio (sin el flujo OOB), PKCE S256, `state` aleatorio comparado en tiempo constante, `access_type=offline` y `prompt=consent`. Exige los tres permisos (`youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`). Los tokens se guardan de forma atómica en `.secrets/youtube-oauth-token.json` (ignorado por Git); al renovarse se conserva el *refresh token* si Google no envía uno nuevo. `invalid_grant` marca la autorización como revocada (`YOUTUBE_AUTH_REVOKED`) y pide repetir `youtube auth`. Con la pantalla de consentimiento en modo «Testing», los *refresh tokens* caducan a los 7 días. Ningún comando imprime tokens, el secreto del cliente, el código de autorización ni la URI de la sesión de subida.
- `api.js`: llamadas autorizadas (un reintento tras un 401 con token renovado) y `verifyChannel`, que comprueba en vivo que el canal autorizado es `youtube.channelId` de `studio.config.json`. El resultado se guarda en `.studio/youtube/state.json`; si no coincide, `YOUTUBE_CHANNEL_MISMATCH` bloquea la publicación. `videos` lista las subidas mediante la lista de reproducción *uploads*.
- `publish.js`: `youtube publish <proyecto|archivo.mp4>` es una simulación gratuita salvo con `--apply`. Valida los metadatos con los límites de YouTube (título ≤ 100, descripción ≤ 5000 bytes, sin `<`/`>`, etiquetas ≤ 500, categoría numérica, idioma BCP-47). La visibilidad siempre se envía de forma explícita, porque YouTube publica como público si se omite; por defecto es `private`. Audiencia infantil (`selfDeclaredMadeForKids`) y contenido alterado o sintético (`containsSyntheticMedia`) deben declararse por bandera o configuración; nunca se suponen. Antes de subir se verifica el canal. La subida reanudable usa fragmentos de 8 MiB, consulta el estado tras fallos transitorios con espera exponencial y reanuda una ejecución interrumpida con la sesión guardada en `.secrets/youtube-uploads/`. Si la sesión ha caducado (404/410), se reinicia una vez. El registro (`videoId`, URL, visibilidad, sha256 y metadatos) se guarda en `.studio/youtube/publications/` y, si es un proyecto, en `output/<id>/publicacion.json`. El mismo MP4 no se vuelve a subir al mismo canal salvo con `--force`. Se rechaza un proyecto cuya `verificacion.json` haya fallado.
- Cuota: las subidas tienen un cupo propio (100 al día por defecto). Las publicaciones no se replican en Supabase: haría falta una tabla nueva y una migración autorizada.
