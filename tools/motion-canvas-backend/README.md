# Backend vectorial opcional

Exportar con `node studio/cli.js editorial export-motion-canvas <scene.json>`. Se crea un proyecto nuevo con SVG/recursos copiados, poses/expresiones muestreadas y componentes vectoriales nativos de Motion Canvas. No cambia el backend por defecto ni instala paquetes.

En el directorio exportado, la activación opcional requiere `npm install --ignore-scripts` y `npm start`; abre solo localhost. Este paquete sigue la plantilla MIT de Motion Canvas (licencia y commit en `studio/integrations/vendor`). No se ha instalado ni ejecutado en esta tarea. No se afirma paridad visual: la primera vista vectorial admite fills, imágenes/SVG, poses articuladas y texto; los efectos/cámaras complejas se rechazan o requieren el backend layers. La exportación es para previsualización, no acredita un MP4 renderizado por Motion Canvas.
