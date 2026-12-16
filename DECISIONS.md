# Registro de decisiones

Formato: contexto → decisión → consecuencias. Las decisiones no se borran; si cambian, se añade una nueva que reemplaza a la anterior.

## D-001: Proyectos declarativos en JSON con esquema versionado
- **Contexto:** el código original mezclaba el contenido del vídeo de la Tierra con la lógica de render. Hay que producir muchos vídeos de temáticas distintas, y en la fase D el LLM debe poder generarlos.
- **Decisión:** cada vídeo es `projects/<id>/project.json`, validado con JSON Schema (ajv) más reglas semánticas, con `schemaVersion`.
- **Consecuencias:** un LLM puede producir proyectos y el validador los rechaza si son incorrectos. Las animaciones se expresan como datos con un lenguaje de expresiones seguro, no con código.

## D-002: Lenguaje de expresiones propio en lugar de `eval` o JavaScript
- **Decisión:** `core/expr.js` analiza aritmética, variables y una lista blanca de funciones, sin acceso a propiedades. Las búsquedas usan `Object.hasOwn`, para que `constructor` o `__proto__` no resuelvan nada.
- **Consecuencias:** un proyecto, aunque lo escriba un LLM, no puede ejecutar código. No hay operadores ternarios ni de potencia; se usan `clamp`, `ease`, `lerp`, `pulse` y `pow`.

## D-003: Orquestador propio y ligero con caché por contenido
- **Alternativas:** Make, Turborepo o motores de *workflows* (Temporal, Airflow).
- **Decisión:** un DAG en un solo proceso, con claves hash de las entradas, la versión del paso y las salidas de sus dependencias.
- **Consecuencias:** sin infraestructura y reanudable. La regeneración selectiva es exacta. Si se necesitara distribución, la interfaz de pasos permite trasladarlos a una cola.

## D-004: Render por fotograma en canvas y ffmpeg por tubería
- **Decisión:** se mantiene `@napi-rs/canvas` y la salida RGBA va a ffmpeg (`libx264`). Los subtítulos ASS se queman en el mismo paso y el audio se combina sin recodificar el vídeo.
- **Consecuencias:** es determinista (la regresión es píxel a píxel) y cuesta 0 €. Unos 40-130 s por vídeo en CPU.

## D-005: Persistencia detrás de un puerto; JSONL solo para el prototipo
- **Decisión:** el motor usa `store.append/list/put/get/all`. El driver local se usa ahora; Supabase llegará en la fase C sin tocar el motor.
- **Consecuencias:** hay que migrar los datos locales cuando se active Supabase (hay una herramienta prevista). Sin pgvector ni embeddings hasta que exista una necesidad demostrable.

## D-006: Gasto bloqueado por defecto
- **Decisión:** un coste desconocido o no autorizado no se ejecuta. Los proveedores de pago son *stubs* hasta su integración autorizada. Límites por proyecto, por ejecución (5 €) y mensual (100 €).
- **Consecuencias:** ningún flujo puede generar costes por accidente. Integrar un proveedor exige configurar su precio de forma explícita.

## D-007: Los modos de IA generan recursos antes del render
- **Decisión:** `ai-image`, `ai-animate` y `ai-clip` piden sus recursos en `assets.generate`, con caché y presupuesto, y se dibujan con los motores `still` y `clip`.
- **Consecuencias:** el render nunca llama a la red. Un recurso de IA ya pagado no se vuelve a pagar mientras su clave no cambie.

## D-008: Edge TTS como voz por defecto
- **Contexto:** el proyecto original ya lo usaba. Es gratuito, no requiere cuenta y da tiempos por palabra (karaoke).
- **Riesgo:** es un servicio no oficial y podría dejar de funcionar.
- **Mitigación:** el TTS es un proveedor intercambiable y su caché es persistente por frase.

## D-009: Scripts originales conservados como referencia
- **Decisión:** `graphics.cjs`, `render.cjs` y los demás no se modifican. Se pueden ejecutar con `npm run legacy:*`. Los comandos `npm run render`, `render:graphics` y similares apuntan ya al motor nuevo.
- **Consecuencias:** las pruebas de regresión comparan con sus salidas (hashes en `tests/fixtures`). Se podrán retirar cuando el propietario lo apruebe.

## D-010: Mezcla con marcas de tiempo regeneradas
- **Contexto:** con `loudnorm`, el audio salía unos 38 ms más corto de lo que pide el timeline, porque el filtro desplaza las marcas de tiempo. El problema apareció al validar la fase B.
- **Decisión:** se añade `asetpts=N/SR/TB` tras `loudnorm` y `apad` hasta la duración exacta antes de recortar con `-t`. `audio.mix` pasa a la versión 2.
- **Consecuencias:** la duración del audio es exacta en todos los modos de mezcla. Las cachés de mezcla se regeneraron solas.


## D-011: Persistencia Supabase local-first con cola de salida
El almacén local sigue siendo la fuente operativa; Supabase (PostgREST vía `fetch` nativo) se replica mediante una cola (`_outbox`, un fichero atómico por operación, escrita antes que el dato local). Solo tres tablas: `projects`, `runs`, `cost_entries`. Las migraciones de `supabase/migrations` son la fuente de verdad del esquema. Ids estables + upsert/insert-ignore dan idempotencia; triggers en BD impiden que una sincronización antigua pise un estado final.

## D-012: Operaciones de pago exigen sincronización remota
Con el driver Supabase, una operación de pago se bloquea si la sincronización falla, si se usa `--offline` o si el equipo no es el ejecutor de pago (`STUDIO_PAID_EXECUTOR=true`). `--offline` solo permite operaciones gratuitas. Limitación documentada: el presupuesto se comprueba sobre una instantánea del libro, por lo que NO garantiza un tope global bajo concurrencia; por ello solo un ejecutor puede gastar. Las reservas atómicas quedan para más adelante.

## D-013: Costes desconocidos nunca son cero
Un coste sin importe conocido se guarda con ambos importes NULL (`cost_status=unknown`), bloquea nuevos gastos hasta resolverse (`resolves_id`) y los intentos fallidos con cargo se registran (importe real o, si no se informa, la estimación). El libro es inmutable (solo select/insert para `service_role`; triggers bloquean update/delete/truncate). La clave secreta solo vive en `.env` (ignorado) y se redacta en logs y errores.

## D-014: OpenAI como proveedor de texto e imagen (tarifas por tokens)
`openai-text` (tipo `llm`) y `openai-image` se registran en el registro de proveedores existente con la misma política que ElevenLabs (caché por contenido, reintentos solo sin cobro posible, clave redactada). Las imágenes se diseñan por capas (PNG + manifiesto `layers.json`) para el futuro motor de animación 2D. Modelos: `gpt-6-luna` y `gpt-image-2.6-flare`; las tarifas oficiales por millón de tokens están en `studio.config.json` (1 USD = 1 EUR, conservador) y las estimaciones de salida de imagen son cotas superiores por calidad y tamaño, a calibrar con `usage` tras las primeras generaciones reales. Un proveedor sin tarifa sigue bloqueado por el guardián de presupuesto (D-013).

## D-015: Producción automática sobre el orquestador existente
`produce` no crea un motor nuevo: genera un `project.json` con bloque `production` y delega en `runWorkflow`. Un paso `animation.render` (motor de capas) sustituye a `video.render`/`video.preview` solo en proyectos `layers` (override en el registro; los pasos originales y sus claves de caché no cambian). El presupuesto se comprueba en conjunto antes de gastar y el límite por proyecto del guardián cubre el resto. Sin animación esquelética ni nuevos proveedores.

## D-016: Planificación guiada por escenas, no por personaje
Un personaje que cambia de expresión ante varios fondos no representa la narración de un vídeo de curiosidades. `produce` planifica *beats* de 2-3 s (15-20 por vídeo), cada uno con su propia ilustración completa derivada literalmente de la frase narrada (qué se ve, qué elementos, emoción, plano, foco de cámara). Una escena del proyecto por beat mantiene imagen y voz sincronizadas sin alinear palabra a palabra. No hay mascota: solo `entities` justificadas por la narración. El presupuesto decide el número de beats (≥ 15) y la calidad de cada imagen (medium para gancho y final; low para el resto), y la decisión se guarda para que reanudar no cobre dos veces. Las reglas editoriales (variedad de planos, gancho ≤ 3 s, visuales no repetidos) se comprueban por código, con un reintento de reparación; nada es específico de un tema.

## D-017: Investigación pública modular, sin métricas derivadas
La investigación se ejecuta mediante `trends`, fuera del motor audiovisual y sin LLM. El primer adaptador usa YouTube Data API v3. Conserva una única instantánea por identificador con contadores originales exactos, campos ausentes `null` y formato Short sin verificar. La consulta en dos idiomas se registra como procedencia, no como idioma confirmado del contenido. `top` ordena por reproducciones sin calcular viralidad. Las reservas de cuota son locales y previas a cada intento, con cupos separados y bloqueo por almacén; no garantizan un límite entre máquinas. La réplica utiliza colecciones propias y no bloquea la sincronización del presupuesto de producción si falta su migración. TTL de 29 días con borrado físico al ejecutar comandos y sincronizar, incluida la cola/cuarentena. Sin planificador, el mantenimiento manual y la gestión de copias/exportaciones son necesarios para no superar los 30 días de las políticas de YouTube. No se modifica la hoja de ruta oficial.

## D-018: Capa editorial opcional con caché vinculada a las fuentes
Se añade `trends analyze` sobre los metadatos ya investigados, sin cambiar `research` ni el DAG audiovisual. El LLM existente recibe títulos y extractos disponibles, nunca estadísticas. Clasifica relevancia y viabilidad cartoon 2D, consolida temas y posibles duplicados con contexto acotado y propone diez ideas propias con referencias comprobadas. El análisis se identifica como juicio editorial de AI Video Studio, no como métrica o evaluación de YouTube. No se generan guiones, ni se promete detección semántica exhaustiva o verificación factual. Se reutilizan las sesiones y el libro de costes; la previsualización es gratuita y las llamadas nuevas exigen `--allow-spend`. Un ámbito de caché editorial y los informes locales caducan con la fuente más próxima a vencer; los registros financieros no contienen metadatos de fuentes. La retención del proveedor externo no puede garantizarse con `store:false` y debe ser compatible antes del uso real. Las descripciones remotas requieren una migración local separada, que no se aplica durante la implementación. La hoja de ruta oficial permanece intacta.

## D-019: Voz e interpretación por producción, como datos estructurados
`produce` acepta `--voice` y `--voice-model`. Por defecto se mantienen la voz y el modelo de `.env`, y ambos se guardan en el estado de la producción. El director creativo no escribe etiquetas: elige por escena una `delivery` de un vocabulario cerrado (emoción, entonación, pausa y hasta dos palabras de énfasis de la propia frase). El motor la compila en etiquetas de audio solo para los modelos que las entienden (Eleven v3 y v4). La continuidad entre clips usa `previous_text`/`next_text` solo donde existe (v4 y v2, no v3). El texto de la escena sigue siendo el subtítulo: las palabras temporizadas se devuelven sobre el texto original y una discrepancia es un error, nunca una suposición. Los planes y proyectos sin `delivery` generan peticiones idénticas a las anteriores, así que la narración en caché no se vuelve a cobrar. Las capacidades por modelo (v3: estabilidad 0/0,5/1 y sin velocidad) siguen la documentación oficial y se tratan de forma conservadora. La hoja de ruta no cambia.


## D-020: Publicación OAuth en el canal propio, privada y verificada
La publicación usa un módulo nuevo (`studio/youtube/`) con OAuth de aplicación de escritorio, *loopback*, PKCE y `state`. El cliente con clave de API de tendencias no cambia. Los tokens y las sesiones de subida viven en `.secrets/`, nunca en el almacén ni en Supabase, y no se imprimen. Toda subida verifica en vivo que el canal autorizado es el configurado. Visibilidad, audiencia infantil y declaración de contenido sintético se envían siempre de forma explícita: la visibilidad es privada por defecto, y las dos declaraciones no tienen valor implícito. `publish` simula por defecto y solo sube con `--apply`. La subida reanudable se recupera de fallos e interrupciones sin duplicar el vídeo, y la publicación se registra localmente; replicarla en Supabase requeriría una migración autorizada.

## D-021: Guiones escritos por personas en `produce`, con el mismo contrato que el plan
`produce --storyboard` acepta un plan escrito a mano con el mismo esquema que devuelve el LLM, así que el resto del flujo (ilustraciones, proyecto, narración, render y verificación) no distingue ambos orígenes y no hay casos especiales. No se hace la llamada de planificación. Se mantienen las reglas editoriales comprobadas por código, salvo el objetivo de palabras de `--seconds`. Los límites son más amplios (30–120 s, 10–40 beats) porque el autor decide la duración. `--only` permite probar el estilo con unas pocas ilustraciones antes de pagar el resto. El presupuesto y el guardián no cambian: se usan cotas superiores de precio, y una simulación no escribe nada.

## D-022: Conocimiento reutilizado y narración completa antes del storyboard

`script` incorpora guías MIT adaptadas de ManimVox y animation-skills, con documentos fijados por commit, licencias y SHA-256. No integra sus motores ni ejecuta skills externas. Una biblioteca local versionada distingue ejemplos de calibración de fuentes factuales: `la-vida-recordada` es el negativo indicado por el usuario y el positivo inicial es sintético, sin aprobación de publicación. La narración completa se guarda antes de evaluarla; se exige revisión local y crítica semántica aprobadas antes de segmentar la voz literalmente en `PLAN_SCHEMA`. El renderizador y la entrega a `produce --storyboard` no cambian. Caché, presupuestos y costes reutilizan los servicios existentes. Prompts, referencias, evaluaciones, respuestas y aprobaciones quedan vinculados por hashes; editar el conjunto exige revisar de nuevo. Promptfoo se prepara como paquete de desarrollo independiente con Node 24.15+, proveedor local y configuración sin llamadas de pago; el motor conserva Node 20 y su árbol de dependencias. Se valida con simulaciones de texto, sin afirmar mejoras audiovisuales aún no observadas ni modificar la hoja de ruta oficial. Ver [docs/editorial.md](docs/editorial.md).

## D-023: Voz independiente del montaje y adaptadores audiovisuales selectivos

El rechazo humano de `la-vida-recordada-v2` se conserva como referencia negativa permanente, con hashes de sus artefactos intactos. Se corrige la acumulación de luces sin intervalo del director; el perfil minimalista elimina overlays cinematográficos. Los guiones dirigidos nuevos solicitan una toma TTS continua con alineamiento por palabras: los cortes no cambian la petición ni añaden relleno. Los proyectos antiguos mantienen su modalidad y sus claves de voz. Se portan componentes MIT revisados de GiveMotion (subtítulos equilibrados, composición y revisión) y Schu (poses, expresiones y cinemática) a capas opcionales del motor. Motion Canvas se prepara como exportador vectorial independiente, sin instalarlo ni afirmar paridad de render. El crítico exige entretenimiento, curiosidad, originalidad y desenlace, además de coherencia. Una demo real de 14,27 s reutiliza audio existente y SVG programáticos, sin APIs ni regeneración de recursos. La suite conserva las regresiones píxel a píxel de Tierra. La hoja de ruta oficial y main no cambian. Ver [docs/editorial-audiovisual.md](docs/editorial-audiovisual.md).

## D-024: Catálogo declarativo de recursos y contrato de escenas

La demo `editorial-demo-local-1797368905051` queda como referencia positiva permanente (`editorial/visual-references/plotrush-approved-v1`, con hashes y fotogramas; `tests/editorial.visual-regression.test.js` compara píxeles). Sus capacidades se generalizan en `studio/catalog/`: un catálogo versionado (personajes, expresiones, poses, acciones, objetos y escenarios) y un contrato `plotrush-catalog` que la IA rellena sin tocar el renderizador. `validateStory` rechaza antes de renderizar cualquier acción, recurso o escenario desconocido y cualquier palabra fuera de la narración. Las acciones se anclan a palabras de la narración (`when.word`) y se resuelven con los tiempos reales de `narration.alignment`, igual que los subtítulos. `produce --storyboard` detecta `kind: plotrush-catalog` y delega en `produceCatalog`, que conserva presupuesto, ledger y caché (con `--offline` nunca autoriza gasto) y puede reutilizar una grabación existente (`recording`) solo si coincide palabra por palabra. Motion Canvas es un backend opcional (`tools/motion-canvas-backend`); su render real se comprobó con Node 20 y Chrome local. Segunda demo: `projects/egypt-catalog-demo` (momificación, 2 personajes, 3 escenarios, 32 acciones, 16,9 s, 0 €). `main` no cambia.

## D-025: Contrato v2 de dirección audiovisual

La demo `egypt-catalog-demo` se registra como referencia técnicamente válida pero creativamente insuficiente (`editorial/visual-references/catalog-demo-v1-technical-only`, con veredicto y carencias en `manifest.json`; no entra en `editorial/library/` para no invalidar cachés ya pagadas). La referencia positiva sigue siendo `plotrush-approved-v1`. El contrato `plotrush-catalog` versión 2 (el v1 sigue válido) añade: planos (`wide|medium|closeup|detail`), ángulos, movimientos y cortes por rango de palabras (`shots`, con cámara real por plano); vestuario por contexto (`outfit`, accesorios); capas de profundidad y apoyos (`layer`, `support`: suelo, superficie de otro objeto, pared o aire con metáfora); interacción objeto-personaje (`take|place|give`, con la mano como canal); `purpose`, `intent` e `illustrates` (rango de palabras que la acción representa); diagramas explicativos (`flow|compare|cycle|meter|barrier`) y textos solo si son términos, cifras o citas dichas por la narración. `studio/catalog/director.js` aplica estas reglas de forma genérica (sin patrones de tema) y falla con códigos `CATALOG_*` que explican cómo corregir. Cada objeto del catálogo declara `base` (borde inferior del dibujo) para apoyarlo sin flotar. `catalog.render` sube a versión 2 y su clave incluye `director.js` y `schema.js`. El backend Motion Canvas no soporta diagramas ni cámara dinámica (`MOTION_CANVAS_UNSUPPORTED`): las escenas v2 usan el backend `layers`. `catalog context|schema|validate` expone el contrato para que Claude Sonnet dirija mediante el storyboard. Demo v2: `projects/catalog-directed-demo` (mismo audio, 16,9 s, 3 escenarios, 15 acciones, planos y cortes distintos, 0 €).
## D-026: Parte 2 de «reflejo» y extensiones genéricas del motor

La Parte 2 («El cuaderno detrás del espejo») usa solo el apartado definitivo de `parte-2-definitiva.md` (157 palabras, 875 caracteres, una toma ElevenLabs, estimación 0,175 €). La propuesta anterior (`reflejo-dos.json`) queda como versión histórica. Extensiones genéricas (sin casos especiales): manos delantera y trasera por actor (`params.hand`), segundos de pausa hasta 3, títulos con anclaje a bordes de palabra (cuenta atrás exacta), `score.hits` (golpes, páginas, puerta, agudo) y `score.swell`, temblor de cámara (`tremor`), plano cenital (`top`) y reprise de un fragmento archivado (`performance.reprise`, `ya-casi`) que sustituye la cita en la toma antes de añadir pausas. `narration.sync` sube a v2, `audio.mix` a v3 y `catalog.render` a v4; la Parte 1 mantiene su salida de audio. Conflicto resuelto: el documento dice camiseta gris, pero se conserva exactamente el diseño de la Parte 1 (coral `#C75C52`). La instrucción «voz muy baja» de la escena 7 no se puede controlar en ElevenLabs y no se vocaliza. Parte 3 queda como borrador sin producir. Receta en `editorial/series/reflejo/produccion-parte-2.md`.

## D-027: Pulido HD r3 y normalización maestra

La entrega `reflejo-parte-2-hd-r3` conserva r2 y reutiliza la toma TTS existente. Los SVG de la foto, el cuaderno, los objetos y los escenarios mejoran contraste, siluetas y profundidad; las expresiones y miradas se marcan por palabra en el storyboard. El conteo visual 1–2–3 se ancla a «uno», «dos» y la pausa muda. `audio.mix` v4 aplica EBU R128 en dos pasadas solo a mezclas de catálogo con `mix.loudnorm=true`, objetivo −15 LUFS y −1,5 dBTP; vuelve a fijar PTS y duración y conserva el intervalo silencioso. La opción CLI `--loudnorm` activa esta ruta para storyboards de catálogo. `quality.verify` v3 estima la ganancia maestra por entorno de palabra antes de descontar el score; antes lo restaba a ganancia unitaria y daba falsos rechazos tras normalizar. Pruebas comprueban LUFS, true-peak, silencio, rechazo de voz ausente y score escalado. El MP4 final midió −15,3 LUFS y −1,2 dBFS true-peak, sin saturación. No genera audio ni incurre en coste de proveedor.
