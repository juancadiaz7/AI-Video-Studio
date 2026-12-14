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
