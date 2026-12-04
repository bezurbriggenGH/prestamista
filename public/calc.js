// Lógica de cálculo: riesgo, tasa, cuotas, pagos, punitorios, clientes, estrés y rendimiento.
// Funciona en el navegador (window.Calc) y en Node (require) para poder testearla.
(function (root) {
  'use strict';

  const AJUSTES_DEFAULT = {
    capital: 1000000,        // $ total disponible para prestar
    autoTasas: true,         // tomar tasaSegura y tasaBancoRef del BCRA automáticamente
    tasaSegura: 30,          // % TEA de una alternativa sin riesgo (plazo fijo / money market)
    margen: 10,              // puntos de ganancia que querés por encima de la tasa segura
    costos: 3,               // % anual de costos (tiempo, impuestos, gestión)
    tasaBancoRef: 80,        // % TEA de un préstamo personal bancario de referencia
    pdBase: 8,               // % de incobrables anual esperado para un deudor "promedio"
    recuperoBase: 25,        // % del saldo que esperás recuperar si deja de pagar
    maxPorPersona: 10,       // % máximo del capital en una sola persona
    maxPrimerPrestamo: 5,    // % máximo del capital para un cliente nuevo
    maxCuotaIngreso: 30,     // % máximo del ingreso neto que pueden ocupar todas sus cuotas
    crecimientoLimite: 50,   // % que sube el límite de un cliente por cada préstamo pagado bien
    punitorioPct: 50,        // interés punitorio como % de la tasa compensatoria
    diasGracia: 3,           // días de tolerancia antes de cobrar punitorios
    monitoreoDias: 30,       // cada cuántos días revisar el BCRA de los deudores activos
    carpetaRespaldo: '',     // carpeta externa (OneDrive, Drive) para una copia de seguridad
    yo: { nombre: '', dni: '', domicilio: '', ciudad: '', alias: '' },
  };

  function mergeAjustes(a) {
    const r = Object.assign({}, AJUSTES_DEFAULT, a || {});
    r.yo = Object.assign({}, AJUSTES_DEFAULT.yo, (a && a.yo) || {});
    return r;
  }

  const PD_MAX = 0.7;
  const LIMITE_RIESGO_ALTO = 0.30;
  const TOL = 1; // $1 de tolerancia para considerar una cuota pagada

  // ---------- fechas ----------
  const hoyISO = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const toUTC = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const dias = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);
  const sumarDias = (iso, n) => new Date(toUTC(iso) + n * 86400000).toISOString().slice(0, 10);
  function sumarMeses(fechaISO, meses) {
    const [y, m, d] = fechaISO.split('-').map(Number);
    const ultimoDia = new Date(Date.UTC(y, m - 1 + meses + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + meses, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
  }

  // ---------- utilidades financieras ----------
  const teaToTem = (teaPct) => Math.pow(1 + teaPct / 100, 1 / 12) - 1;
  const temToTea = (tem) => (Math.pow(1 + tem, 12) - 1) * 100;
  const tnaPlazoFijoATea = (tna) => (Math.pow(1 + (tna / 100) * 30 / 365, 365 / 30) - 1) * 100;
  const tnaMensualATea = (tna) => (Math.pow(1 + tna / 100 / 12, 12) - 1) * 100;

  function cuotaFrances(monto, tem, n) {
    if (!(n > 0)) return 0;
    if (Math.abs(tem) < 1e-12) return monto / n;
    return (monto * tem) / (1 - Math.pow(1 + tem, -n));
  }

  function montoParaCuota(cuota, tem, n) {
    if (!(n > 0) || cuota <= 0) return 0;
    if (Math.abs(tem) < 1e-12) return cuota * n;
    return (cuota * (1 - Math.pow(1 + tem, -n))) / tem;
  }

  function cronograma(monto, tem, n, fechaInicio) {
    const cuota = cuotaFrances(monto, tem, n);
    const filas = [];
    let saldo = monto;
    for (let k = 1; k <= n; k++) {
      const interes = saldo * tem;
      let capital = cuota - interes;
      if (k === n) capital = saldo;
      saldo = Math.max(0, saldo - capital);
      filas.push({
        nro: k,
        venc: fechaInicio ? sumarMeses(fechaInicio, k) : null,
        cuota: k === n ? capital + interes : cuota,
        interes, capital, saldo,
      });
    }
    return filas;
  }

  // TIR anual de flujos irregulares [{fecha, monto}] (negativo = sale plata, positivo = entra)
  function xirr(flujos) {
    if (!flujos.length) return null;
    const f0 = flujos.reduce((m, f) => (f.fecha < m ? f.fecha : m), flujos[0].fecha);
    const hayNeg = flujos.some((f) => f.monto < 0);
    const hayPos = flujos.some((f) => f.monto > 0);
    if (!hayNeg || !hayPos) return null;
    const vpn = (r) => flujos.reduce((s, f) => s + f.monto / Math.pow(1 + r, dias(f0, f.fecha) / 365), 0);
    let lo = -0.99, hi = 20;
    let flo = vpn(lo), fhi = vpn(hi);
    if (flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      const fm = vpn(mid);
      if (Math.abs(fm) < 1e-6) return mid;
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  // ---------- CUIT ----------
  function validarCuit(cuit) {
    const s = String(cuit || '').replace(/\D/g, '');
    if (s.length !== 11) return false;
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    let suma = 0;
    for (let i = 0; i < 10; i++) suma += Number(s[i]) * pesos[i];
    let dv = 11 - (suma % 11);
    if (dv === 11) dv = 0;
    if (dv === 10) return false;
    return dv === Number(s[10]);
  }
  const formatoCuit = (c) => (c && /^\d{11}$/.test(c) ? c.replace(/^(\d{2})(\d{8})(\d)$/, '$1-$2-$3') : c || '');

  // ---------- Resumen BCRA ----------
  // Los montos de la Central de Deudores vienen expresados en miles de pesos.
  function resumirBcra(resp) {
    if (!resp) return null;
    const r = {
      consultado: resp.consultado, error: null, encontrado: false, denominacion: null, periodo: null,
      peorActual: 0, deudaTotal: 0, entidades: [], entidadesMalas: [], maxDiasAtraso: 0,
      refinanciaciones: false, recategorizacion: false, situacionJuridica: false, irrecuperable: false,
      procesoJud: false, enRevision: false, historial: [], mesesConAtraso: 0, peorHistorico: 0,
      chequesTotal: 0, chequesImpagos: 0, chequesMonto: 0,
    };
    const statuses = [resp.deudas, resp.historicas, resp.cheques].map((x) => (x ? x.status : 0));
    if (statuses.every((s) => s === 0 || s >= 500)) {
      r.error = 'No se pudo conectar con el BCRA. Revisá tu conexión e intentá de nuevo.';
      return r;
    }
    const d = resp.deudas && resp.deudas.status === 200 && resp.deudas.body && resp.deudas.body.results;
    if (d && Array.isArray(d.periodos) && d.periodos.length) {
      r.encontrado = true;
      r.denominacion = d.denominacion || null;
      const per = d.periodos[0];
      r.periodo = per.periodo;
      for (const e of per.entidades || []) {
        const monto = (Number(e.monto) || 0) * 1000;
        r.entidades.push({ entidad: e.entidad, situacion: e.situacion, monto, diasAtraso: e.diasAtrasoPago || 0 });
        r.deudaTotal += monto;
        r.peorActual = Math.max(r.peorActual, Number(e.situacion) || 0);
        r.maxDiasAtraso = Math.max(r.maxDiasAtraso, Number(e.diasAtrasoPago) || 0);
        r.refinanciaciones = r.refinanciaciones || !!e.refinanciaciones;
        r.recategorizacion = r.recategorizacion || !!e.recategorizacionOblig;
        r.situacionJuridica = r.situacionJuridica || !!e.situacionJuridica;
        r.irrecuperable = r.irrecuperable || !!e.irrecDisposicionTecnica;
        r.procesoJud = r.procesoJud || !!e.procesoJud;
        r.enRevision = r.enRevision || !!e.enRevision;
      }
      r.entidades.sort((a, b) => (b.situacion >= 2) - (a.situacion >= 2) || b.monto - a.monto);
      r.entidadesMalas = r.entidades.filter((e) => e.situacion >= 2);
    }
    const h = resp.historicas && resp.historicas.status === 200 && resp.historicas.body && resp.historicas.body.results;
    if (h && Array.isArray(h.periodos)) {
      r.encontrado = true;
      r.denominacion = r.denominacion || h.denominacion || null;
      for (const per of h.periodos.slice(0, 24)) {
        let peor = 0;
        for (const e of per.entidades || []) {
          peor = Math.max(peor, Number(e.situacion) || 0);
          r.procesoJud = r.procesoJud || !!e.procesoJud;
        }
        r.historial.push({ periodo: per.periodo, peor });
        if (peor >= 2) r.mesesConAtraso++;
        r.peorHistorico = Math.max(r.peorHistorico, peor);
      }
    }
    const c = resp.cheques && resp.cheques.status === 200 && resp.cheques.body && resp.cheques.body.results;
    if (c && Array.isArray(c.causales)) {
      r.encontrado = true;
      r.denominacion = r.denominacion || c.denominacion || null;
      for (const causal of c.causales) {
        for (const ent of causal.entidades || []) {
          for (const ch of ent.detalle || []) {
            r.chequesTotal++;
            r.chequesMonto += Number(ch.monto) || 0;
            if (!ch.fechaPago) r.chequesImpagos++;
          }
        }
      }
    }
    return r;
  }

  // Foto reducida para guardar y comparar en el monitoreo
  function fotoBcra(b, fecha) {
    if (!b || b.error) return null;
    return {
      fecha: fecha || hoyISO(), encontrado: b.encontrado, periodo: b.periodo, peorActual: b.peorActual,
      deudaTotal: b.deudaTotal, chequesImpagos: b.chequesImpagos, procesoJud: b.procesoJud,
      situacionJuridica: b.situacionJuridica, refinanciaciones: b.refinanciaciones,
      malas: b.entidadesMalas.map((e) => `${e.entidad} (sit. ${e.situacion})`),
    };
  }

  function compararBcra(base, actual) {
    const alertas = [];
    if (!actual) return alertas;
    if (actual.peorActual >= 2 && (!base || actual.peorActual > base.peorActual)) {
      alertas.push({ nivel: actual.peorActual >= 3 ? 'bad' : 'warn', texto: `Empeoró a situación ${actual.peorActual}${base ? ` (era ${base.peorActual})` : ''}${actual.malas.length ? ': ' + actual.malas.join(', ') : ''}.` });
    } else if (!base && actual.peorActual >= 2) {
      alertas.push({ nivel: 'warn', texto: `Figura en situación ${actual.peorActual}.` });
    }
    if (actual.procesoJud && !(base && base.procesoJud)) alertas.push({ nivel: 'bad', texto: 'Apareció una deuda en proceso judicial.' });
    if (actual.situacionJuridica && !(base && base.situacionJuridica)) alertas.push({ nivel: 'bad', texto: 'Apareció una situación jurídica (concurso o quiebra).' });
    if (actual.chequesImpagos > (base ? base.chequesImpagos : 0)) alertas.push({ nivel: 'bad', texto: `Tiene ${actual.chequesImpagos} cheque(s) rechazado(s) sin pagar.` });
    if (actual.refinanciaciones && !(base && base.refinanciaciones)) alertas.push({ nivel: 'warn', texto: 'Empezó a refinanciar deudas.' });
    if (base && base.deudaTotal > 0 && actual.deudaTotal > base.deudaTotal * 1.5 && actual.deudaTotal - base.deudaTotal > 500000) {
      alertas.push({ nivel: 'warn', texto: `Su deuda en el sistema creció ${Math.round((actual.deudaTotal / base.deudaTotal - 1) * 100)}% desde que le prestaste.` });
    }
    return alertas;
  }

  // ---------- Evaluación ----------
  const ETIQUETAS_SITUACION = {
    0: 'Sin deuda', 1: 'Normal', 2: 'Riesgo bajo / atrasos de 31 a 90 días',
    3: 'Riesgo medio / atrasos de 91 a 180 días', 4: 'Riesgo alto / atrasos de 181 días a 1 año',
    5: 'Irrecuperable', 6: 'Irrecuperable por disposición técnica',
  };

  function categoria(pd) {
    if (pd < 0.06) return { id: 'bajo', texto: 'Bajo' };
    if (pd < 0.15) return { id: 'medio', texto: 'Medio' };
    if (pd < LIMITE_RIESGO_ALTO) return { id: 'alto', texto: 'Alto' };
    return { id: 'muyalto', texto: 'Muy alto' };
  }

  /**
   * input: { cuit, nombre, monto, plazo, ingreso, otrasCuotas, tipoIngreso, antiguedad,
   *          ingresoVerificado, historialConmigo, destino, relacion, garante, pagare }
   * extra: { cliente (resumen de resumenClientes) , calibracion }
   */
  function evaluar(input, bcra, ajustes, extra) {
    const A = mergeAjustes(ajustes);
    const X = extra || {};
    const factores = [], bloqueos = [], advertencias = [], consejos = [];
    let mult = 1;
    let recupero = A.recuperoBase;
    const f = (texto, m) => { factores.push({ texto, m }); mult *= m; };

    const monto = Number(input.monto) || 0;
    const n = Math.max(1, Math.round(Number(input.plazo) || 0));
    const ingreso = Number(input.ingreso) || 0;
    const otrasCuotas = Number(input.otrasCuotas) || 0;

    // --- BCRA ---
    if (!bcra || bcra.error) {
      f('No se consultó la Central de Deudores del BCRA', 1.3);
      advertencias.push('Evaluación sin datos del BCRA: consultá el CUIT antes de decidir.');
    } else if (!bcra.encontrado) {
      f('Sin historial en el sistema financiero: no hay forma de verificar cómo paga', 1.3);
      consejos.push('Sin historial formal: pedí movimientos bancarios de los últimos 3 meses y referencias verificables.');
    } else {
      if (bcra.peorActual >= 3) {
        const malas = bcra.entidadesMalas.filter((e) => e.situacion >= 3).map((e) => `${e.entidad}: situación ${e.situacion}, $ ${Math.round(e.monto).toLocaleString('es-AR')}`);
        bloqueos.push(`Hoy figura en situación ${bcra.peorActual} (${ETIQUETAS_SITUACION[bcra.peorActual] || ''}) en el BCRA${malas.length ? ' — ' + malas.join('; ') : ''}. Si el monto es chico, pedile que lo regularice y te muestre el libre deuda antes de reconsiderar.`);
      } else if (bcra.peorActual === 2) {
        f('Situación 2 actual en el BCRA (atrasos de 31 a 90 días)', 2.5);
      } else if (bcra.peorActual === 1 && bcra.mesesConAtraso === 0) {
        f('Situación 1 (normal) y sin atrasos en los últimos 24 meses', 0.6);
      }
      if (bcra.peorActual < 3) {
        if (bcra.peorHistorico >= 3) f(`Estuvo en situación ${bcra.peorHistorico} en los últimos 24 meses`, 2.2);
        else if (bcra.mesesConAtraso >= 3) f(`${bcra.mesesConAtraso} meses con atrasos en los últimos 24`, 1.8);
        else if (bcra.mesesConAtraso >= 1) f(`${bcra.mesesConAtraso} mes(es) con atrasos en los últimos 24`, 1.3);
      }
      if (bcra.procesoJud) bloqueos.push('Tiene deudas en proceso judicial.');
      if (bcra.situacionJuridica) bloqueos.push('Tiene deudas en gestión judicial / situación jurídica (concurso o quiebra).');
      if (bcra.irrecuperable) bloqueos.push('Tiene deudas clasificadas como irrecuperables por disposición técnica.');
      if (bcra.refinanciaciones) f('Refinanció deudas con alguna entidad', 1.5);
      if (bcra.recategorizacion) f('Fue recategorizado obligatoriamente por una entidad', 1.4);
      if (bcra.chequesImpagos > 0) bloqueos.push(`Tiene ${bcra.chequesImpagos} cheque(s) rechazado(s) sin pagar.`);
      else if (bcra.chequesTotal > 0) f(`Tuvo ${bcra.chequesTotal} cheque(s) rechazado(s), ya pagados`, 1.5);
      if (bcra.entidades.filter((e) => e.monto > 0).length >= 5) f('Tiene deuda con 5 o más entidades', 1.3);
      if (ingreso > 0 && bcra.deudaTotal > 0) {
        const meses = bcra.deudaTotal / ingreso;
        if (meses > 24) f(`Su deuda total equivale a ${meses.toFixed(0)} meses de ingreso`, 2);
        else if (meses > 12) f(`Su deuda total equivale a ${meses.toFixed(0)} meses de ingreso`, 1.5);
      }
    }

    // --- Ingresos ---
    if (input.tipoIngreso === 'sin') bloqueos.push('No tiene ingresos demostrables.');
    else if (input.tipoIngreso === 'dependencia') f('Ingreso en relación de dependencia', 0.8);
    else if (input.tipoIngreso === 'informal') f('Ingreso informal (difícil de verificar y más variable)', 1.5);

    const antig = Number(input.antiguedad);
    if (input.antiguedad !== '' && input.antiguedad != null && !isNaN(antig)) {
      if (antig < 6) f('Menos de 6 meses en su trabajo / actividad actual', 1.4);
      else if (antig >= 24) f('2 años o más en su trabajo / actividad actual', 0.85);
    }
    if (!input.ingresoVerificado) {
      f('Ingresos no verificados con comprobantes', 1.4);
      consejos.push('Pedí recibos de sueldo, facturación o movimientos bancarios antes de prestar: lo que no está comprobado no existe.');
    }

    // --- Historial con vos ---
    const cli = X.cliente || null;
    if (input.historialConmigo === 'bien') f('Ya te devolvió préstamos anteriores en término', 0.6);
    else if (input.historialConmigo === 'atrasos') f('Se atrasó en préstamos anteriores con vos', 2);
    else if (input.historialConmigo === 'nopago') bloqueos.push('No te devolvió un préstamo anterior.');
    if (cli && cli.moraActual) bloqueos.push(`Tiene cuotas vencidas impagas con vos (${cli.maxAtrasoActual} días de atraso). Primero que se ponga al día.`);

    // --- Destino ---
    if (input.destino === 'deudas') {
      f('El dinero es para pagar otras deudas (señal de sobreendeudamiento)', 1.8);
      consejos.push('"Para pagar otra deuda" suele significar que la deuda se está pateando, no resolviendo. Si prestás, que sea poco.');
    } else if (input.destino === 'emergencia') f('Destino: emergencia', 1.2);
    else if (input.destino === 'negocio') f('Destino: negocio / emprendimiento (depende de que el negocio funcione)', 1.2);
    else if (input.destino === 'consumo') f('Destino: consumo', 1.1);

    // --- Relación ---
    if (input.relacion === 'familia') {
      f('Familiar o amigo: más difícil de reclamar y de decir que no', 1.2);
      consejos.push('Con familia o amigos: prestá solo lo que estarías dispuesto a regalar, y firmá papeles igual.');
    }

    // --- Garantías ---
    if (input.garante) { f('Tiene garante con ingresos demostrables', 0.8); recupero += 20; }
    else consejos.push('Pedí un garante con ingresos demostrables: baja el riesgo y mejora lo que recuperás si no paga.');
    if (input.pagare) { f('Firma pagaré', 0.95); recupero += 10; }
    else consejos.push('Firmá contrato de mutuo y pagaré (los podés generar desde la pestaña Préstamos una vez registrado).');
    recupero = Math.min(recupero, 70);

    // --- Calibración ---
    const cal = X.calibracion;
    if (cal && cal.mult && Math.abs(cal.mult - 1) > 0.01) f(`Ajuste por tu historial real (${cal.cerrados} préstamos cerrados)`, cal.mult);

    // --- Probabilidad de no pago ---
    const pdAnual = Math.min(PD_MAX, (A.pdBase / 100) * mult);
    const pdPlazo = 1 - Math.pow(1 - pdAnual, n / 12);
    const pMes = 1 - Math.pow(1 - pdAnual, 1 / 12);
    const cat = categoria(pdAnual);

    // --- Tasa necesaria: (1 + i)(1 - p) + p·recupero = 1 + objetivo (por mes) ---
    const objetivoTea = A.tasaSegura + A.margen + A.costos;
    const rMes = teaToTem(objetivoTea);
    const rec = recupero / 100;
    const tem = (1 + rMes - pMes * rec) / (1 - pMes) - 1;
    const tea = temToTea(tem);
    const tna = tem * 12 * 100;

    // --- Cuotas y montos máximos ---
    const cuota = cuotaFrances(monto, tem, n);
    const ratioCuota = ingreso > 0 ? (cuota + otrasCuotas) / ingreso : null;
    const cuotaMax = ingreso * (A.maxCuotaIngreso / 100) - otrasCuotas;
    const montoMaxIngreso = ingreso > 0 ? Math.max(0, montoParaCuota(cuotaMax, tem, n)) : null;

    let montoMaxExpo, motivoExpo;
    if (cli) {
      montoMaxExpo = cli.disponible;
      motivoExpo = cli.motivoLimite;
    } else {
      montoMaxExpo = A.capital * (A.maxPrimerPrestamo / 100);
      motivoExpo = `Cliente nuevo: no más del ${A.maxPrimerPrestamo}% de tu capital hasta que demuestre que paga.`;
    }

    // --- Veredicto ---
    const motivos = [];
    let veredicto = 'prestar';
    let montoSugerido = monto;

    if (!(monto > 0)) bloqueos.push('Ingresá el monto solicitado.');
    if (!(ingreso > 0) && input.tipoIngreso !== 'sin') bloqueos.push('Ingresá el ingreso neto mensual.');
    // Si el monto pedido deja una cuota muy alta, se sugiere un monto menor (ver topes). Solo se rechaza
    // cuando sus otras cuotas ya ocupan todo el margen y no entra ninguna cuota más.
    if (ingreso > 0 && cuotaMax <= 0) {
      bloqueos.push(`Sus otras cuotas ya ocupan el ${((otrasCuotas / ingreso) * 100).toFixed(0)}% de su ingreso (máximo razonable: ${A.maxCuotaIngreso}%): no le entra otra cuota.`);
    }
    if (pdAnual >= LIMITE_RIESGO_ALTO) {
      bloqueos.push(`Riesgo de no pago estimado muy alto (${(pdAnual * 100).toFixed(0)}% anual). Subir la tasa no lo compensa: atraería solo a quienes peor pagan.`);
    }
    if (tea > A.tasaBancoRef * 1.5) {
      bloqueos.push(`La tasa necesaria (${tea.toFixed(0)}% TEA) supera ampliamente la de un banco (${A.tasaBancoRef.toFixed(0)}%). Además de espantar a los buenos pagadores, un juez podría reducirla por usura.`);
    } else if (tea > A.tasaBancoRef) {
      advertencias.push(`La tasa necesaria (${tea.toFixed(0)}% TEA) supera la de un préstamo bancario (${A.tasaBancoRef.toFixed(0)}%). Quien la acepte probablemente fue rechazado por un banco.`);
    }

    if (bloqueos.length) {
      veredicto = 'no_prestar';
      montoSugerido = 0;
      motivos.push(...bloqueos);
    } else {
      const topes = [];
      if (montoMaxIngreso != null && monto > montoMaxIngreso) {
        topes.push({ monto: montoMaxIngreso, motivo: `Con su ingreso, la cuota no debería superar el ${A.maxCuotaIngreso}% (contando otras cuotas).` });
      }
      if (monto > montoMaxExpo) topes.push({ monto: montoMaxExpo, motivo: motivoExpo });
      if (topes.length) {
        topes.sort((a, b) => a.monto - b.monto);
        montoSugerido = Math.floor(topes[0].monto / 1000) * 1000;
        motivos.push(...topes.map((t) => t.motivo));
        if (montoSugerido <= 0) { veredicto = 'no_prestar'; motivos.unshift('El monto máximo razonable es cero.'); }
        else veredicto = 'prestar_menos';
      } else {
        motivos.push('El riesgo estimado, la cuota y tu exposición están dentro de tus límites.');
      }
    }

    // --- Consejos generales ---
    const esNuevo = !cli || !cli.prestamos.length;
    if (n > 12) consejos.push('Plazos de más de 12 meses aumentan el riesgo: cuanto más largo, más cosas pueden salir mal.');
    if (esNuevo && veredicto !== 'no_prestar') consejos.push('Cliente nuevo: empezá con un monto chico; el límite sube solo a medida que te paga bien.');
    consejos.push('Siempre por transferencia, nunca en efectivo, para que quede registro.');
    consejos.push(`Dejá por escrito los punitorios (${A.punitorioPct}% de la tasa, después de ${A.diasGracia} días de gracia) y aplicalos siempre igual.`);
    consejos.push('Pedí su consentimiento para consultar su situación crediticia y guardá solo los datos necesarios.');

    const cuotaSug = cuotaFrances(montoSugerido, tem, n);
    const ratioCuotaSug = ingreso > 0 ? (cuotaSug + otrasCuotas) / ingreso : null;
    const totalSug = cuotaSug * n;
    const interesesSug = totalSug - montoSugerido;
    const perdidaSiNoPaga = montoSugerido * (1 - rec);
    const gananciaEsperada = interesesSug * (1 - pdPlazo) - pdPlazo * perdidaSiNoPaga;

    return {
      veredicto, motivos, advertencias, consejos, factores, bloqueos,
      pdAnual, pdPlazo, categoria: cat, mult, recupero, objetivoTea,
      tem, tea, tna, monto, n, cuota, ratioCuota, ratioCuotaSug,
      montoMaxIngreso, montoMaxExpo, montoSugerido, cuotaSug, totalSug, interesesSug, perdidaSiNoPaga, gananciaEsperada,
    };
  }

  // ---------- Préstamos ----------
  const nuevoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function crearPrestamo(input, ev, monto, fechaInicio, ajustes, bcraFoto) {
    const A = mergeAjustes(ajustes);
    return {
      id: nuevoId('p'),
      creado: new Date().toISOString(),
      cuit: String(input.cuit || '').replace(/\D/g, ''),
      nombre: input.nombre || '',
      monto, tem: ev.tem, tea: ev.tea, n: ev.n, fechaInicio,
      pdPlazo: ev.pdPlazo, pdAnual: ev.pdAnual,
      punitorioTem: ev.tem * (A.punitorioPct / 100),
      diasGracia: A.diasGracia,
      estado: 'activo',
      garante: null,
      bcraInicial: bcraFoto || null,
      pagos: [],
      cuotas: cronograma(monto, ev.tem, ev.n, fechaInicio).map((c) => ({ nro: c.nro, venc: c.venc, cuota: c.cuota, capital: c.capital, interes: c.interes })),
    };
  }

  // Convierte préstamos del formato anterior (cuotas con "pagado") al nuevo (lista de pagos)
  function migrarPrestamo(p) {
    if (!Array.isArray(p.pagos)) {
      p.pagos = p.cuotas.filter((c) => c.pagado).map((c) => ({ id: nuevoId('g'), fecha: c.fechaPago || c.venc, monto: Number(c.montoPagado) || c.cuota, nota: '' }));
    }
    for (const c of p.cuotas) { delete c.pagado; delete c.fechaPago; delete c.montoPagado; }
    if (p.punitorioTem == null) p.punitorioTem = p.tem * 0.5;
    if (p.diasGracia == null) p.diasGracia = 3;
    if (p.garante === undefined) p.garante = null;
    return p;
  }

  /**
   * Aplica los pagos en orden: punitorios → interés → capital, de la cuota más vieja a la más nueva.
   * Los punitorios corren por día (interés simple) sobre lo impago de cada cuota, después de los días de gracia.
   */
  function analizarPrestamo(p, hoy) {
    hoy = hoy || hoyISO();
    const tasaDia = (Number(p.punitorioTem) || 0) / 30;
    const gracia = Number(p.diasGracia) || 0;
    const incobrable = p.estado === 'incobrable';
    const C = p.cuotas.map((c) => ({
      nro: c.nro, venc: c.venc, cuota: c.cuota, interes: c.interes, capital: c.capital,
      intRest: c.interes, capRest: c.capital, pun: 0, punCobrado: 0, pagado: 0,
      accDesde: sumarDias(c.venc, gracia), fechaCancel: null,
      tol: Math.max(TOL, c.cuota * 0.001), // redondeos: menos del 0,1% de la cuota se considera pagado
    }));
    const devengar = (d) => {
      for (const c of C) {
        if (c.intRest + c.capRest < c.tol) continue;
        if (d > c.accDesde) { c.pun += (c.intRest + c.capRest) * tasaDia * dias(c.accDesde, d); c.accDesde = d; }
      }
    };
    const pagos = (p.pagos || []).slice().sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
    let aFavor = 0, cobrado = 0, intCob = 0, capCob = 0, punCob = 0;
    for (const pg of pagos) {
      devengar(pg.fecha);
      let m = Number(pg.monto) || 0;
      cobrado += m;
      for (const c of C) {
        if (m <= 0) break;
        let x = Math.min(m, c.pun); c.pun -= x; c.punCobrado += x; punCob += x; m -= x;
        x = Math.min(m, c.intRest); c.intRest -= x; intCob += x; c.pagado += x; m -= x;
        x = Math.min(m, c.capRest); c.capRest -= x; capCob += x; c.pagado += x; m -= x;
        if (c.intRest + c.capRest < c.tol && !c.fechaCancel) c.fechaCancel = pg.fecha;
      }
      aFavor += m;
    }
    if (!incobrable) devengar(hoy);

    let capPend = 0, pendiente = 0, punPend = 0, adeudadoHoy = 0, maxAtrasoActual = 0, aTiempo = 0, pagadas = 0, maxAtraso = 0;
    let proxima = null;
    const cuotas = C.map((c) => {
      const restante = Math.max(0, c.intRest + c.capRest);
      let estado, diasAtraso = 0;
      if (restante < c.tol) {
        estado = 'pagada';
        diasAtraso = Math.max(0, dias(c.venc, c.fechaCancel));
        pagadas++;
        if (diasAtraso <= gracia) aTiempo++;
        maxAtraso = Math.max(maxAtraso, diasAtraso);
      } else {
        capPend += c.capRest;
        pendiente += restante;
        if (c.venc < hoy) {
          estado = 'vencida';
          diasAtraso = dias(c.venc, hoy);
          adeudadoHoy += restante;
          maxAtrasoActual = Math.max(maxAtrasoActual, diasAtraso);
          maxAtraso = Math.max(maxAtraso, diasAtraso);
        } else {
          estado = 'pendiente';
        }
      }
      if (restante >= c.tol) punPend += c.pun;
      return {
        nro: c.nro, venc: c.venc, cuota: c.cuota, interes: c.interes, capital: c.capital,
        pagado: c.pagado, restante: restante < c.tol ? 0 : restante, punitorio: restante < c.tol ? 0 : c.pun, punCobrado: c.punCobrado,
        estado, parcial: restante >= c.tol && c.pagado >= TOL, diasAtraso, fechaCancel: c.fechaCancel,
      };
    });
    proxima = cuotas.find((x) => x.estado === 'pendiente') || null;
    adeudadoHoy += punPend;
    const cancelado = pendiente < TOL;
    const enMora = !cancelado && !incobrable && maxAtrasoActual > gracia;
    const estado = incobrable ? 'incobrable' : cancelado ? 'cancelado' : enMora ? 'mora' : 'aldia';
    return {
      cuotas, estado, cobrado, intCob, capCob, punCob, aFavor,
      capPend: incobrable || cancelado ? 0 : capPend,
      pendiente: incobrable || cancelado ? 0 : pendiente,
      punPend: incobrable ? 0 : punPend,
      adeudadoHoy: incobrable ? 0 : adeudadoHoy,
      maxAtrasoActual: incobrable || cancelado ? 0 : maxAtrasoActual,
      maxAtraso, pagadas, aTiempo,
      puntualidad: pagadas ? aTiempo / pagadas : null,
      perdida: incobrable ? Math.max(0, p.monto - capCob) : 0,
      proxima: cancelado || incobrable ? null : proxima,
    };
  }

  const activo = (a) => a.estado === 'aldia' || a.estado === 'mora';

  function metricas(prestamos, hoy) {
    hoy = hoy || hoyISO();
    const m = {
      cantidad: prestamos.length, activos: 0, enMora: 0, cancelados: 0, incobrables: 0,
      prestado: 0, enLaCalle: 0, pendiente: 0, cobrado: 0, interesesCobrados: 0, punitoriosCobrados: 0,
      resultadoCerrados: 0, capitalCerrados: 0, montoIncobrable: 0, vencidoMonto: 0, vencidasCant: 0,
      pdEsperadaCerrados: 0,
    };
    for (const p of prestamos) {
      const a = analizarPrestamo(p, hoy);
      m.prestado += p.monto;
      m.cobrado += a.cobrado;
      m.interesesCobrados += a.intCob;
      m.punitoriosCobrados += a.punCob;
      if (activo(a)) {
        m.activos++;
        if (a.estado === 'mora') m.enMora++;
        m.enLaCalle += a.capPend;
        m.pendiente += a.pendiente;
        m.vencidoMonto += a.adeudadoHoy;
        m.vencidasCant += a.cuotas.filter((c) => c.estado === 'vencida').length;
      } else {
        if (a.estado === 'cancelado') m.cancelados++;
        else { m.incobrables++; m.montoIncobrable += a.perdida; }
        m.capitalCerrados += p.monto;
        m.resultadoCerrados += a.cobrado - p.monto;
        m.pdEsperadaCerrados += Number(p.pdPlazo) || 0;
      }
    }
    m.cerrados = m.cancelados + m.incobrables;
    m.tasaIncobrable = m.cerrados ? m.incobrables / m.cerrados : null;
    m.rendimientoCerrados = m.capitalCerrados ? m.resultadoCerrados / m.capitalCerrados : null;
    m.calibracion = calibracion(m);
    return m;
  }

  // Ajusta el modelo con tu experiencia real (peso = n / (n + 30)).
  function calibracion(m) {
    if (!m.cerrados || m.pdEsperadaCerrados <= 0) return { mult: 1, cerrados: m.cerrados || 0, peso: 0 };
    const peso = m.cerrados / (m.cerrados + 30);
    const ratio = (m.incobrables + 0.5) / (m.pdEsperadaCerrados + 0.5);
    const mult = Math.min(3, Math.max(0.33, 1 + peso * (ratio - 1)));
    return { mult, cerrados: m.cerrados, peso, esperados: m.pdEsperadaCerrados, reales: m.incobrables };
  }

  // ---------- Clientes ----------
  const claveCliente = (x) => {
    const c = String(x.cuit || '').replace(/\D/g, '');
    return c || 'n:' + String(x.nombre || '').trim().toLowerCase();
  };

  function resumenClientes(prestamos, ajustes, hoy) {
    const A = mergeAjustes(ajustes);
    hoy = hoy || hoyISO();
    const base = A.capital * (A.maxPrimerPrestamo / 100);
    const tope = A.capital * (A.maxPorPersona / 100);
    const map = {};
    const ordenados = prestamos.slice().sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1));
    for (const p of ordenados) {
      const k = claveCliente(p);
      if (!map[k]) {
        map[k] = {
          key: k, cuit: p.cuit || '', nombre: p.nombre || '', prestamos: [],
          prestado: 0, saldo: 0, cobrado: 0, pagadas: 0, aTiempo: 0, maxAtraso: 0,
          incobrables: 0, cancelados: 0, buenos: 0, malos: 0, moraActual: false, maxAtrasoActual: 0, limite: base,
        };
      }
      const c = map[k];
      const a = analizarPrestamo(p, hoy);
      if (p.nombre) c.nombre = p.nombre;
      c.prestamos.push({ p, a });
      c.prestado += p.monto;
      c.saldo += a.capPend;
      c.cobrado += a.cobrado;
      c.pagadas += a.pagadas;
      c.aTiempo += a.aTiempo;
      c.maxAtraso = Math.max(c.maxAtraso, a.maxAtraso);
      if (a.estado === 'mora') { c.moraActual = true; c.maxAtrasoActual = Math.max(c.maxAtrasoActual, a.maxAtrasoActual); }
      if (a.estado === 'incobrable') c.incobrables++;
      if (a.estado === 'cancelado') {
        c.cancelados++;
        const bueno = (a.puntualidad == null || a.puntualidad >= 0.8) && a.maxAtraso <= 15;
        if (bueno) { c.buenos++; c.limite = Math.min(tope, c.limite * (1 + A.crecimientoLimite / 100)); }
        else { c.malos++; c.limite = Math.max(base * 0.5, c.limite * 0.5); }
      }
    }
    for (const c of Object.values(map)) {
      c.puntualidad = c.pagadas ? c.aTiempo / c.pagadas : null;
      if (c.incobrables) {
        c.estadoLimite = 'bloqueado'; c.limite = 0; c.disponible = 0;
        c.motivoLimite = 'Cliente bloqueado: tiene un préstamo incobrable con vos.';
      } else if (c.moraActual) {
        c.estadoLimite = 'congelado'; c.disponible = 0;
        c.motivoLimite = `Límite congelado: tiene cuotas vencidas con ${c.maxAtrasoActual} días de atraso.`;
      } else {
        c.disponible = Math.max(0, c.limite - c.saldo);
        c.estadoLimite = c.buenos ? 'creciendo' : c.malos ? 'reducido' : 'inicial';
        c.motivoLimite = c.buenos
          ? `Límite del cliente: ${Math.round(c.limite).toLocaleString('es-AR')} (subió por ${c.buenos} préstamo(s) pagado(s) bien)${c.saldo ? `, menos ${Math.round(c.saldo).toLocaleString('es-AR')} que ya te debe` : ''}.`
          : c.malos
            ? 'Límite reducido: pagó con atrasos préstamos anteriores.'
            : `Límite inicial: ${A.maxPrimerPrestamo}% de tu capital hasta que termine de pagar un préstamo${c.saldo ? `, menos lo que ya te debe` : ''}.`;
      }
      c.historial = c.incobrables ? 'nopago' : (c.maxAtraso > 15 || c.moraActual) ? 'atrasos'
        : (c.buenos || (c.pagadas >= 3 && c.puntualidad === 1)) ? 'bien' : 'nuevo';
    }
    return map;
  }

  // ---------- Estrés de cartera ----------
  function estres(prestamos, pctNoPaga, recuperoPct, hoy) {
    hoy = hoy || hoyISO();
    let prestado = 0, cobrado = 0, pendiente = 0, capPend = 0;
    const porCliente = {};
    for (const p of prestamos) {
      const a = analizarPrestamo(p, hoy);
      prestado += p.monto; cobrado += a.cobrado; pendiente += a.pendiente; capPend += a.capPend;
      const k = claveCliente(p);
      if (!porCliente[k]) porCliente[k] = { nombre: p.nombre || formatoCuit(p.cuit), pendiente: 0, capPend: 0 };
      porCliente[k].pendiente += a.pendiente; porCliente[k].capPend += a.capPend;
    }
    const p = pctNoPaga / 100, rec = recuperoPct / 100;
    const siTodo = cobrado + pendiente - prestado;
    const resultado = cobrado + pendiente * (1 - p) + p * rec * capPend - prestado;
    const denom = pendiente - rec * capPend;
    const equilibrio = denom > 0 ? Math.max(0, siTodo / denom) : null;
    const top = Object.values(porCliente).filter((c) => c.pendiente > 0).sort((a, b) => b.capPend - a.capPend).slice(0, 3);
    const topPend = top.reduce((s, c) => s + c.pendiente, 0);
    const topCap = top.reduce((s, c) => s + c.capPend, 0);
    return {
      prestado, cobrado, pendiente, capPend, siTodo, resultado, equilibrio,
      perdida: siTodo - resultado,
      top, resultadoTop: siTodo - topPend + rec * topCap,
    };
  }

  // ---------- Rendimiento vs plazo fijo e inflación ----------
  function rendimiento(prestamos, mercado, hoy) {
    hoy = hoy || hoyISO();
    const flujos = [];
    let desde = null;
    for (const p of prestamos) {
      const a = analizarPrestamo(p, hoy);
      flujos.push({ fecha: p.fechaInicio, monto: -p.monto });
      if (!desde || p.fechaInicio < desde) desde = p.fechaInicio;
      for (const g of p.pagos || []) flujos.push({ fecha: g.fecha, monto: Number(g.monto) || 0 });
      if (activo(a)) flujos.push({ fecha: hoy, monto: a.capPend * (a.maxAtrasoActual > 30 ? 0.5 : 1) });
    }
    if (!desde) return { suficiente: false, motivo: 'Todavía no registraste préstamos.' };
    const diasHist = dias(desde, hoy);
    if (diasHist < 30) return { suficiente: false, motivo: `Hace falta al menos un mes de historia (llevás ${diasHist} días).`, desde };
    const tir = xirr(flujos);

    let pfTea = null, infAnual = null, infPeriodo = null;
    if (mercado && Array.isArray(mercado.seriePlazoFijo)) {
      const vals = mercado.seriePlazoFijo.filter((x) => x.fecha >= desde && x.fecha <= hoy).map((x) => x.valor);
      if (vals.length) pfTea = tnaPlazoFijoATea(vals.reduce((s, v) => s + v, 0) / vals.length) / 100;
    }
    if (mercado && Array.isArray(mercado.serieInflacion)) {
      const mesDesde = desde.slice(0, 7);
      const meses = mercado.serieInflacion.filter((x) => x.fecha.slice(0, 7) >= mesDesde);
      if (meses.length) {
        infPeriodo = meses.reduce((f, x) => f * (1 + x.valor / 100), 1) - 1;
        infAnual = Math.pow(1 + infPeriodo, 12 / meses.length) - 1;
      }
    }
    return {
      suficiente: tir != null, motivo: tir == null ? 'No se pudo calcular la rentabilidad con los datos actuales.' : null,
      desde, dias: diasHist, tir, pfTea, infAnual,
      tirReal: tir != null && infAnual != null ? (1 + tir) / (1 + infAnual) - 1 : null,
      lePasoPF: tir != null && pfTea != null ? tir > pfTea : null,
      lePasoInf: tir != null && infAnual != null ? tir > infAnual : null,
    };
  }

  // ---------- WhatsApp ----------
  function telWa(tel) {
    let d = String(tel || '').replace(/\D/g, '');
    if (d.length < 8) return null;
    if (d.startsWith('549')) return d;
    if (d.startsWith('54')) return '549' + d.slice(2);
    d = d.replace(/^0/, '');
    // Quitar el "15" de celulares escritos como área + 15 + número (ej. 11 15 2345 6789)
    if (d.length === 12) {
      for (const k of [2, 3, 4]) {
        if (d.substr(k, 2) === '15') { d = d.slice(0, k) + d.slice(k + 2); break; }
      }
    }
    return '549' + d;
  }

  // ---------- Números en letras ----------
  function numeroALetras(num) {
    let n = Math.floor(Math.abs(Number(num) || 0));
    if (n === 0) return 'cero';
    const U = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
    const D = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
    const C = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
    const apocope = (s) => s.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');
    const m1000 = (x) => {
      if (x === 0) return '';
      if (x === 100) return 'cien';
      const c = Math.floor(x / 100), r = x % 100;
      const t = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ' y ' + U[r % 10] : '');
      return (C[c] + ' ' + t).trim();
    };
    const m1e6 = (x) => {
      const mi = Math.floor(x / 1000), r = x % 1000;
      const s = mi === 0 ? '' : mi === 1 ? 'mil' : apocope(m1000(mi)) + ' mil';
      return (s + ' ' + m1000(r)).trim();
    };
    const mm = Math.floor(n / 1e6), r = n % 1e6;
    const s = mm === 0 ? '' : mm === 1 ? 'un millón' : apocope(m1e6(mm)) + ' millones';
    return (s + ' ' + m1e6(r)).trim();
  }

  const Calc = {
    AJUSTES_DEFAULT, ETIQUETAS_SITUACION, mergeAjustes,
    hoyISO, dias, sumarDias, sumarMeses,
    teaToTem, temToTea, tnaPlazoFijoATea, tnaMensualATea, cuotaFrances, montoParaCuota, cronograma, xirr,
    validarCuit, formatoCuit, resumirBcra, fotoBcra, compararBcra, evaluar, categoria,
    crearPrestamo, migrarPrestamo, analizarPrestamo, metricas, calibracion,
    claveCliente, resumenClientes, estres, rendimiento, telWa, numeroALetras,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(typeof window !== 'undefined' ? window : globalThis);
