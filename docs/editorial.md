# Inteligencia editorial: primera iteración

El flujo de `script` escribe la narración íntegra, la evalúa y solo entonces la divide en storyboard. Se reutilizan el proveedor de texto, caché, sesiones contables, presupuestos y contrato `PLAN_SCHEMA` existentes. La primera iteración mantuvo el renderizador y `produce`; las mejoras funcionales posteriores de voz, dibujo y revisión están en [editorial-audiovisual.md](editorial-audiovisual.md). La hoja de ruta oficial permanece intacta.

## Ruta declarativa desde Markdown aprobado

`produce --document=<archivo.md>` usa la ruta declarativa por defecto en proyectos nuevos con narración aprobada. Un proyecto existente conserva su ruta v2; `--declarative` crea automáticamente un proyecto separado con sufijo `-declarative`, conservando todos los artefactos anteriores. Solo copia respuestas de interpretación y evaluación cuyo prompt, esquema, modelo y hash sean compatibles. `--dry-run` estima el límite de coste sin llamadas; `--plan-only` con dirección cacheada (`--offline`) o gasto autorizado guarda dirección, inventario, storyboard v2 y preflight sin generar recursos ni voz. La ejecución real sigue requiriendo `--allow-spend` y presupuesto. `--offline` exige respuestas editoriales cacheadas.

La respuesta principal `markdown_direction` contiene escenas, citas literales de la narración, personajes, objetos, acciones e intención de cámara. El compilador local resuelve índices de palabras, posiciones, soportes, planos y transiciones, y pasa el v2 resultante por el preflight existente. El inventario sale de esa misma dirección; los recursos SVG se construyen localmente y los PNG usan el proveedor de imágenes existente solo tras autorización y preflight. El outfit de un personaje recurrente se recupera del episodio anterior cuando es inequívoco. Los espejos del catálogo con personajes visibles reciben una copia enmascarada y sincronizada. El renderizador, la locución continua, la caché, la contabilidad y el bloqueo factual siguen siendo los existentes.

El resolvedor local busca primero IDs exactos y aliases inequívocos del catálogo. Si el director usa un objeto como escenario, crea una variante de escenario sin alterar el objeto original. Los recursos ausentes se planifican como SVG seguros con formas compuestas según su categoría; los mapas y grupos de puntos son gráficos declarativos. Un PNG que no puede obtenerse por caché, presupuesto o proveedor se sustituye individualmente por SVG y se registra el motivo. `resource-resolution.json` conserva decisiones, recursos planificados, archivos creados y fallbacks; el preflight final se ejecuta con el catálogo materializado. La prueba offline de Madrid queda en `projects/madrid-semaforos-definitivo-declarative/offline-proof-v3/`: MP4 mudo de composición, hoja de contacto y manifiesto con 24 recursos y coste de API cero.

La ruta antigua `youtube-package` → `inventory` → `storyboard` y sus reparaciones permanece disponible para proyectos v2, pero deja de ser la ruta predeterminada de documentos nuevos aprobados. La nueva ruta todavía no infiere retrasos o anticipaciones de reflejos a partir de prosa libre: esas actuaciones continúan usando el storyboard v2 validado. La prueba local cubre compilación y sincronización simulada; aún falta una producción audiovisual real autorizada para juzgar su calidad final.

## Comandos

```powershell
node studio/cli.js script references
node studio/cli.js script draft "Un cuento sobre un reloj que cuenta pasos" --id=reloj-editorial --genre=fiction --dry-run
node studio/cli.js script show reloj-editorial
node studio/cli.js script evaluate reloj-editorial
node studio/cli.js script storyboard reloj-editorial --dry-run
node studio/cli.js script approve reloj-editorial
node studio/cli.js script produce reloj-editorial --dry-run
```

`draft` sin autorización muestra una estimación y no escribe archivos. Para una ejecución real futura se necesita `--allow-spend`; no se ha ejecutado durante la implementación. `--budget=1`, `--seconds=75` (45–110), `--language=es-ES`, `--model=...`, `--genre=explainer|fiction` y `--references=id1,id2` ajustan la planificación. El género por defecto es divulgación (`explainer`). Hasta tres llamadas de texto por borrador; no hay reparación de pago automática. El presupuesto incluye las cotas máximas de las tres etapas antes de empezar y el guardián vuelve a comprobar cada llamada.

`evaluate` sin `--allow-spend` ejecuta controles locales y consulta la evaluación vigente; no aprueba semánticamente por sí solo. Con autorización, realiza una crítica completa. `storyboard` exige una evaluación vigente y aprobada; sin autorización muestra el plan, con `--offline` solo usa caché existente. `draft --offline` también solo permite caché; nunca se combina con `--allow-spend`. Un fallo de caché no permite red. `--json` entrega los resultados estructurados.

Si una etapa se rechaza, el proceso termina con estado `needs_revision` y código 2, conservando narración, crítica y costes. Editar `narracion.json`, ejecutar `evaluate` con autorización y después `storyboard` permite iterar sin reescribir la voz aprobada. Para sustituir una idea o sus opciones se usa otro id o `draft --force`: los artefactos anteriores se archivan en `editorial-history/`. Reanudar el mismo borrador conserva las etapas válidas y la caché; cualquier cambio exige revisar y aprobar otra vez.

`show` enseña voz completa, motivos del rechazo, dirección, escenas, referencias y costes. `approve` registra la decisión humana; modificaciones de narración, evaluación, dirección, storyboard o biblioteca invalidan la aprobación. `produce` delega en el motor existente con ese `guion.json`, sin otra planificación LLM. Sigue disponible la aprobación manual de guiones antiguos que no tengan registros editoriales. La referencia negativa no cambia el funcionamiento de los proyectos antiguos.

## Conocimiento y biblioteca local

Las guías activas están en `editorial/skills/`: narrativa causal con promesa y desenlace, dirección artística con dispositivo visual y continuidad, y crítica editorial con evidencia textual. Son adaptaciones en español de **ManimVox** y de la skill Manim de **animation-skills**. Se aprovechan sus recetas de brief, arco, narración, revisión factual, temática, progresión visual y planificación; no se ejecutan sus herramientas.

Los documentos originales MIT, licencias completas, commits y hashes están en `editorial/vendor/`; [NOTICE.md](../editorial/NOTICE.md) identifica autores, alcance y exclusiones. La aplicación comprueba los hashes antes de utilizarlos. `vendor/**/SKILL.md` es documentación archivada, no instrucciones activas para agentes. No se incorpora código de los motores externos ni del puente Blender GPL.

Cada JSON de `editorial/library/` tiene id y versión, procedencia, `kind`, calidad, responsable y alcance de revisión. Se incluyen:

- `la-vida-recordada`: copia de calibración rechazada por indicación del usuario, con hash de su guion original. Este no se modifica. La crítica señala premisa sin resolución, afirmación de memoria sin evidencia y prosa fragmentada.
- `el-puente-de-papel`: cuento original sintético, aprobado únicamente como ejemplo de calibración técnica; no representa aprobación del usuario para publicar.
- `source-template.json.example`: plantilla para incorporar fuentes factuales con enlace HTTPS y evidencia revisada por un curador. Renombrar una copia a `.json` después de completar y verificar su contenido.

Los ejemplos **no verifican hechos**. La divulgación requiere un inventario `claims` con citas literales y fuentes `kind: source` seleccionadas mediante `--references`. No hay fuentes factuales verificadas incluidas de serie; una afirmación pendiente de verificar bloquea el storyboard. No se hace búsqueda factual automática. Los enlaces solos no prueban una afirmación: la revisión editorial y humana debe comprobar que la evidencia la respalda. Las fuentes y ejemplos deben ser propios, autorizados o de reutilización compatible; no importar aquí metadatos de YouTube sujetos a caducidad como memoria permanente.

Se seleccionan hasta seis referencias. Las fuentes aportan extractos acotados, los ejemplos solo fragmentos y lecciones. Si el contexto excede el límite del proveedor, se rechaza antes de llamar y se pide reducir las referencias. No se copian guiones: se comprueban pasajes literales de doce palabras frente a los ejemplos. Este control no detecta todo plagio ni sustituye la revisión humana.

## Producción autónoma desde Markdown

`produce --document=<ruta.md>` importa un documento y conecta interpretación, crítica narrativa, inventario de recursos, dirección de catálogo v2, validación y el productor audiovisual existente. No reemplaza ni modifica el renderizador. La evaluación narrativa y la validación audiovisual son etapas separadas; un storyboard inválido puede recibir un único intento de reparación estructural. Si una crítica cita texto fuera de la narración, el pipeline conserva la respuesta y hace un solo intento cacheable para resolver las citas mediante offsets y fragmentos verificables de la narración. La reparación no puede cambiar la evaluación, las puntuaciones ni eliminar objeciones; si no se puede validar, el flujo falla de forma explícita. El intento adicional respeta caché, modo offline y presupuesto, y se incluye en el máximo y estimación de llamadas. Las comprobaciones locales de citas, gancho, cierre y similitud textual normalizan Unicode, mayúsculas, puntuación y espacios sin relajar el requisito de que la evidencia corresponda a palabras de la narración.

El importador acepta Markdown de texto plano o episodios delimitados por `## Episodio 2: ...` / `## Parte 2: ...`. En el episodio elegido, los encabezados `### Narración aprobada`, `### Narración definitiva`, `### Narración final` o `### Narración por escena (texto para voz)` marcan la narración como inmutable. Encabezados de instrucciones creativas, dirección o puesta en escena quedan separados del texto hablado. Marcadores `[pausa 0.5 s]` y `[silencio 3 s]` se convierten en anclajes por palabra; acotaciones como `[voz muy baja]` y las comillas tipográficas exteriores de cada escena no se vocalizan. Si la narración no está marcada como aprobada, el modelo puede redactarla a partir del documento. Los límites actuales son 10 000 caracteres para el episodio y 5 000 para la narración.

La crítica es vinculante para narraciones generadas: si falla, se permite una sola revisión cacheada y presupuestada, seguida de una nueva evaluación; si continúa fallando, no se crea storyboard. Las narraciones marcadas como aprobadas nunca se reescriben y sus objeciones permanecen en la evaluación. `--accept-editorial-warnings` permite continuar solo si el usuario aprobó explícitamente la narración y los avisos son creativos/narrativos. Los errores locales y las objeciones de cuidado factual siguen bloqueando. La autorización y los avisos aceptados quedan registrados en `editorial.json` y `evaluation.json`; el flag no omite límites de coste, seguridad, integridad de recursos, validación de storyboard ni controles audiovisuales.

El título explícito del episodio en Markdown prevalece sobre títulos antiguos de la metadata de serie. La continuidad heredada se limita a identidad estable y recursos del episodio anterior; no se envían títulos ni fragmentos de narración anterior al crítico o al director.

### Excepción editorial explícita (`--editorial-override`)

Para una narración marcada como aprobada que el crítico rechaza, `--editorial-override` permite producir **un vídeo privado de revisión**. Solo existe con `--document` y falla con `EDITORIAL_OVERRIDE_APPROVED_ONLY` si la narración no es aprobada. Comparado con `--accept-editorial-warnings`, también tolera las objeciones de cuidado factual pendientes de verificar y los errores locales `claims` (citas de afirmaciones no literales) y `factualCare` (afirmaciones sin fuente), que son metadatos de verificación y no cambian el texto.

- Siguen bloqueando: contrato local (gancho, cierre, duración, acotaciones, rechazo previo, copia de ejemplos), ausencia de evaluación semántica, presupuesto, `--allow-spend`/`--offline`, seguridad, integridad de recursos, validación del storyboard y controles audiovisuales.
- La narración y las instrucciones creativas no se modifican; `evaluation.json` conserva `passed: false`, todas las objeciones y puntuaciones, y añade `productionGate.basis = user-editorial-override`.
- `editorial.json` registra `editorialAuthorization` (`flag`, fecha, hash de narración, avisos aceptados, objeciones factuales pendientes y estado de publicación). La fecha se conserva al reanudar con la misma evaluación.
- Si quedan objeciones factuales, se escribe `projects/<id>/publication-block.json` y `youtube publish` rechaza el vídeo con `YOUTUBE_PUBLICATION_BLOCKED`; `--force` no lo levanta. Se retira solo cuando una nueva evaluación sin excepción pasa.
- La evaluación y demás etapas con caché válida (misma entrada, modelo y esquema) se reutilizan sin nuevas llamadas.

```powershell
node studio/cli.js produce --document=editorial\historias\madrid-semaforos-definitivo.md --id=madrid-semaforos-definitivo --budget=1 --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --editorial-override --allow-spend --loudnorm
```

### Respuestas incompletas y presupuesto del storyboard

El `--dry-run` de Markdown no construye ni estima una revisión de narración expresamente aprobada; sigue estimando la interpretación (metadatos), la evaluación y las posibles reparaciones. Para los costes usa el esquema, las instrucciones del sistema, el texto de entrada y la reserva de salida de cada etapa. Las entradas que aún no existen (p. ej., una crítica o un inventario nuevo) son aproximaciones en el plan; el presupuesto acumulado se comprueba con la petición real antes de cada llamada.

Las peticiones nuevas conservan las instrucciones del episodio en Markdown sin recortes y separan las indicaciones de interpretación del texto hablado. La revisión usa referencias narrativas y fuentes; inventario y storyboard usan referencias audiovisuales; el paquete de YouTube usa sus guías de empaquetado y SEO, y la de retención solo si se aporta una exportación. Las salidas anteriores trazadas pueden reutilizarse si coinciden los hashes del prompt anterior, el esquema y el modelo.

En `studio.config.json`, `editorial.stageTokenLimits.<etapa>` admite `maxInputTokens` y `maxOutputTokens`. Por ejemplo, `editorial.stageTokenLimits.storyboard.maxInputTokens: 24000`. El límite de entrada predeterminado es 12 000 para las etapas de texto y 24 000 para storyboard, reparación y reintentos. Los nombres específicos (p. ej., `storyboard-repair`) pueden sobrescribir el valor de `storyboard`; el flag de salida del CLI tiene prioridad. Si se supera un límite, se indica la etapa, el modelo y los tokens estimados; no se corta el documento.

Para `madrid-semaforos-definitivo` se han configurado 5 000 tokens en interpretación y evaluación, 4 000 en paquete YouTube, 16 000 en inventario y 32 000 en storyboard y reparación. El proveedor valida el límite de salida configurado y el contexto estimado antes de cada llamada. No hay un límite oficial declarado para el identificador local `gpt-6-luna`; una incompatibilidad del servicio seguirá deteniendo la llamada y quedará registrada. Al aumentar el límite se reutilizan las respuestas exitosas si coinciden el prompt, el esquema y el modelo, y se valida su contenido. Una petición truncada idéntica no se repite automáticamente. Su coste efectivo previo permanece en el registro.

El preflight agrupa las incidencias restantes por escena. Cada petición `scene-repair-<escena>-<intento>` contiene solo la escena afectada, sus errores, las palabras correspondientes y los recursos disponibles. El límite inicial es 8 000 tokens de salida y 12 000 de entrada. Se admiten dos intentos por escena. Se conserva la respuesta en la caché, se valida el contrato de la escena y se vuelve a ejecutar el preflight completo. Una reparación se aplica cuando reduce las incidencias de su escena sin introducir otras. `--plan-only` guarda el storyboard validado y detiene el flujo antes de generar imágenes o voz. Cada petición mantiene la comprobación de presupuesto y los costes efectivos se registran por etapa.

Para OpenAI, `providers["openai-text"].modelContextTokenLimits` permite declarar la ventana total por modelo (entrada estimada + salida reservada) y `modelInputBytesPerToken` ajustar la aproximación por modelo. Por defecto se usan 3 bytes UTF-8 por token más un margen de 64 tokens de petición. No es el tokenizador del proveedor ni una garantía de coste. Si la ventana del modelo no está configurada, no se supone un tamaño: se aplica el límite de etapa y el proveedor confirma la aceptación al ejecutar.

Los límites por llamada son: interpretación y revisión de narración, 5 000 tokens; evaluación, paquete YouTube e inventario, 2 500; reparación de citas, 1 200; **storyboard, reparación de storyboard y reintento por truncamiento, 16 000**. Este último límite se configura con `--storyboard-max-output-tokens=16000` o con `editorial.storyboardMaxOutputTokens` en `studio.config.json`. Cambiarlo no altera el hash global del proyecto ni invalida las etapas exitosas. Los storyboards ya obtenidos se recuperan si coinciden prompt, esquema y modelo, aunque su límite anterior fuera 12 000.

El proveedor inspecciona `status` e `incomplete_details` de Responses API antes de analizar el JSON:

- `OPENAI_OUTPUT_TRUNCATED`: `status=incomplete`, `reason=max_output_tokens`, incluso si el texto parcial pudiera parsearse.
- `OPENAI_INCOMPLETE`: otra causa de respuesta incompleta; no recibe reintento por tokens.
- `OPENAI_INVALID_JSON`: contenido no parseable, sin diagnóstico de truncamiento.
- `OPENAI_SCHEMA_INVALID`: JSON parseable que incumple el esquema.
- `OPENAI_RESPONSE_FAILED`: estado de respuesta no completado distinto de `incomplete`.

Los registros de etapa conservan identificador y estado de respuesta, motivo de interrupción, límite y coste. Los consumos de respuestas fallidas también se contabilizan; sin `usage` se mantiene la estimación conservadora. La implementación anterior no guardaba el estado de las respuestas fallidas: un `OPENAI_BAD_RESPONSE` histórico no se reclasifica retrospectivamente como truncamiento sin evidencia.

Solo un truncamiento confirmado habilita **un reintento compacto** del storyboard o su reparación. Cada petición comprueba presupuesto acumulado y autorización. En modo offline solo se consulta la caché. Una narración distinta de la evaluada puede activar una reparación completa. Los fallos locales de contrato detienen el proceso sin pedir otro storyboard.

El máximo permitido por un modelo puede declararse en `providers["openai-text"].modelOutputTokenLimits["<model-id>"]`. Se rechazan límites mayores antes de enviar peticiones. Responses API no anuncia este dato en la configuración local: para modelos sin límite declarado no se inventa una capacidad; la API sigue pudiendo rechazar el parámetro como no soportado, sin reintento. No se aumenta el límite automáticamente.

Si una historia no cabe razonablemente en 16 000 tokens, se detiene tras ese único reintento; se puede aumentar explícitamente el límite si el modelo lo admite. Se ha considerado la generación por bloques, pero **no se activa una partición automática en esta reparación**: debe mantener un manifiesto de rangos globales de palabras, recursos y continuidad compartidos, caché por bloque y validación del storyboard unido antes de producir. Concatenar fragmentos JSON o recortar acciones sin esa validación no es una recuperación segura.

### Validación previa y recuperación del storyboard

El motor conserva la respuesta original en la caché de etapas. Antes de crear recursos o pedir voz, valida el inventario en memoria y normaliza una copia. Usa rangos de palabras con comienzo en cero y extremo final excluido. Solo convierte rangos inclusivos desde uno cuando todas las escenas y planos forman una partición completa. Las citas requieren una coincidencia única dentro del intervalo aplicable. Solo se puede omitir un tic o golpe opcional con referencia irresoluble. La advertencia conserva el efecto original y su ubicación.

El archivo `preflight.json` registra incidencias iniciales, cambios, advertencias, conflictos temporales, ensayos de compilación y errores pendientes. Se comprueban capas, subtítulos y recursos previstos. Los archivos pendientes se vuelven a exigir al materializar el inventario. Los ensayos de ritmo son aproximados y la compilación final valida la alineación real.

Para comprobar la recuperación de `reflejo-parte-2-autonomo-v3` desde la reparación guardada se puede ejecutar el siguiente comando sin gasto.

```powershell
node studio/cli.js produce --document=editorial/series/reflejo/historia-v2.md --episode=2 --series=reflejo --id=reflejo-parte-2-autonomo-v3 --model=gpt-6-luna --storyboard-max-output-tokens=16000 --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --budget=1 --accept-editorial-warnings --loudnorm --offline --plan-only
```

En v3 el inventario está vacío. El ensayo termina en `ready` sin invocar proveedores. Para autorizar la producción se sustituyen `--offline --plan-only` por `--allow-spend`. El límite de 1 € corresponde al comando de reanudación documentado para este proyecto.

### Comandos

Planificación sin llamadas externas ni render:

```powershell
node studio/cli.js produce --document=editorial/series/reflejo/parte-2-definitiva.md --episode=2 --series=reflejo --id=reflejo-parte-2-md --budget=1 --dry-run
```

Para crear y revisar los artefactos editoriales sin producir medios, autoriza las etapas de texto y usa `--plan-only`:

```powershell
node studio/cli.js produce --document=editorial/series/reflejo/parte-2-definitiva.md --episode=2 --series=reflejo --id=reflejo-parte-2-md --budget=1 --allow-spend --plan-only
```

Después de revisar los artefactos `narration.json`, `evaluation.json`, `inventory.json` y `catalog-storyboard.json` bajo `projects/reflejo-parte-2-md/`, producción con el mismo documento e id:

```powershell
node studio/cli.js produce --document=editorial/series/reflejo/parte-2-definitiva.md --episode=2 --series=reflejo --id=reflejo-parte-2-md --budget=1 --allow-spend --loudnorm
```

`--allow-spend` autoriza llamadas dentro del presupuesto configurado; no hace falta para `--dry-run`. No se ha ejecutado ninguna llamada de proveedor en la validación de esta integración. Para exigir solo resultados cacheados se usa `--offline` (incompatible con `--allow-spend`). `--plan-only` evita TTS, recursos de producción y render, pero las etapas editoriales pueden llamar al proveedor si se combina con `--allow-spend`.

Para reanudar `reflejo-parte-2-autonomo`, con ElevenLabs y la misma voz/modelo configurados para la serie, límite de 1 € y normalización de audio:

```powershell
node studio/cli.js produce --document=editorial/series/reflejo/historia-v2.md --episode=2 --series=reflejo --id=reflejo-parte-2-autonomo --budget=1 --tts=elevenlabs --voice=851ejYcv2BoNPjrkw93G --voice-model=eleven_v4 --allow-spend --loudnorm --accept-editorial-warnings
```

El pipeline guarda `source.md`, `editorial.json` y los artefactos de revisión por proyecto. Las etapas LLM se cachean por prompt, esquema, modelo y contexto, con registros locales por hash; la producción reutiliza además las cachés del catálogo, TTS y orquestador. Un artefacto editado después de la evaluación se rechaza en lugar de aceptarse silenciosamente; esta primera integración no ofrece un comando de aprobación/edición manual de esos artefactos. Una narración aprobada se compara con el origen antes de continuar y se copia literalmente al storyboard validado.

La continuidad se recupera de `editorial/series/<id>/serie.json`, `continuidad.md` y el storyboard del episodio anterior; por ejemplo, la Parte 2 de Reflejo recibe como referencia la Parte 1. El director recibe el contrato y los IDs activos del catálogo; puede pedir recursos declarativos de un conjunto limitado de formas. Los recursos se construyen localmente con primitivas SVG permitidas: el modelo no puede entregar ni ejecutar código, SVG arbitrario o scripts. Los recursos generados quedan en el overlay local de `.studio/catalog/generated/`.

Limitaciones actuales: los documentos grandes deben separarse por episodios; el contexto por llamada está acotado y no se hace extracción general de PDF/Word; no hay generación libre de imágenes ni recursos de código; una reparación del storyboard es el máximo permitido. `--dry-run` estima el flujo, no valida semánticamente ni genera storyboard. La prueba de continuidad usa la Parte 1 existente, pero la producción audiovisual desde Markdown aún requiere una ejecución autorizada para evaluar el resultado creativo.

## Assets generados y herramientas editoriales de YouTube

La integración reutiliza el catálogo, sus primitivas SVG seguras, el proveedor OpenAI Image, el sistema de presupuesto/caché y el renderer existentes. El inventario puede pedir recursos SVG compuestos de hasta 64 primitivas (`rect`, `circle`, `ellipse`, `line`) o imágenes PNG cuando el detalle lo justifica. El modelo solo entrega datos validados por esquema, nunca SVG arbitrario ni código ejecutable. Los PNG se admiten para objetos y escenarios; se validan dimensiones, transparencia y ancla/pivote antes de incorporarlos al overlay local del catálogo. Personajes continúan usando el rig procedural disponible; no se generan hojas de expresiones ni rigs rasterizados.

La etapa de inventario se ejecuta después de la evaluación narrativa y antes de dirigir el storyboard. Recupera primero IDs presentes en el catálogo, genera los recursos faltantes y usa el catálogo activo para producir y validar el storyboard. Las imágenes se solicitan mediante el proveedor configurado, con caché y límites del presupuesto; el dry-run estima hasta 16 imágenes de calidad baja y no llama al proveedor. Los tests usan un proveedor de imágenes simulado.

`studio/catalog/sprites.js` aporta extracción local de celdas desde una hoja PNG, valida celdas vacías y conserva pivotes normalizados. Es una utilidad probada, todavía no conectada al inventario LLM ni a un tipo de sprite animado del catálogo. Tampoco se incorporaron eliminación automática de fondos, segmentación de extremidades o generación de personajes raster articulados.

### Integración de YouTube

Los documentos originales de `youtube-agent-skill` están en `editorial/vendor/youtube-agent-skill/`, preservados sin modificaciones, con licencia MIT, commit upstream y hash SHA-256 por archivo en `editorial/vendor/provenance.json`. `loadLibrary()` comprueba dichos hashes al cargar la biblioteca. Sus once skills se cargan localmente; el pipeline inyecta contexto relevante en interpretación, evaluación, paquete editorial y dirección del storyboard. La guía propia en `editorial/skills/youtube-intelligence/SKILL.md` adapta los criterios al español y a PlotRush. No se ejecutan los scripts Python upstream: los criterios usados por producción están implementados en JavaScript local.

La etapa cacheable `youtube-package` produce alternativas de gancho, títulos, concepto y texto de miniatura, descripción, etiquetas, consultas, hipótesis de audiencia/retención e ideas para Shorts. Es un artefacto editorial separado y no altera la narración aprobada ni publica contenido. `scoreHook()` y `lintTitle()` son heurísticas, no predicciones de visualizaciones, CTR o retención.

Se pueden aportar datos locales; no se consultan cuentas ni APIs de YouTube:

```powershell
node studio/cli.js produce --document=historia.md --budget=1 --dry-run --retention=retencion.csv --channel-data=canal.json
```

`--retention` acepta una exportación CSV con al menos ocho puntos numéricos ordenados de posición y porcentaje. `--channel-data` acepta JSON con 1–100 vídeos, cada uno con `title`, `thumbnailText` y métricas opcionales `views`, `impressions`, `ctr`. Ambos ficheros están limitados a 256 KiB. Las métricas se etiquetan como datos aportados por el usuario; sin ellos, la retención figura como no proporcionada, la auditoría del canal como no realizada y la audiencia como hipótesis narrativa. `--retention` y `--channel-data` solo se admiten con `produce --document`.

### Auditoría de repositorios open source

La revisión se realizó sin instalar dependencias ni ejecutar scripts de terceros. Solo se importaron los documentos y herramientas exactos de `youtube-agent-skill`; la procedencia y licencia están registradas arriba. El código Python importado se conserva como referencia upstream, no se invoca desde producción.

| Repositorio | Licencia y compatibilidad revisada | Uso real |
|---|---|---|
| [Agent Sprite Forge](https://github.com/0x0funky/agent-sprite-forge) | MIT; pipeline Python dependiente de Pillow, NumPy y SciPy. | No se importó código; se reutilizan las capacidades locales de catálogo/render sin añadir esa cadena de dependencias. |
| [VectorForge](https://github.com/Kaandonmez/vector-forge) | MIT; requiere Node >=22 y pnpm 11.19, incompatible con el Node 20 del proyecto. | No integrado. |
| [StructSVG](https://github.com/sealost/StructSVG) | No se encontró una licencia verificable; README menciona OpenRouter y Playwright. | Excluido; no se importó ni ejecutó. |
| [Sprite Gen](https://github.com/aldegad/sprite-gen) | Apache-2.0; requiere Python >=3.11, Pillow >=13 y NumPy >=2.2.6. | No integrado; no se instalaron dependencias ni ejecutaron scripts/proveedores. |
| [YouTube Agent Skill](https://github.com/Jakeschincariol/youtube-agent-skill) | MIT; commit y hashes registrados en `editorial/vendor/provenance.json`. | Once skills y archivos upstream preservados exactamente. Skills relevantes pasan contexto al pipeline; herramientas Python no se ejecutan. |
| [SVG Creator Skill](https://github.com/upbrew-tech/svg-creator-skill) | Apache-2.0; su guía de iteración es complementaria, pero `svg_loop.py` requiere CairoSVG y usa rutas Linux. | No integrado; el DSL SVG limitado del catálogo ya cubre la generación segura necesaria. |

### Alcance pendiente

La generación de assets funciona con primitivas SVG y PNG del proveedor existente, pero aún no produce hojas de poses/expresiones, personajes raster articulados, separación de capas, eliminación de fondos ni escenarios con sprites animados. La extracción de sprites es una utilidad local aislada. Varias skills upstream (comentarios, capítulos y viralidad, entre otras) se preservan y cargan, pero no todas tienen una etapa funcional propia; no se afirma integración de APIs, publicación ni auditoría real del canal. No se incorporaron los motores de Agent Sprite Forge, VectorForge, StructSVG, Sprite Gen o SVG Creator.

## Evaluación y trazabilidad

Los controles locales validan esquema, duración estimada, gancho, cierre, citas, fuentes y copia literal. La rúbrica v2 añade entretenimiento, curiosidad, ritmo, claridad y calidad del desenlace a los siete criterios originales (1–5). Cada problema debe citar un fragmento real. Se exige `pass`, todos los criterios ≥3, al menos 4 en entretenimiento, originalidad, curiosidad y calidad del desenlace, y ningún problema bloqueante. Estas puntuaciones califican nuestro texto; no predicen resultados ni crean métricas derivadas de plataformas.

El storyboard debe conservar íntegramente palabras, puntuación y orden de la narración, permitiendo solo normalización de espacios y Unicode. También conserva el gancho, título y medio artístico; satisface los límites del motor vigente. No se genera ningún recurso audiovisual al planificar.

Por proyecto se guardan:

| Archivo | Contenido |
|---|---|
| `narracion.json` | Voz completa, promesa, arco, cierre y afirmaciones |
| `evaluacion.json` | Controles locales y crítica, versiones, hashes, fecha exacta |
| `direccion.json` | Medio, dispositivo visual, continuidad, primer y último plano |
| `guion.json` | Storyboard compatible con el motor |
| `editorial.json` | Versiones y huella de prompts, referencias y conocimiento, historial de etapas, modelo, tokens, caché, costes y `runId` |
| `guion.estado.json` | Estado y aprobación humana vinculada al conjunto de artefactos |
| `editorial-records/` | Instantáneas de referencias y guías, resultados de etapas y evaluaciones identificados por hash |

Las respuestas inválidas y fallos potencialmente cobrados siguen el registro contable existente. Los costes se guardan mediante `createSession` y el almacén local/Supabase existente, sin migraciones nuevas. Los textos editoriales quedan en los archivos del proyecto; las tablas financieras no reciben copias de guiones. Los límites globales conservan las limitaciones de concurrencia del guardián existente. Cambiar una guía o un prompt invalida la evaluación anterior.

## Promptfoo separado y pruebas

[tools/editorial-eval](../tools/editorial-eval/README.md) prepara Promptfoo `0.128.0` en un paquete de desarrollo independiente con Node 24.15+, mientras el motor conserva Node 20. Incluye configuración, proveedor local, versiones fijadas y wrapper sin descarga automática, telemetría ni compartir resultados. No se ha instalado ni ejecutado Promptfoo; su proveedor sí se prueba de forma simulada. La configuración preparada no llama a modelos ni usa jueces remotos y tiene coste cero.

El benchmark compara el ejemplo rechazado y el sintético aprobado sin pasar sus etiquetas esperadas a los controles. Evalúa contrato y evidencia, no demuestra una mejora semántica real ni calidad audiovisual. Las pruebas nuevas sustituyen HTTP y producción por simulaciones y cubren orden de etapas, rechazos, fidelidad literal, caché, presupuesto, costes, procedencia, aprobación y compatibilidad con guiones antiguos:

```powershell
node --test tests/editorial.workflow.test.js
```

La primera iteración se validó con simulaciones de texto, sin renders. La iteración audiovisual posterior integra selectivamente GiveMotion y Schu, prepara Motion Canvas y añade una demostración local gratuita; ejecuta la suite completa, incluidas las regresiones de Tierra. Véase [editorial-audiovisual.md](editorial-audiovisual.md).
