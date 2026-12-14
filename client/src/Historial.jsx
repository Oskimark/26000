import { useState, useEffect, useCallback } from 'react';
import { api, leerSesion } from './api.js';
import ListaViajes from './ListaViajes.jsx';
import { fechaISO } from '../../shared/turnos.js';
import { tienePermiso } from '../../shared/permisos.js';
import { formatearNumeroViaje, limpiarMovilDeNombreChofer } from './formato.js';

export default function Historial({ turnos }) {
  const [fecha, setFecha] = useState(() => turnos?.anterior?.fecha || fechaISO(new Date()));
  const [tipo, setTipo] = useState(() => turnos?.anterior?.tipo || 'A');
  const [datos, setDatos] = useState(null);
  const [historialMoviles, setHistorialMoviles] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const cargarTurno = useCallback(async () => {
    if (!fecha || !tipo) return;
    setCargando(true);
    setError('');
    try {
      const [res, histMov] = await Promise.all([
        api(`/turnos/${fecha}/${tipo}/viajes`),
        api(`/moviles/historial?fecha=${encodeURIComponent(fecha)}&tipoTurno=${encodeURIComponent(tipo)}&limite=200`).catch(() => []),
      ]);
      setDatos(res);
      setHistorialMoviles(histMov || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [fecha, tipo]);

  useEffect(() => {
    cargarTurno();
  }, [cargarTurno]);

  function escaparCeldaCSV(valor) {
    const texto = String(valor ?? '').replace(/"/g, '""');
    // Prevenir inyección de fórmulas en planillas de cálculo (=, +, -, @, tab, CR)
    const seguro = /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
    return `"${seguro}"`;
  }

  function exportarCSV() {
    if (!datos?.viajes?.length) return;
    const encabezados = ['N°', 'Hora inicio', 'Hora programada', 'Hora asignado', 'Móvil', 'Chofer', 'Estado', 'Teléfono', 'Cliente', 'Dirección', 'Operador', 'Condición'];
    const filas = datos.viajes.map((v) => [
      v.numero != null ? (v.numero_formateado || formatearNumeroViaje(v.numero, v.tipo_turno)) : '',
      v.hora_toma ? new Date(v.hora_toma).toLocaleTimeString('es-AR') : '',
      v.hora_programada ? new Date(v.hora_programada).toLocaleTimeString('es-AR') : '',
      (v.hora_asignacion || v.hora_fin) ? new Date(v.hora_asignacion || v.hora_fin).toLocaleTimeString('es-AR') : '',
      escaparCeldaCSV(v.movil || 'Sin asignar'),
      escaparCeldaCSV(v.chofer || 'Sin asignar'),
      v.hora_avisado ? new Date(v.hora_avisado).toLocaleTimeString('es-AR') : '',
      escaparCeldaCSV(v.telefono || ''),
      escaparCeldaCSV(v.nombre_cliente || ''),
      escaparCeldaCSV(v.direccion || ''),
      escaparCeldaCSV(v.operador || ''),
      v.cancelado ? 'Anulado' : v.numero != null ? 'Completado' : 'Pendiente',
    ]);
    const contenido = [encabezados.join(','), ...filas.map((f) => f.join(','))].join('\n');
    const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `viajes_${fecha}_turno_${tipo}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const viajesValidos = datos?.viajes?.filter((v) => v.numero != null && !v.cancelado) || [];
  const puedeExportar = tienePermiso(leerSesion()?.operador, 'historial_exportar');

  return (
    <div className="historial-wrap">
      <div className="tarjeta cabecera-historial">
        <div className="filtros-historial">
          <label>
            <span>Fecha del turno</span>
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <label>
            <span>Turno</span>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="A">Turno A (06:00 a 18:00)</option>
              <option value="B">Turno B (18:00 a 06:00 día siguiente)</option>
            </select>
          </label>
          <button className="btn primario" onClick={cargarTurno} disabled={cargando}>
            {cargando ? 'Buscando…' : 'Buscar turno'}
          </button>
        </div>

        {datos?.viajes?.length > 0 && (
          <div className="acciones-historial">
            <span className="resumen-viajes">
              <b>{viajesValidos.length}</b> viajes completados
            </span>
            {puedeExportar && (
              <button className="btn" onClick={exportarCSV}>
                📥 Exportar CSV
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="alerta error">{error}</div>}

      {!cargando && historialMoviles.length > 0 && (
        <div className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>🚕 Móviles y choferes en este turno ({historialMoviles.length})</h3>
          <table className="tabla-viajes">
            <thead>
              <tr>
                <th>Móvil</th>
                <th>Chofer</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th>Registrado por</th>
              </tr>
            </thead>
            <tbody>
              {historialMoviles.map((h) => (
                <tr key={h.id}>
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

      <div className="tarjeta listado-tarjeta">
        {cargando ? (
          <p className="cargando">Cargando registros históricos…</p>
        ) : datos ? (
          <ListaViajes viajes={datos.viajes} editable={false} />
        ) : null}
      </div>
    </div>
  );
}
