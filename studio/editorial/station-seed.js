'use strict';

// A bounded setting for short briefs. No source text or trend titles enter the script.
module.exports = function stationSeed({ character, destination, ...options }) {
  const who = character;
  const assets = ['station','human','silhouette'];
  return {
    ...options, character, title: 'El último andén de ' + destination, motif: 'el silbido',
    setup: `${who} lleva veinte años cerrando la estación de ${destination}.`,
    stakes: 'Esta noche se jubila y su hija ha prometido venir a recogerle.',
    conflict: 'Ya no quedan trenes, pero alguien silba junto al túnel clausurado.',
    paths: [
      {
        hooks: ['¿Quién sigue ahí abajo?'], assets,
        clue: 'Son tres notas, las mismas que usaba para llamar a su hija cuando era pequeña.',
        choice: `${who} contesta cambiando la última nota, como en aquel juego.`,
        reveal: 'Desde el andén de enfrente, una mujer corrige la melodía. Luego se encienden las luces y aparecen todos los compañeros del turno de noche.',
        payoff: 'Su hija había ensayado con ellos el silbido de despedida.',
        details: ['La primera nota tiembla. La segunda se alarga hasta que apenas queda aire.', 'Al otro lado del andén se recorta una silueta.']
      },
      {
        hooks: ['¿Por qué responde el túnel?'], assets,
        clue: 'Cada vez que da un paso, la nota sube de tono. Cuando se detiene, también se corta.',
        choice: `${who} vuelve sobre sus pasos y pisa una a una las baldosas del andén.`,
        reveal: 'Una de ellas se hunde. Al levantar el pie, sale un chorro de aire por la grieta. El suelo está cediendo.',
        payoff: 'Su hija llega corriendo. El silbido la frena a un paso del derrumbe.',
        details: ['La única salida queda justo al otro lado del andén.', 'Una silueta cruza la entrada.']
      }
    ]
  };
};
