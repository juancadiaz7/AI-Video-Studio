# ¿Y si tu reflejo se retrasara 2 segundos?

El texto maestro es [original.md](original.md), de Claude Sonnet 5.5, aprobado por el usuario. Incluye los títulos, los doce bloques, las indicaciones visuales, los comentarios fijados y las notas de producción. La aprobación corresponde al guion. Los vídeos quedan pendientes de revisión.

## Protagonista

Alex es el identificador de producción. No se pronuncia su nombre. Se mantiene el mismo rig Schu minimalista en los dos episodios, con altura base de 248 unidades, escala 1,2 y cabeza ovalada de 84 × 96 sobre un cuerpo de referencia de 230 unidades. Pelo corto y contornos azul tinta #17263D, piel #FFE0C4, camiseta coral #C75C52 y pantalón #273954. Sin accesorios. En el contraplano del móvil, la palidez transitoria mezcla la piel al 60 % con #E4F0F4.

La nuca identifica al protagonista delante del cristal. La palma se abre y queda quieta. La copia hereda el vestuario y se recorta dentro del marco. Mantiene las cejas tensas durante la prueba. En el contraplano, ojos abiertos, boca redonda, retirada del brazo y vuelta a la preocupación. La mirada fija y la sonrisa asimétrica en el tiempo pertenecen a la copia del segundo episodio.

## Dirección y sonido

Baño de azulejo frío, lavabo y tubo fluorescente. Pasillo en azul oscuro con una puerta entreabierta. La cámara corta entre planos fijos. El parpadeo puntual oscurece la estancia. El móvil contiene dos actores con el mismo reloj de reproducción. En el espejo la demora se expresa en segundos con signo. El cronómetro y el cuaderno se leen con los subtítulos por debajo.

Una toma continua de ElevenLabs por parte, misma voz, tono susurrado, cercano y lento. Mantener el texto original y recalcular los anclajes con las palabras devueltas. No añadir pausas en los cortes. La mezcla de ambiente se silencia antes de «ya casi» y del cierre. Al recibir la voz, comprobar si sus pausas naturales permiten silencio total. Nunca truncar palabras. Si una acción excede un corte, la validación bloquea el render.

Los SVG y el diseño sonoro son locales y originales del proyecto. El ambiente reutiliza el sintetizador interno y añade osciladores de zumbido y reloj, sin muestras externas. Se mantienen los [avisos de Schu y GiveMotion](../../../studio/integrations/vendor/NOTICE.md).

## Prueba local

Los nueve segundos de la prueba amplían el gancho para inspeccionar el gesto. Los tiempos de trabajo de ambos episodios siguen las indicaciones del original. El comando requiere un directorio de salida nuevo.

```powershell
node studio/catalog/preview.js editorial/series/reflejo/reflejo-gancho.json editorial/series/reflejo/gancho.timing.json output/reflejo-revision
node --test tests/catalog.series.test.js
```

En v2, cada entrada de `staging.inserts` refiere un actor de la misma escena y un marco fijo de la capa media. Las coordenadas de los pies son relativas a la ventana. La máscara permite que el cuerpo sobrepase su borde inferior. Cada entrada de `replay` selecciona un gesto, expresión o intervención verbal por identificador y establece su `delay`. Las acciones dirigidas al identificador de la copia son independientes. Los conflictos entre canales se rechazan al enlazar los tiempos. Esta extensión requiere el backend layers.
