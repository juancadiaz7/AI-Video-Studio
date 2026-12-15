# PlotRush: «¿Sobrevivirías 24 horas en la época de los dinosaurios?»

**Estado:** propuesta para revisión humana. Todavía no se ha generado ninguna imagen ni audio, no se ha renderizado nada ni se ha hecho ninguna llamada de pago.

**Formato:** 9:16, 1080×1920, español, cartoon 2D, entre 60 y 62 s aproximadamente, 32 planos.

---

## 1. Concepto creativo

Es una aventura de supervivencia en **segunda persona**. Por un millón de euros, el espectador aparece en **Hell Creek** (actuales Montana y Dakota), hace unos **66 millones de años**, en las últimas semanas del Cretácico. La historia avanza hora a hora, del amanecer al amanecer siguiente.

Lo que se aprende sale de los sustos y no de una lista de datos:
- El río no es seguro.
- Quedarse quieto delante de un *T. rex* no funciona.
- Por la noche hay más ojos de los que parece.
- El día duraba menos.

El humor sale de las reacciones del protagonista (Leo): cree que está a salvo y descubre que no.

El final responde a la pregunta inicial («sí, si evitas el río y los mitos de película») y abre un bucle. Le ofrecen el doble por quedarse un día más, mira al cielo, ve un punto brillante y se oye otra vez «¿Aceptas?». Así el final enlaza con el primer plano.

**Promesa al espectador:** 60 segundos de tensión, tres datos reales que contradicen lo que enseña el cine y un final que le obliga a responder en los comentarios.

## 2. Cinco ganchos y elección

| # | Gancho (0-3 s) | Fortaleza | Debilidad | Nota |
|---|---|---|---|---|
| 1 | «Un millón de euros si sobrevives veinticuatro horas aquí. ¿Aceptas?» | Hay algo en juego, una pregunta directa y la decisión es del espectador. Combinado con el plano del ojo del *T. rex*, funciona en menos de 3 s | La fórmula del millón es conocida | **9/10** |
| 2 | «Despiertas. Algo de seis toneladas te está oliendo.» | Amenaza inmediata y sensorial | No plantea la pregunta del título, así que la promesa queda difusa | 7,5/10 |
| 3 | «Hace 66 millones de años, un día ni siquiera duraba 24 horas.» | Dato sorprendente y verdadero | Es intelectual, no emocional. Se aprovecha mejor como giro final | 6,5/10 |
| 4 | «Tienes 24 horas, un T. rex cerca y ningún sitio donde esconderte.» | Tensión clara | Revela el clímax demasiado pronto | 7/10 |
| 5 | «Te quedas quieto como en las películas. Error.» | Rompe un mito, muy compartible | Sin contexto en el segundo 0 desconcierta. Mejor como giro a mitad del vídeo | 7/10 |

**Elegido: el n.º 1, reforzado con la imagen.** La voz plantea la apuesta mientras la imagen muestra la amenaza: un maletín de billetes y, detrás, el ojo de un *T. rex* entre los helechos. El espectador entiende las reglas del juego en 3 s y el «¿Aceptas?» final lo convierte en jugador. Los ganchos 3 y 5 no se pierden: se reparten como giros a 30 s y 53 s para mantener la retención.

## 3. Guion completo de narración

Las etiquetas entre corchetes son **instrucciones de interpretación** para Eleven v4 (D-019). El motor las elimina de los subtítulos (`escapeAss` y filtrado de etiquetas). La narración se genera **en una sola toma continua** y los cortes de imagen se sincronizan después con las marcas de tiempo por palabra.

| Bloque | Tiempo estimado | Narración |
|---|---|---|
| B1 Gancho | 0,0-3,0 | [tono íntimo, retador] Un millón de euros si sobrevives veinticuatro horas aquí. [pausa corta] ¿Aceptas? |
| B2 Llegada | 3,0-10,2 | [susurro que crece] Despiertas… hace sesenta y seis millones de años. [con ironía] Primer vecino: un *Edmontosaurus*… [divertido] con cresta de gallo. |
| B3 Primeras dificultades | 10,2-20,0 | [seco] Tienes sed. El río parece perfecto… [suspense, más lento] hasta que un tronco abre los ojos. [golpe] Cocodrilo. [pausa] Y no está solo. [susurro] Te alejas. Despacio. |
| B4 Encuentro | 20,0-34,6 | [cambio de luz, tenso] Mediodía. El rebaño deja de masticar. [muy bajo] Todo se calla. [pausa larga] [susurro] Pisadas. [énfasis grave] *Tyrannosaurus rex*. [rápido, cómico] Haces lo de las películas: te quedas quieto. [seco] Mala idea. [explicativo, rápido] Ve casi como un halcón. [acelerando, urgente] ¡Corres hacia el bosque, donde no cabe! |
| B5 Noche | 34,6-47,8 | [respira, calma tensa] Anochece. Subes a un árbol. [alivio] Por fin, a salvo. [suspense] Hasta que algo peludo te mira desde la rama: [ternura irónica] un mamífero diminuto. Tu pariente lejano. [bajo, inquietante] Abajo, ojos en la oscuridad. [pausa] Esta noche no duermes. |
| B6 Desenlace | 47,8-55,8 | [luminoso, aliviado] Amanece. [orgulloso] Sobrevives: lejos del río y lejos de los mitos de película. [cómplice] Y ojo: aquí el día duraba casi media hora menos. |
| B7 Bucle y CTA | 55,8-61,0 | [tentador] Te ofrecen el doble por quedarte otro día. [lento, inquietante] Mira el cielo. [pausa] [igual que en el gancho] ¿Aceptas? [cálido, rápido] Comenta. Y sigue a PlotRush. |

**Texto limpio de subtítulos:** el mismo, sin corchetes. Las cursivas se quitan, porque los subtítulos ASS se escapan.

## 4. Duración y palabras

- **154 palabras** y unos 960 caracteres sin etiquetas (unos 1.150 con etiquetas).
- Ritmo objetivo: unas 2,6 palabras/s más unos 4 s de pausas dramáticas, lo que da **60-62 s** contando 0,8 s de cierre.
- Si el render supera los 62 s, el primer recorte es «Muy» y «Te alejas.» en B3 (−1 s); el segundo, «donde no cabe» en B4 (−0,8 s).
- **Importante:** el comando `produce` exige menos de 60 s y como máximo 20 tramos, así que este guion **no se puede producir con `produce` tal cual**. Ver §16.

## 5. Ficha visual del protagonista

**Leo**, un adulto joven de unos 25 años. El nombre nunca se pronuncia: el espectador es él.

| Rasgo | Definición fija (copiar literal en los prompts) |
|---|---|
| Apariencia | Delgado, piel morena clara, cara ovalada, ojos grandes marrones muy expresivos, cejas gruesas y móviles, pelo castaño oscuro rizado y despeinado con un mechón que cae sobre la frente |
| Ropa | Sudadera **amarilla mostaza** con las mangas remangadas, pantalón corto cargo **verde azulado**, zapatillas **rojas** con suela blanca, mochila pequeña marrón |
| Rasgos identificativos | **Tirita blanca en la mejilla izquierda**, reloj analógico negro en la muñeca izquierda (sin números visibles) |
| Proporciones | 5,5 cabezas de alto, cabeza ligeramente grande, manos expresivas, silueta legible a contraluz |
| Colores | Mostaza #E3A72F, verde azulado #2F7F7A, rojo #D6453D, piel #C68E64, pelo #3B2A20 |
| Expresiones | (1) asombro con los ojos muy abiertos; (2) pánico cómico con la boca en «O»; (3) quietud forzada con un ojo temblando; (4) alivio exagerado; (5) cansancio con ojeras; (6) sonrisa triunfal sucia de barro; (7) mirada desafiante a cámara |

**Bloque literal para los prompts `[LEO]`:**
> *Leo, a slim young adult man with light-brown skin, big expressive brown eyes, thick eyebrows, messy curly dark-brown hair with one curl over the forehead, a small white bandage on his left cheek, mustard-yellow hoodie with rolled sleeves, teal cargo shorts, red sneakers with white soles, small brown backpack, black analog wristwatch on left wrist, 5.5 heads tall, slightly large head*

**Dinosaurios y fauna (todos de Hell Creek):**

| Animal | Diseño | Papel |
|---|---|---|
| *Edmontosaurus annectens* | Hadrosaurio de 9-12 m, pico ancho de pato, piel con escamas verde oliva y beige, **cresta carnosa roja tipo gallo** (licencia, ver §15), ojos dulces y curiosos | Vecino curioso, alivio cómico |
| *Tyrannosaurus rex* | 12 m, piel **escamosa** gris parda con manchas oscuras, ojos al frente ámbar, brazos cortos; aspecto intimidante, nunca demoníaco | Amenaza principal |
| Cocodrilo (*Borealosuchus*) | Unos 4 m, piel verde oscura, tamaño realista sin exagerar | Peligro del río |
| Mamífero pequeño (multituberculado tipo *Mesodma*) | Del tamaño de una ardilla, pelaje gris pardo, ojos negros enormes | Gag tierno nocturno |
| Ojos nocturnos (troodóntido pequeño) | Solo siluetas y brillo ocular dorado, plumas | Inquietud nocturna |

## 6. Guía de estilo artístico

- **Estilo:** ilustración cartoon 2D de calidad cinematográfica, al estilo de una película de animación europea. Contornos limpios y definidos, sombreado cel en dos o tres tonos, texturas pictóricas suaves en los fondos y composición con profundidad (primer término, término medio y fondo).
- **Paleta por hora:**
  - mañana: verdes frescos y dorado suave;
  - mediodía: luz blanca dura, sombras cortas, verde saturado;
  - atardecer: naranja, magenta y violeta;
  - noche: azul petróleo y luz de luna cian;
  - amanecer: oro, rosa y bruma.
  - **El cielo y la sombra hacen de reloj** (ver E3).
- **Vegetación de Hell Creek:** coníferas tipo ciprés de pantano y *Metasequoia*, árboles de hoja ancha con flores, palmeras bajas, helechos densos, colas de caballo en las orillas. **Sin praderas de hierba** (no existían).
- **Paisaje:** llanura aluvial con ríos sinuosos y meandros, bosques húmedos y bruma. Al este, el mar interior (no hace falta mostrarlo).
- **Iluminación:** luz motivada de un solo sol con contraluz para separar al personaje (el motor añade *rim light* y viñeta), rayos de luz entre los árboles y brillo ocular solo de noche.
- **Seguridad:** sin sangre, heridas ni violencia gráfica. La amenaza se cuenta con tamaño, sombras y miradas.
- **Composición para el motor:**
  - los sujetos principales, en la **franja central** (del 15 % al 65 % de la altura);
  - el **tercio inferior despejado** para los subtítulos;
  - una zona de seguridad del 6 % en los bordes por el *overscan* de 1,12.
- **Prohibido en todas las imágenes:** texto, letras, números, logotipos, marcas de agua, esferas con números, marcos y viñetas de cómic.

**Bloque literal `[STYLE]`:**
> *Cinematic 2D cartoon illustration, European animated feature film look, clean bold outlines, cel shading with 2-3 tones, soft painterly textures in backgrounds, rich saturated colors, strong depth with foreground/midground/background, Late Cretaceous Hell Creek floodplain with swamp cypress and dawn redwood trees, flowering broadleaf trees, low palms, dense ferns and horsetails, no grass meadows, vertical 9:16 composition, main subject in the central band, lower third kept simple and uncluttered for subtitles*

**Bloque literal `[NEG]`:**
> *no text, no letters, no numbers, no logos, no watermark, no speech bubbles, no frames, no blood, no gore, no photorealism, no 3D render look*

## 7. Storyboard plano a plano

- Los tiempos son estimaciones: los cortes reales se fijan **en la palabra exacta** con las marcas de tiempo de ElevenLabs.
- La columna «Prompt» contiene la parte específica del plano. El prompt completo es `[STYLE] + [LEO si aparece] + prompt + [hora/luz] + [NEG]` (ver §8).
- Las cámaras y efectos usan los valores reales del motor: `push-in`, `pull-out`, `pan-left`, `pan-right`, `hold`, efectos `glow`/`sparkles`/`dust`/`none`, transiciones `cut`/`flash`/`fade`.

| N.º | Inicio | Fin | Dur. | Narración exacta | Descripción visual | Personajes | Cámara | VFX | SFX | Prompt |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0,0 | 1,4 | 1,4 | «Un millón de euros» | Maletín abierto lleno de billetes sobre un helecho, brillando en un claro de selva | — | push-in (foco 0,5/0,45) | glow | Clic del maletín y brillo «ding» | *Close-up of an open silver briefcase overflowing with banknotes resting on giant ferns in a misty prehistoric clearing, warm golden light spilling out, morning light* |
| 2 | 1,4 | 3,0 | 1,6 | «si sobrevives veinticuatro horas aquí. ¿Aceptas?» | Leo junto al maletín mirando a cámara; detrás, entre las hojas, un enorme ojo ámbar de *T. rex* que no ve | Leo, T. rex (ojo) | pull-out | dust | Respiración profunda grave y rama crujiendo | *Leo standing next to the open briefcase, looking at the viewer with a confident challenging smirk, behind him between dense ferns a gigantic amber Tyrannosaurus eye is watching, he hasn't noticed, morning light* |
| 3 | 3,0 | 4,8 | 1,8 | «Despiertas…» | Primer plano: Leo boca abajo entre helechos, abre los ojos de golpe | Leo | push-in (foco 0,5/0,4) | none | Insectos y zumbido creciente | *Extreme close-up of Leo lying face-down among wet ferns, eyes snapping wide open in shock, dew drops, soft morning light* |
| 4 | 4,8 | 7,2 | 2,4 | «hace sesenta y seis millones de años.» | Gran plano general de la llanura aluvial de Hell Creek, río con meandros, bruma y bandada de aves primitivas | — | pan-right | dust | Pájaros, agua y viento | *Epic wide establishing shot of a Late Cretaceous floodplain, winding river with meanders, misty forests of swamp cypress and dawn redwoods, a flock of primitive toothed birds in the sky, tiny figure of Leo on a ridge in the foreground, early morning golden light* |
| 5 | 7,2 | 8,6 | 1,4 | «Primer vecino:» | Contrapicado: Leo se gira y una sombra enorme lo cubre | Leo | hold | none | Pisada lenta y suave | *Low angle shot of Leo turning his head nervously as a huge shadow falls over him, morning light* |
| 6 | 8,6 | 10,2 | 1,6 | «un *Edmontosaurus*… con cresta de gallo.» | La cabeza del *Edmontosaurus* masticando helechos con su cresta roja carnosa, inclina la cabeza con curiosidad | Edmontosaurus | push-in (foco 0,5/0,35) | sparkles | Masticación cómica y «boing» suave | *Close-up of a friendly Edmontosaurus head chewing ferns, wide duck-like beak, olive and beige scaly skin, a soft fleshy red rooster-like comb on top of its head, tilting its head curiously at the viewer, morning light* |
| 7 | 10,2 | 11,6 | 1,4 | «Tienes sed.» | Leo sudando, labios secos, sol deslumbrante detrás | Leo | push-in | glow | Jadeo y chicharras | *Medium close-up of Leo sweating heavily, dry cracked lips, squinting at a blinding sun behind him, humid haze, late morning light* |
| 8 | 11,6 | 13,4 | 1,8 | «El río parece perfecto…» | Río cristalino y apetecible con reflejos y troncos flotando | — | push-in (foco 0,5/0,55) | sparkles | Agua fluyendo, música dulce | *Inviting crystal-clear river with sparkling reflections, calm surface, a few floating logs, lush banks with horsetails, peaceful, late morning light* |
| 9 | 13,4 | 15,2 | 1,8 | «hasta que un tronco abre los ojos.» | Primer plano de un «tronco» en el agua: un ojo reptiliano se abre | Cocodrilo | push-in (foco 0,55/0,45) | none | Silencio y burbujeo grave | *Extreme close-up of what looks like a floating log in the river, a reptilian crocodile eye slowly opening on it, water droplets, tense mood, late morning light* |
| 10 | 15,2 | 16,4 | 1,2 | «Cocodrilo.» | Leo arrodillado en la orilla con agua en las manos, congelado | Leo | hold | none | Golpe musical (hit) | *Leo kneeling at the river bank with water cupped in his hands, completely frozen, eyes huge with panic, mouth in an O shape, late morning light* |
| 11 | 16,4 | 17,8 | 1,4 | «Y no está solo.» | Plano cenital del río: varios «troncos» con ojos | Cocodrilos | pull-out | none | Chapoteos múltiples | *High angle view of the river showing five floating log-like crocodiles with eyes above water converging slowly, ominous, late morning light* |
| 12 | 17,8 | 20,0 | 2,2 | «Te alejas. Despacio.» | Leo de perfil retrocediendo de puntillas, exagerado, como un mimo | Leo | pan-left | none | Pasos de puntillas cómicos | *Side view of Leo tiptoeing backwards away from the river in an exaggerated comedic way, arms raised, biting his lip, late morning light* |
| 13 | 20,0 | 21,8 | 1,8 | «Mediodía. El rebaño deja de masticar.» | Rebaño de *Edmontosaurus* bajo sol cenital; todos levantan la cabeza a la vez | Edmontosaurus ×6 | pan-right | none | La masticación se corta en seco | *A herd of six Edmontosaurus with red fleshy combs at midday under harsh overhead sun with short shadows, all raising their heads at the same time, alert, looking in the same direction* |
| 14 | 21,8 | 23,2 | 1,4 | «Todo se calla.» | Detalle de hojas; una libélula gigante inmóvil en el aire | — | hold | none | **Silencio total** (solo tono grave) | *Detail shot of still fern leaves with a large prehistoric dragonfly frozen mid-air, eerie stillness, harsh midday light* |
| 15 | 23,2 | 24,6 | 1,4 | «Pisadas.» | Charco con ondas concéntricas dentro de una huella gigante | — | push-in | dust | Pisada sub-grave (thump), agua vibrando | *Close-up of a muddy puddle inside a gigantic three-toed footprint, concentric ripples on the water surface, midday light* |
| 16 | 24,6 | 26,6 | 2,0 | «*Tyrannosaurus rex*.» | Contrapicado: el *T. rex* emerge entre los troncos, imponente | T. rex | pull-out (entrada con flash) | dust | Rugido grave contenido | *Dramatic low angle shot of a Tyrannosaurus rex emerging between tall tree trunks, scaly grey-brown skin with dark mottling, forward-facing amber eyes, short arms, imposing but not monstrous, harsh midday light with rays through the canopy* |
| 17 | 26,6 | 28,8 | 2,2 | «Haces lo de las películas: te quedas quieto.» | Leo rígido como una estatua, brazos pegados al cuerpo, un ojo le tiembla | Leo | hold | none | Música se detiene; gota de sudor «plic» | *Leo standing rigid like a statue with arms glued to his sides, trying not to breathe, one eye twitching, sweat drop on his forehead, comedic, harsh midday light* |
| 18 | 28,8 | 30,0 | 1,2 | «Mala idea.» | Ojo del *T. rex*; la pupila se enfoca | T. rex | push-in (foco 0,5/0,5) | none | Gruñido corto | *Extreme close-up of a Tyrannosaurus amber eye with the pupil narrowing and focusing, Leo reflected small in the eye, midday light* |
| 19 | 30,0 | 31,8 | 1,8 | «Ve casi como un halcón.» | Plano subjetivo del T. rex: Leo nítido en el centro, el entorno desenfocado | Leo (lejos) | push-in | glow | Tono agudo de «fijación» | *Point of view of the Tyrannosaurus: Leo perfectly sharp and visible in the center of the frame standing in the ferns, surroundings softly blurred, predatory focus, midday light* |
| 20 | 31,8 | 34,6 | 2,8 | «¡Corres hacia el bosque, donde no cabe!» | Leo esprintando entre árboles muy juntos; detrás, la cabeza del T. rex atascada entre dos troncos, frustrada | Leo, T. rex | pan-left (entrada con flash) | dust | Carrera, ramas rompiéndose, rugido frustrado | *Leo sprinting into a dense forest of closely packed trees, panicked comedic face, behind him a Tyrannosaurus head stuck between two thick trunks looking frustrated, dynamic motion, afternoon light* |
| 21 | 34,6 | 36,2 | 1,6 | «Anochece.» | Atardecer naranja y violeta sobre la llanura, siluetas del rebaño | Edmontosaurus (siluetas) | pan-right (entrada con fade) | dust | Transición musical, grillos | *Wide shot of a sunset over the floodplain, sky in orange magenta and violet, silhouettes of an Edmontosaurus herd walking along the river* |
| 22 | 36,2 | 38,0 | 1,8 | «Subes a un árbol. Por fin, a salvo.» | Leo sentado en una rama alta, abrazado al tronco, suspirando aliviado | Leo | push-in | none | Suspiro largo | *Leo sitting on a high tree branch hugging the trunk, exaggerated relieved sigh with closed eyes, dusk light in purple and orange* |
| 23 | 38,0 | 40,6 | 2,6 | «Hasta que algo peludo te mira desde la rama:» | Dos ojitos brillan en la misma rama, junto a Leo | Mamífero | push-in (foco 0,7/0,4) | none | Crujido pequeño, «squeak» | *Close shot along a tree branch at dusk, two tiny shiny eyes peeking from the leaves right next to Leo's hand, Leo slowly turning his head, suspense* |
| 24 | 40,6 | 43,2 | 2,6 | «un mamífero diminuto. Tu pariente lejano.» | Leo y el pequeño mamífero nariz con nariz, ambos sorprendidos | Leo, mamífero | hold | sparkles | Dos chillidos simultáneos | *Comedic close-up of Leo nose to nose with a tiny squirrel-sized furry grey-brown mammal with huge black eyes, both equally surprised, early night blue light* |
| 25 | 43,2 | 45,6 | 2,4 | «Abajo, ojos en la oscuridad.» | Picado desde la rama: sotobosque oscuro con varios pares de ojos dorados | Troodóntidos (siluetas) | push-in | none | Respiraciones, hojas, un chasquido | *High angle view from a tree branch down into a dark jungle undergrowth at night, several pairs of glowing golden eyes of small feathered dinosaurs barely visible as silhouettes, moonlight, ominous* |
| 26 | 45,6 | 47,8 | 2,2 | «Esta noche no duermes.» | Leo despierto, ojeras, luz de luna cian, luciérnagas | Leo | hold | sparkles | Grillos y música mínima | *Leo wide awake on the branch at night with dark circles under his huge eyes, hugging his knees, cyan moonlight, fireflies around* |
| 27 | 47,8 | 49,6 | 1,8 | «Amanece.» | Amanecer dorado sobre el río con bruma | — | pull-out (entrada con fade) | glow | Coro de aves, música se abre | *Beautiful golden sunrise over the misty river and forest, pink and gold sky, birds flying, hopeful* |
| 28 | 49,6 | 53,0 | 3,4 | «Sobrevives: lejos del río y lejos de los mitos de película.» | Leo triunfante en lo alto de una loma, sucio de barro; un *Edmontosaurus* detrás lo mira indiferente | Leo, Edmontosaurus | pull-out | sparkles | Golpe triunfal | *Leo standing triumphant on a hilltop at sunrise, muddy and messy, fists raised, an Edmontosaurus behind him chewing and looking unimpressed, golden light* |
| 29 | 53,0 | 55,8 | 2,8 | «Y ojo: aquí el día duraba casi media hora menos.» | Leo mira su reloj, confundido, con el sol ya alto | Leo | push-in (foco 0,45/0,45) | none | Tic-tac y «hmm» musical | *Leo looking at his analog wristwatch with a confused raised eyebrow, the sun already above the horizon behind him, watch face without numbers, morning light* |
| 30 | 55,8 | 57,6 | 1,8 | «Te ofrecen el doble por quedarte otro día.» | Dos maletines abiertos brillando sobre los helechos | — | push-in | glow | Doble «ding» | *Two open silver briefcases overflowing with banknotes on giant ferns, glowing golden light, morning light* |
| 31 | 57,6 | 59,2 | 1,6 | «Mira el cielo.» | Contrapicado: Leo mira hacia arriba; en el cielo de la mañana, un punto brillante con estela | Leo | push-in (foco 0,5/0,25) | glow | Tono agudo creciente y silencio | *Low angle shot of Leo looking up at the morning sky with a worried face, a small bright glowing point with a faint trail in the sky, ominous calm* |
| 32 | 59,2 | 61,0 | 1,8 | «¿Aceptas? Comenta. Y sigue a PlotRush.» | Leo mira a cámara con la misma composición del plano 2 (bucle); detrás, el ojo ámbar | Leo, T. rex (ojo) | pull-out | dust | Respiración grave, eco del clic del maletín | *Leo looking straight at the viewer with a challenging half smile, same composition as the opening shot, behind him between dense ferns a gigantic amber Tyrannosaurus eye watching, morning light* |

**Resumen:** 32 planos, de 1,2 a 3,4 s (media de 1,9 s). Ningún fondo se repite salvo el bucle deliberado de los planos 2 y 32. Leo aparece en 17 de los 32 planos.

## 8. Prompts individuales de generación de imágenes

**Composición de cada prompt:**

```
[STYLE] + ([LEO] si el plano lo incluye) + <prompt del plano, columna «Prompt» de §7> + [NEG]
```

**Calidad recomendada:** tamaño de 1024x1536, que el motor escala a 1080×1920.
- **Medium (10):** planos 1, 2, 6, 16, 17, 20, 24, 28, 31 y 32. Son el gancho, el bucle, las revelaciones y los gags principales.
- **Low (22):** el resto.

**Ejemplo de prompt completo (plano 17):**
> Cinematic 2D cartoon illustration, European animated feature film look, clean bold outlines, cel shading with 2-3 tones, soft painterly textures in backgrounds, rich saturated colors, strong depth with foreground/midground/background, Late Cretaceous Hell Creek floodplain with swamp cypress and dawn redwood trees, flowering broadleaf trees, low palms, dense ferns and horsetails, no grass meadows, vertical 9:16 composition, main subject in the central band, lower third kept simple and uncluttered for subtitles. Leo, a slim young adult man with light-brown skin, big expressive brown eyes, thick eyebrows, messy curly dark-brown hair with one curl over the forehead, a small white bandage on his left cheek, mustard-yellow hoodie with rolled sleeves, teal cargo shorts, red sneakers with white soles, small brown backpack, black analog wristwatch on left wrist, 5.5 heads tall, slightly large head. Leo standing rigid like a statue with arms glued to his sides, trying not to breathe, one eye twitching, sweat drop on his forehead, comedic, harsh midday light. No text, no letters, no numbers, no logos, no watermark, no speech bubbles, no frames, no blood, no gore, no photorealism, no 3D render look.

**Reglas de consistencia:**
- El bloque `[LEO]` se copia **literal**, sin resumirlo.
- Los planos que comparten hora usan la misma frase de luz.
- Si un plano sale con la ropa o la tirita cambiadas, se regenera solo ese plano (la caché es por prompt).

## 9. Instrucciones de animación por plano

Recursos del bloque `production` que se aplican en todos los planos:
- *overscan* de 1,12 con *parallax* por profundidad;
- viñeta;
- *rim light* en los personajes;
- respiración y balanceo si Leo se usa como capa;
- la transición por defecto es `cut`.

| N.º | Cámara (motor) | Transición de entrada | Efecto | Indicaciones adicionales |
|---|---|---|---|---|
| 1 | push-in, foco (0,5; 0,45) | — | glow | El empuje rápido termina en el maletín; el brillo marca el ritmo del «ding» |
| 2 | pull-out | cut | dust | Revelar el ojo en el último 30 % del plano; corte justo después de «¿Aceptas?» |
| 3 | push-in, foco (0,5; 0,4) | flash | none | El flash simula el despertar; empuje corto |
| 4 | pan-right | cut | dust | Paneo lento y épico; polvo como bruma |
| 5 | hold | cut | none | Quietud y sombra; la tensión es la quietud |
| 6 | push-in, foco (0,5; 0,35) | cut | sparkles | Destellos breves de ternura cómica |
| 7 | push-in | cut | glow | El brillo funciona como calor y deslumbramiento |
| 8 | push-in, foco (0,5; 0,55) | cut | sparkles | Destellos como reflejos del agua |
| 9 | push-in, foco (0,55; 0,45) | cut | none | Empuje lento; cortar en «ojos» |
| 10 | hold | flash | none | El flash y la sacudida coinciden con «Cocodrilo» |
| 11 | pull-out | cut | none | La revelación del grupo se apoya en el alejamiento |
| 12 | pan-left | cut | none | El paneo acompaña el retroceso |
| 13 | pan-right | cut | none | Primer plano de luz de mediodía (reloj visual) |
| 14 | hold | cut | none | **Plano mudo**: sin música |
| 15 | push-in | flash | dust | Flash y sacudida con la pisada; el polvo cae |
| 16 | pull-out | flash | dust | Segunda pisada; revelación del tamaño |
| 17 | hold | cut | none | Gag: inmovilidad total contra la cámara quieta |
| 18 | push-in, foco (0,5; 0,5) | cut | none | Empuje rápido hacia la pupila |
| 19 | push-in | cut | glow | Subjetiva; el brillo sugiere enfoque |
| 20 | pan-left | flash | dust | Momento de máxima energía; paneo rápido |
| 21 | pan-right | fade | dust | Paso del tiempo; fundido lento |
| 22 | push-in | cut | none | Alivio |
| 23 | push-in, foco (0,7; 0,4) | cut | none | El foco se desplaza hacia los ojitos |
| 24 | hold | cut | sparkles | Gag tierno |
| 25 | push-in | cut | none | Inquietud; empuje muy lento |
| 26 | hold | cut | sparkles | Destellos como luciérnagas |
| 27 | pull-out | fade | glow | Paso del tiempo; apertura luminosa |
| 28 | pull-out | cut | sparkles | Triunfo |
| 29 | push-in, foco (0,45; 0,45) | cut | none | Giro final (dato de la duración del día) |
| 30 | push-in | cut | glow | Tentación |
| 31 | push-in, foco (0,5; 0,25) | cut | glow | Empuje hacia el punto brillante |
| 32 | pull-out | flash | dust | Mismo encuadre que el 2 para cerrar el bucle |

Las transiciones `flash` son solo cinco (3, 10, 15/16, 20 y 32) para que no pierdan fuerza. Los `fade` marcan los dos saltos de tiempo.

## 10. Diseño sonoro

**Voz:** prioridad absoluta, porque la música y los efectos nunca deben tapar la voz. Mezcla `sidechain`: la música baja automáticamente cuando hay voz.

**Música** (generador `procedural`, curva `energy` e `hits`):

| Tramo | Energía | Carácter |
|---|---|---|
| 0-3 s | 0,6 | Pulso grave y un acorde suspendido |
| 3-10 s | 0,4 | Aventura ligera, pizzicato curioso |
| 10-20 s | 0,5 → 0,7 | Tensión creciente en el río |
| 20-21,8 s | 0,3 | Se adelgaza |
| 21,8-23,2 s | **0** | **Silencio** (plano 14) |
| 23,2-34,6 s | 0,8 → 1,0 | Percusión de persecución; corte seco en el plano 17 (gag) y vuelta a 1,0 en el plano 20 |
| 34,6-47,8 s | 0,35 | Nocturno, pad frío |
| 47,8-55,8 s | 0,7 | Resolución luminosa |
| 55,8-61 s | 0,5 → 0,2 | Tensión mínima que queda abierta para el bucle |

`hits` (acentos) en 1,4 · 15,2 · 23,2 · 24,6 · 28,8 · 31,8 · 49,6 · 59,2 s. Hay que ajustarlos a las marcas reales.

**Efectos (SFX):**
- Ambiente de selva: insectos, aves y agua.
- Pisadas sub-graves del T. rex con vibración.
- Crujidos de vegetación y ramas rotas.
- Rugido grave contenido, nunca chillón.
- Chapoteos y burbujeo.
- Chillido del mamífero.
- Clic del maletín y «dings».
- Tic-tac del reloj.
- *Whoosh* en los flashes.
- Grillos por la noche.
- Silencio real en el plano 14.

**Licencias:**
- Grabaciones propias.
- Freesound filtrado **solo CC0**.
- Paquetes *royalty-free* con uso comercial: por ejemplo, los paquetes GDC de Sonniss. Hay que revisar la licencia antes de usarlos.
- ElevenLabs Sound Effects solo con autorización expresa, porque tiene coste.
- Nada de rugidos de películas.

**Limitación actual:** el motor no tiene pista de efectos (ver E4). Mientras tanto se usan los `hits` musicales y los silencios de la curva de energía, o un archivo de efectos premezclado y con licencia mediante `music.generator: "file"`.

## 11. Estrategia de retención

- **0-3 s:** una apuesta (dinero), una amenaza visual (el ojo) y una pregunta directa. Sin logotipo ni saludo.
- **Un estímulo nuevo cada 1-3 s:** 32 imágenes distintas y ningún fondo repetido.
- **Bucles abiertos:**
  - «¿Aceptas?» se resuelve en el 49,6;
  - «y no está solo» se resuelve en el plano siguiente;
  - «mala idea» se explica en 1 s.
- **Rotura de expectativas:**
  - el tronco es un cocodrilo;
  - quedarse quieto no sirve;
  - «a salvo», pero aparece un mamífero;
  - el día era más corto.
- **Variación de ritmo:** del silencio absoluto (21,8 s) a la máxima energía (31,8 s), y la noche calmada antes del desenlace.
- **Recompensa:** tres datos verificables para compartir («el T. rex veía como un halcón», «el día duraba menos», «el Edmontosaurus tenía cresta»).
- **Repetición:** el plano 32 repite el encuadre del plano 2 y la palabra «¿Aceptas?», y el plano 31 deja un misterio (el punto en el cielo). Ambos invitan a volver a verlo.
- **Comentarios:** una pregunta binaria fácil de responder, más una polémica sana sobre qué es ese punto en el cielo.

## 12. Llamada a la acción

Dura unos 2 s, forma parte de la historia y va después del desenlace:

> «Te ofrecen el doble por quedarte otro día. Mira el cielo. ¿Aceptas? Comenta. Y sigue a PlotRush.»

La palabra «comenta» la justifica la propia pregunta. El comentario fijado propuesto es: *«¿Sí o no? Y una pista: ese punto brillante no es una estrella 🌠»*.

## 13. Tres propuestas de miniatura (portada vertical)

El texto se añade **después**, con el motor o en edición, y nunca dentro de la imagen generada.

**A. «¿1 millón o T. rex?»**
- **Composición:** Leo en primer término, a la izquierda, sujetando el maletín de billetes. Detrás, a la derecha, ocupando la mitad superior, la cabeza del T. rex con la boca entreabierta (sin dientes ensangrentados). Diagonal que va de la esquina inferior izquierda a la superior derecha.
- **Personajes:** Leo.
- **Dinosaurio:** *T. rex*.
- **Expresiones:** Leo con sonrisa tensa y los ojos de lado hacia el T. rex; el T. rex curioso.
- **Paleta:** mostaza y verde selva contra un cielo naranja.
- **Texto (4 palabras):** «¿1 MILLÓN O T. REX?».
- **Prompt:** `[STYLE] [LEO]` *Leo in the lower left foreground holding an open briefcase full of banknotes, nervous tight smile, eyes glancing sideways, behind him on the upper right a huge Tyrannosaurus head leaning in curiously with slightly open mouth, strong diagonal composition, orange sky, high contrast, upper area clear for a title* `[NEG]`

**B. «Quieto… no funciona»**
- **Composición:** un ojo del T. rex enorme ocupa el tercio superior. Leo, pequeño y rígido como una estatua, en el centro, reflejado en la pupila.
- **Personajes:** Leo.
- **Dinosaurio:** *T. rex* (solo el ojo).
- **Expresiones:** Leo con el ojo temblando y la boca apretada.
- **Paleta:** ámbar, negro y verde.
- **Texto (3 palabras):** «QUIETO NO FUNCIONA».
- **Prompt:** `[STYLE] [LEO]` *A giant amber Tyrannosaurus eye filling the top third of the frame, Leo small in the center frozen stiff like a statue with one eye twitching, his tiny reflection visible in the pupil, dramatic amber and dark green palette, bold and simple* `[NEG]`

**C. «24 horas aquí»**
- **Composición:** imagen partida en vertical. Arriba, el día, con Leo huyendo del rebaño; abajo, la noche, con Leo en el árbol y ojos brillando abajo. Un punto brillante en el cielo.
- **Personajes:** Leo dos veces.
- **Dinosaurios:** *Edmontosaurus* y ojos de troodóntido.
- **Expresiones:** pánico cómico arriba y agotamiento abajo.
- **Paleta:** día dorado contra noche cian.
- **Texto (3 palabras):** «24 HORAS AQUÍ».
- **Prompt:** `[STYLE] [LEO]` *Vertical split composition, top half daytime golden light with Leo running in comedic panic past a herd of Edmontosaurus with red fleshy combs, bottom half night cyan moonlight with exhausted Leo hugging a tree branch while glowing golden eyes watch from below, a small bright point in the sky, strong contrast between halves* `[NEG]`

**Recomendación:** la A para YouTube Shorts (curiosidad y dinero) y la B para TikTok y Reels (gag más rápido de leer).

## 14. Metadatos de publicación

**Títulos alternativos:**
1. ¿Sobrevivirías 24 horas con dinosaurios? 🦖
2. Un millón por sobrevivir un día en el Cretácico
3. Quedarte quieto ante un T. rex no funciona

**YouTube Shorts** (título 1)
> Te ofrecen un millón de euros por sobrevivir 24 horas hace 66 millones de años, en Hell Creek. Ríos con cocodrilos, un T. rex que ve casi como un halcón y una noche sin dormir. ¿Aceptarías? 🦖
> Datos científicos con fuentes en el comentario fijado. Animación generada con IA.
> #Shorts #dinosaurios #TRex #ciencia #PlotRush

**TikTok**
> ¿Aceptarías el reto? 💰🦖 Quedarse quieto NO funciona con un T. rex… #dinosaurios #trex #curiosidades #aprendeentiktok #PlotRush

**Instagram Reels**
> 24 horas en el Cretácico. Un millón de euros. Una sola regla: sobrevivir. 🦖
> ¿Lo intentarías? Cuéntamelo en los comentarios 👇
> #dinosaurios #ciencia #animación #curiosidades #PlotRush

**YouTube:**
- categoría 27 (Educación), según `studio.config.json`;
- idioma `es`;
- no está dirigido a menores (por decidir; el público es adolescente y adulto);
- **declaración de contenido sintético: sí**, porque son imágenes y voz generadas con IA y realistas en su contexto;
- primera subida `private` para revisarla.

## 15. Fuentes científicas: hechos, hipótesis y licencias creativas

| Afirmación | Tipo | Fuente |
|---|---|---|
| Hell Creek (Montana, Dakotas, Wyoming), unos 68-66 Ma; llanura aluvial con ríos y bosques; conserva el límite K-Pg | Hecho | Johnson 2002, *GSA Special Paper* 361; Hartman et al. 2002, *GSA SP* 361 |
| Fauna: *T. rex*, *Edmontosaurus annectens*, cocodrilianos (*Borealosuchus*, *Brachychampsa*), multituberculados, troodóntidos, aves primitivas | Hecho | Fossil Atlas / Atlas of Dinosaurs, Hell Creek Formation (resumen de la literatura primaria) |
| Flora dominada por angiospermas, helechos y coníferas; **sin praderas de hierba** | Hecho | Johnson 2002 |
| *T. rex* con campo binocular de unos 55° y agudeza visual comparable o superior a la de los halcones; quedarse quieto no lo engaña | Hecho (estimación) | Stevens 2006, *Journal of Vertebrate Paleontology* 26(2):321-330 |
| La piel del *T. rex* era mayoritariamente escamosa | Hecho | Bell et al. 2017, *Biology Letters* 13:20170092 |
| Velocidad del *T. rex* caminando, unos 4,6 km/h, y máxima de unos 20 km/h (estimaciones). No se dice en la narración: sirve de apoyo a «donde no cabe» | Estimación | van Bijlert et al. 2021, *Royal Society Open Science* 8:201441; Sellers et al. 2017, *PeerJ* 5:e3420 |
| Cresta carnosa en *Edmontosaurus* | Hecho en *E. regalis* (Alberta); **inferido** para *E. annectens* de Hell Creek | Bell et al. 2014, *Current Biology* 24(1):70-75 |
| El día duraba unos 23 h 31 min (372 días al año) | Hecho para unos 70 Ma (Campaniense). A 66 Ma sería algo más largo, así que «casi media hora menos» es una **aproximación** | de Winter et al. 2020, *Paleoceanography and Paleoclimatology* 35:e2019PA003723 |
| El impacto ocurrió en primavera boreal | Hecho (alta confianza) | During et al. 2022, *Nature* 603:91-94 |
| Algunos dinosaurios pequeños eran activos de noche | **Hipótesis** | Schmitz & Motani 2011, *Science* 332:705-708 |

**Licencias creativas (declaradas):**
1. Viajar en el tiempo y el maletín son ficción.
2. La cresta «de gallo» del *Edmontosaurus* de Hell Creek se extrapola de *E. regalis*; el color rojo es inventado.
3. El punto brillante en el cielo insinúa el asteroide. La narración **no** afirma que el impacto sea al día siguiente: es un *teaser*. Llegaría por el sureste (desde Yucatán) y no se vería así desde Hell Creek.
4. Los colores de piel y plumaje son especulativos.
5. El tamaño de la cabeza del T. rex en los primeros planos está exagerado por perspectiva.
6. «Donde no cabe» es una simplificación: un animal de 12 m tendría dificultades en bosque denso, pero no hay estudio que lo cuantifique.

**Afirmaciones descartadas por no estar verificadas o ser falsas:**
- La fuerza de mordida en cifras.
- «El T. rex te huele a kilómetros».
- *Dakotaraptor* (taxón discutido).
- *Quetzalcoatlus* (no es de Hell Creek).
- La «visión basada en movimiento» de *Parque Jurásico*.

## 16. Estimación de costes con la configuración real

**Precios de [studio.config.json](../../studio.config.json):**
- ElevenLabs: 0,0002 €/carácter.
- Imagen `gpt-image-2.6-flare` a 1024x1536, como cota superior: low 0,0215 €, medium 0,0755 € y high 0,2135 €.
- Gasto del mes: unos 1,65 € de un límite de 100 €.

| Concepto | Cantidad | Escenario barato | **Recomendado** | Calidad alta |
|---|---|---|---|---|
| Narración (una toma, Eleven v4) | Unos 1.150 caracteres | 0,23 € | 0,23 € | 0,23 € |
| Ilustraciones | 32 | 32 low = 0,69 € | 10 medium + 22 low = 1,23 € | 32 medium = 2,42 € |
| Miniaturas | 3 | Low = 0,06 € | Medium = 0,23 € | High = 0,64 € |
| Planificación con LLM | 0-1 llamada | 0 € (guion hecho a mano) | 0,02 € | 0,02 € |
| **Total estimado** | | **unos 0,98 €** | **unos 1,71 €** | **unos 3,31 €** |

**Presupuesto que pediría:** `--budget=2.5`, porque el escenario recomendado deja un margen del 45 % para regenerar 5-8 planos con fallos de consistencia. Los precios de imagen son cotas superiores, así que el coste real suele ser menor.

### Viabilidad técnica con el motor actual

| Requisito del guion | Estado en el motor | Acción |
|---|---|---|
| 32 planos de 1-3 s con narración continua | `production` admite **un plano por escena de narración** y `produce` admite entre 15 y 20 tramos | **E1:** subplanos cortados por marcas de tiempo de palabra dentro de un bloque (`timeline.words` ya existe). Imprescindible para la calidad pedida |
| Guion y storyboard escritos a mano | `produce` genera el plan con el LLM y exige menos de 60 s | **E2:** generar las ilustraciones desde un storyboard humano (reutilizando `creative.renderIllustration` con su caché y presupuesto) y permitir 60-62 s |
| Indicador de hora | No hay capa de HUD | **E3** (opcional): la hora se cuenta con el cielo, la sombra y la narración, lo que **ya funciona** |
| Pista de efectos sonoros | No existe | **E4** (opcional): mientras tanto, `hits` y silencios de la música, o un archivo premezclado y con licencia |
| Interpretación emocional | Ya existe (D-019) | `--voice-model=eleven_v4`, que admite etiquetas de audio y continuidad. Opcionalmente `--voice=851ejYcv2BoNPjrkw93G` |
| Consistencia de Leo | El proveedor de imagen no admite imagen de referencia | Bloque `[LEO]` literal y repetición selectiva. Riesgo medio; ver §17 |

**Alternativa sin tocar el motor** (calidad inferior):
- **Opción a:** 32 escenas con proveedor `tts`, `leadIn`/`tail` cerca de 0 y `minSceneDuration` de 1. Problema: 32 llamadas que reinician la entonación, aunque la continuidad de v4 (`previous_text`/`next_text`) lo mitiga.
- **Opción b:** una sola narración continua con proveedor `file`, que el motor trocea por silencios. Solo corta donde hay pausas, así que los cortes a mitad de frase de los planos 9, 19 y 23 se perderían.

Cualquiera de las dos requiere escribir un `project.json` a mano.

**Recomendación:** autorizar **E1 y E2**, que son extensiones genéricas del motor reutilizables en todos los vídeos de PlotRush, antes de producir este vídeo.

## 17. Evaluación crítica y posibles mejoras

**Puntos fuertes:**
- El gancho funciona en 3 s sin texto.
- Cada sección tiene un giro.
- Los tres datos son verificables y contradicen mitos populares.
- El humor sale de las situaciones.
- El bucle del final es natural.
- No hay ningún plano repetido sin intención.

**Riesgos:**
1. **Consistencia de Leo** en 17 imágenes sin imagen de referencia: es el riesgo principal. Mitigaciones:
   - el bloque literal `[LEO]`;
   - rasgos muy distintivos (tirita, sudadera mostaza, zapatillas rojas);
   - revisar los fotogramas antes del render final.
   - Opcionalmente, 4-5 capas transparentes de Leo con distintas expresiones para los primeros planos de reacción (unos 0,30 €), aunque se pierde integración con el fondo.
2. **Densidad del guion:** 154 palabras en unos 60 s es rápido. Si la voz v4 suena atropellada, hay que aplicar los recortes de §4 antes que acelerar la voz.
3. **Sin E1**, la calidad baja de forma visible, porque los planos quedan atados a frases completas.
4. **Plano 31 (asteroide):** puede generar comentarios del tipo «eso no es así». Está declarado como licencia en la descripción y el comentario fijado, y además genera interacción.
5. **Leyes de IA y plataformas:** marcar el contenido sintético en YouTube y TikTok.
6. **Sin efectos sonoros reales** (E4), el vídeo pierde parte de su impacto. El silencio y las pisadas son los efectos más rentables de añadir primero.

**Mejoras posibles (fase 2):**
- Una capa de reloj sutil (E3) en las transiciones de tiempo.
- Una pista de efectos con licencia.
- Un segundo protagonista en vídeos de la serie («situaciones imposibles»).
- Una prueba A/B de los ganchos 1 y 3 en Shorts.
- Generar primero **solo los planos 2, 17 y 24 en low** (unos 0,07 €) para validar el estilo y la consistencia de Leo antes de producir el resto.

**Próximo paso propuesto:** revisar este documento, aprobar o ajustar el guion, decidir sobre E1 y E2 y autorizar la prueba de estilo de unos 0,07 €.
