# PlotRush 3D

Este módulo opcional dibuja cada fotograma en WebGL2 mediante Three.js y Chrome. Puppeteer controla el tiempo, sin depender de la velocidad de reproducción del navegador. La página recibe únicamente módulos locales y no descarga modelos. FFmpeg codifica H.264. No requiere instalar paquetes en la raíz.

## Reproducción en Windows

Se necesita Chrome estable, Node 20 y las dependencias habituales del estudio. Los comandos se ejecutan desde la raíz.

```powershell
npm.cmd ci --prefix tools/plotrush-3d --ignore-scripts
node tools/plotrush-3d/render.js projects/fregoli-3d/prueba.json output/fregoli-3d/prueba.mp4
node studio/cli.js run fregoli-3d --offline
```

El segundo comando reproduce la prueba sin voz. El último usa la caché de narración y el proyecto aprobado. En otro equipo sin la voz en caché, el modo offline impedirá llamadas de pago. Cada producción nueva requiere su propia autorización. No hay paso de publicación.

## Contrato de los archivos

- En project.json, production.engine vale three y production.storyboard es un nombre JSON dentro de la carpeta de proyecto. Los tres contenedores heredados characters, backgrounds y shots se dejan vacíos. project.scenes define el texto y el orden de la narración.
- En escenas.json, version vale 1. models define modelos procedimentales por identificador estable. human admite skin, hair, coat, cut, scarf, hat, case, glasses, bag, iris y size. brain y memory son modelos conceptuales. Las articulaciones son grupos jerárquicos de mallas con rotación local. No se requiere un fichero de captura de movimiento.
- worlds contiene escenarios station o mind. El objeto light define hemisferio, luz principal direccional, dirección de la luz, intensidad y contraluz. sky y fog dan el color y densidad de niebla.
- Cada plano en shots debe compartir id y posición en la lista con su escena de voz. La ejecución independiente usa seconds. En el estudio, three.render calcula los cortes desde timeline.json e incluye la entrada y la cola. La versión resuelta queda en .studio/work/fregoli-3d/three-timeline.json.
- cast contiene model y position [x,y,z]. El eje Y es vertical, Z positivo mira hacia la cámara frontal y las rotaciones se expresan en radianes. end activa el desplazamiento y la marcha. phase desplaza su ciclo. yaw y turn controlan el giro, look la mirada y gesture el saludo. expression acepta smile, surprise o concern. react marca la fracción del plano en la que empieza la reacción. echo muestra el mismo anillo dorado en distintas personas como metáfora de la atribución de identidad.
- camera es una secuencia ordenada con at de 0 a 1, eye, look y focus opcional en unidades de escena. Se interpolan las posiciones y objetivos. Una serie de posiciones alrededor del sujeto forma una órbita. Cada plano admite fov en grados, desenfoque blur basado en profundidad, flashIn, flashOut y label. El efecto de profundidad usa 13 muestras, sin trazado de rayos.
- Los subtítulos ASS se queman después del render 3D. La mezcla de voz, música procedural propia, transiciones sonoras, comprobación y contabilidad usan el estudio. Las dependencias opcionales se cargan solo al solicitar este motor.

## Elección de tecnología

| Alternativa | Evaluación |
| --- | --- |
| [Three.js](https://threejs.org/docs/pages/WebGLRenderer) | Se verificó WebGL2 en la Iris Xe mediante ANGLE y Direct3D 11. Las mallas y los materiales son originales. |
| [React Three Fiber](https://r3f.docs.pmnd.rs/getting-started/introduction) | Viable para un futuro editor interactivo. El render por lotes actual prescinde de React. |
| [Blender y Python](https://docs.blender.org/manual/en/5.0/advanced/command_line/arguments.html) | Alternativa gratuita con render por lotes y rig facial avanzado. No se encontró una instalación funcional en las rutas revisadas. No se midió su rendimiento. |
| [GLB y GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) | Vía futura para pieles deformables, esqueletos y clips con AnimationMixer. La versión 1 solo admite modelos procedimentales. |
| [Mixamo](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html) | Adobe admite uso comercial de personajes y animaciones en películas. No se han importado activos de Mixamo. Antes de distribuir modelos editables habría que revisar las condiciones aplicables. |

## Límites

La estética es de figuras animadas. Las piezas rígidas pueden mostrar uniones visibles, las pisadas pueden deslizarse y las expresiones son procedimentales. La voz es en off. La escena cerebral no localiza una lesión, ni representa un mecanismo causal probado. Los anillos señalan la interpretación del protagonista. El coste local excluye electricidad y amortización. La vía de render actual transfiere un JPEG de alta calidad por fotograma y prioriza reproducibilidad sobre tiempo real.


## Visor local

Para generar el HTML de trabajo con el storyboard, las mallas y el código de Three.js integrados, ejecuta desde la raíz

    node tools/plotrush-3d/viewer.js projects/fregoli-3d/escenas.json output/fregoli-3d/visor.html

Abre el archivo en Chrome y arrastra el plano para comprobar la profundidad. Este visor reproduce cada plano en bucle sin sonido, títulos, subtítulos ni desenfoque. La fase de la marcha se reinicia al seleccionar otro plano. El MP4 final es la referencia de sincronización.
