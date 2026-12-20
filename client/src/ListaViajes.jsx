import { useState, useMemo, useEffect, useRef } from 'react';
import { api, leerSesion, obtenerChoferEnVuelo, esperarChoferEnVuelo } from './api.js';
import { hora, horaConDia, formatearNumeroViaje, limpiarMovilDeNombreChofer } from './formato.js';
import TelefonoWhatsApp from './TelefonoWhatsApp.jsx';
import FichaViajeModal from './FichaViajeModal.jsx';
import { tienePermiso } from '../../shared/permisos.js';
import { ordenarMoviles } from '../../shared/movilesOrden.js';
import {
  minutosHasta,
  ordenarViajesVisuales,
  esProgramadoPendiente,
  calcularPrioridadViaje,
  POSICION_PROGRAMADOS_FUTUROS,
} from '../../shared/viajesOrden.js';

const CLAVE_POSICION_PROGRAMADOS = 'recepcion_posicion_programados';
const LISTA_VACIA = [];

function CeldaAsignado({ viaje }) {
  const horaAsig = viaje.hora_asignacion || viaje.hora_fin;
  const opAsig = viaje.asignado_por_nombre || '';

  if (viaje.cancelado) return <td className="col-fin" />;

  // Mientras el viaje programado espera ser asignado con el botón correspondiente, muestra guión
  if (esProgramadoPendiente(viaje)) {
    return (
      <td className="col-fin">
        <span className="tenue">—</span>
      </td>
    );
  }

  if (horaAsig) {
    return (
      <td className="col-fin" title={opAsig ? `Asignado por ${opAsig}` : 'Hora de asignación'}>
        <b>{hora(horaAsig)}</b>
        {opAsig && <div className="subtexto-op">{opAsig}</div>}
      </td>
    );
  }

  return (
    <td className="col-fin">
      <span className="tenue">—</span>
    </td>
  );
}

export function CeldaAvisado({ viaje, editable, puedeAvisar = true }) {
  const [guardando, setGuardando] = useState(false);
  const [verificando, setVerificando] = useState(false);

  if (viaje.cancelado) {
    return (
      <td className="col-avisado">
        <span className="tenue">Anulado</span>
      </td>
    );
  }

  const enVuelo = obtenerChoferEnVuelo(viaje.id);
  const asignadoActual = viaje.movil_id ?? viaje.chofer_id ?? null;
  const asignadoCambio = enVuelo && enVuelo.movilId !== asignadoActual;
  const fueAvisado = asignadoCambio ? false : Boolean(viaje.hora_avisado);
  const opAvisado = viaje.avisado_por_nombre || '';

  async function marcarAvisado(e) {
    e.stopPropagation();
    if (!editable || guardando || verificando) return;

    if (fueAvisado) {
      setGuardando(true);
      try {
        await api(`/viajes/${viaje.id}/avisado`, {
          method: 'PUT',
          body: { avisado: false },
        });
      } catch (err) {
        console.warn('Error al desmarcar asignación:', err.message);
      } finally {
        setGuardando(false);
      }
      return;
    }

    // No estaba avisado: se pulsó el botón "Asignar"
    setVerificando(true);
    try {
      await esperarChoferEnVuelo(viaje.id, 350);

      const enVueloActual = obtenerChoferEnVuelo(viaje.id);
      const efectivo = enVueloActual ? enVueloActual.movilId : (viaje.movil_id || viaje.chofer_id);

      if (!efectivo) {
        return;
      }

      setGuardando(true);
      await api(`/viajes/${viaje.id}/avisado`, {
        method: 'PUT',
        body: { avisado: true },
      });
    } catch (err) {
      console.warn('No se pudo marcar como asignado:', err.message);
    } finally {
      setVerificando(false);
      setGuardando(false);
    }
  }

  if (!editable || !puedeAvisar) {
    return (
      <td className="col-avisado">
        {fueAvisado ? (
          <div className="celda-avisado-wrap">
            <span className="btn-estado-avisado">Asignado</span>
            <b className="hora-avisado-texto">{hora(viaje.hora_avisado)}</b>
          </div>
        ) : (
          <span className="tenue">—</span>
        )}
      </td>
    );
  }

  const claseBoton = fueAvisado
    ? 'btn-avisado'
    : verificando
      ? 'btn-avisar verificando'
      : 'btn-avisar';

  return (
    <td className="col-avisado" onClick={(e) => e.stopPropagation()}>
      <div className="celda-avisado-wrap">
        <button
          type="button"
          className={claseBoton}
          disabled={guardando}
          onClick={marcarAvisado}
          title={
            fueAvisado
              ? `Asignado a las ${hora(viaje.hora_avisado)}${opAvisado ? ` por ${opAvisado}` : ''} (click para desmarcar)`
              : (viaje.movil_id || viaje.chofer_id)
                ? 'Click para marcar como asignado al móvil'
                : 'Primero elegí un móvil para poder marcar como asignado'
          }
        >
          {fueAvisado ? 'Asignado' : verificando ? 'Asignando...' : 'Asignar'}
        </button>

        {fueAvisado && (
          <b
            className="hora-avisado-texto"
            title={opAvisado ? `Asignado por ${opAvisado}` : 'Hora en que fue asignado'}
          >
            {hora(viaje.hora_avisado)}
          </b>
        )}
      </div>
    </td>
  );
}

export function CeldaMovil({ viaje, moviles = [], editable, puedeAsignar = true, onAtender }) {
  const [guardando, setGuardando] = useState(false);
  const [movilLocalId, setMovilLocalId] = useState(viaje.movil_id);

  useEffect(() => {
    setMovilLocalId(viaje.movil_id);
  }, [viaje.movil_id]);

  async function cambiarMovil(nuevoId) {
    const idNum = nuevoId ? Number(nuevoId) : null;
    setMovilLocalId(idNum);
    setGuardando(true);
    try {
      await api(`/viajes/${viaje.id}/movil`, {
        method: 'PUT',
        body: { movilId: idNum },
      });
    } catch (err) {
      console.warn('Error al cambiar móvil:', err.message);
      setMovilLocalId(viaje.movil_id);
    } finally {
      setGuardando(false);
    }
  }

  if (!editable || !puedeAsignar || viaje.cancelado) {
    const choferLimpio = limpiarMovilDeNombreChofer(viaje.chofer);
    return (
      <td>
        {viaje.movil ? (
          <div>
            <b>{viaje.movil}</b>
            {choferLimpio && <div className="subtexto-op">{choferLimpio}</div>}
          </div>
        ) : viaje.chofer ? (
          <div>
            <b>{viaje.chofer}</b>
            <div className="subtexto-op">Sin móvil</div>
          </div>
        ) : (
          <span className="tenue">Sin asignar</span>
        )}
      </td>
    );
  }

  // Asegurar que si el viaje tiene un móvil que no está en el listado del turno actual, igual figure en el select
  // manteniendo siempre el orden de menor a mayor
  const opcionesBase = [...moviles];
  const idActual = movilLocalId ?? viaje.movil_id;
  if (idActual && !opcionesBase.some((m) => m.id === idActual)) {
    opcionesBase.push({
      id: idActual,
      nombre: viaje.movil || `Móvil #${idActual}`,
      chofer: viaje.chofer || null,
    });
  }
  const opciones = ordenarMoviles(opcionesBase);

  const tieneAsignacion = Boolean(idActual || viaje.chofer_id);
  const choferTooltip = limpiarMovilDeNombreChofer(viaje.chofer);

  return (
    <td className="col-chofer-celda" onClick={(e) => e.stopPropagation()}>
      <div className="chofer-celda-acciones">
        <select
          className={idActual ? 'select-chofer-tabla asignado' : 'select-chofer-tabla sin-asignar'}
          value={idActual ?? ''}
          disabled={guardando}
          onChange={(e) => cambiarMovil(e.target.value)}
          title={
            choferTooltip
              ? `Chofer: ${choferTooltip} · Cambiar móvil reinicia el estado de Asignar`
              : 'Asignar o cambiar móvil en cualquier momento (reinicia el estado de Asignar)'
          }
        >
          <option value="">Sin asignar</option>
          {opciones.map((m) => {
            // El móvil ya guardado en el viaje conserva SU chofer histórico; el chofer actual del coche
            // (que pudo cambiar por un relevo) solo se muestra en las demás opciones disponibles.
            const nombreChofer = m.id === viaje.movil_id ? viaje.chofer : m.chofer;
            const choferOpc = limpiarMovilDeNombreChofer(nombreChofer);
            return (
              <option key={m.id} value={m.id}>
                {m.nombre}{choferOpc ? ` · ${choferOpc}` : ''}
              </option>
            );
          })}
        </select>
        {!tieneAsignacion && onAtender && (
          <button
            type="button"
            className="btn chico alerta"
            onClick={(e) => {
              e.stopPropagation();
              onAtender(viaje);
            }}
            title="Abrir en panel de despacho (F2)"
          >
            <kbd>F2</kbd>
          </button>
        )}
      </div>
    </td>
  );
}

export const CeldaChofer = CeldaMovil;

/**
 * Listado del turno: orden invertido (el más nuevo primero en la parte superior,
 * el más viejo al final de la lista). Luego los programados pendientes por hora.
 * Al clickear una fila se abre el modal "Ficha de viaje".
 */
export default function ListaViajes({
  viajes,
  moviles = LISTA_VACIA,
  choferes = LISTA_VACIA,
  minutosAviso = 5,
  mostrarNombre = true,
  editable = true,
  ocultarAnulados = false,
  esReferencia = false,
  esFiltro = false,
  nuevoViajeId = null,
  animandoFase = null,
  onAtender,
  onActualizado,
}) {
  const [viajeFichaId, setViajeFichaId] = useState(null);
  const [ahoraMs, setAhoraMs] = useState(() => Date.now());
  const [posicionProgramados, setPosicionProgramados] = useState(() => {
    try {
      const guardado = Number(localStorage.getItem(CLAVE_POSICION_PROGRAMADOS));
      if (Number.isInteger(guardado) && guardado >= 1) return guardado;
    } catch {
      // ignorar
    }
    return POSICION_PROGRAMADOS_FUTUROS;
  });
  const [arrastrandoProgramados, setArrastrandoProgramados] = useState(false);
  const tbodyRef = useRef(null);

  const tieneProgramadoPendiente = useMemo(
    () => Array.isArray(viajes) && viajes.some((v) => esProgramadoPendiente(v)),
    [viajes],
  );

  useEffect(() => {
    if (!tieneProgramadoPendiente) return undefined;
    // Ticker para actualizar minutos y reordenar automáticamente cuando un programado entra en período de aviso
    const t = setInterval(() => setAhoraMs(Date.now()), 5000);
    return () => clearInterval(t);
  }, [tieneProgramadoPendiente]);

  const viajesVisibles = useMemo(() => {
    let lista = viajes;
    if (ocultarAnulados) {
      lista = lista.filter((v) => !v.cancelado);
    }
    return ordenarViajesVisuales(lista, minutosAviso, ahoraMs, posicionProgramados);
  }, [viajes, ocultarAnulados, minutosAviso, ahoraMs, posicionProgramados]);

  const primerProgramadoEnEsperaId = useMemo(() => {
    const primero = viajesVisibles.find(
      (v) => calcularPrioridadViaje(v, minutosAviso, ahoraMs) === 3
    );
    return primero ? primero.id : null;
  }, [viajesVisibles, minutosAviso, ahoraMs]);

  function iniciarArrastreProgramados(e) {
    e.stopPropagation();
    e.preventDefault();

    const indiceActual = viajesVisibles.findIndex(
      (v) => calcularPrioridadViaje(v, minutosAviso, ahoraMs) === 3
    );
    const filaInicial = indiceActual >= 0 ? indiceActual + 1 : posicionProgramados;
    const startY = e.clientY;
    const primeraFila = tbodyRef.current?.querySelector('tr');
    const altoFila = Math.max(36, primeraFila ? primeraFila.getBoundingClientRect().height : 50);
    const maxPosicion = Math.max(POSICION_PROGRAMADOS_FUTUROS, viajesVisibles.length + 1);

    setArrastrandoProgramados(true);

    function onPointerMove(ev) {
      const deltaFilas = Math.round((ev.clientY - startY) / altoFila);
      const nuevaPos = Math.max(1, Math.min(maxPosicion, filaInicial + deltaFilas));
      setPosicionProgramados((prev) => {
        if (prev !== nuevaPos) {
          try {
            localStorage.setItem(CLAVE_POSICION_PROGRAMADOS, String(nuevaPos));
          } catch {
            // ignorar
          }
        }
        return nuevaPos;
      });
    }

    function onPointerUp() {
      setArrastrandoProgramados(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    }

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  async function cambiarCancelado(e, v) {
    e.stopPropagation();
    const nuevoCancelado = !v.cancelado;
    try {
      await api(`/viajes/${v.id}/cancelado`, {
        method: 'PUT',
        body: { cancelado: nuevoCancelado },
      });
      onActualizado?.();
    } catch (err) {
      window.alert(err.message || 'Error al actualizar estado del viaje');
    }
  }

  const sesionOp = leerSesion()?.operador;
  const puedeCancelar = editable && tienePermiso(sesionOp, 'recepcion_cancelar');
  const puedeAsignarChofer = editable && tienePermiso(sesionOp, 'recepcion_chofer');
  const puedeAvisar = editable && tienePermiso(sesionOp, 'recepcion_avisar');
  const puedeAbrirFicha = tienePermiso(sesionOp, 'recepcion_ficha');

  if (!viajesVisibles.length) {
    return (
      <p className="vacio">
        {esFiltro
          ? 'No se encontraron viajes que coincidan con los términos del filtro.'
          : esReferencia
            ? 'No hay viajes registrados en el turno anterior.'
            : 'Todavía no hay viajes en este turno.'}
      </p>
    );
  }

  return (
    <>
      <table className={`tabla-viajes tabla-filas-clickeables ${esReferencia ? "tabla-referencia-anterior" : ""} ${arrastrandoProgramados ? "tabla-arrastrando-programados" : ""}`.trim()}>
        <thead>
          <tr>
            <th className="col-num">N°</th>
            <th className="col-dir">Dirección</th>
            <th className="col-hora">Hora Inicio</th>
            <th className="col-fin">Asignado</th>
            <th>Móvil / Chofer</th>
            <th className="col-avisado">Estado</th>
            <th>{mostrarNombre ? 'Teléfono / Cliente' : 'Teléfono'}</th>
            <th className="col-prog">Programado</th>
            <th className="col-cancel">Cancel</th>
          </tr>
        </thead>
        <tbody ref={tbodyRef}>
          {viajesVisibles.map((v) => {
            const esProgPendiente = esProgramadoPendiente(v);
            const pendiente = v.numero == null;
            const mins = v.programado ? minutosHasta(v.hora_programada, ahoraMs) : null;
            const enAvisoPrevio =
              esProgPendiente && (mins == null || mins <= minutosAviso);
            const tieneUnidad = Boolean(v.movil_id || v.chofer_id);
            const sinChofer = (!tieneUnidad || esProgPendiente) && !v.cancelado;
            const asignado = Boolean(tieneUnidad && !esProgPendiente && !v.cancelado);
            const esPrimerProgramadoEnEspera = editable && v.id === primerProgramadoEnEsperaId;
            const esRecienCreado = v.id === nuevoViajeId;
            const clases = [
              puedeAbrirFicha && 'fila-clickeable',
              pendiente && 'fila-pendiente',
              sinChofer && 'fila-sin-chofer',
              enAvisoPrevio && 'fila-aviso-programado',
              esPrimerProgramadoEnEspera && 'fila-inicio-programados',
              v.cancelado && 'fila-anulada',
              asignado && !v.hora_avisado && 'fila-en-curso',
              esRecienCreado && 'fila-recien-creada',
            ].filter(Boolean).join(' ');

            return (
              <tr
                key={v.id}
                className={clases}
                onClick={() => { if (puedeAbrirFicha) setViajeFichaId(v.id); }}
                title={puedeAbrirFicha ? 'Click para abrir la Ficha de Viaje y ver su historial' : undefined}
              >
                <td className="col-num">
                  {esPrimerProgramadoEnEspera && (
                    <span
                      className={`handle-drag-programados ${arrastrandoProgramados ? 'arrastrando' : ''}`.trim()}
                      onPointerDown={iniciarArrastreProgramados}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setPosicionProgramados(POSICION_PROGRAMADOS_FUTUROS);
                        try {
                          localStorage.setItem(CLAVE_POSICION_PROGRAMADOS, String(POSICION_PROGRAMADOS_FUTUROS));
                        } catch {
                          // ignorar
                        }
                      }}
                      title={`Arrastrar arriba o abajo para modificar la fila donde esperan los viajes programados (actual: fila ${posicionProgramados} · doble click para restaurar fila 10)`}
                      role="slider"
                      aria-label="Cambiar posición de espera de viajes programados"
                      aria-valuenow={posicionProgramados}
                    >
                      <span className="punto-drag" />
                      <span className="punto-drag" />
                      <span className="punto-drag" />
                      <span className="punto-drag" />
                    </span>
                  )}
                  {pendiente ? '—' : (v.numero_formateado || formatearNumeroViaje(v.numero, v.tipo_turno))}
                  {esRecienCreado && animandoFase === 'fila' && (
                    <div className="taxi-pista-fila" aria-hidden="true">
                      <img src="/taxi.svg" className="taxi-fase-fila" alt="" />
                    </div>
                  )}
                </td>
                <td className="col-dir">
                  <span className="texto-direccion">{v.direccion}</span>
                  {Boolean(v.repetir_activo) && (
                    <span className="badge-repetir-mini" title="Repetición programática activa">
                      🔁
                    </span>
                  )}
                </td>
                <td className="col-hora" title={`Creado ${horaConDia(v.hora_toma)} por ${v.operador || '—'}`}>
                  <b>{hora(v.hora_toma)}</b>
                  <div className="subtexto-op">{v.operador}</div>
                </td>
                <CeldaAsignado viaje={v} />
                <CeldaMovil viaje={v} moviles={moviles} editable={editable} puedeAsignar={puedeAsignarChofer} onAtender={onAtender} />
                <CeldaAvisado viaje={v} editable={editable} puedeAvisar={puedeAvisar} />
                <td>
                  <TelefonoWhatsApp telefono={v.telefono} nombre={mostrarNombre ? v.nombre_cliente : ''} />
                </td>
                <td className={`col-prog ${esProgPendiente ? 'col-prog-activo' : ''}`}>
                  {v.programado ? (
                    esProgPendiente ? (
                      <span
                        className={enAvisoPrevio ? 'badge-prog aviso-previo' : 'badge-prog'}
                        title={`Creado por ${v.operador || '—'} a las ${horaConDia(v.hora_toma)}`}
                      >
                        {enAvisoPrevio && '⚠️ '}
                        {horaConDia(v.hora_programada)}
                        {mins != null && (
                          <small className="badge-prog-tiempo">
                            {' · '}
                            {mins <= 0
                              ? 'ya'
                              : mins < 60
                                ? `en ${mins}m`
                                : `en ${Math.floor(mins / 60)}h ${mins % 60}m`}
                          </small>
                        )}
                      </span>
                    ) : (
                      <span
                        className="badge-prog-asignado"
                        title={v.cancelado ? 'Viaje programado anulado' : `Viaje programado asignado a ${v.movil || v.chofer || 'móvil'}`}
                      >
                        {horaConDia(v.hora_programada)}
                      </span>
                    )
                  ) : (
                    <span className="tenue">—</span>
                  )}
                </td>
                <td className="col-cancel" onClick={(e) => e.stopPropagation()}>
                  <label
                    className="label-cancel"
                    title={v.cancelado ? 'Viaje anulado (click para restaurar)' : 'Marcar viaje como anulado'}
                  >
                    <input
                      type="checkbox"
                      className="checkbox-cancel"
                      checked={Boolean(v.cancelado)}
                      disabled={!editable || !puedeCancelar}
                      onChange={(e) => cambiarCancelado(e, v)}
                    />
                  </label>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {viajeFichaId != null && (
        <FichaViajeModal
          viajeId={viajeFichaId}
          moviles={moviles}
          choferes={choferes}
          editable={editable}
          onClose={() => setViajeFichaId(null)}
          onGuardado={() => onActualizado?.()}
        />
      )}
    </>
  );
}

