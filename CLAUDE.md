# CLAUDE.md: guía para agentes de desarrollo

Este archivo orienta a Claude (u otro agente) cuando **desarrolla** AI Video Studio. No confundir con las *skills* funcionales que ejecuta la aplicación (ver [SKILLS.md](SKILLS.md)).

## Reglas del propietario (no negociables)

- No contratar servicios, no hacer llamadas de pago y no desplegar infraestructura externa sin autorización expresa. Presupuesto operativo máximo: 100 €/mes.
- No eliminar capacidades existentes. Los scripts originales siguen funcionando mediante `npm run legacy:*`.
- Implementar de forma incremental: validar cada fase (pruebas, regresiones, documentación, pendientes y demostración real) antes de pasar a la siguiente.
- Priorizar un producto funcional sobre una arquitectura teóricamente perfecta. Todavía no se usan multiagente, *fine-tuning*, pgvector ni embeddings.
- El LLM nunca ejecuta comandos ni modifica el código del motor: solo produce acciones estructuradas y validadas.
- No hacer commits sin permiso del propietario. Comunicarse en español.
- Mantener la documentación al día durante el trabajo, no solo al final.

## Mapa del código

```
studio/
  cli.js                  entrada: run/status/validate/list/skills/providers/costs/runs
  orchestrator/           DAG de pasos, caché por hash, reanudación, bloqueo, presupuesto, registro de ejecuciones
  steps/                  skills funcionales (un archivo por paso; index.js = registro y orden)
  project/                project.schema.json (versionado) + load.js (validación semántica y valores por defecto)
  visual/                 compositor, componentes declarativos, motores (graphics/still/clip + modos IA)
  providers/              adaptadores TTS/ASR/imagen/vídeo (los de pago son stubs)
  store/                  puerto de persistencia (local JSONL/JSON; Supabase en la fase C)
  cost/                   límites de gasto y registro de costes
  core/                   utilidades compartidas: errores, expresiones seguras, ffmpeg, hashes, reintentos, subtítulos
projects/<id>/project.json   un vídeo = un proyecto (ningún contenido en el motor)
tests/                    unit, workflow, regression (+ fixtures con hashes de referencia)
tools/                    utilidades de mantenimiento (migración de cachés antiguas)
```

## Comandos

- `npm test`: ejecuta todas las pruebas (unos 2 minutos; la regresión renderiza fotogramas).
- `npm run test:unit`: ejecuta solo las pruebas unitarias.
- `node studio/cli.js validate <id>`: valida un proyecto antes de renderizarlo.
- `node studio/cli.js run <id> --preview`: genera composiciones estáticas para revisarlas visualmente.
- `node studio/cli.js status <id>`: muestra qué pasos se ejecutarían.

## Convenciones

- CommonJS y `'use strict'`. Node 20. Sin TypeScript por ahora.
- **Errores:** usar siempre `StudioError(code, message, { hint, retryable, cause })`. Los códigos van en MAYÚSCULAS y son estables. Nunca hay que adivinar en silencio: si un dato no cuadra, se falla con un mensaje claro.
- **Expresiones de los proyectos:** pasan por `core/expr.js`, un analizador propio sin `eval`, sin acceso a propiedades y con una lista blanca de funciones. No ampliarlo con nada que permita ejecutar código.
- **Pasos:** cada uno exporta `id`, `version`, `title`, `description`, `permissions`, `cost`, `deps`, `enabled`, `key`, `outputs`, `estimate` y `run`.
  - Si cambia la salida de un paso para las mismas entradas, **hay que incrementar `version`**. Eso invalida las cachés.
  - `key()` debe incluir todo lo que afecta a la salida y nada más.
- **Subtítulos:** el texto del usuario se escapa con `escapeAss` (impide inyectar etiquetas `{...}` y `\N`).
- **Escrituras atómicas:** se escribe en `*.partial` y después se renombra.
- **Contenido:** cualquier dato de un vídeo concreto va en `projects/`. Si un vídeo necesita algo nuevo, se añade un componente o una opción **genérica** al motor y al esquema, nunca un caso especial.

## Antes de terminar un cambio

1. `npm test` en verde. Las pruebas de regresión deben seguir dando píxeles idénticos en Tierra.
2. Si se tocó audio o vídeo, renderizar al menos un proyecto y revisar `verificacion.json` y los fotogramas de revisión.
3. Actualizar ARCHITECTURE.md o DECISIONS.md si cambia el diseño, y ROADMAP.md si cambia el estado de una fase.


## Supabase (persistencia remota)
- Copiar `.env.example` a `.env` (ignorado por Git). Nunca usar la clave publicable en el servidor ni imprimir `SUPABASE_SECRET_KEY`.
- Comandos: `npm run studio -- store status|sync|backfill [--dry-run|--apply]`. Las migraciones se aplican solo con autorización; el esquema se cambia únicamente con nuevas migraciones.
- Tests: `npm test` (mock PostgREST, sin red). `npm run test:supabase:live` es opcional y solo con `SUPABASE_IT_*`.

## ElevenLabs (narración de pago)
- Variables `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID` solo en `.env`; nunca imprimirlas. Precio en `studio.config.json` (`pricing.elevenlabs`, EUR por carácter).
- Los tests usan HTTP simulado (`tests/elevenlabs.test.js`): nunca llamar a la API real ni gastar créditos sin autorización.
