# Sistema de IA, aprendizaje y costes

Es el diseño de las fases C y D. Nada de esto hace todavía llamadas a servicios de pago. Las interfaces se implementarán de forma incremental y cada integración real requiere autorización.

## Principios

1. **El LLM propone y el motor ejecuta.** El LLM solo devuelve **acciones JSON** validadas contra un esquema. No ejecuta comandos, no escribe ficheros fuera de `projects/` y no toca el código del motor.
2. **Independencia del proveedor.** Una única interfaz y adaptadores intercambiables.
3. **Lo local y determinista va primero.** Si una tarea se resuelve con código o con un modelo local con calidad equivalente, no se paga un modelo remoto.
4. **Cada llamada deja rastro:** proveedor, modelo, tokens, coste estimado y real, reintentos, latencia y resultado.

## Interfaz LLM (fase D)

```js
// studio/llm/index.js (previsto)
complete({ task, messages, schema, maxTokens, temperature, budgetEur }) → { output, usage: { inputTokens, outputTokens }, costEur, provider, model, latencyMs }
```

- `schema`: JSON Schema de la salida. El adaptador usa la salida estructurada nativa cuando existe y, si no, valida y reintenta una vez con el error de validación.
- **Adaptadores previstos:** `anthropic`, `openai`, `gemini`, `ollama` (local, coste 0) y `mock` (pruebas).
- **Selección de modelo** con una tabla en `studio.config.json`. Ejemplo:

```json
"llm": {
  "routes": {
    "interpret":  { "quality": "medium", "candidates": ["ollama:qwen2.5:7b", "anthropic:haiku", "openai:mini"] },
    "script":     { "quality": "high",   "candidates": ["anthropic:sonnet", "openai:gpt", "gemini:pro"] },
    "storyboard": { "quality": "high",   "candidates": ["anthropic:sonnet", "gemini:pro"] }
  },
  "pricing": { "anthropic:haiku": { "inEurPerMTok": 0, "outEurPerMTok": 0 } }
}
```

El router elige el primer candidato que esté disponible, quepa en el presupuesto restante y cumpla la calidad requerida. Si un candidato falla por disponibilidad, pasa al siguiente. Los precios se configuran por el propietario; nunca se codifican en el código.

## Intérprete de instrucciones

Convierte una frase en una lista de acciones de un catálogo cerrado:

| Instrucción | Acción |
|---|---|
| «Genera un vídeo animado sobre una historia de amistad» | `create_project { topic, mode: "graphics", format: "vertical", durationSec? }` |
| «Crea una segunda parte del último vídeo» | `derive_project { from: "@last", relation: "sequel" }` |
| «Utiliza los mismos personajes» | `reuse_characters { from: "@last" }` |
| «Hazlo más emocionante» | `revise_script { goal: "more_exciting" }` + `adjust_music { energy: +0.2 }` |
| «Reduce la duración a 40 segundos» | `set_duration { targetSec: 40 }` |
| «Utiliza el estilo que mejores resultados ha conseguido» | `apply_style { from: "best", metric: "retention" }` (consulta `metrics`) |
| «Genera dos vídeos sin superar los 4 euros de producción» | `batch { count: 2, budgetEur: 4 }` |

- Las referencias `@last` y `best` se resuelven en el código consultando el *store*, no las inventa el LLM.
- Cada acción pasa por validación (esquema y reglas) y por el presupuesto antes de ejecutarse. Si es ambigua, el intérprete devuelve `ask_user { question }` en lugar de suponer.
- Las acciones generan o modifican un `project.json`, que vuelve a validarse con el mismo esquema que los proyectos escritos a mano.

## Aprendizaje

**Objetivo:** que el aprendizaje sea trazable, reversible y evaluable. Una experiencia aislada no se convierte en regla.

- **`feedback`** (eventos inmutables): `{ video_id, scene_id?, kind: correction|accepted|rejected|rating, payload, source: user|metric|qa, created_at }`.
- **`memories`** (observaciones): `{ statement, scope: global|channel|niche|project, evidence: [feedback_ids], support, contradictions, status: candidate|confirmed|retired }`.
- **`preferences`** (reglas activas): solo se crean desde una memoria `confirmed`. Cada una guarda `{ rule, params, memory_id, version, active, created_by }`.
- **Paso de candidata a confirmada:** requiere una confirmación explícita del usuario, **o** N ≥ 3 evidencias independientes sin contradicciones (umbral configurable).
- **Reversibilidad:** desactivar una preferencia restaura el comportamiento anterior. Las preferencias se aplican como capa sobre los valores por defecto del proyecto, y el `project.json` resultante registra qué preferencias aplicó y en qué versión.
- **Evaluación:** cada preferencia se puede comparar con los vídeos anteriores a su activación usando las métricas de `metrics` y la calidad de QA, o probar con un experimento A/B (`experiments`).
- **Prompts versionados:** la tabla `prompt_versions` guarda `{ skill, version, template, created_at }`. Cada llamada registra la versión usada, lo que permite comparar versiones.

## Optimización económica

Cada ejecución registra en `costs` (ya implementado para los pasos actuales):
- proveedor y modelo;
- unidades (caracteres, tokens o segundos);
- coste estimado y real;
- segundos de vídeo, reintentos, si se usó caché, duración y `runId`.

El coste por vídeo es la suma de `costs` por `projectId`. La calidad del resultado se enlazará en la fase C (QA automática más valoración humana) para calcular la relación entre calidad y coste.

**Límites:** por proyecto (`budget.maxEur`), por ejecución (`budget.perRunMaxEur`, 5 € por defecto), por periodo (`budget.monthlyMaxEur`, 100 € por defecto) y autorización explícita (`--allow-spend`). Se comprueban **antes** de cada paso con su estimación.

**Prioridad local:** Edge TTS, Whisper local, música procedimental, gráficos por código y Ollama para tareas de interpretación sencillas.

## OpenAI: dirección creativa e imágenes por capas (primer proveedor LLM real)

- `studio/providers/openai.js`: `openai-text` (tipo `llm`, API Responses con salida JSON estricta por esquema) y `openai-image` (tipo `image`, `/v1/images/generations`, PNG). `fetch` nativo, clave solo desde `OPENAI_API_KEY` (redactada en errores), modelos desde `OPENAI_TEXT_MODEL` / `OPENAI_IMAGE_MODEL`.
- Caché por contenido completo (`.studio/cache/llm`, `.studio/cache/openai-image`): una petición idéntica no se vuelve a cobrar. Solo se reintentan fallos que no pueden haberse cobrado (429, 503, conexión rechazada).
- Costes por tokens (EUR por millón, `studio.config.json`): `pricing["openai-text"] = {inputPerMTokEur, cachedInputPerMTokEur, outputPerMTokEur}` y `pricing["openai-image"] = {textInputPerMTokEur, imageInputPerMTokEur, imageOutputPerMTokEur, outputTokensEstimate: {calidad: {tamaño: tokens}}}`. Tarifas configuradas: `gpt-6-luna` (0,10 / 0,50) y `gpt-image-2.6-flare` (texto 5, imagen 8, salida 30), con 1 USD = 1 EUR (conservador). La estimación previa usa cotas superiores de tokens de salida por calidad y tamaño; el coste real sale de `usage` (texto, imagen y salida por separado; tokens en caché a su tarifa) y, sin `usage`, se registra la estimación (nunca 0). Sin precio la estimación es desconocida y el guardián bloquea (D-013).
- Parámetros: texto envía `reasoning.effort: "low"` (y no `temperature`) a modelos de razonamiento, con `max_output_tokens` 4000 por defecto; imagen envía `complexity: "low"` en la familia `gpt-image-2.5+`. Acceso gratuito: `node studio/cli.js ai models` (GET `/v1/models/{id}`).
- `studio/ai/creative.js`: idea → guion → ficha de personaje → fondo, y render de capas (cuerpo base, expresiones y props transparentes con `*.layers.json`: capa, rol, `z`, ancla, `file`) en `.studio/ai/<proyecto>/`. Usa `checkBudget` y `cost.record` y exige proyecto (los costes se atribuyen a él). Ejemplo: `node studio/cli.js ai flow <proyecto> --brief="..." --allow-spend` (en Supabase requiere además `STUDIO_PAID_EXECUTOR=true`).
- El PNG transparente solo está garantizado con modelos `gpt-image-*`; con otros se pide opaco y el manifiesto lo refleja (`transparent: false`).
- El modelo solo devuelve datos validados por esquema; nunca ejecuta comandos. Pendiente: selección multi-proveedor por tarea, intérprete de instrucciones y consumo de los manifiestos por el motor de animación por capas.

## Inteligencia editorial de guiones

La rúbrica v2 añade entretenimiento, curiosidad, ritmo, claridad y calidad del desenlace: la coherencia no basta. Se exige 4/5 en entretenimiento, originalidad, curiosidad y desenlace. `la-vida-recordada-v2` conserva el rechazo humano y los hashes del original como referencia negativa permanente, sin modificar sus artefactos. Las guías de arte piden cartoon 2D minimalista y expresivo. La modalidad de voz continua deja las pausas a la narración íntegra; los cortes visuales no insertan acotaciones ni llamadas TTS. La demo local y las adaptaciones selectivas se describen en [docs/editorial-audiovisual.md](docs/editorial-audiovisual.md).

`studio/editorial/` aplica tres etapas estructuradas: narración completa, evaluación y storyboard literal compatible con `produce`. Reutiliza el proveedor y sesiones de coste existentes; las guías activas adaptan conocimiento MIT de ManimVox y animation-skills, con originales, licencias y hashes conservados. Una biblioteca versionada distingue ejemplos aprobados/rechazados de fuentes factuales. `la-vida-recordada` es el benchmark negativo indicado por el usuario, sin modificar su original. Las evaluaciones y su aprobación quedan ligadas por hashes a texto, referencias y prompts. Promptfoo se prepara aparte, con proveedor local de coste cero, sin alterar Node ni dependencias del motor. Controles locales y un crítico LLM no equivalen a verificación factual ni a calidad audiovisual demostrada. Ver [docs/editorial.md](docs/editorial.md).

## Análisis editorial de tendencias

`trends analyze` reutiliza `openai-text` y `createSession` para clasificar metadatos por lotes, agrupar temas y proponer diez ideas en español para cartoon 2D. No envía estadísticas al modelo ni calcula puntuaciones de rendimiento. Prompts versionados, respuestas estructuradas y referencias comprobadas evitan que el modelo ejecute acciones o invente URLs. Muestra un plan gratuito sin `--allow-spend`; los costes, incluso los de fallos facturados, siguen el guardián existente. Los informes y las respuestas cacheadas tienen retención ligada a las fuentes, separada de la caché creativa. Ver [docs/trends.md](docs/trends.md), incluidas las limitaciones de retención externa y revisión editorial. No se modifica la hoja de ruta oficial.

## Qué no se hará todavía

Sistemas multiagente, *fine-tuning*, embeddings o pgvector e infraestructura distribuida. Se reconsiderarán cuando haya datos que lo justifiquen; por ejemplo, embeddings cuando la búsqueda de memorias por texto deje de ser suficiente.
