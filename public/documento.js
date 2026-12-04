/* global Calc */
(async function () {
  'use strict';
  const el = document.getElementById('doc');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const $m = (v) => '$ ' + nf.format(Math.round(v * 100) / 100);
  const pc = (v, d = 2) => Number(v).toFixed(d).replace('.', ',') + '%';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const fechaLarga = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
  const fechaCorta = (iso) => iso.split('-').reverse().join('/');
  const letras = (v) => {
    const ent = Math.floor(v);
    const cent = Math.round((v - ent) * 100);
    return 'PESOS ' + Calc.numeroALetras(ent).toUpperCase() + (cent ? ` CON ${String(cent).padStart(2, '0')}/100` : '');
  };
  const blank = (v) => (v ? esc(v) : '<span class="blank"></span>');

  const id = new URLSearchParams(location.search).get('id');
  let datos;
  try {
    datos = await (await fetch('/api/datos')).json();
  } catch {
    el.innerHTML = '<div class="err">No se pudo conectar con la app. Abrí este documento desde Prestamista.</div>';
    return;
  }
  const p = (datos.prestamos || []).find((x) => x.id === id);
  if (!p) { el.innerHTML = '<div class="err">No se encontró el préstamo.</div>'; return; }

  const yo = Calc.mergeAjustes(datos.ajustes).yo;
  const cli = (datos.clientes || {})[Calc.claveCliente(p)] || {};
  const g = p.garante;
  const total = p.cuotas.reduce((s, c) => s + c.cuota, 0);
  const cuota = p.cuotas[0].cuota;
  const tna = p.tem * 12 * 100;
  const punMensual = (p.punitorioTem || 0) * 100;
  const ciudad = yo.ciudad || '';
  const fechaDoc = p.fechaInicio;
  const ultimoVenc = p.cuotas[p.cuotas.length - 1].venc;
  const idDeudor = cli.dni ? `DNI ${esc(cli.dni)}` + (p.cuit ? `, CUIT/CUIL ${Calc.formatoCuit(p.cuit)}` : '') : p.cuit ? `CUIT/CUIL ${Calc.formatoCuit(p.cuit)}` : 'DNI <span class="blank"></span>';

  let n = 0;
  const ord = ['PRIMERA', 'SEGUNDA', 'TERCERA', 'CUARTA', 'QUINTA', 'SEXTA', 'SÉPTIMA', 'OCTAVA', 'NOVENA', 'DÉCIMA', 'UNDÉCIMA', 'DUODÉCIMA'];
  const cl = (titulo, texto) => `<p class="cl"><b>${ord[n++]} – ${titulo}.</b> ${texto}</p>`;

  const contrato = `
  <div class="page">
    <div class="draft">Borrador generado por Prestamista. Revisalo con un abogado antes de firmarlo: si el deudor es un consumidor, la Ley 24.240 (art. 36) exige información adicional y puede limitar el uso del pagaré.</div>
    <h1>CONTRATO DE MUTUO</h1>
    <h2>${p.garante ? 'CON FIANZA SOLIDARIA' : '&nbsp;'}</h2>
    <p>En la ciudad de ${blank(ciudad)}, el ${fechaLarga(fechaDoc)}, entre <b>${blank(yo.nombre)}</b>, DNI ${blank(yo.dni)}, con domicilio en ${blank(yo.domicilio)} (en adelante, “EL MUTUANTE”), y <b>${blank(p.nombre)}</b>, ${idDeudor}, con domicilio en ${blank(cli.domicilio)} (en adelante, “EL MUTUARIO”)${g ? `, y <b>${blank(g.nombre)}</b>, DNI ${blank(g.dni)}, con domicilio en ${blank(g.domicilio)} (en adelante, “EL FIADOR”)` : ''}, convienen celebrar el presente contrato de mutuo, que se regirá por los artículos 1525 y siguientes del Código Civil y Comercial de la Nación y por las siguientes cláusulas:</p>
    ${cl('Objeto', `EL MUTUANTE entrega en préstamo a EL MUTUARIO la suma de <b>${letras(p.monto)} (${$m(p.monto)})</b>, mediante transferencia bancaria a una cuenta de titularidad de EL MUTUARIO. La constancia de la transferencia y el presente servirán de suficiente recibo.`)}
    ${cl('Devolución', `EL MUTUARIO se obliga a devolver dicha suma, con más sus intereses, en <b>${p.n} cuotas mensuales y consecutivas de ${$m(cuota)}</b> cada una (sistema francés), con vencimiento la primera el ${fechaLarga(p.cuotas[0].venc)} y las restantes el mismo día de cada mes siguiente, conforme al cronograma del Anexo I. El total a pagar asciende a <b>${$m(total)}</b>.`)}
    ${cl('Intereses y costo', `El capital devengará un interés compensatorio a una tasa nominal anual (TNA) del ${pc(tna)}, equivalente a una tasa efectiva mensual (TEM) del ${pc(p.tem * 100)} y a una tasa efectiva anual (TEA) del ${pc(p.tea)}. No se cobran comisiones ni gastos adicionales, por lo que el costo financiero total (CFT) expresado como tasa efectiva anual es del ${pc(p.tea)}.`)}
    ${cl('Lugar y forma de pago', `Los pagos se efectuarán por transferencia bancaria a la cuenta de EL MUTUANTE ${yo.alias ? `identificada con el alias/CBU <b>${esc(yo.alias)}</b>` : '<span class="blank"></span>'}, o a la que éste indique por escrito. Los pagos se imputarán primero a intereses punitorios, luego a intereses compensatorios y finalmente a capital, de la cuota más antigua a la más reciente.`)}
    ${cl('Mora e intereses punitorios', `La mora se producirá de pleno derecho por el solo vencimiento de cualquiera de los plazos pactados, sin necesidad de interpelación judicial o extrajudicial alguna (art. 886 CCyCN). A partir del día ${(p.diasGracia || 0) + 1} posterior a cada vencimiento impago se devengará, además del interés compensatorio, un interés punitorio del ${pc(punMensual)} mensual sobre los importes adeudados, hasta su efectivo pago.`)}
    ${cl('Caducidad de los plazos', 'La falta de pago de dos (2) cuotas, consecutivas o alternadas, facultará a EL MUTUANTE a considerar vencidos todos los plazos y a exigir el pago íntegro del saldo adeudado, con más los intereses compensatorios y punitorios que correspondan.')}
    ${cl('Cancelación anticipada', 'EL MUTUARIO podrá cancelar anticipadamente, en forma total o parcial, el saldo adeudado, abonando el capital pendiente con más los intereses devengados hasta la fecha del pago, sin penalidad alguna.')}
    ${cl('Pagaré', `En garantía del cumplimiento de las obligaciones asumidas, EL MUTUARIO suscribe en este acto un pagaré a favor de EL MUTUANTE por la suma de ${$m(total)}${g ? ', avalado por EL FIADOR' : ''}. Cancelado íntegramente el préstamo, el pagaré será devuelto a EL MUTUARIO.`)}
    ${g ? cl('Fianza', 'EL FIADOR se constituye en fiador solidario, liso, llano y principal pagador de todas las obligaciones asumidas por EL MUTUARIO en el presente contrato, con renuncia expresa a los beneficios de excusión y división (arts. 1584 y 1590 CCyCN), y su obligación subsistirá hasta la total cancelación de la deuda.') : ''}
    ${cl('Domicilios y jurisdicción', 'Las partes constituyen domicilio en los indicados en el encabezamiento, donde serán válidas todas las notificaciones. Para cualquier controversia derivada del presente, las partes se someten a los tribunales ordinarios con competencia en el domicilio de EL MUTUARIO.')}
    <p>En prueba de conformidad, se firman ${g ? 'tres' : 'dos'} ejemplares de un mismo tenor y a un solo efecto, en el lugar y fecha indicados.</p>
    <div class="firmas">
      <div class="firma"><div>EL MUTUANTE</div><div>Aclaración: ${esc(yo.nombre)}</div><div>DNI: ${esc(yo.dni)}</div></div>
      <div class="firma"><div>EL MUTUARIO</div><div>Aclaración: ${esc(p.nombre)}</div><div>DNI: ${esc(cli.dni || '')}</div></div>
      ${g ? `<div class="firma"><div>EL FIADOR</div><div>Aclaración: ${esc(g.nombre)}</div><div>DNI: ${esc(g.dni)}</div></div>` : ''}
    </div>
  </div>

  <div class="page">
    <h1>ANEXO I</h1>
    <h2>Cronograma de pagos</h2>
    <p>Préstamo de ${$m(p.monto)} otorgado el ${fechaCorta(p.fechaInicio)} a ${esc(p.nombre)}. TNA ${pc(tna)} · TEM ${pc(p.tem * 100)} · TEA ${pc(p.tea)} · CFT ${pc(p.tea)}.</p>
    <table>
      <thead><tr><th>Cuota</th><th>Vencimiento</th><th>Importe</th><th>Interés</th><th>Capital</th><th>Saldo de capital</th></tr></thead>
      <tbody>${(() => { let s = p.monto; return p.cuotas.map((c) => { s -= c.capital; return `<tr><td>${c.nro}</td><td>${fechaCorta(c.venc)}</td><td>${$m(c.cuota)}</td><td>${$m(c.interes)}</td><td>${$m(c.capital)}</td><td>${$m(Math.max(0, s))}</td></tr>`; }).join(''); })()}
      <tr><td><b>Total</b></td><td></td><td><b>${$m(total)}</b></td><td>${$m(total - p.monto)}</td><td>${$m(p.monto)}</td><td></td></tr></tbody>
    </table>
    <div class="firmas">
      <div class="firma"><div>EL MUTUANTE</div></div>
      <div class="firma"><div>EL MUTUARIO</div></div>
      ${g ? '<div class="firma"><div>EL FIADOR</div></div>' : ''}
    </div>
  </div>

  <div class="page">
    <div class="pagare">
      <div class="top"><span>${blank(ciudad)}, ${fechaLarga(fechaDoc)}</span><span class="monto">${$m(total)}</span></div>
      <p>A la vista, <b>PAGARÉ SIN PROTESTO</b> (art. 50, Decreto-Ley 5965/63) a <b>${blank(yo.nombre)}</b>, DNI ${blank(yo.dni)}, o a su orden, la cantidad de <b>${letras(total)}</b>, por igual valor recibido en préstamo a mi entera satisfacción.</p>
      <p>Pagadero en ${blank(yo.domicilio)}. De conformidad con el art. 36 del Decreto-Ley 5965/63, el plazo para la presentación al cobro se amplía a cinco (5) años desde la fecha de libramiento.</p>
      <div class="firmas" style="margin-top:16mm">
        <div class="firma"><div>Firma del librador</div><div>Aclaración: ${esc(p.nombre)}</div><div>DNI: ${esc(cli.dni || '')}</div><div>Domicilio: ${esc(cli.domicilio || '')}</div></div>
        ${g ? `<div class="firma"><div>Por aval</div><div>Aclaración: ${esc(g.nombre)}</div><div>DNI: ${esc(g.dni)}</div><div>Domicilio: ${esc(g.domicilio)}</div></div>` : ''}
      </div>
    </div>
    <p style="margin-top:10mm;font:10pt system-ui,sans-serif;color:#555">Vencimiento de la última cuota del mutuo: ${fechaCorta(ultimoVenc)}. El pagaré garantiza el contrato de mutuo de la misma fecha y debe devolverse al cancelarse la deuda.</p>
  </div>`;

  el.innerHTML = contrato;
  document.title = `Mutuo y pagaré · ${p.nombre || 'préstamo'} · ${fechaCorta(p.fechaInicio)}`;
})();
