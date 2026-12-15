import { useEffect, useState, useCallback } from 'react';
import { api, leerSesion } from './api.js';
import { tienePermiso } from '../../shared/permisos.js';
import { ordenarMoviles } from '../../shared/movilesOrden.js';
import { limpiarMovilDeNombreChofer } from './formato.js';

function formatearHoraCorta(iso) {
  if (!iso) return 'Vigente';
  const d = new Date(iso);
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function ChoferesTurno({ turnos, socket }) {
  const [turnoSeleccionado, setTurnoSeleccionado] = useState('actual');
  const [moviles, setMoviles] = useState([]);
  const [choferes, setChoferes] = useState([]);
  const [historialTurno, setHistorialTurno] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [guardandoId, setGuardandoId] = useState(null);
  const [copiando, setCopiando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [esError, setEsError] = useState(false);

  const turno = turnoSeleccionado === 'actual' ? turnos.actual : turnos.siguiente;
  const turnoFecha = turno?.fecha || null;
  const turnoTipo = turno?.tipo || null;
  const op = leerSesion()?.operador;
  const puedeAsignar = tienePermiso(op, 'choferes_asignar') || tienePermiso(op, 'admin_moviles');

  const mostrarMsg = useCallback((texto, error = false) => {
    setMensaje(texto);
    setEsError(error);
    if (!error) {
      setTimeout(() => setMensaje(''), 3500);
    }
  }, []);

  const cargarDatos = useCallback(async () => {
    if (!turnoFecha || !turnoTipo) return;
    setCargando(true);
    try {
      const [listaMoviles, listaChoferes, hist] = await Promise.all([
        api(`/moviles?fecha=${encodeURIComponent(turnoFecha)}&tipo=${encodeURIComponent(turnoTipo)}`),
        api('/choferes'),
        api(`/moviles/historial?fecha=${encodeURIComponent(turnoFecha)}&tipoTurno=${encodeURIComponent(turnoTipo)}&limite=100`).catch(() => []),
      ]);
      setMoviles(ordenarMoviles((listaMoviles || []).filter((m) => m.activo)));
      setChoferes((listaChoferes || []).filter((c) => c.activo));
      setHistorialTurno(hist || []);
    } catch (err) {
      mostrarMsg('Error al cargar móviles del turno: ' + err.message, true);
    } finally {
      setCargando(false);
    }
  }, [turnoFecha, turnoTipo, mostrarMsg]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  useEffect(() => {
    if (!socket) return undefined;
    const alCambiar = () => cargarDatos();
    socket.on('moviles', alCambiar);
    socket.on('choferes', alCambiar);
    return () => {
      socket.off('moviles', alCambiar);
      socket.off('choferes', alCambiar);
    };
  }, [socket, cargarDatos]);

  async function cambiarChofer(movil, nuevoChoferId) {
    if (!puedeAsignar || !turno) return;
    const idNum = nuevoChoferId ? Number(nuevoChoferId) : null;
    setGuardandoId(movil.id);
    try {
      const res = await api(`/turnos/${turno.fecha}/${turno.tipo}/moviles/${movil.id}`, {
        method: 'PUT',
        body: { choferId: idNum, activo: Boolean(idNum) },
      });
      if (res?.reasignadoDesde && res?.movil?.chofer) {
        mostrarMsg(`${res.movil.chofer} pasó de ${res.reasignadoDesde} a ${movil.nombre}`);
      } else if (res?.movil?.chofer) {
        mostrarMsg(`${movil.nombre} asignado a ${res.movil.chofer}`);
      } else {
        mostrarMsg(`${movil.nombre} quedó sin asignar`);
      }
      await cargarDatos();
    } catch (err) {
      mostrarMsg('Error al guardar: ' + err.message, true);
    } finally {
      setGuardandoId(null);
    }
  }

  async function toggleEnTurno(movil) {
    if (!puedeAsignar || !turno) return;
    const nuevoActivo = !movil.en_turno;
    setGuardandoId(movil.id);
    try {
      await api(`/turnos/${turno.fecha}/${turno.tipo}/moviles/${movil.id}`, {
        method: 'PUT',
        body: {
          choferId: nuevoActivo ? (movil.chofer_id || null) : null,
          activo: nuevoActivo,
        },
      });
      mostrarMsg(
        nuevoActivo
          ? `${movil.nombre} habilitado para el turno`
          : `${movil.nombre} retirado del turno`,
      );
      await cargarDatos();
    } catch (err) {
      mostrarMsg('Error al actualizar estado: ' + err.message, true);
    } finally {
      setGuardandoId(null);
    }
  }

  async function copiarAnterior() {
    if (!puedeAsignar || !turno) return;
    setCopiando(true);
    try {
      const origen = turnoSeleccionado === 'siguiente' ? turnos.actual : turnos.anterior;
      const res = await api(`/turnos/${turno.fecha}/${turno.tipo}/moviles/copiar`, {
        method: 'POST',
        body: origen ? { fechaOrigen: origen.fecha, tipoOrigen: origen.tipo } : {},
      });
      mostrarMsg(
        res?.copiados > 0
          ? `Se copiaron ${res.copiados} móvil(es) con sus choferes desde el turno anterior.`
          : 'No había móviles asignados en el turno anterior para copiar.',
      );
      await cargarDatos();
    } catch (err) {
      mostrarMsg('Error al copiar del turno anterior: ' + err.message, true);
    } finally {
      setCopiando(false);
    }
  }

  const activosEnTurno = moviles.filter((m) => m.en_turno).length;
  const conChoferCount = moviles.filter((m) => m.en_turno && m.chofer_id).length;

  return (
    <div className="choferes-turno-wrap">
      <div className="selector-turnos-pestanias">
        <button
          className={turnoSeleccionado === 'actual' ? 'btn primario' : 'btn'}
          onClick={() => setTurnoSeleccionado('actual')}
        >
          Turno actual: {turnos.actual?.etiqueta}
        </button>
        <button
          className={turnoSeleccionado === 'siguiente' ? 'btn primario' : 'btn'}
          onClick={() => setTurnoSeleccionado('siguiente')}
        >
          Próximo turno: {turnos.siguiente?.etiqueta}
        </button>
      </div>

      <div className="tarjeta seccion-choferes-asignacion">
        <div className="cabecera-panel">
          <div>
            <h2>🚕 Móviles y choferes para el {turno?.etiqueta}</h2>
            <p className="descripcion">
              Asigná qué chofer conduce cada móvil en este turno. Los móviles activos aparecerán en Recepción para asignar viajes,
              y cada cambio queda registrado en el historial.
            </p>
          </div>
          <div className="acciones-rapidas">
            <span className="chip exito">
              {activosEnTurno} en turno · {conChoferCount} con chofer
            </span>
            <button
              className="btn"
              onClick={copiarAnterior}
              disabled={!puedeAsignar || copiando}
              title="Copia los móviles y choferes del turno previo"
            >
              {copiando ? 'Copiando…' : 'Copiar del turno anterior'}
            </button>
          </div>
        </div>

        {mensaje && (
          <div className={esError ? 'alerta error' : 'alerta exito'}>
            {mensaje}
          </div>
        )}

        {cargando ? (
          <p className="cargando">Cargando lista de móviles…</p>
        ) : moviles.length === 0 ? (
          <p className="vacio">
            No hay móviles cargados en el sistema. Creá los coches en la pestaña <i>Administración → Móviles</i>.
          </p>
        ) : (
          <table className="tabla-viajes">
            <thead>
              <tr>
                <th style={{ width: 90, textAlign: 'center' }}>En turno</th>
                <th style={{ width: 170 }}>Coche / Móvil</th>
                <th>Chofer asignado</th>
                <th style={{ width: 150 }}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {moviles.map((m) => {
                const opciones = choferes.some((c) => c.id === m.chofer_id) || !m.chofer_id
                  ? choferes
                  : [{ id: m.chofer_id, nombre: m.chofer || `Chofer #${m.chofer_id}` }, ...choferes];
                return (
                  <tr key={m.id} className={m.en_turno ? '' : 'fila-movil-inactivo'}>
                    <td style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        className="checkbox-cancel"
                        checked={Boolean(m.en_turno)}
                        disabled={!puedeAsignar || guardandoId === m.id}
                        onChange={() => toggleEnTurno(m)}
                        title={m.en_turno ? 'Quitar móvil del turno' : 'Habilitar móvil en este turno'}
                      />
                    </td>
                    <td>
                      <b>{m.nombre}</b>
                    </td>
                    <td>
                      <select
                        className={`select-chofer-movil ${m.chofer_id ? 'asignado' : 'sin-asignar'}`}
                        value={m.chofer_id ?? ''}
                        disabled={!puedeAsignar || guardandoId === m.id}
                        onChange={(e) => cambiarChofer(m, e.target.value)}
                      >
                        <option value="">Sin asignar</option>
                        {opciones.map((c) => (
                          <option key={c.id} value={c.id}>
                            {limpiarMovilDeNombreChofer(c.nombre)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {m.chofer_id ? (
                        <span className="chip exito">Asignado</span>
                      ) : m.en_turno ? (
                        <span className="chip prog">En turno (sin chofer)</span>
                      ) : (
                        <span className="chip">Sin asignar</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {historialTurno.length > 0 && (
        <div className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>📜 Movimientos de choferes en este turno</h3>
          <table className="tabla-viajes">
            <thead>
              <tr>
                <th>Móvil</th>
                <th>Chofer</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th>Operador</th>
              </tr>
            </thead>
            <tbody>
              {historialTurno.map((h) => (
                <tr key={h.id}>
                  <td><b>{h.movil}</b></td>
                  <td>{h.chofer ? limpiarMovilDeNombreChofer(h.chofer) : <span className="tenue">Sin chofer</span>}</td>
                  <td>{formatearHoraCorta(h.desde)}</td>
                  <td>
                    {h.hasta ? formatearHoraCorta(h.hasta) : <span className="chip exito">Vigente</span>}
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
}
