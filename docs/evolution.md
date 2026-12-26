# PlotRush Evolution 2.0 · Primera sesión

La auditoría y el punto de recuperación están en [evolution-audit.md](evolution-audit.md) y en el commit local 0386efe. La rama de trabajo es feature/3d-engine.

## Story Intelligence v1

Ejecutar desde la raíz con Node y la instalación existente.

```powershell
node studio/cli.js script explore editorial/anden.brief.json
node studio/cli.js script explore editorial/llave.brief.json --json
node --test tests/story-intelligence.test.js
```

El primer ejemplo usa una semilla de misterio en una estación. Cambia personaje y destino y compara dos arcos escritos para ese entorno. El segundo admite material editorial propio. Los perfiles horror, mystery, survival, emotional e hypothetical son ficción. Cada perfil elige tema, orientación y ángulo de apertura. Science y documented (en minúsculas) exigen evidencia. No hay generación libre a partir de cualquier tema.

El formato extendido usa título, personaje, motivo con artículo, planteamiento, vínculo en juego, conflicto, duración de 20 a 120 segundos y presupuesto en euros. Cada una de las 2 a 6 rutas aporta pista, decisión, revelación distinta, desenlace, tipos de recurso y detalles prescindibles ordenados de mayor a menor importancia. Las frases deben funcionar sin esos detalles. Para factual, aportar además dos o más ganchos por ruta. Cada oración o bloque narrado, incluido el gancho, debe coincidir con una línea de evidencia de una fuente HTTPS del catálogo revisada por el usuario. La biblioteca local todavía carece de esas fuentes. El cotejo literal no comprueba el contenido de la página ni su vigencia.

La consulta local usa la caché del proveedor YouTube del flujo trends research. Filtra por caducidad, idioma y tema. Resume las diez entradas con más vistas, sin incorporar su texto. La forma del título solo desempata con cinco o más registros. Las estructuras de ejemplos aprobados se muestran aparte. No tenemos evidencia de su rendimiento. Sin muestra, se puede seguir trabajando sin señales de tendencias.

El generador ensambla cada ruta con varios ganchos. Un crítico separado aplica reviewLocal y ocho indicadores de 0 a 2. Comprueba longitud del gancho, coincidencias de doce palabras y clichés, orden del arco, posición del conflicto y decisión, tiempo estimado a 2,5 palabras/s, retorno del motivo, presencia del personaje y vínculo, y tipos de recursos declarados y coste de voz. Originalidad y viabilidad obtienen como máximo un punto por falta de validación externa. La suma sirve para ordenar borradores. No estima retención. El recorte iterativo elimina hasta cinco detalles finales si sobra tiempo y vuelve a construir todo el documento, evidencias y estimación. No alarga textos cortos con relleno.

La salida JSON incluye versión, hashes de entrada y biblioteca, estructuras, tendencias agregadas y candidatos con historial, documento NARRATIVE_SCHEMA, referencias, revisión y presupuesto. recommended es el hash del documento candidato o null ante bloqueos. El comando solo emite borradores por consola, sin guardar aprobaciones, reservar dinero o invocar proveedores. El límite compara la voz con el mínimo del brief, tope por ejecución y margen mensual local limitado a 100 EUR. Quedan fuera arte, texto de pago, saldo remoto, concurrencia y coste de cómputo. El flujo existente debe volver a verificar presupuesto y aprobación para cualquier producción.

## Contratos y roadmap

Los contratos desde la fase 3 son propuestas para ampliar los documentos existentes. Mantener el identificador de proyecto, versión y hash de entrada. Invalidar derivados al cambiar el documento de origen. Conservar la ruta de render 2D y su validación separada.

| Fase y prioridad | Estado, dependencia y contrato de salida | Criterio para avanzar |
| --- | --- | --- |
| 1 · P0 | Auditoría completada. Informe con estado de Git, motor, cola y exposición por proveedor. | Antes de operar en paralelo, resolver esquema de tendencias, reconciliar intentos y probar reserva e idempotencia. |
| 2 · P0 | V1 local parcial sobre editorial, trends y cost. Entrega documento, referencias, revisión y hash. | Añadir más semillas, pruebas de contradicciones y crítica semántica con autorización previa. Exigir revisión humana y vincular aprobación al hash antes del director. |
| 3 · P1 | Pendiente. Partir del inventario de Three.js. Cada recurso identifica ruta, hash, tipo, autor, licencia y evidencia, uso comercial, redistribución, rig, clips, morphs, materiales, texturas y requisitos. | Verificar licencias individuales de Mixamo, Kenney, Poly Haven y Quaternius antes de importar. Probar carga GLB/GLTF, validar rutas y bloquear licencias dudosas. |
| 4 · P1 | Pendiente de 3. Modelo y acciones con actor, clip, tiempos, peso, objetivo y contactos pasan al stage actual. | Medir tiempo por cuadro, memoria y deslizamiento antes y después en Iris Xe con 16 GB. Validar mezcla, mirada, poses, contacto y animales. |
| 5 · P1 | Pendiente de 2 a 4. Documento aprobado y voz medida producen planos por escena con propósito, mundo, reparto, cámara, luz, continuidad, ambiente y eventos de audio en segundos. | Cada plano justifica una revelación o acción. Previsualizar encuadres, continuidad y silencios antes del render. |
| 6 · P2 | Pendiente de permisos y de 1 y 2. Asociar plataforma, vídeo, hash narrativo, coste, fecha, ventana 24 h/48 h/7 d/30 d y métricas con denominadores. | Distinguir valores ausentes de cero. Versionar regla, muestra, evidencia y experimento. Sin conclusiones causales por correlación. |
| 7 · P0 transversal | Pruebas iniciales. Falta integrar 2 a 5 y el verificador de MP4. Informe por hash con incidencias, gravedad, evidencia, tiempos y decisión humana. | Bloquear ante licencias, presupuesto, sincronía, encuadre, zonas seguras, subtítulos o integridad inválidos. Repetir regresión 2D y 3D y revisión creativa. |

## Cierre de esta entrega

Fase 1 registrada en el informe enlazado. Fase 2 modifica studio/cli.js y studio/editorial/cli.js y añade story-intelligence.js, story-critic.js y station-seed.js en studio/editorial, los dos ejemplos en editorial, tests/story-intelligence.test.js y este documento. Sin dependencias nuevas. Coste externo de la sesión 0 EUR. La simulación del andén estima 0,1078 EUR para 539 caracteres de voz V4, sujeta al texto seleccionado.

Seis pruebas nuevas superadas. Antes y después de conectar la CLI se ejecutaron con concurrencia uno los grupos three-render, animation, catalog, editorial, unit y trends. En ambas ejecuciones pasaron 147 de 151. Registros locales en .studio/evolution-tests.log y .studio/evolution-after.log. Quedan cuatro fallos previos.

- catalog.series.test.js detecta acciones que atraviesan cortes y un plano demasiado corto. Revisar tiempos con voz medida antes de cambiar el validador.
- editorial.declarative-resources.test.js encuentra el proyecto de Madrid ocupado. Aislar el fixture sin sobrescribir la producción.
- Dos casos de trends.editorial.test.js reciben el error de esquema antes del código de dominio esperado. Revisar la traducción de errores conservando el rechazo.

Validaciones individuales correctas para fregoli-3d y perro-misterio-3d y para los catálogos navidad-superluna-2026 y animales-extintos-genetica, ambos sin advertencias. Sin render completo, migración remota, publicación ni entrenamiento en esta sesión.
