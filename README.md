# Prestamista

Herramienta local para evaluar solicitudes de préstamo, cobrar y llevar el registro de lo prestado.

<p align="center"><img src="docs/capturas/evaluar.png" alt="Evaluación de una solicitud: veredicto, riesgo, tasa y factores" width="100%"></p>

| Cobros | Préstamos |
|---|---|
| <img src="docs/capturas/cobros.png" alt="Cuotas vencidas y próximas con acceso a WhatsApp"> | <img src="docs/capturas/prestamos.png" alt="Métricas de la cartera, comparación con plazo fijo y prueba de estrés"> |

<sub>Capturas con personas y préstamos inventados.</sub>

## Cómo abrirla
Doble clic en `Iniciar.bat` (necesita Node.js). Se abre en http://localhost:5179.
Para cerrarla, cerrá la ventana negra de la consola. Solo funciona desde esta computadora.

## Pestañas
- **Evaluar:** consulta el CUIT en la Central de Deudores del BCRA y devuelve riesgo estimado, tasa, cuota, monto máximo y veredicto con consejos. Si el cliente ya existe, completa su historial y aplica su límite.
- **Cobros:** cuotas vencidas, las de esta semana y las de los próximos 30 días. Registrás pagos (también parciales) y abrís WhatsApp con el mensaje de cobro ya redactado (lo enviás vos).
- **Préstamos:** métricas, comparación con el plazo fijo y la inflación, prueba de estrés, detalle de cuotas, pagos y punitorios, exportación a CSV, y contrato de mutuo y pagaré para imprimir.
- **Clientes:** ficha por cliente con puntualidad, límite que sube cuando paga bien (y se congela o bloquea si no), datos de contacto y monitoreo del BCRA de los deudores activos.
- **Ajustes:** tus datos, tasas (automáticas desde el BCRA), riesgo, límites, punitorios, monitoreo y copias de seguridad.

## Datos y copias
- Todo queda en `data/datos.json`.
- Cada vez que se guarda, se hace una copia diaria en `data/respaldos/` (se guardan los últimos 30 días).
- Si configurás una carpeta externa en Ajustes (OneDrive, Google Drive), también se copia ahí.
- Desde Ajustes podés descargar una copia completa o restaurar una. Antes de restaurar, lo actual se guarda en `data/respaldos/antes-de-restaurar-….json`.
- Si `datos.json` se daña, la app avisa y no guarda nada encima (para no perder lo que había). El archivo dañado se conserva en `data/respaldos/danado-….json` y podés restaurar una copia desde Ajustes.

## Limitaciones
- El riesgo es una **estimación por reglas**, no un modelo estadístico. Se ajusta con tu historial real, pero hacen falta decenas de préstamos cerrados para que eso pese.
- No verifica ingresos: eso lo hacés vos con comprobantes.
- La Central de Deudores se actualiza una vez por mes, con unos 2 meses de demora.
- El monitoreo y las tasas automáticas funcionan solo mientras la app está abierta y con internet.
- **El contrato y el pagaré son borradores**: revisalos con un abogado antes de usarlos. Si el deudor es consumidor, aplica la Ley 24.240 y puede limitar el uso del pagaré.
- Pedí consentimiento antes de consultar a alguien en el BCRA.
- No reemplaza asesoramiento legal ni contable.
