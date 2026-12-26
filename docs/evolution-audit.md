# PlotRush Evolution 2.0 · Auditoría del 26 de diciembre de 2026

## Fase 1 · Base recuperable

Rama `feature/3d-engine`. Los cambios de Three.js ya estaban en b37a45a y 2200be3. El árbol de archivos versionados estaba limpio. El commit de este documento conserva esa base. Para inspeccionarla sin sobrescribir trabajo, usar `git worktree add --detach ../plotrush-base 2200be3`. El borrador ajeno sin seguimiento en projects/sindrome-fregoli queda fuera.

Se verificaron por SHA-256 copias locales en `.studio/recovery/2200be3/` de voz.wav y ambiente.wav del perro, y narration.wav y timeline.json de Frégoli. Estos ficheros ignorados no viajan con Git. Frégoli requiere la caché TTS original para repetir su flujo exacto sin gasto. Conservar también .studio/catalog/generated para los recursos locales 2D.

## Arquitectura y deuda

| Ruta | Estado comprobado y decisión |
| --- | --- |
| studio/orchestrator, studio/steps | Grafo por dependencias y cachés. Síntesis, sincronización, ASS, mezcla, multiplexado y verificación se comparten. Mantener el selector de motor. |
| studio/catalog, studio/animation | Contrato 2D, catálogo generado y preflight por ritmos. La simulación no detecta todos los solapamientos de palabras cortas. Revalidar con tiempos medidos. |
| tools/plotrush-3d, studio/steps/three-render.js | Three.js y Chrome opcionales. JSON por proyecto, un plano por escena, tiempos de voz, mallas articuladas y segunda cámara. Se repiten modelos en proyectos. El catálogo 2D no registra esqueletos ni licencias 3D. stage.mjs mezcla recursos, animación y render. Las colisiones, el apoyo de pies y las oclusiones aún requieren revisión. |
| studio/editorial, studio/ai/script | Existen biblioteca con procedencia, contrato NARRATIVE_SCHEMA, reviewLocal, crítico semántico y aprobación. Las rutas de Markdown, guion y catálogo tienen estimaciones y revisiones diferentes. Reutilizar contrato y revisor sin saltar aprobación. |
| studio/trends, studio/youtube | Caché y caducidad de investigación separadas de publicación. Las vistas públicas no miden retención ni ingresos del canal. No inferir causalidad. |
| studio/store, supabase/migrations | Local más réplica. El estado de una instancia recién creada no demuestra que la última sincronización global haya fallado. Comprobar la cola y la API por separado. |

## Persistencia y costes

`store status` informó de 1.141 operaciones pendientes y cero rechazadas. La cola contiene 1.137 operaciones trend_videos y 4 trend_research_runs, no necesariamente filas únicas. Consultas REST de solo lectura con limit=0 devolvieron 200 en projects, runs y cost_entries y 404 PGRST205 en ambas tablas de tendencias. No están expuestas en la caché de esquema. Esto no demuestra por sí solo si faltan físicamente. No se modificó Supabase ni se vació la cola.

P0 de persistencia. Comprobar historial de migraciones 20261214223000_trend_research y 20261214233000_trend_descriptions, permisos y caché del esquema antes de aplicar cambios. Verificar lectura de columnas, caducidad y privilegios, después sincronizar de forma controlada y comprobar que la cola llegue a cero sin duplicados. El coste remoto y las tendencias tienen ámbitos de sincronización separados.

El límite efectivo de studio/config y studio.config.json es 100 EUR por mes UTC y 5 EUR por ejecución, con límite de proyecto y autorización de gasto. studio/cost/index.js usa actualEur si existe y en su defecto estimatedEur. checkBudget es una comprobación previa, sin reserva atómica. La réplica exige ejecutor único. La caché puede omitir llamadas. Los bloqueos previos no siempre dejan fila. Un éxito indica ejecución, no pago confirmado. Un fallo sin prueba de rechazo conserva exposición estimada. No restar importes ambiguos ni modificar el historial.

Instantánea local de diciembre UTC, sin reconciliación con factura. 480 éxitos externos con estimación suman 9,06240123 EUR y seis fallos estimados suman 0,17074491 EUR. La exposición contable total es 9,23314614 EUR. No hay importe positivo confirmado en actualEur. Ejemplo de deuda en studio/providers/elevenlabs.js y studio/steps/tts-synthesize.js. La velocidad incompatible de V4 se rechazó antes de la red, pero quedó una estimación de 0,1646 EUR bajo failed. La toma válida figura por 0,0658 EUR. Es imposible reconstruir el número exacto de llamadas HTTP solo con el libro local.

P0 de costes. Separar rechazo local, rechazo remoto sin cargo, enviado incierto, éxito por uso, reserva y liquidación. Conservar id de intento y evidencia. Exigir idempotencia, reconciliación y prueba de concurrencia antes de permitir varios ejecutores. No hay reservas nuevas en esta sesión.

## Registro de cierre de fase 1

Cambio versionado limitado a este informe. Comprobaciones de rama, inventario, git show --check, integridad de cuatro copias, configuración efectiva, desglose local y cinco lecturas REST sin filas. Sin generación ni consumo de créditos. Pendientes las pruebas de regresión de la sesión, la reconciliación de facturas y el saneamiento remoto. Siguiente entrega local en fase 2.
