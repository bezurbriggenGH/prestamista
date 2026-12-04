/* global Calc */
(function () {
  'use strict';

  // ================= estado =================
  const state = {
    datos: { ajustes: null, prestamos: [], clientes: {}, monitoreo: {}, monitoreoFecha: null, version: 0 },
    mercado: null,
    mercadoError: null,
    bcra: null, bcraCuit: null,
    ev: null, input: null,
    autoKey: null,
    monitoreando: false,
    estres: { pct: 20, rec: null },
  };

  // Ajustes efectivos: si autoTasas está activo, las tasas de referencia salen del BCRA.
  function A() {
    const a = Calc.mergeAjustes(state.datos.ajustes);
    const m = state.mercado;
    if (a.autoTasas && m) {
      if (m.plazoFijo) a.tasaSegura = Calc.tnaPlazoFijoATea(m.plazoFijo.valor);
      if (m.prestamosPersonales) a.tasaBancoRef = Calc.tnaMensualATea(m.prestamosPersonales.valor);
    }
    return a;
  }
  const clientesRes = () => Calc.resumenClientes(state.datos.prestamos, A());

  // ================= utilidades =================
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
  const money = (v) => (v == null || isNaN(v) || !isFinite(v) ? '—' : (v < 0 ? '−$ ' : '$ ') + nf0.format(Math.abs(Math.round(v))));
  const pct = (v, d = 1) => (v == null || isNaN(v) ? '—' : (v * 100).toFixed(d).replace('.', ',').replace('-', '−') + '%');
  const pctRaw = (v, d = 1) => (v == null || isNaN(v) ? '—' : Number(v).toFixed(d).replace('.', ',') + '%');
  const parseMoney = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
  const hoy = Calc.hoyISO;
  const fecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const periodo = (p) => (p ? `${String(p).slice(4, 6)}/${String(p).slice(2, 4)}` : '');
  const cuitFmt = Calc.formatoCuit;
  const nombreDe = (p) => p.nombre || cuitFmt(p.cuit) || 'Sin nombre';

  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }

  async function guardar(opciones) {
    if (state.cargaFallida) {
      toast('No se guardó: los datos no se cargaron bien al abrir. Recargá la página.', 5000);
      return false;
    }
    let ok = false;
    try {
      const url = '/api/datos' + (opciones && opciones.restaurar ? '?restaurar=1' : '');
      const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state.datos) });
      const j = await r.json();
      if (r.status === 409) {
        // Otra pestaña o ventana guardó en el medio: se traen sus datos en lugar de pisarlos.
        // Un diálogo abierto apunta a los datos viejos: se cierra para que se repita con los nuevos.
        if (dlg.open) dlg.close();
        await recargarDatos();
        toast('Los datos cambiaron en otra pestaña o ventana. Ya se actualizaron acá: repetí lo último que hiciste.', 7000);
        return false;
      }
      if (!r.ok) throw new Error(j.error);
      state.datos.version = j.version;
      ok = true;
      // Se muestra después del mensaje de éxito de quien llamó, para que no lo tape
      if (j.externo === 'error') setTimeout(() => toast(j.error, 6000), 2700);
    } catch {
      toast('No se pudo guardar. ¿Está corriendo el servidor?', 5000);
    }
    actualizarBadges();
    return ok;
  }

  function descargar(nombre, contenido, tipo) {
    const blob = new Blob([contenido], { type: tipo });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  const moneyInput = (inp) => {
    inp.addEventListener('blur', () => { const v = parseMoney(inp.value); inp.value = v ? '$ ' + nf0.format(v) : ''; });
    inp.addEventListener('focus', () => { const v = parseMoney(inp.value); inp.value = v ? String(v) : ''; });
  };

  // ================= tabs =================
  let tabActual = 'evaluar';
  function irA(tab) {
    tabActual = tab;
    $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + tab));
    renderTab();
    window.scrollTo(0, 0);
  }
  $$('.tab').forEach((b) => b.addEventListener('click', () => irA(b.dataset.tab)));

  function renderTab() {
    if (tabActual === 'evaluar') evaluar();
    if (tabActual === 'cobros') renderCobros();
    if (tabActual === 'prestamos') renderPrestamos();
    if (tabActual === 'clientes') renderClientes();
    if (tabActual === 'ajustes') renderAjustes();
  }

  function alertasMonitoreo() {
    return Object.entries(state.datos.monitoreo || {}).filter(([, m]) => m.alertas && m.alertas.length);
  }

  function actualizarBadges() {
    const m = Calc.metricas(state.datos.prestamos);
    const b = $('#badge-cobros');
    b.textContent = m.vencidasCant;
    b.classList.toggle('hidden', !m.vencidasCant);
    const al = alertasMonitoreo().length;
    const c = $('#badge-clientes');
    c.textContent = al;
    c.classList.toggle('hidden', !al);
  }

  // ================= diálogo genérico =================
  const dlg = $('#dlg');
  function abrirDialogo(html, onSubmit) {
    const f = $('#dlg-form');
    f.innerHTML = html;
    $$('input.money', f).forEach(moneyInput);
    f.onsubmit = async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const ok = await onSubmit(new FormData(f));
      if (ok !== false) dlg.close();
    };
    dlg.showModal();
    const first = $('input:not([type=hidden])', f);
    if (first) first.focus();
  }

  // ================================================================
  // EVALUAR
  // ================================================================
  const form = $('#form-eval');
  $$('input.money', form).forEach(moneyInput);

  const cuitInp = $('#cuit');
  cuitInp.addEventListener('input', () => {
    const d = cuitInp.value.replace(/\D/g, '').slice(0, 11);
    let f = d;
    if (d.length > 2) f = d.slice(0, 2) + '-' + d.slice(2);
    if (d.length > 10) f = d.slice(0, 2) + '-' + d.slice(2, 10) + '-' + d.slice(10);
    cuitInp.value = f;
    const msg = $('#cuit-msg');
    if (d.length === 11) {
      const ok = Calc.validarCuit(d);
      msg.textContent = ok ? '' : 'El dígito verificador no coincide. Revisá el número.';
      msg.className = 'hint' + (ok ? '' : ' bad');
    } else { msg.textContent = ''; msg.className = 'hint'; }
    if (state.bcraCuit && state.bcraCuit !== d) { state.bcra = null; state.bcraCuit = null; renderBcra(); }
  });
  cuitInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); consultarBcra(); } });

  function leerInput() {
    const fd = new FormData(form);
    return {
      cuit: (fd.get('cuit') || '').replace(/\D/g, ''),
      nombre: (fd.get('nombre') || '').trim(),
      telefono: (fd.get('telefono') || '').trim(),
      monto: parseMoney(fd.get('monto')),
      plazo: Number(fd.get('plazo')) || 0,
      ingreso: parseMoney(fd.get('ingreso')),
      otrasCuotas: parseMoney(fd.get('otrasCuotas')),
      tipoIngreso: fd.get('tipoIngreso'),
      antiguedad: fd.get('antiguedad'),
      ingresoVerificado: !!fd.get('ingresoVerificado'),
      historialConmigo: fd.get('historialConmigo'),
      destino: fd.get('destino'),
      relacion: fd.get('relacion'),
      garante: !!fd.get('garante'),
      pagare: !!fd.get('pagare'),
    };
  }

  form.addEventListener('input', evaluar);
  form.addEventListener('change', evaluar);
  $('#btn-limpiar').addEventListener('click', () => {
    form.reset();
    state.bcra = null; state.bcraCuit = null; state.autoKey = null;
    $('#cuit-msg').textContent = '';
    $('#cli-msg').textContent = '';
    renderBcra(); evaluar();
  });

  // Reconoce clientes existentes y completa su historial automáticamente
  function detectarCliente(input) {
    const msg = $('#cli-msg');
    const tieneId = (input.cuit && input.cuit.length === 11) || input.nombre;
    if (!tieneId) { msg.textContent = ''; return null; }
    const key = Calc.claveCliente(input);
    const cli = clientesRes()[key] || null;
    if (!cli) { msg.textContent = ''; msg.className = 'hint'; return null; }
    const extra = state.datos.clientes[key] || {};
    if (state.autoKey !== key) {
      state.autoKey = key;
      form.elements.historialConmigo.value = cli.historial;
      if (!form.elements.telefono.value && extra.telefono) form.elements.telefono.value = extra.telefono;
      if (!form.elements.nombre.value && cli.nombre) form.elements.nombre.value = cli.nombre;
      input.historialConmigo = cli.historial;
    }
    const lim = cli.estadoLimite === 'bloqueado' ? 'bloqueado' : cli.estadoLimite === 'congelado' ? 'límite congelado' : `disponible ${money(cli.disponible)}`;
    msg.textContent = `Cliente conocido: ${cli.prestamos.length} préstamo(s) · puntualidad ${cli.puntualidad == null ? '—' : pct(cli.puntualidad, 0)} · ${lim}. Historial completado desde tu registro.`;
    msg.className = 'hint ' + (cli.estadoLimite === 'bloqueado' || cli.estadoLimite === 'congelado' ? 'bad' : 'ok');
    return cli;
  }

  // ---------- BCRA ----------
  $('#btn-bcra').addEventListener('click', consultarBcra);

  async function consultarBcra() {
    const cuit = cuitInp.value.replace(/\D/g, '');
    const msg = $('#cuit-msg');
    if (!Calc.validarCuit(cuit)) {
      msg.textContent = 'Ingresá un CUIT/CUIL válido de 11 dígitos.';
      msg.className = 'hint bad';
      return;
    }
    const btn = $('#btn-bcra');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    msg.textContent = 'Consultando la Central de Deudores…'; msg.className = 'hint';
    try {
      const r = await fetch('/api/bcra/' + cuit);
      state.bcra = Calc.resumirBcra(await r.json());
      state.bcraCuit = cuit;
      if (state.bcra.error) { msg.textContent = state.bcra.error; msg.className = 'hint bad'; }
      else {
        msg.textContent = state.bcra.encontrado ? 'Consulta realizada.' : 'Consulta realizada: sin registros en el sistema financiero.';
        msg.className = 'hint ok';
        const nombre = form.elements.nombre;
        if (!nombre.value && state.bcra.denominacion) nombre.value = state.bcra.denominacion;
      }
    } catch {
      msg.textContent = 'No se pudo consultar. ¿Está corriendo el servidor?'; msg.className = 'hint bad';
    } finally {
      btn.disabled = false; btn.textContent = 'Consultar BCRA';
      renderBcra(); evaluar();
    }
  }

  function renderBcra() {
    const card = $('#bcra-card');
    const b = state.bcra;
    if (!b || b.error) { card.classList.add('hidden'); card.innerHTML = ''; return; }
    card.classList.remove('hidden');
    if (!b.encontrado) {
      card.innerHTML = `<h3>Central de Deudores · BCRA</h3>
        <div class="bcra-head"><span class="bcra-name">Sin registros</span><span class="pill">Sin historial</span></div>
        <p class="muted" style="margin:0">No tiene deudas informadas por bancos ni financieras en los últimos 24 meses. No es una mala señal en sí misma, pero tampoco hay forma de verificar cómo paga.</p>`;
      return;
    }
    const sit = b.peorActual;
    const pillCls = sit <= 1 ? 'ok' : sit === 2 ? 'warn' : 'bad';
    const hist = b.historial.slice().reverse();
    const flags = [];
    if (b.procesoJud) flags.push('<span class="pill bad">Proceso judicial</span>');
    if (b.situacionJuridica) flags.push('<span class="pill bad">Situación jurídica</span>');
    if (b.irrecuperable) flags.push('<span class="pill bad">Irrecuperable</span>');
    if (b.refinanciaciones) flags.push('<span class="pill warn">Refinanciaciones</span>');
    if (b.recategorizacion) flags.push('<span class="pill warn">Recategorización obligatoria</span>');
    if (b.chequesImpagos) flags.push(`<span class="pill bad">${b.chequesImpagos} cheque(s) rechazado(s) impago(s)</span>`);
    else if (b.chequesTotal) flags.push(`<span class="pill warn">${b.chequesTotal} cheque(s) rechazado(s), pagados</span>`);
    if (b.mesesConAtraso) flags.push(`<span class="pill warn">${b.mesesConAtraso} mes(es) con atraso en 24</span>`);
    if (b.enRevision) flags.push('<span class="pill">Datos en revisión</span>');
    const ents = b.entidades.filter((e) => e.monto > 0 || e.situacion >= 2).slice(0, 8);
    card.innerHTML = `<h3>Central de Deudores · BCRA · ${periodo(b.periodo)}</h3>
      <div class="bcra-head">
        <span class="bcra-name">${esc(b.denominacion || '')}</span>
        <span class="pill ${pillCls}">Situación ${sit} · ${esc(Calc.ETIQUETAS_SITUACION[sit] || '')}</span>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">Deuda total informada</div><div class="v">${money(b.deudaTotal)}</div></div>
        <div class="stat"><div class="k">Entidades</div><div class="v">${b.entidades.filter((e) => e.monto > 0).length}</div></div>
        <div class="stat"><div class="k">Peor situación 24 meses</div><div class="v">${b.peorHistorico || sit}</div></div>
      </div>
      ${hist.length ? `<div style="margin-top:16px">
        <div class="timeline">${hist.map((h) => `<span class="s${h.peor}" title="${periodo(h.periodo)} · situación ${h.peor}"></span>`).join('')}</div>
        <div class="timeline-legend"><span>${periodo(hist[0].periodo)}</span><span>Peor situación por mes</span><span>${periodo(hist[hist.length - 1].periodo)}</span></div>
      </div>` : ''}
      ${flags.length ? `<div class="flags">${flags.join('')}</div>` : ''}
      ${ents.length ? `<table class="ent">${ents.map((e) => `<tr class="${e.situacion >= 3 ? 'neg' : e.situacion === 2 ? 'c-alto' : ''}"><td>${esc(e.entidad)}</td><td class="num">sit. ${e.situacion}</td><td>${money(e.monto)}</td></tr>`).join('')}</table>` : ''}`;
  }

  // ---------- evaluación ----------
  function evaluar() {
    const input = leerInput();
    const cli = detectarCliente(input);
    state.input = input;
    const out = $('#eval-out');
    if (!input.monto && !input.ingreso) {
      state.ev = null;
      out.innerHTML = `<div class="empty"><strong>Cargá una solicitud</strong>Ingresá el CUIT, el monto y los ingresos para ver el análisis.</div>`;
      return;
    }
    const m = Calc.metricas(state.datos.prestamos);
    const ev = Calc.evaluar(input, state.bcra, A(), { cliente: cli, calibracion: m.calibracion });
    state.ev = ev;
    out.innerHTML = renderEval(ev);
    const reg = $('#btn-registrar');
    if (reg) { reg.addEventListener('click', registrar); moneyInput($('#reg-monto')); }
  }

  function refMercado() {
    const m = state.mercado;
    if (!m) return '';
    const parts = [];
    if (m.plazoFijo) parts.push(`plazo fijo ${pctRaw(Calc.tnaPlazoFijoATea(m.plazoFijo.valor))} TEA`);
    if (m.prestamosPersonales) parts.push(`préstamo personal bancario ${pctRaw(Calc.tnaMensualATea(m.prestamosPersonales.valor))} TEA`);
    if (m.inflacionInteranual) parts.push(`inflación ${pctRaw(m.inflacionInteranual.valor)} interanual`);
    return parts.length ? `Referencias BCRA: ${parts.join(' · ')}.` : '';
  }

  function renderEval(ev) {
    const A_ = A();
    const titulos = { prestar: 'Prestar', prestar_menos: 'Prestar menos', no_prestar: 'No prestar' };
    const sub = {
      prestar: `${money(ev.montoSugerido)} a ${ev.n} meses`,
      prestar_menos: `Hasta ${money(ev.montoSugerido)} en lugar de ${money(ev.monto)}`,
      no_prestar: 'No cumple tus criterios',
    };
    const cat = ev.categoria;
    const factores = ev.factores.slice().sort((a, b) => Math.abs(Math.log(b.m)) - Math.abs(Math.log(a.m)));
    const montoBase = ev.veredicto === 'no_prestar' ? ev.monto : ev.montoSugerido;
    const filas = montoBase > 0 ? Calc.cronograma(montoBase, ev.tem, ev.n, hoy()) : [];

    return `
      <div class="card v-${ev.veredicto}">
        <div class="verdict">
          <div class="verdict-title"><span class="dot"></span>${titulos[ev.veredicto]}</div>
          <div class="muted">${sub[ev.veredicto]}</div>
        </div>
        <ul class="reasons">${ev.motivos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        ${ev.advertencias.length ? `<ul class="reasons warn">${ev.advertencias.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      </div>

      <div class="stats">
        <div class="stat"><div class="k">Riesgo de no pago</div><div class="v c-${cat.id}">${pct(ev.pdPlazo)}</div><div class="s">${cat.texto} · ${pct(ev.pdAnual)} anual · estimado</div></div>
        <div class="stat"><div class="k">Tasa a cobrar</div><div class="v">${pctRaw(ev.tea)}</div><div class="s">TEA · ${pct(ev.tem, 2)} mensual · TNA ${pctRaw(ev.tna)}</div></div>
        <div class="stat"><div class="k">Cuota (${money(montoBase)})</div><div class="v">${money(ev.veredicto === 'no_prestar' ? ev.cuota : ev.cuotaSug)}</div><div class="s">${(() => { const r = ev.veredicto === 'no_prestar' ? ev.ratioCuota : ev.ratioCuotaSug; return r != null ? pct(r, 0) + ' de su ingreso con otras cuotas' : 'Sin ingreso cargado'; })()}</div></div>
        <div class="stat"><div class="k">Ganancia esperada</div><div class="v ${ev.gananciaEsperada >= 0 ? '' : 'neg'}">${ev.veredicto === 'no_prestar' ? '—' : money(ev.gananciaEsperada)}</div><div class="s">Intereses ${money(ev.interesesSug)} menos pérdida esperada</div></div>
        <div class="stat"><div class="k">Pérdida si no paga</div><div class="v">${ev.veredicto === 'no_prestar' ? '—' : money(ev.perdidaSiNoPaga)}</div><div class="s">Recupero estimado ${ev.recupero}%</div></div>
        <div class="stat"><div class="k">Monto máximo</div><div class="v">${money(Math.min(ev.montoMaxIngreso == null ? Infinity : ev.montoMaxIngreso, ev.montoMaxExpo))}</div><div class="s">Por ingreso ${money(ev.montoMaxIngreso)} · por límite ${money(ev.montoMaxExpo)}</div></div>
      </div>
      <p class="note" style="margin:0">Objetivo: ${pctRaw(A_.tasaSegura)} (alternativa segura${A_.autoTasas && state.mercado ? ', BCRA' : ''}) + ${A_.margen} de margen + ${A_.costos} de costos = ${pctRaw(ev.objetivoTea)} TEA, ajustado por riesgo. ${esc(refMercado())}</p>

      <div class="card">
        <h3>Qué influye en el riesgo</h3>
        ${factores.length ? `<table class="factors">${factores.map((f) => `<tr><td>${esc(f.texto)}</td><td class="m ${f.m > 1 ? 'up' : f.m < 1 ? 'down' : ''}">${f.m > 1 ? '+' : '−'}${Math.round(Math.abs(f.m - 1) * 100)}%</td></tr>`).join('')}</table>` : '<p class="muted" style="margin:0">Sin factores: se usa el riesgo base.</p>'}
        <p class="note" style="margin:14px 0 0">Riesgo base ${pctRaw(A_.pdBase)} anual × factores. Es una estimación por reglas, no una medición: se ajusta sola a medida que registrás préstamos y ves quién paga.</p>
      </div>

      <div class="card">
        <h3>Consejos</h3>
        <ol class="tips">${ev.consejos.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
      </div>

      ${filas.length ? `<div class="card"><details>
        <summary>Cronograma de pagos · sistema francés</summary>
        <table class="tbl"><thead><tr><th>Cuota</th><th>Vence</th><th>Cuota</th><th>Interés</th><th>Capital</th><th>Saldo</th></tr></thead>
        <tbody>${filas.map((c) => `<tr><td>${c.nro}</td><td>${fecha(c.venc)}</td><td>${money(c.cuota)}</td><td>${money(c.interes)}</td><td>${money(c.capital)}</td><td>${money(c.saldo)}</td></tr>`).join('')}</tbody></table>
      </details></div>` : ''}

      ${ev.veredicto !== 'no_prestar' ? `<div class="card">
        <h3>Registrar préstamo</h3>
        <div class="register">
          <label class="field"><span>Monto otorgado</span><input id="reg-monto" class="money" value="$ ${nf0.format(ev.montoSugerido)}"></label>
          <label class="field"><span>Fecha de entrega</span><input id="reg-fecha" type="date" value="${hoy()}"></label>
          <button type="button" id="btn-registrar" class="btn primary">Registrar</button>
        </div>
        <p class="note" style="margin:10px 0 0">Se guarda con ${pctRaw(ev.tea)} TEA, ${ev.n} cuotas, punitorios del ${A_.punitorioPct}% de la tasa después de ${A_.diasGracia} días de gracia, y la foto actual del BCRA para el monitoreo.</p>
      </div>` : ''}`;
  }

  async function registrar() {
    const ev = state.ev;
    const input = state.input;
    if (!ev) return;
    const monto = parseMoney($('#reg-monto').value);
    const f = $('#reg-fecha').value;
    if (!(monto > 0) || !f) { toast('Completá monto y fecha.'); return; }
    if (!input.nombre && !input.cuit) { toast('Completá el nombre o el CUIT del deudor.'); return; }
    if (monto > ev.montoSugerido && !confirm(`Vas a prestar ${money(monto)}, más que el máximo sugerido (${money(ev.montoSugerido)}). ¿Registrar igual?`)) return;
    const foto = state.bcra && state.bcraCuit === input.cuit ? Calc.fotoBcra(state.bcra) : null;
    const p = Calc.crearPrestamo(input, ev, monto, f, A(), foto);
    if (input.garante) p.garante = { nombre: '', dni: '', domicilio: '' };
    state.datos.prestamos.unshift(p);
    const key = Calc.claveCliente(p);
    state.datos.clientes[key] = Object.assign({}, state.datos.clientes[key], {
      nombre: input.nombre || (state.datos.clientes[key] || {}).nombre || '',
      cuit: p.cuit,
      telefono: input.telefono || (state.datos.clientes[key] || {}).telefono || '',
    });
    if (foto && p.cuit && !state.datos.monitoreo[p.cuit]) {
      state.datos.monitoreo[p.cuit] = { inicial: foto, ultimo: foto, fecha: foto.fecha, alertas: [] };
    }
    if (!(await guardar())) { state.datos.prestamos = state.datos.prestamos.filter((x) => x !== p); return; }
    toast('Préstamo registrado. Podés generar el contrato desde Préstamos.');
    state.autoKey = null;
    evaluar();
  }

  // ================================================================
  // PAGOS (compartido por Cobros y Préstamos)
  // ================================================================
  function fechaPagoValida(p, f) {
    if (f < p.fechaInicio) { toast(`La fecha del pago es anterior al préstamo (${fecha(p.fechaInicio)}).`); return false; }
    if (f > hoy() && !confirm(`La fecha del pago (${fecha(f)}) es futura. ¿Registrarlo igual?`)) return false;
    return true;
  }

  function dialogoPago(p, montoSugerido, titulo) {
    abrirDialogo(`
      <h3>${esc(titulo || 'Registrar pago')}</h3>
      <p class="muted" style="margin:-6px 0 16px">${esc(nombreDe(p))} · préstamo de ${money(p.monto)}</p>
      <div class="two">
        <label class="field"><span>Monto recibido</span><input name="monto" class="money" value="$ ${nf0.format(Math.round(montoSugerido || 0))}" required></label>
        <label class="field"><span>Fecha</span><input name="fecha" type="date" value="${hoy()}" required></label>
      </div>
      <label class="field"><span>Nota</span><input name="nota" placeholder="Opcional (ej. transferencia Mercado Pago)"></label>
      <p class="note" style="margin:0 0 16px">Se aplica primero a punitorios, después a interés y capital, de la cuota más vieja a la más nueva. Si paga de más, adelanta cuotas.</p>
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" value="ok">Registrar pago</button></div>`,
    async (fd) => {
      const monto = parseMoney(fd.get('monto'));
      const f = fd.get('fecha');
      if (!(monto > 0) || !f) { toast('Completá monto y fecha.'); return false; }
      if (!fechaPagoValida(p, f)) return false;
      p.pagos.push({ id: 'g' + Date.now().toString(36), fecha: f, monto, nota: (fd.get('nota') || '').trim() });
      if (!(await guardar())) { p.pagos.pop(); return false; }
      toast(`Pago de ${money(monto)} registrado.`);
      renderTab();
    });
  }

  function mensajeCobro(p, c) {
    const A_ = A();
    const nombre = (p.nombre || '').trim().split(/\s+/)[0] || '';
    const saludo = nombre ? `Hola ${nombre}` : 'Hola';
    const alias = A_.yo.alias ? ` Podés transferir a ${A_.yo.alias}.` : '';
    if (c.estado === 'vencida') {
      const pun = c.punitorio >= 1 ? ` (incluye ${money(c.punitorio)} de punitorios)` : '';
      return `${saludo}. Te escribo porque la cuota ${c.nro} de ${p.n} venció el ${fecha(c.venc)} (hace ${c.diasAtraso} días) y figura impaga. El saldo al día de hoy es ${money(c.restante + c.punitorio)}${pun}.${alias} ¿Me confirmás cuándo la vas a transferir? Gracias.`;
    }
    return `${saludo}, ¿cómo estás? Te recuerdo que el ${fecha(c.venc)} vence la cuota ${c.nro} de ${p.n} por ${money(c.restante)}.${alias} ¡Gracias!`;
  }

  // ================================================================
  // COBROS
  // ================================================================
  function renderCobros() {
    const h = hoy();
    const en7 = Calc.sumarDias(h, 7), en30 = Calc.sumarDias(h, 30);
    const vencidas = [], semana = [], mes = [];
    for (const p of state.datos.prestamos) {
      const a = Calc.analizarPrestamo(p, h);
      if (a.estado === 'cancelado' || a.estado === 'incobrable') continue;
      for (const c of a.cuotas) {
        if (c.estado === 'pagada') continue;
        const item = { p, a, c };
        if (c.estado === 'vencida') vencidas.push(item);
        else if (c.venc <= en7) semana.push(item);
        else if (c.venc <= en30) mes.push(item);
      }
    }
    vencidas.sort((x, y) => (x.c.venc < y.c.venc ? -1 : 1));
    semana.sort((x, y) => (x.c.venc < y.c.venc ? -1 : 1));
    mes.sort((x, y) => (x.c.venc < y.c.venc ? -1 : 1));
    const suma = (arr, conPun) => arr.reduce((s, x) => s + x.c.restante + (conPun ? x.c.punitorio : 0), 0);
    const enMora = new Set(vencidas.filter((x) => x.c.diasAtraso > (x.p.diasGracia || 0)).map((x) => x.p.id)).size;

    $('#cobros-stats').innerHTML = `
      <div class="stat"><div class="k">Vencido</div><div class="v ${vencidas.length ? 'neg' : ''}">${money(suma(vencidas, true))}</div><div class="s">${vencidas.length} cuota(s) · ${enMora} préstamo(s) en mora</div></div>
      <div class="stat"><div class="k">Vence esta semana</div><div class="v">${money(suma(semana))}</div><div class="s">${semana.length} cuota(s)</div></div>
      <div class="stat"><div class="k">Próximos 30 días</div><div class="v">${money(suma(semana) + suma(mes))}</div><div class="s">${semana.length + mes.length} cuota(s)</div></div>`;

    const al = alertasMonitoreo();
    $('#cobros-alertas').innerHTML = al.length
      ? `<div class="banner warn">El monitoreo del BCRA detectó cambios en ${al.length} deudor(es). <button class="link" data-goto="clientes">Ver en Clientes</button></div>` : '';

    const fila = ({ p, a, c }) => {
      const key = Calc.claveCliente(p);
      const tel = Calc.telWa((state.datos.clientes[key] || {}).telefono);
      const monto = c.restante + c.punitorio;
      const cuando = c.estado === 'vencida'
        ? `<span class="neg">hace ${c.diasAtraso} día(s)</span>`
        : (() => { const d = Calc.dias(h, c.venc); return d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`; })();
      return `<tr data-id="${esc(p.id)}" data-nro="${c.nro}">
        <td><div>${esc(nombreDe(p))}</div><small class="muted">Cuota ${c.nro} de ${p.n}${c.parcial ? ' · pago parcial' : ''}</small></td>
        <td>${fecha(c.venc)}<br><small>${cuando}</small></td>
        <td class="num">${money(monto)}${c.punitorio >= 1 ? `<br><small class="muted">incl. ${money(c.punitorio)} punit.</small>` : ''}</td>
        <td class="acts">
          <button class="btn small" data-act="pago">Registrar pago</button>
          ${tel ? `<a class="btn small" data-act="wa" href="https://wa.me/${tel}?text=${encodeURIComponent(mensajeCobro(p, c))}" target="_blank" rel="noopener">WhatsApp</a>`
              : `<button class="btn small" data-act="copiar" title="Cargá su teléfono en Clientes para abrir WhatsApp directo">Copiar mensaje</button>`}
        </td></tr>`;
    };
    const tabla = (titulo, arr, vacio) => `
      <div class="card section">
        <h3>${titulo}</h3>
        ${arr.length ? `<table class="tbl cobros"><tbody>${arr.map(fila).join('')}</tbody></table>` : `<p class="muted" style="margin:0">${vacio}</p>`}
      </div>`;

    const hayActivos = state.datos.prestamos.some((p) => { const e = Calc.analizarPrestamo(p, h).estado; return e === 'aldia' || e === 'mora'; });
    $('#cobros-lista').innerHTML = !hayActivos
      ? `<div class="empty"><strong>No hay cobros pendientes</strong>Cuando registres préstamos, acá vas a ver qué vence y qué está atrasado.</div>`
      : tabla('Vencidas', vencidas, 'Nada vencido.') + tabla('Esta semana', semana, 'Nada vence en los próximos 7 días.') + tabla('Próximos 30 días', mes, 'Nada más en los próximos 30 días.')
        + '<p class="note">WhatsApp abre el mensaje redactado en tu WhatsApp: lo revisás y lo enviás vos. La app no manda nada sola.</p>';
  }

  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) { e.preventDefault(); irA(g.dataset.goto); }
  });

  $('#cobros-lista').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const tr = el.closest('tr');
    const p = state.datos.prestamos.find((x) => x.id === tr.dataset.id);
    if (!p) return;
    const a = Calc.analizarPrestamo(p);
    const c = a.cuotas.find((x) => x.nro === Number(tr.dataset.nro));
    if (el.dataset.act === 'pago') {
      e.preventDefault();
      const sugerido = c.estado === 'vencida' ? a.adeudadoHoy : c.restante + c.punitorio;
      dialogoPago(p, sugerido, `Registrar pago · cuota ${c.nro}`);
    } else if (el.dataset.act === 'copiar') {
      e.preventDefault();
      try { await navigator.clipboard.writeText(mensajeCobro(p, c)); toast('Mensaje copiado.'); }
      catch { prompt('Copiá el mensaje:', mensajeCobro(p, c)); }
    }
  });

  // ================================================================
  // PRÉSTAMOS
  // ================================================================
  function renderPrestamos() {
    const P = state.datos.prestamos;
    const m = Calc.metricas(P);
    const cal = m.calibracion;
    $('#metricas').innerHTML = `
      <div class="stat"><div class="k">Capital en la calle</div><div class="v">${money(m.enLaCalle)}</div><div class="s">${m.activos} préstamo(s) activo(s)</div></div>
      <div class="stat"><div class="k">Total prestado</div><div class="v">${money(m.prestado)}</div><div class="s">${m.cantidad} préstamo(s)</div></div>
      <div class="stat"><div class="k">Cobrado</div><div class="v">${money(m.cobrado)}</div><div class="s">Intereses ${money(m.interesesCobrados)} · punit. ${money(m.punitoriosCobrados)}</div></div>
      <div class="stat"><div class="k">Vencido impago</div><div class="v ${m.vencidoMonto >= 1 ? 'neg' : ''}">${money(m.vencidoMonto)}</div><div class="s">${m.enMora} préstamo(s) en mora</div></div>
      <div class="stat"><div class="k">Resultado cerrados</div><div class="v ${m.resultadoCerrados > 0 ? 'pos' : m.resultadoCerrados < 0 ? 'neg' : ''}">${m.cerrados ? money(m.resultadoCerrados) : '—'}</div><div class="s">${m.rendimientoCerrados != null ? pct(m.rendimientoCerrados) + ' sobre capital' : 'Sin préstamos cerrados'}</div></div>
      <div class="stat"><div class="k">Incobrables</div><div class="v ${m.incobrables ? 'neg' : ''}">${m.tasaIncobrable != null ? pct(m.tasaIncobrable) : '—'}</div><div class="s">${m.incobrables} de ${m.cerrados} cerrados · ${money(m.montoIncobrable)}</div></div>`;

    renderRendimiento();
    renderEstres();

    $('#calib').innerHTML = cal.cerrados
      ? `Calibración: esperabas ${cal.esperados.toFixed(1).replace('.', ',')} incobrables y hubo ${cal.reales} en ${cal.cerrados} préstamos cerrados. El modelo ajusta el riesgo ×${cal.mult.toFixed(2).replace('.', ',')} (peso ${pct(cal.peso, 0)}; crece con más préstamos).`
      : 'La calibración empieza cuando cerrás préstamos (pagados o incobrables): ahí el modelo compara lo estimado con lo real.';

    const lista = $('#lista-prestamos');
    if (!P.length) {
      lista.innerHTML = `<div class="empty"><strong>Todavía no registraste préstamos</strong>Evaluá una solicitud y usá “Registrar”.</div>`;
      return;
    }
    const abiertos = new Set($$('.loan[open]', lista).map((d) => d.dataset.id));
    lista.innerHTML = P.map((p) => renderPrestamo(p, abiertos.has(p.id))).join('');
    $$('input.money', lista).forEach(moneyInput);
  }

  const PILL_ESTADO = {
    aldia: '<span class="pill">Al día</span>',
    mora: '<span class="pill bad">En mora</span>',
    cancelado: '<span class="pill ok">Cancelado</span>',
    incobrable: '<span class="pill bad">Incobrable</span>',
  };

  function estadoCuota(c, gracia) {
    if (c.estado === 'pagada') return c.diasAtraso > gracia ? `<span class="c-alto">Pagada con ${c.diasAtraso} días de atraso</span>` : 'Pagada';
    if (c.estado === 'vencida') return `<span class="neg">Vencida hace ${c.diasAtraso} día(s)${c.parcial ? ' · parcial' : ''}</span>`;
    return c.parcial ? 'Pendiente · parcial' : 'Pendiente';
  }

  function renderPrestamo(p, abierto) {
    const a = Calc.analizarPrestamo(p);
    const g = p.diasGracia || 0;
    const sugerido = a.adeudadoHoy >= 1 ? a.adeudadoHoy : a.proxima ? a.proxima.restante : 0;
    const bi = p.bcraInicial;
    return `<details class="loan" data-id="${esc(p.id)}" ${abierto ? 'open' : ''}>
      <summary>
        <div class="who">${esc(nombreDe(p))}<small>${p.cuit ? esc(cuitFmt(p.cuit)) : '—'} · ${fecha(p.fechaInicio)}</small></div>
        <div class="num">${money(p.monto)}<small>Prestado</small></div>
        <div class="num">${pctRaw(p.tea, 0)}<small>TEA</small></div>
        <div class="num">${a.pagadas}/${p.n}<small>Cuotas pagadas</small></div>
        <div>${PILL_ESTADO[a.estado]}</div>
      </summary>
      <div class="loan-body">
        <div class="stats compact">
          <div class="stat"><div class="k">Cobrado</div><div class="v">${money(a.cobrado)}</div></div>
          <div class="stat"><div class="k">Saldo de capital</div><div class="v">${money(a.capPend)}</div></div>
          <div class="stat"><div class="k">Adeudado hoy</div><div class="v ${a.adeudadoHoy >= 1 ? 'neg' : ''}">${money(a.adeudadoHoy)}</div></div>
          <div class="stat"><div class="k">Puntualidad</div><div class="v">${a.puntualidad == null ? '—' : pct(a.puntualidad, 0)}</div></div>
        </div>
        <table class="tbl"><thead><tr><th>Cuota</th><th>Vence</th><th>Monto</th><th>Pagado</th><th>Resta</th><th>Punitorio</th><th>Estado</th></tr></thead>
        <tbody>${a.cuotas.map((c) => `<tr class="${c.estado === 'pagada' ? 'paid' : c.estado === 'vencida' && a.estado !== 'incobrable' ? 'late' : ''}">
          <td>${c.nro}</td><td>${fecha(c.venc)}</td><td>${money(c.cuota)}</td><td>${money(c.pagado)}</td>
          <td>${c.restante ? money(c.restante) : '—'}</td><td>${c.punitorio >= 1 ? money(c.punitorio) : c.punCobrado >= 1 ? `<span class="muted">${money(c.punCobrado)} cobr.</span>` : '—'}</td>
          <td class="txt">${estadoCuota(c, g)}</td></tr>`).join('')}</tbody></table>

        <div class="subgrid">
          <div>
            <h4>Pagos recibidos</h4>
            ${p.pagos.length ? `<table class="tbl"><tbody>${p.pagos.slice().sort((x, y) => (x.fecha < y.fecha ? -1 : 1)).map((pg) => `<tr>
              <td>${fecha(pg.fecha)}</td><td>${money(pg.monto)}</td><td class="txt muted">${esc(pg.nota || '')}</td>
              <td><button class="btn small ghost danger" data-act="borrar-pago" data-pago="${esc(pg.id)}" title="Borrar pago">Borrar</button></td></tr>`).join('')}</tbody></table>`
              : '<p class="muted" style="margin:0">Sin pagos registrados.</p>'}
            ${a.aFavor >= 1 ? `<p class="note" style="margin:8px 0 0">Saldo a favor del deudor: ${money(a.aFavor)}.</p>` : ''}
          </div>
          <div>
            ${a.estado !== 'cancelado' && a.estado !== 'incobrable' ? `<h4>Registrar pago</h4>
            <div class="register">
              <label class="field"><span>Monto</span><input class="money" data-f="monto" value="$ ${nf0.format(Math.round(sugerido))}"></label>
              <label class="field"><span>Fecha</span><input type="date" data-f="fecha" value="${hoy()}"></label>
            </div>
            <label class="field" style="margin-top:10px"><span>Nota</span><input data-f="nota" placeholder="Opcional"></label>
            <button class="btn primary small" data-act="pagar">Registrar pago</button>` : ''}
          </div>
        </div>

        <p class="note" style="margin:14px 0 0">Punitorio ${pct(p.punitorioTem, 2)} mensual sobre lo impago, después de ${g} días de gracia.
          ${p.garante ? ` Garante: ${esc(p.garante.nombre || 'sin datos cargados')}.` : ''}
          ${bi ? ` BCRA al prestar: situación ${bi.peorActual}, deuda ${money(bi.deudaTotal)}.` : ''}</p>

        <div class="loan-actions">
          <button class="btn small" data-act="contrato">Contrato y pagaré</button>
          ${a.estado === 'incobrable'
            ? '<button class="btn small" data-act="reactivar">Volver a activo</button>'
            : a.estado !== 'cancelado' ? '<button class="btn small danger" data-act="incobrable">Marcar incobrable</button>' : ''}
          <button class="btn small ghost danger" data-act="eliminar">Eliminar registro</button>
        </div>
      </div>
    </details>`;
  }

  $('#lista-prestamos').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const card = el.closest('.loan');
    const p = state.datos.prestamos.find((x) => x.id === card.dataset.id);
    if (!p) return;
    const act = el.dataset.act;
    let msg = null;
    if (act === 'pagar') {
      const monto = parseMoney($('[data-f=monto]', card).value);
      const f = $('[data-f=fecha]', card).value;
      if (!(monto > 0) || !f) { toast('Completá monto y fecha.'); return; }
      if (!fechaPagoValida(p, f)) return;
      p.pagos.push({ id: 'g' + Date.now().toString(36), fecha: f, monto, nota: $('[data-f=nota]', card).value.trim() });
      msg = `Pago de ${money(monto)} registrado.`;
    } else if (act === 'borrar-pago') {
      if (!confirm('¿Borrar este pago?')) return;
      p.pagos = p.pagos.filter((x) => x.id !== el.dataset.pago);
    } else if (act === 'incobrable') {
      if (!confirm('¿Marcar este préstamo como incobrable? Lo que falta cobrar se cuenta como pérdida y el cliente queda bloqueado.')) return;
      p.estado = 'incobrable';
    } else if (act === 'reactivar') {
      p.estado = 'activo';
    } else if (act === 'eliminar') {
      if (!confirm('¿Eliminar este registro y todos sus pagos? No se puede deshacer (salvo desde las copias de seguridad).')) return;
      state.datos.prestamos = state.datos.prestamos.filter((x) => x !== p);
    } else if (act === 'contrato') {
      dialogoContrato(p);
      return;
    } else return;
    if ((await guardar()) && msg) toast(msg);
    renderPrestamos();
  });

  // ---------- rendimiento ----------
  function renderRendimiento() {
    const el = $('#rendimiento');
    const r = Calc.rendimiento(state.datos.prestamos, state.mercado);
    if (!r.suficiente) {
      el.innerHTML = `<h3>¿Le ganás al plazo fijo?</h3><p class="muted" style="margin:0">${esc(r.motivo)}</p>
        <p class="note" style="margin:12px 0 0">Se compara tu rentabilidad real (con los pagos que recibiste) contra lo que te habría dado un plazo fijo y contra la inflación en el mismo período.</p>`;
      return;
    }
    const dif = r.pfTea != null ? (r.tir - r.pfTea) * 100 : null;
    let veredicto;
    if (dif == null) veredicto = '<span class="muted">Sin datos del BCRA para comparar.</span>';
    else if (dif > 0) veredicto = `<span class="pos">Le ganaste al plazo fijo por ${dif.toFixed(1).replace('.', ',')} puntos.</span>`;
    else veredicto = `<span class="neg">El plazo fijo te habría dado ${Math.abs(dif).toFixed(1).replace('.', ',')} puntos más, sin riesgo ni trabajo.</span>`;
    el.innerHTML = `<h3>¿Le ganás al plazo fijo?</h3>
      <div class="stats">
        <div class="stat"><div class="k">Tu rentabilidad</div><div class="v ${r.tir >= 0 ? '' : 'neg'}">${pct(r.tir)}</div><div class="s">anual (TIR)</div></div>
        <div class="stat"><div class="k">Plazo fijo</div><div class="v">${pct(r.pfTea)}</div><div class="s">TEA promedio del período</div></div>
        <div class="stat"><div class="k">Inflación</div><div class="v">${pct(r.infAnual)}</div><div class="s">anualizada</div></div>
        <div class="stat"><div class="k">Rentabilidad real</div><div class="v ${r.tirReal != null && r.tirReal < 0 ? 'neg' : ''}">${pct(r.tirReal)}</div><div class="s">descontando inflación</div></div>
      </div>
      <p style="margin:14px 0 0">${veredicto}</p>
      <p class="note" style="margin:8px 0 0">Desde ${fecha(r.desde)} (${r.dias} días). Lo pendiente se valúa a su capital, y los préstamos con más de 30 días de atraso al 50%. Con poca historia, el número cambia mucho.</p>`;
  }

  // ---------- estrés ----------
  function renderEstres() {
    const el = $('#estres');
    if (state.estres.rec == null) state.estres.rec = A().recuperoBase;
    const hayActivos = Calc.metricas(state.datos.prestamos).activos > 0;
    if (!hayActivos) {
      el.innerHTML = `<h3>Prueba de estrés</h3><p class="muted" style="margin:0">Sin préstamos activos. Cuando tengas plata en la calle, acá ves cuánto perdés si una parte no paga.</p>`;
      return;
    }
    el.innerHTML = `<h3>Prueba de estrés</h3>
      <label class="range"><span>No paga <b id="es-pct">${state.estres.pct}%</b> de lo pendiente</span><input type="range" id="es-r-pct" min="0" max="80" step="5" value="${state.estres.pct}"></label>
      <label class="range"><span>Recuperás <b id="es-rec">${state.estres.rec}%</b> del capital impago</span><input type="range" id="es-r-rec" min="0" max="70" step="5" value="${state.estres.rec}"></label>
      <div id="es-out"></div>`;
    const upd = () => {
      state.estres.pct = Number($('#es-r-pct').value);
      state.estres.rec = Number($('#es-r-rec').value);
      $('#es-pct').textContent = state.estres.pct + '%';
      $('#es-rec').textContent = state.estres.rec + '%';
      const s = Calc.estres(state.datos.prestamos, state.estres.pct, state.estres.rec);
      $('#es-out').innerHTML = `
        <div class="stats">
          <div class="stat"><div class="k">Si todos pagan</div><div class="v ${s.siTodo >= 0 ? 'pos' : 'neg'}">${money(s.siTodo)}</div><div class="s">resultado final</div></div>
          <div class="stat"><div class="k">Con ${state.estres.pct}% sin pagar</div><div class="v ${s.resultado >= 0 ? 'pos' : 'neg'}">${money(s.resultado)}</div><div class="s">perdés ${money(s.perdida)}</div></div>
        </div>
        <p style="margin:12px 0 0">${s.equilibrio == null ? '' : s.equilibrio >= 1 ? 'Aun si nadie paga lo pendiente, no perdés plata.' : `Aguantás hasta un <b>${pct(s.equilibrio, 0)}</b> de incumplimiento antes de perder plata.`}</p>
        ${s.top.length ? `<p class="note" style="margin:8px 0 0">Si no te ${s.top.length === 1 ? 'paga tu mayor deudor' : `pagan tus ${s.top.length} mayores deudores`} (${s.top.map((t) => esc(t.nombre)).join(', ')}), el resultado queda en <span class="${s.resultadoTop >= 0 ? 'pos' : 'neg'}">${money(s.resultadoTop)}</span>.</p>` : ''}`;
    };
    $('#es-r-pct').addEventListener('input', upd);
    $('#es-r-rec').addEventListener('input', upd);
    upd();
  }

  // ---------- exportar CSV ----------
  const csv = (rows) => '\ufeff' + rows.map((r) => r.map((v) => {
    if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
    const s = String(v == null ? '' : v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';')).join('\r\n');

  $('#btn-csv-prestamos').addEventListener('click', () => {
    const rows = [['Nombre', 'CUIT', 'Fecha', 'Monto', 'Cuotas', 'TEA %', 'Estado', 'Cobrado', 'Saldo capital', 'Adeudado hoy', 'Cuotas pagadas', 'Puntualidad %', 'Riesgo estimado %']];
    for (const p of state.datos.prestamos) {
      const a = Calc.analizarPrestamo(p);
      rows.push([p.nombre, cuitFmt(p.cuit), p.fechaInicio, p.monto, p.n, p.tea, a.estado, a.cobrado, a.capPend, a.adeudadoHoy, a.pagadas, a.puntualidad == null ? '' : a.puntualidad * 100, (p.pdPlazo || 0) * 100]);
    }
    descargar(`prestamos-${hoy()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  });
  $('#btn-csv-pagos').addEventListener('click', () => {
    const rows = [['Fecha', 'Nombre', 'CUIT', 'Préstamo (fecha)', 'Monto', 'Nota']];
    for (const p of state.datos.prestamos) for (const g of p.pagos) rows.push([g.fecha, p.nombre, cuitFmt(p.cuit), p.fechaInicio, g.monto, g.nota || '']);
    rows.splice(1, rows.length, ...rows.slice(1).sort((x, y) => (x[0] < y[0] ? -1 : 1)));
    descargar(`pagos-${hoy()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  });

  // ---------- contrato ----------
  function dialogoContrato(p) {
    const key = Calc.claveCliente(p);
    const cli = state.datos.clientes[key] || {};
    const yo = A().yo;
    const faltaYo = !yo.nombre || !yo.dni || !yo.domicilio || !yo.ciudad;
    const g = p.garante || {};
    abrirDialogo(`
      <h3>Contrato de mutuo y pagaré</h3>
      <div class="banner warn" style="margin:0 0 16px">Es un <b>borrador</b>. Hacelo revisar por un abogado una vez antes de usarlo: si el deudor es consumidor, aplican reglas de la Ley de Defensa del Consumidor que pueden afectar el pagaré.</div>
      ${faltaYo ? `<p class="hint bad" style="margin:0 0 12px">Faltan tus datos (nombre, DNI, domicilio, ciudad). <button class="link" type="button" data-goto="ajustes" onclick="document.getElementById('dlg').close()">Completalos en Ajustes</button>.</p>` : ''}
      <h4>Deudor</h4>
      <div class="two">
        <label class="field"><span>Nombre completo</span><input name="nombre" value="${esc(p.nombre || cli.nombre || '')}" required></label>
        <label class="field"><span>DNI</span><input name="dni" value="${esc(cli.dni || '')}" placeholder="12.345.678"></label>
      </div>
      <label class="field"><span>Domicilio</span><input name="domicilio" value="${esc(cli.domicilio || '')}" placeholder="Calle 123, Localidad, Provincia"></label>
      <label class="check"><input type="checkbox" name="conGarante" ${p.garante ? 'checked' : ''}><span>Incluir garante (fiador solidario)</span></label>
      <div class="two">
        <label class="field"><span>Garante · nombre</span><input name="gNombre" value="${esc(g.nombre || '')}"></label>
        <label class="field"><span>Garante · DNI</span><input name="gDni" value="${esc(g.dni || '')}"></label>
      </div>
      <label class="field"><span>Garante · domicilio</span><input name="gDomicilio" value="${esc(g.domicilio || '')}"></label>
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" value="ok">Guardar y abrir documento</button></div>`,
    async (fd) => {
      p.nombre = fd.get('nombre').trim();
      state.datos.clientes[key] = Object.assign({}, cli, { nombre: p.nombre, cuit: p.cuit, dni: fd.get('dni').trim(), domicilio: fd.get('domicilio').trim() });
      p.garante = fd.get('conGarante') ? { nombre: fd.get('gNombre').trim(), dni: fd.get('gDni').trim(), domicilio: fd.get('gDomicilio').trim() } : null;
      if (!(await guardar())) return false;
      window.open('documento.html?id=' + encodeURIComponent(p.id), '_blank');
      renderPrestamos();
    });
  }

  // ================================================================
  // CLIENTES y MONITOREO
  // ================================================================
  function renderClientes() {
    renderMonitoreo();
    const res = clientesRes();
    const lista = Object.values(res).sort((a, b) => b.saldo - a.saldo || (a.nombre < b.nombre ? -1 : 1));
    const el = $('#lista-clientes');
    if (!lista.length) {
      el.innerHTML = `<div class="empty"><strong>Sin clientes todavía</strong>Se crean solos al registrar préstamos.</div>`;
      return;
    }
    const abiertos = new Set($$('.loan[open]', el).map((d) => d.dataset.key));
    const PILL_LIM = {
      inicial: '<span class="pill">Límite inicial</span>',
      creciendo: '<span class="pill ok">Límite en aumento</span>',
      reducido: '<span class="pill warn">Límite reducido</span>',
      congelado: '<span class="pill bad">Congelado</span>',
      bloqueado: '<span class="pill bad">Bloqueado</span>',
    };
    el.innerHTML = lista.map((c) => {
      const extra = state.datos.clientes[c.key] || {};
      const mon = c.cuit ? state.datos.monitoreo[c.cuit] : null;
      const alertas = mon && mon.alertas ? mon.alertas : [];
      return `<details class="loan" data-key="${esc(c.key)}" ${abiertos.has(c.key) ? 'open' : ''}>
        <summary>
          <div class="who">${esc(c.nombre || 'Sin nombre')}<small>${c.cuit ? esc(cuitFmt(c.cuit)) : 'sin CUIT'}${alertas.length ? ` · <span class="neg">${alertas.length} alerta(s) BCRA</span>` : ''}</small></div>
          <div class="num">${money(c.saldo)}<small>Te debe (capital)</small></div>
          <div class="num">${c.puntualidad == null ? '—' : pct(c.puntualidad, 0)}<small>Puntualidad</small></div>
          <div class="num">${c.estadoLimite === 'bloqueado' || c.estadoLimite === 'congelado' ? '—' : money(c.disponible)}<small>Disponible</small></div>
          <div>${PILL_LIM[c.estadoLimite]}</div>
        </summary>
        <div class="loan-body">
          <p class="muted" style="margin:0 0 14px">${esc(c.motivoLimite)}</p>
          ${alertas.length ? `<div class="banner bad">${alertas.map((x) => esc(x.texto)).join('<br>')}<br><small>Revisado el ${fecha(mon.fecha)}.</small></div>` : ''}
          <div class="stats compact">
            <div class="stat"><div class="k">Préstamos</div><div class="v">${c.prestamos.length}</div><div class="s">${c.cancelados} cancelado(s) · ${c.incobrables} incobrable(s)</div></div>
            <div class="stat"><div class="k">Total prestado</div><div class="v">${money(c.prestado)}</div></div>
            <div class="stat"><div class="k">Cobrado</div><div class="v">${money(c.cobrado)}</div></div>
            <div class="stat"><div class="k">Peor atraso</div><div class="v">${c.maxAtraso} días</div></div>
          </div>
          <table class="tbl"><thead><tr><th>Fecha</th><th>Monto</th><th>TEA</th><th>Cuotas</th><th>Puntualidad</th><th>Estado</th></tr></thead>
          <tbody>${c.prestamos.slice().reverse().map(({ p, a }) => `<tr><td>${fecha(p.fechaInicio)}</td><td>${money(p.monto)}</td><td>${pctRaw(p.tea, 0)}</td><td>${a.pagadas}/${p.n}</td><td>${a.puntualidad == null ? '—' : pct(a.puntualidad, 0)}</td><td class="txt">${PILL_ESTADO[a.estado]}</td></tr>`).join('')}</tbody></table>
          <h4>Datos de contacto</h4>
          <div class="grid-contact">
            <label class="field"><span>Teléfono (WhatsApp)</span><input data-f="telefono" value="${esc(extra.telefono || '')}" placeholder="11 2345 6789"></label>
            <label class="field"><span>DNI</span><input data-f="dni" value="${esc(extra.dni || '')}"></label>
            <label class="field"><span>Domicilio</span><input data-f="domicilio" value="${esc(extra.domicilio || '')}"></label>
          </div>
          <label class="field"><span>Notas</span><input data-f="notas" value="${esc(extra.notas || '')}" placeholder="Referencias, dónde trabaja, etc."></label>
          <div class="loan-actions">
            <button class="btn small primary" data-act="guardar-cli">Guardar datos</button>
            ${c.estadoLimite !== 'bloqueado' ? '<button class="btn small" data-act="nuevo-prestamo">Evaluar nuevo préstamo</button>' : ''}
          </div>
        </div>
      </details>`;
    }).join('');
  }

  $('#lista-clientes').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const card = el.closest('.loan');
    const key = card.dataset.key;
    const c = clientesRes()[key];
    if (el.dataset.act === 'guardar-cli') {
      const get = (f) => $(`[data-f=${f}]`, card).value.trim();
      state.datos.clientes[key] = Object.assign({}, state.datos.clientes[key], { nombre: c.nombre, cuit: c.cuit, telefono: get('telefono'), dni: get('dni'), domicilio: get('domicilio'), notas: get('notas') });
      if (await guardar()) toast('Datos guardados.');
    } else if (el.dataset.act === 'nuevo-prestamo') {
      form.reset();
      state.bcra = null; state.bcraCuit = null; state.autoKey = null;
      renderBcra();
      if (c.cuit) { cuitInp.value = cuitFmt(c.cuit); }
      form.elements.nombre.value = c.nombre || '';
      form.elements.telefono.value = (state.datos.clientes[key] || {}).telefono || '';
      irA('evaluar');
      if (c.cuit) consultarBcra();
    }
  });

  function deudoresActivos() {
    const set = new Map();
    for (const p of state.datos.prestamos) {
      const a = Calc.analizarPrestamo(p);
      if ((a.estado === 'aldia' || a.estado === 'mora') && Calc.validarCuit(p.cuit)) {
        if (!set.has(p.cuit)) set.set(p.cuit, { cuit: p.cuit, nombre: nombreDe(p), inicial: p.bcraInicial });
      }
    }
    return Array.from(set.values());
  }

  function renderMonitoreo() {
    const el = $('#monitoreo');
    const deud = deudoresActivos();
    const A_ = A();
    const ult = state.datos.monitoreoFecha;
    const al = alertasMonitoreo();
    el.innerHTML = `<h3>Monitoreo del BCRA</h3>
      <div class="mon-head">
        <p class="muted" style="margin:0">Revisa la Central de Deudores de tus ${deud.length} deudor(es) activo(s) con CUIT y te avisa si alguno empeoró con bancos o financieras desde que le prestaste.
        Última revisión: <b>${ult ? fecha(ult) : 'nunca'}</b>. Se repite sola cada ${A_.monitoreoDias} días al abrir la app.</p>
        <button class="btn" id="btn-monitorear" ${state.monitoreando || !deud.length ? 'disabled' : ''}>${state.monitoreando ? '<span class="spinner"></span> Revisando…' : 'Revisar ahora'}</button>
      </div>
      ${al.length ? `<ul class="reasons warn">${al.map(([cuit, m]) => {
        const p = state.datos.prestamos.find((x) => x.cuit === cuit);
        return `<li><b>${esc(p ? nombreDe(p) : cuitFmt(cuit))}</b>: ${m.alertas.map((x) => esc(x.texto)).join(' ')}</li>`;
      }).join('')}</ul>` : ult ? '<p class="note" style="margin:10px 0 0">Sin alertas en la última revisión.</p>' : ''}
      <p class="note" style="margin:10px 0 0">La Central de Deudores se actualiza una vez por mes, con unos 2 meses de demora.</p>`;
    const b = $('#btn-monitorear');
    if (b) b.addEventListener('click', () => monitorear(true));
  }

  async function monitorear(manual) {
    if (state.monitoreando) return;
    const deud = deudoresActivos();
    if (!deud.length) { if (manual) toast('No hay deudores activos con CUIT.'); return; }
    state.monitoreando = true;
    if (tabActual === 'clientes') renderMonitoreo();
    let errores = 0, conAlertas = 0;
    for (const d of deud) {
      try {
        const r = await fetch('/api/bcra/' + d.cuit);
        const b = Calc.resumirBcra(await r.json());
        if (b.error) { errores++; continue; }
        const foto = Calc.fotoBcra(b);
        const prev = state.datos.monitoreo[d.cuit] || {};
        const base = prev.inicial || d.inicial || null;
        const alertas = Calc.compararBcra(base, foto);
        if (alertas.length) conAlertas++;
        state.datos.monitoreo[d.cuit] = { inicial: base || foto, ultimo: foto, fecha: foto.fecha, alertas };
      } catch { errores++; }
      await new Promise((res) => setTimeout(res, 400));
    }
    if (errores < deud.length) state.datos.monitoreoFecha = hoy();
    state.monitoreando = false;
    if (await guardar() || errores === deud.length) toast(errores === deud.length ? 'No se pudo consultar el BCRA.' : `Monitoreo listo: ${conAlertas} deudor(es) con alertas${errores ? `, ${errores} sin respuesta` : ''}.`, 4000);
    if (tabActual === 'clientes') renderClientes();
    if (tabActual === 'cobros') renderCobros();
  }

  // ================================================================
  // AJUSTES
  // ================================================================
  const GRUPOS = [
    ['Tus datos', 'Se usan en el contrato, el pagaré y los mensajes de cobro.', [
      ['yo.nombre', 'Nombre completo', 'text', ''], ['yo.dni', 'DNI', 'text', ''],
      ['yo.domicilio', 'Domicilio', 'text', ''], ['yo.ciudad', 'Ciudad (lugar de firma)', 'text', ''],
      ['yo.alias', 'Alias o CBU para cobrar', 'text', 'Aparece en los mensajes de WhatsApp.'],
    ]],
    ['Tasas', null, [
      ['autoTasas', 'Tomar las tasas de referencia del BCRA automáticamente', 'check', 'Plazo fijo a 30 días y préstamos personales, actualizados a diario.'],
      ['tasaSegura', 'Tasa de una alternativa segura', '% TEA', 'Tu piso: si prestar rinde menos, no conviene.'],
      ['tasaBancoRef', 'Tasa de préstamo personal bancario', '% TEA', 'Si cobrás mucho más, atraés a los peores pagadores y te exponés a que un juez la reduzca.'],
      ['margen', 'Ganancia extra deseada', 'puntos', 'Cuánto querés ganar por encima de la alternativa segura, por el riesgo y el trabajo.'],
      ['costos', 'Costos operativos', '% anual', 'Impuestos sobre los intereses, tiempo, gestión de cobranza.'],
    ]],
    ['Riesgo', null, [
      ['pdBase', 'Riesgo base de no pago', '% anual', 'Incobrables esperados para un deudor promedio sin información. Empezá conservador; se calibra con tu historial.'],
      ['recuperoBase', 'Recupero si deja de pagar', '% del saldo', 'Qué parte del saldo esperás recuperar sin garantías. El garante suma 20 y el pagaré 10 (máximo 70).'],
    ]],
    ['Límites', null, [
      ['capital', 'Capital disponible para prestar', '$', 'Los límites por persona se calculan sobre esto.'],
      ['maxPrimerPrestamo', 'Límite para cliente nuevo', '% del capital', 'Lo máximo que le prestás a alguien que todavía no te devolvió nada.'],
      ['maxPorPersona', 'Límite máximo por persona', '% del capital', 'Hasta dónde puede crecer el límite de un buen cliente.'],
      ['crecimientoLimite', 'Aumento por préstamo pagado bien', '%', 'Cuánto sube el límite cada vez que termina de pagar sin atrasos importantes.'],
      ['maxCuotaIngreso', 'Cuota máxima sobre ingreso', '% del ingreso', 'Todas sus cuotas (incluida la tuya) no deberían superar esto.'],
    ]],
    ['Cobranza', 'Se aplican a los préstamos que registres de acá en adelante.', [
      ['punitorioPct', 'Interés punitorio', '% de la tasa', 'Recargo sobre lo impago. 50% es lo habitual; más alto puede considerarse abusivo.'],
      ['diasGracia', 'Días de gracia', 'días', 'Tolerancia antes de cobrar punitorios y de considerar el préstamo en mora.'],
      ['monitoreoDias', 'Revisar el BCRA de los deudores cada', 'días', 'La app lo hace sola al abrirse cuando pasó este tiempo.'],
    ]],
    ['Copias de seguridad', null, [
      ['carpetaRespaldo', 'Carpeta para copia externa', 'text', 'Ej. C:\\Users\\vos\\OneDrive\\Prestamista. Cada vez que guardás, se copia ahí. Además se guarda una copia diaria en data/respaldos (últimos 30 días).'],
    ]],
  ];

  const getPath = (o, k) => k.split('.').reduce((x, p) => (x == null ? x : x[p]), o);

  function renderAjustes() {
    const base = Calc.mergeAjustes(state.datos.ajustes);
    const ef = A();
    const m = state.mercado;
    const auto = base.autoTasas;
    const mercadoHtml = m ? `<div class="market">
        <div><span>Plazo fijo 30 días</span><b>${pctRaw(m.plazoFijo && m.plazoFijo.valor)} TNA</b><small>${pctRaw(m.plazoFijo && Calc.tnaPlazoFijoATea(m.plazoFijo.valor))} TEA</small></div>
        <div><span>Préstamos personales</span><b>${pctRaw(m.prestamosPersonales && m.prestamosPersonales.valor)} TNA</b><small>${pctRaw(m.prestamosPersonales && Calc.tnaMensualATea(m.prestamosPersonales.valor))} TEA</small></div>
        <div><span>Inflación mensual</span><b>${pctRaw(m.inflacionMensual && m.inflacionMensual.valor)}</b><small>${m.inflacionMensual ? fecha(m.inflacionMensual.fecha) : ''}</small></div>
        <div><span>Inflación interanual</span><b>${pctRaw(m.inflacionInteranual && m.inflacionInteranual.valor)}</b><small>esperada 12 meses: ${pctRaw(m.expectativa && m.expectativa.valor)}</small></div>
      </div><p class="note" style="margin:6px 0 18px">Fuente: API de estadísticas del BCRA · ${m.plazoFijo ? 'tasas al ' + fecha(m.plazoFijo.fecha) : ''}</p>`
      : `<p class="hint bad" style="margin:0 0 18px">${esc(state.mercadoError || 'Cargando tasas del BCRA…')}</p>`;

    $('#form-ajustes').innerHTML = GRUPOS.map(([titulo, desc, campos]) => `
      <fieldset class="aj-group"><legend>${titulo}</legend>
        ${desc ? `<p class="note" style="margin:-4px 0 14px">${desc}</p>` : ''}
        ${titulo === 'Tasas' ? mercadoHtml : ''}
        <div class="aj-grid">
        ${campos.map(([k, label, unidad, ayuda]) => {
          if (unidad === 'check') return `<label class="check full"><input type="checkbox" name="${k}" ${getPath(base, k) ? 'checked' : ''}><span>${label}<br><small class="note">${ayuda}</small></span></label>`;
          const esTexto = unidad === 'text';
          const disabled = auto && m && (k === 'tasaSegura' || k === 'tasaBancoRef');
          const val = disabled ? Number(getPath(ef, k)).toFixed(1) : getPath(base, k);
          return `<label class="field ${k === 'carpetaRespaldo' ? 'full' : ''}"><span>${label}${esTexto ? '' : ` <span class="faint">· ${unidad}</span>`}</span>
            <input name="${k}" ${esTexto ? 'type="text"' : 'type="number" step="any" min="0"'} value="${esc(val)}" ${disabled ? 'disabled title="Automático desde el BCRA"' : ''}>
            ${ayuda ? `<small>${ayuda}</small>` : ''}</label>`;
        }).join('')}
        </div>
      </fieldset>`).join('') +
      `<div class="actions">
         <button type="submit" class="btn primary">Guardar ajustes</button>
         <button type="button" id="btn-reset-aj" class="btn ghost">Restaurar valores por defecto</button>
       </div>
       <fieldset class="aj-group"><legend>Datos</legend>
         <p class="note" style="margin:-4px 0 14px">Todo queda en esta computadora, en <code>data/datos.json</code>. Descargá una copia de vez en cuando o configurá la carpeta externa.</p>
         <div class="loan-actions" style="margin:0">
           <button type="button" class="btn small" id="btn-backup">Descargar copia completa</button>
           <button type="button" class="btn small" id="btn-restore">Restaurar desde una copia…</button>
         </div>
       </fieldset>`;

    $('#btn-reset-aj').addEventListener('click', async () => {
      if (!confirm('¿Restaurar los valores por defecto? Tus datos personales se conservan.')) return;
      const yo = Calc.mergeAjustes(state.datos.ajustes).yo;
      const carpeta = Calc.mergeAjustes(state.datos.ajustes).carpetaRespaldo;
      state.datos.ajustes = Object.assign(Calc.mergeAjustes(null), { yo, carpetaRespaldo: carpeta });
      if (await guardar()) toast('Ajustes restaurados.'); renderAjustes();
    });
    $('#btn-backup').addEventListener('click', () => descargar(`prestamista-copia-${hoy()}.json`, JSON.stringify(state.datos, null, 2), 'application/json'));
    $('#btn-restore').addEventListener('click', () => $('#file-restore').click());
    $('[name=autoTasas]').addEventListener('change', (e) => {
      for (const k of ['tasaSegura', 'tasaBancoRef']) {
        const i = $(`[name=${k}]`);
        i.disabled = e.target.checked && !!state.mercado;
        if (i.disabled) i.value = Number(getPath(A(), k)).toFixed(1);
      }
    });
  }

  $('#form-ajustes').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const prev = Calc.mergeAjustes(state.datos.ajustes);
    const nuevo = Calc.mergeAjustes(prev);
    for (const [, , campos] of GRUPOS) {
      for (const [k, , unidad] of campos) {
        const inp = f.elements[k];
        if (!inp) continue;
        let v;
        if (unidad === 'check') v = inp.checked;
        else if (unidad === 'text') v = inp.value.trim();
        else { if (inp.disabled) continue; v = Number(inp.value); if (isNaN(v) || v < 0) v = getPath(Calc.AJUSTES_DEFAULT, k); }
        if (k.startsWith('yo.')) nuevo.yo[k.slice(3)] = v; else nuevo[k] = v;
      }
    }
    state.datos.ajustes = nuevo;
    const ok = await guardar();
    renderAjustes();
    if (ok) toast('Ajustes guardados.');
  });

  $('#file-restore').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!d || !Array.isArray(d.prestamos)) throw new Error('formato');
      if (!confirm(`La copia tiene ${d.prestamos.length} préstamo(s). Esto reemplaza todos los datos actuales (antes se guarda una copia de lo actual en data/respaldos). ¿Continuar?`)) return;
      cargarDatos(d);
      state.cargaFallida = false;
      if (await guardar({ restaurar: true })) toast('Datos restaurados.');
      renderTab();
    } catch {
      toast('El archivo no es una copia válida de Prestamista.');
    }
  });

  // ================================================================
  // INICIO
  // ================================================================
  function cargarDatos(d) {
    state.datos = {
      ajustes: d.ajustes || null,
      prestamos: Array.isArray(d.prestamos) ? d.prestamos.map(Calc.migrarPrestamo) : [],
      clientes: d.clientes && typeof d.clientes === 'object' ? d.clientes : {},
      monitoreo: d.monitoreo && typeof d.monitoreo === 'object' ? d.monitoreo : {},
      monitoreoFecha: d.monitoreoFecha || null,
      version: Number(d.version) || 0,
    };
  }

  async function recargarDatos() {
    try {
      const r = await fetch('/api/datos');
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      cargarDatos(j);
    } catch (e) {
      state.cargaFallida = true;
      toast((e && e.message) || 'No se pudo conectar con el servidor local.', 10000);
      return;
    }
    state.autoKey = null;
    actualizarBadges();
    renderTab();
  }

  // Al volver a esta pestaña, si otra guardó cambios, se traen antes de que edites algo.
  // No se hace con un diálogo abierto (el pago o el contrato quedarían apuntando a datos viejos):
  // en ese caso, al guardar, el servidor detecta el conflicto y se recarga igual.
  async function revisarCambiosExternos() {
    if (document.hidden || state.cargaFallida || state.monitoreando || dlg.open || revisarCambiosExternos.activo) return;
    revisarCambiosExternos.activo = true;
    try {
      const j = await (await fetch('/api/datos/version')).json();
      if (typeof j.version === 'number' && j.version !== state.datos.version) {
        await recargarDatos();
        toast('Se actualizaron los datos con cambios hechos en otra pestaña o ventana.');
      }
    } catch { /* sin servidor: se avisa al intentar guardar */ }
    revisarCambiosExternos.activo = false;
  }
  document.addEventListener('visibilitychange', revisarCambiosExternos);
  window.addEventListener('focus', revisarCambiosExternos);

  async function cargarMercado() {
    const fechas = state.datos.prestamos.map((p) => p.fechaInicio).sort();
    const unAnio = Calc.sumarDias(hoy(), -365);
    const desde = fechas.length && fechas[0] < unAnio ? fechas[0] : unAnio;
    try {
      const r = await fetch('/api/mercado?desde=' + desde);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      state.mercado = j;
      state.mercadoError = null;
    } catch (e) {
      state.mercadoError = (e && e.message) || 'No se pudieron obtener las tasas del BCRA. Se usan los valores cargados a mano.';
    }
    renderTab();
  }

  (async function init() {
    try {
      const r = await fetch('/api/datos');
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      cargarDatos(j);
    } catch (e) {
      // No se permite guardar: se sobrescribirían los datos reales con una lista vacía.
      state.cargaFallida = true;
      toast((e && e.message) || 'No se pudo conectar con el servidor local.', 10000);
    }
    actualizarBadges();
    renderTab();
    cargarMercado();
    const A_ = A();
    const ult = state.datos.monitoreoFecha;
    if (deudoresActivos().length && (!ult || Calc.dias(ult, hoy()) >= A_.monitoreoDias)) monitorear(false);
  })();
})();
