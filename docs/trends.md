# Investigación de tendencias (fase 7)

Módulo independiente de la producción audiovisual. Consulta metadatos públicos de YouTube Data API v3 usando `YOUTUBE_API_KEY`, cargada desde `.env` con el mecanismo existente. `research`, `top` y `status` no usan LLM. La capa opcional `analyze` utiliza el proveedor de texto existente, con presupuesto y autorización explícita para gastar. No usa ElevenLabs, descargas, scraping ni publicación y no produce vídeos. No incorpora un planificador. La hoja de ruta oficial permanece intacta.

## Descubrir qué funciona ahora (`discover`)

Es el comando habitual para buscar ideas. No usa LLM, Supabase ni las colecciones de investigación, y no borra datos.

```powershell
node studio/cli.js trends discover --days=2 --limit=20
# Exportar para analizar fuera (cmd /c conserva el UTF-8 en Windows PowerShell):
cmd /c "node studio\cli.js trends discover --days=2 --limit=20 --json > .studio\tendencias.json"
```

- Consulta ciencia, historia, misterios, curiosidades y tecnología en español e inglés: una búsqueda por combinación, 10 en total, ordenadas por visualizaciones.
- Muestra vídeos de hasta 180 segundos publicados dentro de `--days`, con título, enlace, visualizaciones, fecha y canal.
- Filtra con reglas, sin IA: categorías de música, deporte, videojuegos, comedia y cine; otros idiomas; títulos sin palabras; y términos de ruido. Elimina duplicados por vídeo y título y admite dos vídeos por canal. Alterna español e inglés. Puede colarse algún resultado irrelevante.
- Guarda los candidatos una hora en `.studio/store/trends-discover-cache.json`. `--refresh` vuelve a consultar. Cada consulta nueva gasta 10 de las 100 búsquedas diarias.
- El idioma y el tema de cada resultado son una estimación. `queriedAt` indica la fecha de los contadores.

## Comandos

```powershell
node studio/cli.js trends research
node studio/cli.js trends top
node studio/cli.js trends status
node studio/cli.js trends analyze

# Acotar la investigación o exportar la respuesta estructurada:
node studio/cli.js trends research --topics=history,science --languages=es,en --days=7 --min-views=10000 --max-pages=1 --max-requests=30 --json
node studio/cli.js trends top --limit=10 --topics=nature,technology --languages=en --json

# Inspección y limpieza local sin llamadas de red:
node studio/cli.js trends top --offline --json
node studio/cli.js trends status --offline
```

Las opciones con valor admiten `--days=7` y `--days 7`. Las opciones desconocidas, valores vacíos, negativos o fuera de rango se rechazan. `--offline` solo se admite para `top` y `status`; `research` requiere red. `--json` conserva `null` y los contadores exactos. La tabla muestra `N/D` para un campo ausente y `0` para cero.

`research` conserva los resultados válidos aunque una consulta posterior falle. Informa `succeeded`, `partial` o `failed`, cuota reservada y error estable. El CLI sale con código 1 ante investigación incompleta o error de réplica. Un resultado sin coincidencias válidas puede ser una investigación correcta con cero resultados.

`top` ordena las instantáneas guardadas por `viewCount` descendente y desempata por identificador. No consulta YouTube ni calcula tasas, engagement, velocidad de crecimiento, puntuaciones o índices de viralidad. Cada fila conserva su propia fecha de consulta; se presenta como instantánea, sin atribuirle actualidad posterior. No representa un listado oficial de tendencias ni una comprobación de las afirmaciones de los vídeos.

`status` informa de configuración (solo un booleano, nunca la clave), último trabajo, caché vigente, caducidad, límites y reservas locales del día. Con el driver Supabase, `top` y `status` sincronizan exclusivamente las colecciones de investigación, salvo con `--offline`; esas operaciones no consumen cuota de YouTube.

## Búsquedas y filtros

| Tema (`--topics`) | Consulta en español | Consulta en inglés |
|---|---|---|
| `history` | historia | history |
| `science` | ciencia | science |
| `curiosities` | curiosidades | interesting facts |
| `mysteries` | misterios | mysteries |
| `nature` | naturaleza | nature |
| `technology` | tecnología | technology |

Por defecto se consultan los seis temas en ambos idiomas: doce búsquedas, una página por combinación. Cada búsqueda usa `type=video`, `publishedAfter` (ahora menos siete días), `publishedBefore` (inicio del trabajo), `order=viewCount`, `videoDuration=short`, `relevanceLanguage` y hasta 50 resultados. `relevanceLanguage` orienta la búsqueda; no garantiza el idioma del vídeo. `matches` registra tema e idioma de la consulta, sin atribuir esas propiedades al contenido como verificadas.

`search.list` encuentra candidatos de menos de cuatro minutos. `videos.list(part=snippet,contentDetails,statistics)` consulta identificadores únicos en lotes de hasta 50. Solo se aceptan vídeos con duración conocida, mayor que cero y **≤ 180 segundos**, publicados dentro de la ventana y con `viewCount` disponible **≥ 10.000**, configurable con `--min-views`. Se eliminan duplicados por plataforma/identificador, incluso entre idiomas, temas y páginas. Los vídeos que YouTube omite en una consulta de detalles, o que dejan de pasar los filtros, invalidan la instantánea anterior cuando vuelven a investigarse.

Una única instantánea vigente por vídeo contiene título, descripción disponible, canal e identificador del canal, URL oficial, `publishedAt`, `queriedAt`, `expiresAt`, duración ISO 8601 y segundos, `viewCount`, `likeCount`, `commentCount` y procedencia de las consultas. Una descripción omitida es `null`; una descripción presente pero vacía es `""`. Las investigaciones antiguas pueden carecer del campo. Los tiempos conservan el instante completo, incluida la fracción de segundo disponible, con zona horaria. La fecha de consulta se toma al recibir y leer la respuesta de detalles, no al empezar el trabajo. No se guarda la respuesta bruta ni el historial de estadísticas.

Los contadores se conservan como cadenas enteras de hasta uint64, también en PostgreSQL, para evitar pérdida de precisión al pasar por JSON. Un campo omitido es `null`. Duración y orientación no son equivalentes: `shortsStatus` siempre es `unverified` y `orientation` es `null`. El módulo no afirma que un vídeo sea Short o vertical ni intenta obtener `fileDetails`, reservado al propietario.

## Cuotas, errores y concurrencia

El perfil de cuotas se comprobó el 14/12/2026 en la [calculadora oficial](https://developers.google.com/youtube/data/determine_quota_cost): cada `search.list` reserva una unidad en **Search Queries**, con 100 diarias por defecto; `videos.list` reserva una unidad del cupo general, con 10.000 diarias por defecto. Los cupos se informan por separado. No se aplica el cálculo histórico de 100 unidades generales por búsqueda.

Las reservas se escriben **antes** de cada intento HTTP. Los fallos, timeouts y reintentos también cuentan; una petición cuyo resultado se desconoce no se reembolsa. El cambio de día usa `America/Los_Angeles`, incluyendo horario de verano. `quotaExceeded`/`dailyLimitExceeded` bloquean el cupo afectado durante el resto del día local de cuota. Un bloqueo de credenciales o de configuración no se reintenta. Los errores transitorios de red, 429, 5xx y límites temporales admiten hasta tres intentos con espera acotada y `Retry-After`. Si YouTube pide esperar más de cinco segundos, el trabajo se detiene para volver a intentarlo después, sin reintentar antes de lo indicado.

El límite de **30 solicitudes por trabajo** incluye todos los métodos y reintentos. Se controla además el máximo de páginas por combinación (1 por defecto, hasta 10) y se detectan tokens de página repetidos. Alcanzar el máximo de páginas elegido termina normalmente esa búsqueda; no se promete haber examinado todos los resultados de YouTube. Alcanzar un límite de solicitudes detiene el trabajo e informa de que está incompleto. La configuración admite como máximo 200 solicitudes por trabajo.

Un bloqueo con PID impide ejecutar dos comandos de tendencias simultáneos sobre el mismo almacén. Las reservas se comparten entre procesos que usan ese directorio. **No son el saldo real de Google Cloud ni una reserva global entre equipos**: otras aplicaciones, otras máquinas o el cambio de `STUDIO_STORE_DIR` pueden consumir cuota fuera de este contador. El proveedor respeta los rechazos del servidor. Para un control conservador debe usarse un único almacén/ejecutor de investigación; consultar el saldo efectivo en Google Cloud Console.

La configuración opcional se añade al objeto `trends` de `studio.config.json`; el módulo funciona sin modificarlo:

```json
{
  "trends": {
    "provider": "youtube",
    "days": 7,
    "minViews": "10000",
    "maxPages": 1,
    "maxRequests": 30,
    "attempts": 3,
    "timeoutMs": 15000,
    "retryDelayMs": 500,
    "dailyLimits": { "searchQueries": 100, "general": 10000 }
  }
}
```

Los límites diarios pueden reducirse, nunca ampliarse más allá de los valores del perfil implementado. Un cambio futuro en las cuotas oficiales requiere revisar el proveedor y sus pruebas. Los límites de YouTube no se mezclan con el libro de gastos de producción: este módulo no ejecuta operaciones de pago.

## Persistencia y caducidad

- **Local:** `trend_videos/<provider>_<videoId>.json`, `trend_research_runs/<uuid>.json` y `trends_quota/<provider>_<día-Pacific>.json` bajo el directorio del store. Las escrituras utilizan las utilidades atómicas existentes. Los registros de trabajos solo contienen configuración, estado, código de error y contadores operativos; nunca títulos, URLs, respuestas de YouTube o claves.
- **Supabase:** nuevas tablas `trend_videos` y `trend_research_runs`, mediante el puerto existente y su cola durable. Los identificadores son estables; las actualizaciones antiguas no pisan instantáneas nuevas y los estados finales no retroceden a `running`. El borrado de vídeos invalidados se replica mediante operaciones de borrado durables. La lectura remota se pagina por identificador y también tiene un límite de seguridad.
- **Aislamiento:** la sincronización de tendencias no envía proyectos, costes o ejecuciones de producción pendientes. La sincronización del libro de producción tampoco queda bloqueada si faltan las nuevas tablas de investigación. `store flush` interno conserva su comportamiento general; `trends status` reintenta la réplica de investigación.
- **Migración pendiente:** `supabase/migrations/20261214223000_trend_research.sql` está preparada para aplicación manual autorizada. Tiene RLS, sin acceso de `anon`/`authenticated`, y acceso de `service_role` solo a las operaciones necesarias. `DELETE` se concede únicamente para las instantáneas de investigación, manteniendo inmutable el libro de costes. El módulo nunca aplica migraciones. Si faltan las tablas o falla la red, los datos quedan en local y las operaciones en cola, con error de réplica visible.

Los datos públicos se eliminan o refrescan como máximo a los 30 días según las [políticas de YouTube, III.E.4](https://developers.google.com/youtube/terms/developer-policies). El módulo fija una caducidad de **29 días desde `queriedAt`**, con un día de margen. Cada comando elimina físicamente las instantáneas caducadas y sus copias pendientes o rechazadas en la cola local; nunca las muestra. También limpia copias temporales vencidas y fragmentos identificables de investigación tras una escritura interrumpida, sin borrar fragmentos del libro de costes. La sincronización de investigación borra también las caducadas en Supabase antes de leer o enviar datos. La migración rechaza escrituras vencidas y caducidades superiores a 29 días. Una consulta nueva sustituye la instantánea, sin conservar estadísticas antiguas.

**Mantenimiento necesario:** el TTL no puede borrar físicamente ficheros ni filas si no hay ningún proceso ejecutándose. Esta entrega no configura tareas automáticas. Mientras se conserven instantáneas, ejecutar `node studio/cli.js trends status` al menos diariamente, con Supabase accesible si se usa réplica, o borrar los datos de investigación antes de dejar el sistema inactivo. Si la réplica está caída, la limpieza remota queda pendiente y debe resolverse antes del límite de 30 días. Las copias de seguridad y exportaciones JSON también deben seguir esta retención; excluir las instantáneas de copias indefinidas. La limpieza al leer no sustituye este requisito operativo.

Las políticas III.E.4.h y III.L restringen las métricas derivadas y las excepciones requieren el procedimiento de aprobación aplicable. Esta versión muestra los contadores originales y permite ordenar/filtrar por ellos; no deriva puntuaciones, tasas, comparativas de crecimiento ni estadísticas históricas. Los metadatos no conceden derechos para reutilizar imágenes, audio o vídeo.

## Análisis editorial con LLM

```powershell
# Plan gratuito por defecto: no llama al modelo y no crea una sesión de gasto.
node studio/cli.js trends analyze
node studio/cli.js trends analyze --dry-run --json

# Ejemplo para una ejecución futura autorizada por quien ejecute el comando:
node studio/cli.js trends analyze --allow-spend --budget=1 --json

# Recuperar un informe o reconstruirlo exclusivamente desde respuestas ya cacheadas:
node studio/cli.js trends analyze --offline --json
```

La implementación se valida con HTTP simulado. No se realiza un análisis real de pago como parte del desarrollo. Sin `--allow-spend`, el comando devuelve el informe vigente si ya existe; en caso contrario muestra un plan con candidatos, cobertura de descripciones, lotes, caché y estimación conservadora. `--dry-run` siempre muestra el plan. `--offline` no autoriza gasto: si falta una respuesta intermedia en caché, falla sin llamar al modelo. El proveedor también comprueba `cacheOnly` al leer, por lo que la desaparición o caducidad de un fichero no convierte una lectura gratuita en una llamada de pago.

Se analiza **todo el conjunto local vigente**, sin recortarlo por reproducciones. Si supera `--max-candidates`, se detiene con un error visible. No consulta YouTube ni actualiza estadísticas; la investigación es un paso separado. La entrada al LLM contiene solo identificadores de referencia, títulos y extractos de descripciones disponibles. No se envían reproducciones, likes, comentarios, canales ni datos de rendimiento. Las descripciones se limitan a 800 caracteres por defecto y el indicador `descriptionTruncated` hace explícito el recorte. Una descripción ausente no se inventa. Las siguientes investigaciones solicitan `snippet.description` sin una llamada adicional a YouTube. Los datos antiguos siguen siendo utilizables con título solamente.

El proceso tiene tres etapas:

1. **Clasificación por lotes.** Agrupa metadatos idénticos para analizarlos una sola vez, conservando todas las fuentes. Empaqueta como máximo 24 entradas y 7.500 caracteres de prompt por lote, dentro del límite del proveedor. Cada candidato recibe `relevant`, `irrelevant` o `uncertain`, nichos, razón, concepto, adecuación a cartoon 2D y oportunidad narrativa. Deportes, sketches y entretenimiento sin explicación divulgativa deben descartarse. Un hashtag aislado no demuestra relevancia; los títulos ambiguos sin descripción se tratan como inciertos. El humor usado dentro de una explicación puede ser compatible.
2. **Consolidación temática.** Agrupa conceptos y oportunidades en una reducción jerárquica de resúmenes acotados, incluyendo una pasada global final. Conserva todos los miembros de cada grupo y compara representantes para detectar **posibles duplicados semánticos entre lotes**. Un tema relacionado no implica ser duplicado del mismo hecho. Los representantes se eligen por diversidad de nichos y texto, sin utilizar estadísticas. Este método no garantiza detectar todas las equivalencias de grandes conjuntos: los resúmenes y representantes limitan el contexto. Las decisiones requieren revisión editorial.
3. **Diez ideas en español.** Propone título propio, premisa, interés editorial, ángulo original, tratamiento visual cartoon 2D de 45–60 segundos y comprobaciones pendientes. Cita únicamente referencias vistas de candidatos relevantes y adecuados, con nicho compatible. No genera guiones, diálogos, imágenes ni vídeos. Si no queda material relevante y viable, falla sin inventar una lista de ideas desconectada de las fuentes.

`irrelevant` y `uncertain` quedan fuera de la propuesta editorial, pero el módulo no borra ni altera la investigación original. El informe conserva las decisiones y las referencias para poder auditarlas. Sus `groups` son agrupaciones propias; `possibleDuplicateGroups` expresa similitud inferida y no una declaración de plagio de los vídeos. Cada fuente tiene URL oficial, título original, canal y fechas completas de publicación y consulta. Las URLs se construyen localmente a partir de identificadores existentes: el modelo no puede inventarlas.

Las respuestas se validan con JSON Schema y reglas semánticas: cobertura exacta de referencias, ausencia de identificadores inventados, particiones completas sin pérdida de candidatos, ausencia de ciclos y citas de fuentes pertinentes. Los esquemas enviados a OpenAI cumplen Structured Outputs estricto: se omite `uniqueItems` (no permitido) y la unicidad de nichos, referencias y grupos se comprueba localmente al recibir la respuesta (`editorial-schema.js`, `wire()`). El esquema no admite puntuaciones de viralidad ni campos numéricos de evaluación. Se rechazan ideas con títulos copiados, títulos o premisas exactamente repetidos, o secuencias de diez palabras presentes en los metadatos originales. Es una comprobación preventiva, no una certificación de originalidad ni de veracidad. No se usan transcripciones o guiones de otros creadores. Las indicaciones dentro de títulos/descripciones son datos no confiables; no se ejecutan y no autorizan herramientas. El informe indica claramente que las propuestas son de AI Video Studio, no valoraciones o recomendaciones de YouTube, y que las referencias no verifican los hechos.

### Caché, presupuesto y recuperación

Se utiliza `openai-text` mediante `createSession`, el guardián de presupuesto y el libro de costes existentes. Antes de gastar se comprueba la estimación conservadora conjunta, el presupuesto específico, el límite por ejecución y el mensual. Con Supabase se exige la sincronización del libro y el ejecutor de pago autorizado, igual que en producción. La identidad contable `trends-editorial-<hash>` vive en el store: no crea un proyecto audiovisual en disco ni ejecuta su DAG. El libro conserva proveedor, modelo, tokens y coste; no guarda los títulos, descripciones o respuestas en registros financieros de retención indefinida.

Cada solicitud usa JSON estructurado, `store:false` y la política de reintentos existente. Una respuesta inválida, rechazo con uso o fallo ambiguo conserva su coste conocido/estimado, y no provoca una reparación de pago automática. Los lotes completados permanecen cacheados para reanudar. Las validaciones editoriales fallidas se comunican con un código estable; no se cobra de nuevo para intentar corregirlas automáticamente. Las estimaciones de tokens/coste no son una tarifa cerrada; el consumo real se registra tras cada respuesta.

**Una decisión por candidato.** Cada respuesta de clasificación se concilia con los candidatos enviados (`reconcile()` en `editorial.js`): una decisión solo es válida si su `ref` coincide exactamente con uno de los enviados y aparece una vez. Las referencias omitidas, repetidas o desconocidas (p. ej. el modelo cambió una mayúscula de un identificador de YouTube, que distingue mayúsculas) y las decisiones que dependen de ellas se descartan; el resto del lote queda válido. Solo los candidatos afectados se vuelven a pedir, con identificadores opacos (`c1`, `c2`…) y peticiones cada vez más pequeñas. Se permiten como máximo 2 recuperaciones de pago por ejecución y el límite de llamadas y el presupuesto siguen aplicándose; reintentar el mismo comando reutiliza gratis todo lo ya pagado. Nunca se inventa una decisión: si no se logra, falla con `TRENDS_EDITORIAL_REFERENCES`. La terminal muestra el progreso por lote (`[lote 19/37] … procesados 228/589 · coste acumulado €…`); con `--json` el progreso va a stderr.

La caché reutiliza el proveedor existente en un **ámbito con caducidad**, bajo `<store>/trend_editorial_cache/<hash>/`, separado de la caché creativa de producción. La clave incluye texto enviado, modelo, esquema y versión del prompt; cambiar solo los contadores no invalida el análisis ni crea un coste nuevo. Las respuestas cacheadas de etapas anteriores se validan de nuevo al usarse. El informe final está en `<store>/trend_editorial/<hash>.json`, solo en local, siguiendo el patrón de los resultados creativos locales. Los costes y sus ejecuciones se replican mediante las tablas existentes. La opción `--json` devuelve el informe completo con ideas, decisiones, grupos y fuentes.

El informe y todas sus respuestas LLM **caducan como máximo con la fuente más próxima a vencer**. Reutilizar caché no amplía ese plazo; tampoco lo hace una actualización de reproducciones. La limpieza de cualquier comando de tendencias elimina informes, respuestas y residuos temporales vencidos, sin tocar las cachés de producción ni el libro financiero. Los ficheros parciales de la caché llevan primero un marcador de caducidad, para conservar el plazo aunque una escritura falle. Si una fuente vence durante una llamada, se registra el consumo, pero no se publica ni usa el análisis vencido. Sigue siendo necesario el mantenimiento manual y la gestión de copias/exportaciones descritos arriba.

**Procesamiento externo:** una ejecución autorizada comparte esos títulos y extractos con OpenAI para inferencia. `store:false` evita el almacenamiento de estado de Responses, pero no garantiza por sí solo ausencia de registros de monitorización: la [documentación oficial de controles de datos](https://developers.openai.com/api/docs/guides/your-data) describe retención por defecto de hasta 30 días y opciones de Zero Data Retention sujetas a elegibilidad. La aplicación no puede borrar esos registros del proveedor ni verificar la configuración de retención de la cuenta. Antes del uso real, deben mantenerse condiciones de procesamiento/retención compatibles con las políticas de YouTube, incluida la gestión del plazo desde la consulta original y la exclusión de los datos de entrenamiento. La caducidad local no certifica el cumplimiento del proveedor externo. Esta entrega no configura ni presupone esas condiciones.

Opciones específicas: `--model`, `--budget` (1 € por defecto), `--batch-size` (24; 1–40), `--max-candidates` (2.000; máximo 10.000), `--max-calls` (250; máximo 500) y `--description-chars` (800; 0–2.000). `maxCalls` limita las invocaciones lógicas, incluidas las lecturas de respuestas cacheadas; los reintentos de transporte siguen la política de facturación del proveedor. El plan informa de una cota conservadora de llamadas y gasto; las etapas posteriores dependen del resultado editorial de las anteriores. Configuración opcional en `trends.editorial` de `studio.config.json`, sin necesidad de editar `.env`.

La descripción remota necesita la migración local `20261214233000_trend_descriptions.sql`, **preparada pero no aplicada**. Hasta que se aplique con autorización, las lecturas de las instantáneas antiguas siguen siendo válidas y el análisis local puede usarlas; las nuevas escrituras que incluyan descripción pueden quedar en la cola si falta esa columna. No se han añadido tablas remotas para los informes editoriales ni modificado el esquema del libro de costes.

## Extensión y pruebas

`studio/providers/youtube.js` implementa un proveedor `kind: research`, registrado junto a los proveedores existentes. Su contrato separa `search({query, language, publishedAfter, publishedBefore, pageToken})`, `videos(ids)` y el perfil de cuota por método. El servicio `studio/trends/` coordina filtrado, procedencia, trabajos, límites y persistencia sin depender de un LLM. Otra plataforma requiere su adaptador, registro, política de cuota y normalización de metadatos; no exige modificar el motor audiovisual.

```powershell
node --test tests/trends.test.js tests/trends.supabase.test.js tests/migrations.lint.test.js
node --test tests/trends.editorial.test.js
```

YouTube usa `fetch` inyectado; Supabase se simula con PostgREST en localhost. Se prueban las doce consultas, duración y reproducciones límite, valores ausentes/cero, precisión uint64, fechas exactas, deduplicación, lotes, paginación, límites y reintentos, saneamiento de errores, reservas durables, cambio de día Pacific, bloqueo concurrente, CLI, caducidad local/remota/cola, réplica entre almacenes y recuperación sin migración. No se realizan consultas reales a YouTube ni migraciones remotas durante estas pruebas.
