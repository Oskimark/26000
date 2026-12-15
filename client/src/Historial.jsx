import { useState, useEffect, useCallback, useMemo } from 'react';
import { api, leerSesion } from './api.js';
import { fechaISO } from '../../shared/turnos.js';
import { tienePermiso } from '../../shared/permisos.js';
import { formatearFechaES, formatearResumenRango } from '../../shared/calendario.js';
import {
  filtrarViajesHistorial,
  ordenarViajesHistorial,
  ordenarHistorialMoviles,
} from '../../shared/historialOrden.js';
import { hora, horaConDia, formatearNumeroViaje, limpiarMovilDeNombreChofer } from './formato.js';
import TelefonoWhatsApp from './TelefonoWhatsApp.jsx';
import FichaViajeModal from './FichaViajeModal.jsx';
import CalendarioRango from './CalendarioRango.jsx';

function CabeceraOrdenable({ etiqueta, campo, orden, onOrdenar, className = '' }) {
  const activoAsc = orden.campo === campo && orden.dir === 'asc';
  const activoDesc = orden.campo === campo && orden.dir === 'desc';

  return (
    <th className={`th-ordenable ${className}`.trim()}>
      <div className="th-orden-wrap">
        <button
          type="button"
          className="th-orden-titulo"
          onClick={() => onOrdenar(campo, activoAsc ? 'desc' : 'asc')}
          title={`Ordenar por ${etiqueta} (${activoAsc ? 'descendente' : 'ascendente'})`}
        >
          {etiqueta}
        </button>
        <span className="th-orden-botones">
          <button
            type="button"
            className={`btn-orden-col ${activoAsc ? 'activo' : ''}`}
            onClick={() => onOrdenar(campo, 'asc')}
            title={`Ordenar ${etiqueta} ascendente`}
            aria-label={`Ordenar ${etiqueta} ascendente`}
            aria-pressed={activoAsc}
          >
            ▲
          </button>
          <button
            type="button"
            className={`btn-orden-col ${activoDesc ? 'activo' : ''}`}
            onClick={() => onOrdenar(campo, 'desc')}
            title={`Ordenar ${etiqueta} descendente`}
            aria-label={`Ordenar ${etiqueta} descendente`}
            aria-pressed={activoDesc}
          >
            ▼
          </button>
        </span>
      </div>
    </th>
  );
}

/** Resalta coincidencias del buscador dentro de un texto sin distinguir mayúsculas ni tildes. */
function TextoResaltado({ texto, consulta }) {
  const valor = String(texto ?? '');
  const palabras = String(consulta ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!valor || !palabras.length) return valor;

  const normChars = [];
  const origIndices = [];
  for (let i = 0; i < valor.length; i += 1) {
    const chNorm = valor[i]
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    for (let j = 0; j < chNorm.length; j += 1) {
      normChars.push(chNorm[j]);
      origIndices.push(i);
    }
  }
  const normTexto = normChars.join('');
  const marcados = new Array(valor.length).fill(false);

  for (const palabra of palabras) {
    let pos = 0;
    while (pos < normTexto.length) {
      const idx = normTexto.indexOf(palabra, pos);
      if (idx === -1) break;
      for (let k = idx; k < idx + palabra.length; k += 1) {
        marcados[origIndices[k]] = true;
      }
      pos = idx + palabra.length;
    }
  }

  const segmentos = [];
  let i = 0;
  while (i < valor.length) {
    const esMarca = marcados[i];
    let fin = i + 1;
    while (fin < valor.length && marcados[fin] === esMarca) fin += 1;
    const trozo = valor.slice(i, fin);
    segmentos.push(
      esMarca ? (
        <mark key={i} className="resaltado-busqueda">
          {trozo}
        </mark>
      ) : (
        <span key={i}>{trozo}</span>
      ),
    );
    i = fin;
  }

  return segmentos;
}

export default function Historial({ turnos }) {
  const fechaInicial = turnos?.anterior?.fecha || fechaISO(new Date());
  const [fechaDesde, setFechaDesde] = useState(fechaInicial);
  const [fechaHasta, setFechaHasta] = useState(fechaInicial);
  const [modoFecha, setModoFecha] = useState('exacta');
  // '' = Todos los turnos (búsqueda sin saber el turno), 'A' o 'B'
  const [tipo, setTipo] = useState(() => turnos?.anterior?.tipo || 'A');
  const [turnoAnteriorElegido, setTurnoAnteriorElegido] = useState(() => turnos?.anterior?.tipo || 'A');

  const [datos, setDatos] = useState(null);
  const [historialMoviles, setHistorialMoviles] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  // Buscador dentro del período / turno indicado
  const [busquedaInput, setBusquedaInput] = useState('');
  const [busquedaAplicada, setBusquedaAplicada] = useState('');

  // Orden ascendente / descendente por columna en ambas tablas
  const [ordenViajes, setOrdenViajes] = useState({ campo: 'numero', dir: 'desc' });
  const [ordenMoviles, setOrdenMoviles] = useState({ campo: 'movil', dir: 'asc' });

  // Panel de móviles del período plegable para priorizar resultados de viajes
  const [mostrarMovilesTurno, setMostrarMovilesTurno] = useState(false);

  // Modal ficha de viaje (solo lectura)
  const [viajeFichaId, setViajeFichaId] = useState(null);

  const esRangoMultiple = fechaDesde !== fechaHasta;
  const sinSaberTurno = !tipo;
  const mostrarFechaTurno = esRangoMultiple || sinSaberTurno;

  const cargarHistorial = useCallback(async (consultaServidor = '') => {
    if (!fechaDesde) return;
    const fHasta = fechaHasta || fechaDesde;
    setCargando(true);
    setError('');
    try {
      const esTurnoUnico = fechaDesde === fHasta && (tipo === 'A' || tipo === 'B');
      let viajesPromesa;
      if (esTurnoUnico && !consultaServidor) {
        viajesPromesa = api(`/turnos/${fechaDesde}/${tipo}/viajes`);
      } else {
        const params = new URLSearchParams();
        params.set('desde', fechaDesde);
        params.set('hasta', fHasta);
        if (tipo === 'A' || tipo === 'B') params.set('tipoTurno', tipo);
        if (consultaServidor) params.set('q', consultaServidor);
        viajesPromesa = api(`/historial/viajes?${params.toString()}`);
      }

      const paramsMov = new URLSearchParams();
      if (fechaDesde === fHasta) {
        paramsMov.set('fecha', fechaDesde);
      } else {
        paramsMov.set('desde', fechaDesde);
        paramsMov.set('hasta', fHasta);
      }
      if (tipo === 'A' || tipo === 'B') paramsMov.set('tipoTurno', tipo);
      paramsMov.set('limite', fechaDesde === fHasta ? '200' : '400');

      const [res, histMov] = await Promise.all([
        viajesPromesa,
        api(`/moviles/historial?${paramsMov.toString()}`).catch(() => []),
      ]);
      setDatos(res);
      setHistorialMoviles(histMov || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [fechaDesde, fechaHasta, tipo]);

  useEffect(() => {
    cargarHistorial();
  }, [cargarHistorial]);

  function alCambiarCalendario({ desde, hasta, modo }) {
    const fDesde = desde || fechaDesde;
    const fHasta = hasta || fDesde;
    setFechaDesde(fDesde);
    setFechaHasta(fHasta);
    setModoFecha(modo || (fDesde === fHasta ? 'exacta' : 'rango'));
    // Al elegir un rango de varios días (semana, mes o rango), habilitamos automáticamente
    // ambos turnos para facilitar la búsqueda sin saber el turno (sigue pudiéndose filtrar a A o B).
    if (fDesde !== fHasta && tipo) {
      setTurnoAnteriorElegido(tipo);
      setTipo('');
    }
  }

  function alToggleSinTurno(activar) {
    if (activar) {
      if (tipo) setTurnoAnteriorElegido(tipo);
      setTipo('');
    } else {
      setTipo(turnoAnteriorElegido || 'A');
    }
  }

  function ejecutarBusqueda(e) {
    e?.preventDefault();
    const qLimpia = busquedaInput.trim();
    setBusquedaAplicada(qLimpia);
    // Si el período trajo el tope truncado (ej. un mes muy cargado), reconsultamos en el servidor con el filtro q
    if (datos?.truncado && qLimpia) {
      cargarHistorial(qLimpia);
    }
  }

  function limpiarBusqueda() {
    const estabaTruncado = Boolean(datos?.truncado || busquedaAplicada);
    setBusquedaInput('');
    setBusquedaAplicada('');
    if (estabaTruncado && (esRangoMultiple || sinSaberTurno)) {
      cargarHistorial('');
    }
  }

  const consultaActiva = busquedaAplicada || busquedaInput.trim();
  const hayBusqueda = Boolean(consultaActiva);

  const viajesBase = datos?.viajes || [];

  const viajesFiltrados = useMemo(
    () => filtrarViajesHistorial(viajesBase, consultaActiva),
    [viajesBase, consultaActiva],
  );

  const viajesOrdenados = useMemo(
    () => ordenarViajesHistorial(viajesFiltrados, ordenViajes.campo, ordenViajes.dir),
    [viajesFiltrados, ordenViajes],
  );

  const movilesOrdenados = useMemo(
    () => ordenarHistorialMoviles(historialMoviles, ordenMoviles.campo, ordenMoviles.dir),
    [historialMoviles, ordenMoviles],
  );

  const viajesValidos = useMemo(
    () => viajesBase.filter((v) => v.numero != null && !v.cancelado),
    [viajesBase],
  );

  function escaparCeldaCSV(valor) {
    const texto = String(valor ?? '').replace(/"/g, '""');
    // Prevenir inyección de fórmulas en planillas de cálculo (=, +, -, @, tab, CR)
    const seguro = /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
    return `"${seguro}"`;
  }

  function exportarCSV() {
    if (!viajesOrdenados.length) return;
    const encabezados = [
      'Fecha',
      'Turno',
      'N°',
      'Dirección',
      'Hora inicio',
      'Hora programada',
      'Hora asignado',
      'Móvil',
      'Chofer',
      'Estado',
      'Teléfono',
      'Cliente',
      'Operador',
      'Condición',
    ];
    const filas = viajesOrdenados.map((v) => [
      v.fecha_turno || fechaDesde,
      v.tipo_turno || tipo || '',
      v.numero != null ? (v.numero_formateado || formatearNumeroViaje(v.numero, v.tipo_turno)) : '',
      escaparCeldaCSV(v.direccion || ''),
      v.hora_toma ? new Date(v.hora_toma).toLocaleTimeString('es-AR') : '',
      v.hora_programada ? new Date(v.hora_programada).toLocaleTimeString('es-AR') : '',
      (v.hora_asignacion || v.hora_fin) ? new Date(v.hora_asignacion || v.hora_fin).toLocaleTimeString('es-AR') : '',
      escaparCeldaCSV(v.movil || 'Sin asignar'),
      escaparCeldaCSV(limpiarMovilDeNombreChofer(v.chofer) || 'Sin asignar'),
      v.hora_avisado ? new Date(v.hora_avisado).toLocaleTimeString('es-AR') : '',
      escaparCeldaCSV(v.telefono || ''),
      escaparCeldaCSV(v.nombre_cliente || ''),
      escaparCeldaCSV(v.operador || ''),
      v.cancelado ? 'Anulado' : v.numero != null ? 'Completado' : 'Pendiente',
    ]);
    const contenido = [encabezados.join(','), ...filas.map((f) => f.join(','))].join('\n');
    const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const sufijoRango = fechaHasta && fechaHasta !== fechaDesde ? `${fechaDesde}_a_${fechaHasta}` : fechaDesde;
    link.download = `viajes_${sufijoRango}_turno_${tipo || 'todos'}${hayBusqueda ? '_filtrado' : ''}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const sesionOp = leerSesion()?.operador;
  const puedeExportar = tienePermiso(sesionOp, 'historial_exportar');
  const puedeAbrirFicha = tienePermiso(sesionOp, 'recepcion_ficha');

  const resumenPeriodo = formatearResumenRango(fechaDesde, fechaHasta);
  const etiquetaTurnoResumen = tipo ? `Turno ${tipo}` : 'Todos los turnos (A y B)';

  const bloqueMoviles = !cargando && movilesOrdenados.length > 0 && (
    <div className="tarjeta historial-moviles-card">
      <div className="historial-card-cabecera">
        <h3 style={{ margin: 0 }}>
          🚕 Móviles y choferes {esRangoMultiple || sinSaberTurno ? 'en el período' : 'en este turno'} ({movilesOrdenados.length})
        </h3>
        <button
          type="button"
          className="btn chico"
          onClick={() => setMostrarMovilesTurno((prev) => !prev)}
        >
          {mostrarMovilesTurno ? '▲ Ocultar lista' : '▼ Ver lista'}
        </button>
      </div>

      {mostrarMovilesTurno && (
        <div className="tabla-scroll-wrap" style={{ marginTop: 12 }}>
          <table className="tabla-viajes">
            <thead>
              <tr>
                {mostrarFechaTurno && (
                  <CabeceraOrdenable
                    etiqueta="Fecha / Turno"
                    campo="fecha_turno"
                    orden={ordenMoviles}
                    onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                  />
                )}
                <CabeceraOrdenable
                  etiqueta="Móvil"
                  campo="movil"
                  orden={ordenMoviles}
                  onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                />
                <CabeceraOrdenable
                  etiqueta="Chofer"
                  campo="chofer"
                  orden={ordenMoviles}
                  onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                />
                <CabeceraOrdenable
                  etiqueta="Desde"
                  campo="desde"
                  orden={ordenMoviles}
                  onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                />
                <CabeceraOrdenable
                  etiqueta="Hasta"
                  campo="hasta"
                  orden={ordenMoviles}
                  onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                />
                <CabeceraOrdenable
                  etiqueta="Registrado por"
                  campo="operador"
                  orden={ordenMoviles}
                  onOrdenar={(campo, dir) => setOrdenMoviles({ campo, dir })}
                />
              </tr>
            </thead>
            <tbody>
              {movilesOrdenados.map((h) => (
                <tr key={h.id}>
                  {mostrarFechaTurno && (
                    <td>
                      <b>{formatearFechaES(h.fecha_turno)}</b>
                      <div className="subtexto-op">Turno {h.tipo_turno}</div>
                    </td>
                  )}
                  <td><b>{h.movil}</b></td>
                  <td>{h.chofer ? limpiarMovilDeNombreChofer(h.chofer) : <span className="tenue">Sin chofer</span>}</td>
                  <td>{h.desde ? new Date(h.desde).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—'}</td>
                  <td>
                    {h.hasta
                      ? new Date(h.hasta).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
                      : <span className="chip exito">Vigente</span>}
                  </td>
                  <td className="tenue">{h.operador || 'Sistema'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const bloqueViajes = (
    <div className="tarjeta listado-tarjeta">
      {cargando ? (
        <p className="cargando">Cargando registros históricos…</p>
      ) : datos ? (
        <>
          <div className="historial-card-cabecera" style={{ marginBottom: 12 }}>
            <div className="historial-titulo-resultados">
              <h3 style={{ margin: 0 }}>
                {hayBusqueda
                  ? `🔎 Resultados (${viajesOrdenados.length} de ${viajesBase.length})`
                  : `📋 Viajes — ${resumenPeriodo} · ${etiquetaTurnoResumen} (${viajesBase.length})`}
              </h3>
              {hayBusqueda && (
                <span className="chip prog historial-chip-busqueda">
                  Filtro: “{consultaActiva}”
                  <button
                    type="button"
                    className="chip-cerrar"
                    onClick={limpiarBusqueda}
                    title="Limpiar búsqueda"
                  >
                    ×
                  </button>
                </span>
              )}
              {datos.truncado && (
                <span className="chip">
                  Mostrando los primeros {viajesBase.length} viajes · Usá el buscador para filtrar todo el período
                </span>
              )}
            </div>
            {hayBusqueda && (
              <button type="button" className="btn chico" onClick={limpiarBusqueda}>
                ✖ Limpiar búsqueda
              </button>
            )}
          </div>

          {viajesOrdenados.length === 0 ? (
            <p className="vacio">
              {hayBusqueda
                ? `No se encontraron viajes para “${consultaActiva}” en ${resumenPeriodo} (${etiquetaTurnoResumen}).`
                : `No hay viajes registrados para ${resumenPeriodo} (${etiquetaTurnoResumen}).`}
            </p>
          ) : (
            <div className="tabla-scroll-wrap">
              <table className="tabla-viajes tabla-filas-clickeables tabla-historial-viajes">
                <thead>
                  <tr>
                    {mostrarFechaTurno && (
                      <CabeceraOrdenable
                        etiqueta="Fecha / Turno"
                        campo="fecha_turno"
                        orden={ordenViajes}
                        onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      />
                    )}
                    <CabeceraOrdenable
                      etiqueta="N°"
                      campo="numero"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-num"
                    />
                    <CabeceraOrdenable
                      etiqueta="Dirección"
                      campo="direccion"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-dir"
                    />
                    <CabeceraOrdenable
                      etiqueta="Hora Inicio"
                      campo="hora_toma"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-hora"
                    />
                    <CabeceraOrdenable
                      etiqueta="Asignado"
                      campo="hora_asignacion"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-fin"
                    />
                    <CabeceraOrdenable
                      etiqueta="Móvil"
                      campo="movil"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                    />
                    <CabeceraOrdenable
                      etiqueta="Chofer"
                      campo="chofer"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                    />
                    <CabeceraOrdenable
                      etiqueta="Estado"
                      campo="hora_avisado"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-avisado"
                    />
                    <CabeceraOrdenable
                      etiqueta="Teléfono / Cliente"
                      campo="telefono"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                    />
                    <CabeceraOrdenable
                      etiqueta="Programado"
                      campo="hora_programada"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                      className="col-prog"
                    />
                    <CabeceraOrdenable
                      etiqueta="Operador"
                      campo="operador"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                    />
                    <CabeceraOrdenable
                      etiqueta="Condición"
                      campo="condicion"
                      orden={ordenViajes}
                      onOrdenar={(campo, dir) => setOrdenViajes({ campo, dir })}
                    />
                  </tr>
                </thead>
                <tbody>
                  {viajesOrdenados.map((v) => {
                    const choferLimpio = limpiarMovilDeNombreChofer(v.chofer);
                    const horaAsig = v.hora_asignacion || v.hora_fin;
                    return (
                      <tr
                        key={v.id}
                        className={[
                          puedeAbrirFicha && 'fila-clickeable',
                          v.cancelado && 'fila-anulada',
                        ].filter(Boolean).join(' ')}
                        onClick={() => { if (puedeAbrirFicha) setViajeFichaId(v.id); }}
                        title={puedeAbrirFicha ? 'Click para abrir la Ficha de Viaje y ver su historial' : undefined}
                      >
                        {mostrarFechaTurno && (
                          <td className="col-fecha-turno">
                            <b>{formatearFechaES(v.fecha_turno)}</b>
                            <div className="subtexto-op">Turno {v.tipo_turno}</div>
                          </td>
                        )}
                        <td className="col-num">
                          {v.numero != null
                            ? (v.numero_formateado || formatearNumeroViaje(v.numero, v.tipo_turno))
                            : '—'}
                        </td>
                        <td className="col-dir">
                          <span className="texto-direccion">
                            <TextoResaltado texto={v.direccion} consulta={consultaActiva} />
                          </span>
                          {Boolean(v.repetir_activo) && (
                            <span className="badge-repetir-mini" title="Repetición programática activa">
                              🔁
                            </span>
                          )}
                        </td>
                        <td className="col-hora" title={`Creado ${horaConDia(v.hora_toma)} por ${v.operador || '—'}`}>
                          <b>{hora(v.hora_toma)}</b>
                        </td>
                        <td className="col-fin" title={horaAsig ? `Asignado a las ${hora(horaAsig)}` : 'Sin asignar'}>
                          {horaAsig ? (
                            <>
                              <b>{hora(horaAsig)}</b>
                              {v.asignado_por_nombre && (
                                <div className="subtexto-op">{v.asignado_por_nombre}</div>
                              )}
                            </>
                          ) : (
                            <span className="tenue">—</span>
                          )}
                        </td>
                        <td>
                          {v.movil ? (
                            <b>
                              <TextoResaltado texto={v.movil} consulta={consultaActiva} />
                            </b>
                          ) : (
                            <span className="tenue">Sin asignar</span>
                          )}
                        </td>
                        <td>
                          {choferLimpio ? (
                            <TextoResaltado texto={choferLimpio} consulta={consultaActiva} />
                          ) : (
                            <span className="tenue">—</span>
                          )}
                        </td>
                        <td className="col-avisado">
                          {v.hora_avisado ? (
                            <span className="badge-avisado-solo-lectura" title={v.avisado_por_nombre ? `Por ${v.avisado_por_nombre}` : undefined}>
                              {hora(v.hora_avisado)}
                            </span>
                          ) : (
                            <span className="tenue">—</span>
                          )}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <TelefonoWhatsApp telefono={v.telefono} nombre={v.nombre_cliente} />
                        </td>
                        <td className="col-prog">
                          {v.programado ? (
                            <span className="badge-prog-asignado">
                              {horaConDia(v.hora_programada)}
                            </span>
                          ) : (
                            <span className="tenue">—</span>
                          )}
                        </td>
                        <td className="tenue">{v.operador || '—'}</td>
                        <td>
                          {v.cancelado ? (
                            <span className="chip alerta">Anulado</span>
                          ) : v.numero != null ? (
                            <span className="chip exito">Completado</span>
                          ) : (
                            <span className="chip prog">Pendiente</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );

  return (
    <div className="historial-wrap">
      <div className="tarjeta cabecera-historial">
        <div className="filtros-historial">
          <div className="campo-calendario-historial">
            <span className="etiqueta-filtro-historial">Fecha / Período</span>
            <CalendarioRango
              desde={fechaDesde}
              hasta={fechaHasta}
              modo={modoFecha}
              sinTurno={sinSaberTurno}
              onChange={alCambiarCalendario}
              onToggleSinTurno={alToggleSinTurno}
            />
          </div>

          <label>
            <span>Turno</span>
            <select
              value={tipo}
              onChange={(e) => {
                const val = e.target.value;
                if (val) setTurnoAnteriorElegido(val);
                setTipo(val);
              }}
            >
              <option value="">Todos los turnos (sin saber turno)</option>
              <option value="A">Turno A (06:00 a 18:00)</option>
              <option value="B">Turno B (18:00 a 06:00 día siguiente)</option>
            </select>
          </label>

          <button
            type="button"
            className="btn primario"
            onClick={() => cargarHistorial(busquedaAplicada)}
            disabled={cargando}
          >
            {cargando ? 'Buscando…' : (esRangoMultiple || sinSaberTurno ? 'Buscar período' : 'Buscar turno')}
          </button>
        </div>

        <form className="buscador-historial" onSubmit={ejecutarBusqueda} role="search">
          <div className="buscador-historial-caja">
            <input
              type="text"
              className="buscador-historial-input"
              placeholder="Dirección, móvil, chofer o teléfono…"
              value={busquedaInput}
              onChange={(e) => {
                const val = e.target.value;
                setBusquedaInput(val);
                if (!val.trim()) setBusquedaAplicada('');
              }}
              aria-label="Buscar dentro del período indicado"
            />
            {busquedaInput && (
              <button
                type="button"
                className="buscador-historial-limpiar"
                onClick={limpiarBusqueda}
                title="Limpiar búsqueda"
                aria-label="Limpiar búsqueda"
              >
                ✕
              </button>
            )}
            <button type="submit" className="btn primario btn-buscar-historial">
              Buscar
            </button>
          </div>
        </form>

        {datos?.viajes?.length > 0 && (
          <div className="acciones-historial">
            <span className="resumen-viajes">
              {hayBusqueda ? (
                <>
                  <b>{viajesOrdenados.length}</b> de <b>{datos.viajes.length}</b> viajes
                </>
              ) : (
                <>
                  <b>{viajesValidos.length}</b> viajes completados
                </>
              )}
            </span>
            {puedeExportar && (
              <button type="button" className="btn" onClick={exportarCSV} disabled={!viajesOrdenados.length}>
                📥 Exportar CSV
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="alerta error">{error}</div>}

      {hayBusqueda ? (
        <>
          {bloqueViajes}
          {bloqueMoviles}
        </>
      ) : (
        <>
          {bloqueMoviles}
          {bloqueViajes}
        </>
      )}

      {viajeFichaId != null && (
        <FichaViajeModal
          viajeId={viajeFichaId}
          editable={false}
          onClose={() => setViajeFichaId(null)}
        />
      )}
    </div>
  );
}
