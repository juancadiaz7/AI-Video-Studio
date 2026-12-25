# Higgsfield: Image-to-Video y Text-to-Video

Prueba aislada: un prompt de texto, o una imagen y un prompt de movimiento, producen un clip de 5 s. `produce --storyboard` permite combinar clips y recursos locales por beat dentro del montaje existente.

Documentación consultada el 21/12/2026: [docs.higgsfield.ai](https://docs.higgsfield.ai/docs) (autenticación, peticiones, idempotencia, subidas, errores, facturación y páginas de cada modelo) y [precios](https://open.higgsfield.ai/pricing). Se usa la API REST con `fetch`, sin el SDK: este reintenta peticiones por defecto y aquí un envío de pago no se repite solo.

## Preparación

1. Crea la clave en [console.higgsfield.ai](https://console.higgsfield.ai) y añade saldo.
2. En `.env`:

```dotenv
HF_API_KEY_ID=...
HF_API_KEY_SECRET=...
STUDIO_PAID_EXECUTOR=true
```

## Comandos

```powershell
# 1. Sin llamadas ni gasto
node studio/cli.js higgsfield test --image=ruta\imagen.png --prompt="Slow push in, the traffic light turns red" --dry-run
node studio/cli.js higgsfield test --model=kling-3.0-turbo --resolution=720p --prompt="Cinematic 3D animation" --budget=1 --dry-run

# 2. Generación real (pago): 5 s a 480p con Wan 3.0, unos 0,19 $
node studio/cli.js higgsfield test --image=ruta\imagen.png --prompt="Slow push in, the traffic light turns red" --budget=0.5 --allow-spend
```

| Opción | Valor |
|---|---|
| `--model` | `wan-3.0` (predeterminado) o `kling-4.5-preview` |
| `--resolution` | `wan-3.0`: `480p` (predeterminado), `720p`, `1080p`. `kling-4.5-preview`: `480p` (borrador), `1080p` |
| `--budget` | Tope en EUR del proyecto de prueba, acumulado (predeterminado 1). Se aplican además los topes por ejecución y mensual |
| `--id` | Proyecto al que se imputa el coste (predeterminado `higgsfield-test`) |

La imagen debe ser JPEG, PNG o WebP, de 20 MB como máximo (límite nuestro). Usa una vertical 9:16. Con `wan-3.0` se pide `aspect_ratio: 9:16` y sin audio; `kling-4.5-preview` conserva la proporción de la imagen.

## Tarifas

USD por segundo, en `pricing.higgsfield` de `studio.config.json` (1 USD se cuenta como 1 EUR):

| Modelo | 480p | 720p | 1080p |
|---|---|---|---|
| `wan-3.0` | 0,0375 | 0,075 | 0,15 |
| `kling-4.5-preview` | 0,049 | — | 0,197 |

El dry-run usa esta tabla. La ejecución real consulta además `/estimate` (gratuito) y vuelve a comprobar el presupuesto antes de enviar. La documentación muestra una respuesta `{"usd":"…"}`, pero estos dos modelos devuelven la tarifa por segundo como texto (`{"type":"description"}`, comprobado contra la API el 21/12/2026). Se extrae la de la resolución pedida; si no aparece una única tarifa, no se envía nada.

## Qué hace una ejecución real

1. Comprueba `--allow-spend`, `STUDIO_PAID_EXECUTOR`, credenciales y presupuesto.
2. Sube la imagen (URL prefirmada) y consulta `/estimate`.
3. Guarda el trabajo en `.studio/higgsfield/<hash>/job.json` y envía la generación una sola vez, con `Idempotency-Key`.
4. Registra el coste, consulta el estado y descarga el MP4.
5. Valida el MP4 (decodificación completa, contenedor MP4 y duración 5 ± 1 s) y lo deja en `clip.mp4`.

## Recuperación

Repetir el mismo comando nunca genera dos veces: el trabajo se identifica por imagen, prompt, modelo y resolución.

| Situación | Qué pasa al repetir el comando |
|---|---|
| Clip descargado | Se reutiliza, coste 0 |
| Petición aceptada y pendiente, o descarga fallida | Solo consulta y descarga; no necesita `--allow-spend` |
| Rechazo seguro (401, 403, 422, 429…) | No se registra coste; se puede repetir |
| Resultado incierto (timeout o 5xx al enviar) | Se bloquea y se cuenta como posible gasto. `--resubmit-uncertain --allow-spend` reenvía con la misma clave, que Higgsfield no cobra dos veces |
| `failed` o `nsfw` | `--retry-failed --allow-spend` genera de nuevo |

Higgsfield no cobra las generaciones `failed` o `nsfw`, pero el libro de costes solo admite importes positivos: la estimación queda registrada (por exceso). Las salidas se conservan unos siete días en Higgsfield.

## Beats híbridos en `produce --storyboard`

El campo `animate` del storyboard escrito elige el recurso visual de cada beat. Todos pasan por el montaje `layers` existente, los tiempos de la narración y los subtítulos existentes:

```json
"animate": { "provider": "higgsfield", "model": "kling-3.0-turbo", "resolution": "720p", "motion": "Slow tracking shot as Leo turns toward camera." }
```

`kling-3.0-turbo` y `seedance-2.0` son **Text-to-Video**: el prompt se compone directamente de `beat.visual`, `style.look`, `elements`, `entities` y el movimiento opcional de `animate.motion`. No se solicita ni se presupuesta imagen previa. [Kling 3.0 Turbo](https://open.higgsfield.ai/models/kling-video/v3.0-turbo/text-to-video/api-reference) y [Seedance 2.0](https://open.higgsfield.ai/models/bytedance/seedance-2.0/text-to-video/api-reference) aceptan 5 s, 9:16 y 720p.

Otras elecciones dentro del mismo storyboard:

```json
"animate": { "provider": "higgsfield", "model": "kling-3.0-turbo-i2v", "resolution": "720p", "imageProvider": "placeholder", "motion": "Leo walks toward the window." }
"animate": { "provider": "local", "imageProvider": "placeholder" }
"animate": { "provider": "graphics", "source": "studio/catalog/assets/desk.svg" }
```

Image-to-Video usa una ilustración del beat; `animate.image` permite usar un PNG, JPEG, WebP o SVG ya existente en el repositorio. `animate.clip` permite reutilizar un MP4 existente sin nueva generación. `imageProvider` selecciona un adaptador de imagen integrado: `openai-image` o el `placeholder` local; los adaptadores futuros con el mismo contrato se pueden seleccionar al estar disponibles. Sin `animate` se mantiene la imagen ilustrada con cámara local. Los SVG programáticos usan el mismo movimiento de cámara y los mismos efectos del plano.

Cada clip dura 5 s; el montaje lo recorta al beat o mantiene el último fotograma si la narración del beat continúa. El precio de lista se reserva antes de cualquier llamada de pago; la API `/estimate` confirma el cargo antes de enviar. El trabajo se identifica por modelo, prompt y, para Image-to-Video, el contenido de la imagen, de modo que repetirlo reutiliza el clip. Cambiar solo `motion` no regenera las ilustraciones.

### Referencias de personajes

El Text-to-Video de Kling 3.0 Turbo solo documenta prompt, duración, resolución y proporción; `entities` aporta una descripción textual repetida, que aún no acredita continuidad visual. [Kling 3.0 Turbo Image-to-Video](https://open.higgsfield.ai/models/kling-video/v3.0-turbo/image-to-video/api-reference) acepta una primera imagen. [Kling O3 Image Reference](https://open.higgsfield.ai/models/kling-video/o3/image-reference/api-reference) admite varias `image_urls`; [Seedance 2.0 Reference-to-Video](https://open.higgsfield.ai/models/bytedance/seedance-2.0/reference-to-video/api-reference) admite `image_urls` y `video_urls`. Esas dos rutas de referencias múltiples quedan para una prueba visual y económica específica; el storyboard actual admite una imagen inicial para Image-to-Video y no promete identidad estable entre clips.

Ejemplo comprobado sin llamadas: `node studio/cli.js produce --storyboard=editorial/historias/hibrido-higgsfield-prueba.json --id=hibrido-higgsfield-prueba --tts=edge --budget=4 --dry-run`.

Pruebas simuladas: `node --test tests/higgsfield.test.js` y `node --test --test-name-pattern="animated beats|hybrid storyboard|storyboard:" tests/produce.test.js`.
