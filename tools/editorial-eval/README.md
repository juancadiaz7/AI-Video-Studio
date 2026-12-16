# Evaluación editorial independiente

Promptfoo está preparado como herramienta de desarrollo separada. No se ha instalado ni ejecutado durante la implementación. No modifica `package.json`, dependencias ni Node del motor principal.

En un terminal dedicado, con una distribución **portable de Node 24.15.x** (o una versión posterior compatible de la rama 24), ajustar la ruta a su ubicación real:

```powershell
$env:Path = "C:\tools\node-v24.15.0-win-x64;$env:Path"
Set-Location tools/editorial-eval
npm install --ignore-scripts
npm run eval
```

El cambio de PATH solo afecta a ese terminal; no cambiar el selector global de Node ni el runtime del motor. `.nvmrc`, `.node-version` y `engine-strict` fijan el requisito de este paquete, no el del estudio. Promptfoo se fija a `0.128.0`, licencia MIT, © Promptfoo 2025; el paquete instalado contiene su licencia. No se copia ni modifica su código.

El proveedor `provider.cjs` implementa la interfaz oficial `id()/callApi()` y usa únicamente los controles locales del estudio. La configuración no incluye proveedores remotos, generadores o jueces LLM; el wrapper desactiva telemetría y compartir resultados. No hay llamadas de pago. Los resultados incluyen versiones de rúbrica, hashes de referencias y coste cero.

El conjunto compara `la-vida-recordada` con un ejemplo sintético aprobado para calibración. El texto y los controles no reciben las etiquetas esperadas; los assertions de Promptfoo verifican el resultado a posteriori. Los controles locales detectan contrato y falta de evidencia, pero no pretenden medir toda la calidad narrativa. La revisión semántica real sigue en `script evaluate --allow-spend`, con caché, presupuesto y registro del motor, y no se ejecuta en este benchmark.

Referencia de la interfaz reutilizada: https://www.promptfoo.dev/docs/providers/custom-api/
