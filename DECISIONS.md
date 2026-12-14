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
