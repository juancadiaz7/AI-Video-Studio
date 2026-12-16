# Inteligencia editorial: primera iteración

El flujo de `script` escribe la narración íntegra, la evalúa y solo entonces la divide en storyboard. Se reutilizan el proveedor de texto, caché, sesiones contables, presupuestos y contrato `PLAN_SCHEMA` existentes. La primera iteración mantuvo el renderizador y `produce`; las mejoras funcionales posteriores de voz, dibujo y revisión están en [editorial-audiovisual.md](editorial-audiovisual.md). La hoja de ruta oficial permanece intacta.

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

`produce --document=<ruta.md>` importa un documento y conecta interpretación, crítica narrativa, inventario de recursos, dirección de catálogo v2, validación y el productor audiovisual existente. No reemplaza ni modifica el renderizador. La evaluación narrativa y la validación audiovisual son etapas separadas; un storyboard inválido puede recibir un único intento de reparación estructural.

El importador acepta Markdown de texto plano o episodios delimitados por `## Episodio 2: ...` / `## Parte 2: ...`. En el episodio elegido, los encabezados `### Narración aprobada`, `### Narración definitiva`, `### Narración final` o `### Narración por escena (texto para voz)` marcan la narración como inmutable. Encabezados de instrucciones creativas, dirección o puesta en escena quedan separados del texto hablado. Marcadores `[pausa 0.5 s]` y `[silencio 3 s]` se convierten en anclajes por palabra; acotaciones como `[voz muy baja]` y las comillas tipográficas exteriores de cada escena no se vocalizan. Si la narración no está marcada como aprobada, el modelo puede redactarla a partir del documento. Los límites actuales son 10 000 caracteres para el episodio y 5 000 para la narración.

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

El pipeline guarda `source.md`, `editorial.json` y los artefactos de revisión por proyecto. Las etapas LLM se cachean por prompt, esquema, modelo y contexto, con registros locales por hash; la producción reutiliza además las cachés del catálogo, TTS y orquestador. Un artefacto editado después de la evaluación se rechaza en lugar de aceptarse silenciosamente; esta primera integración no ofrece un comando de aprobación/edición manual de esos artefactos. Una narración aprobada se compara con el origen antes de continuar y se copia literalmente al storyboard validado.

La continuidad se recupera de `editorial/series/<id>/serie.json`, `continuidad.md` y el storyboard del episodio anterior; por ejemplo, la Parte 2 de Reflejo recibe como referencia la Parte 1. El director recibe el contrato y los IDs activos del catálogo; puede pedir recursos declarativos de un conjunto limitado de formas. Los recursos se construyen localmente con primitivas SVG permitidas: el modelo no puede entregar ni ejecutar código, SVG arbitrario o scripts. Los recursos generados quedan en el overlay local de `.studio/catalog/generated/`.

Limitaciones actuales: los documentos grandes deben separarse por episodios; el contexto por llamada está acotado y no se hace extracción general de PDF/Word; no hay generación libre de imágenes ni recursos de código; una reparación del storyboard es el máximo permitido. `--dry-run` estima el flujo, no valida semánticamente ni genera storyboard. La prueba de continuidad usa la Parte 1 existente, pero la producción audiovisual desde Markdown aún requiere una ejecución autorizada para evaluar el resultado creativo.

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
