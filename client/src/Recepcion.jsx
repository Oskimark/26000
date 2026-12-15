import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, leerSesion } from './api.js';
import { tienePermiso } from '../../shared/permisos.js';
import { filtrarViajes } from '../../shared/viajesOrden.js';
import { ordenarMoviles } from '../../shared/movilesOrden.js';
import FormViaje from './FormViaje.jsx';
import Despacho from './Despacho.jsx';
import ListaViajes from './ListaViajes.jsx';
import TelefonoWhatsApp from './TelefonoWhatsApp.jsx';
import FichaViajeModal from './FichaViajeModal.jsx';
import { hora, horaConDia } from './formato.js';

function minutosHasta(iso) {
  if (!iso) return null;
  return Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
}

export default function Recepcion({ turnos, socket, activa }) {
  const [moviles, setMoviles] = useState([]);
  const [viajes, setViajes] = useState([]);
  const [filtro, setFiltro] = useState(null);
  const [minutosAviso, setMinutosAviso] = useState(5);
  const [mostrarNombre, setMostrarNombre] = useState(true);
  const [animacionTaxi, setAnimacionTaxi] = useState(true);
  const [animandoFase, setAnimandoFase] = useState(null);
  const [nuevoViajeId, setNuevoViajeId] = useState(null);
  const [pospuestos, setPospuestos] = useState(new Set());
  const [atendiendoManual, setAtendiendoManual] = useState(null);
  const [formVacio, setFormVacio] = useState(true);
  const [mostrarAnulados, setMostrarAnulados] = useState(true);

  const formRef = useRef(null);
  const despachoRef = useRef(null);

  const sesionOperador = leerSesion()?.operador;
  const puedeTomar = tienePermiso(sesionOperador, 'recepcion_toma');
  const puedeAsignarChofer = tienePermiso(sesionOperador, 'recepcion_chofer');
  const puedeAvisar = tienePermiso(sesionOperador, 'recepcion_avisar');
  const puedeAbrirFicha = tienePermiso(sesionOperador, 'recepcion_ficha');
  const puedeCancelar = tienePermiso(sesionOperador, 'recepcion_cancelar');

  const tActualFecha = turnos?.actual?.fecha || null;
  const tActualTipo = turnos?.actual?.tipo || null;

  const activaRef = useRef(activa);
  activaRef.current = activa;
  const pendienteViajesRef = useRef(false);
  const pendienteMovilesRef = useRef(false);
  const timerViajesRef = useRef(null);
  const timerMovilesRef = useRef(null);
  const ultimoFetchViajesRef = useRef(0);

  const cargarMoviles = useCallback(async () => {
    if (!tActualFecha || !tActualTipo) return;
    try {
      const listaMoviles = await api(`/turnos/${tActualFecha}/${tActualTipo}/moviles`);
      setMoviles(ordenarMoviles(listaMoviles || []));
      pendienteMovilesRef.current = false;
    } catch (err) {
      console.error('Error al cargar móviles del turno:', err);
    }
  }, [tActualFecha, tActualTipo]);

  const cargarViajes = useCallback(async () => {
    if (!tActualFecha || !tActualTipo) return;
    try {
      ultimoFetchViajesRef.current = Date.now();
      const datosViajes = await api(`/turnos/${tActualFecha}/${tActualTipo}/viajes`);
      setViajes(datosViajes.viajes || []);
      if (datosViajes.configuracion?.minutosAvisoProgramado != null) {
        setMinutosAviso(datosViajes.configuracion.minutosAvisoProgramado);
      }
      if (datosViajes.configuracion?.mostrarNombreRecepcion != null) {
        setMostrarNombre(datosViajes.configuracion.mostrarNombreRecepcion);
      }
      if (datosViajes.configuracion?.animacionTaxiNuevoViaje != null) {
        setAnimacionTaxi(datosViajes.configuracion.animacionTaxiNuevoViaje);
      }
      pendienteViajesRef.current = false;
    } catch (err) {
      console.error('Error al cargar viajes del turno:', err);
    }
  }, [tActualFecha, tActualTipo]);

  const cargarDatos = useCallback(async () => {
    if (!tActualFecha || !tActualTipo) return;
    await Promise.all([cargarMoviles(), cargarViajes()]);
  }, [tActualFecha, tActualTipo, cargarMoviles, cargarViajes]);

  useEffect(() => {
    setPospuestos(new Set());
    cargarDatos();
  }, [cargarDatos]);

  // Al volver a la pestaña Recepción, refrescar una única vez si hubo cambios en segundo plano
  useEffect(() => {
    if (!activa) return;
    if (pendienteViajesRef.current) cargarViajes();
    if (pendienteMovilesRef.current) cargarMoviles();
  }, [activa, cargarViajes, cargarMoviles]);

  useEffect(() => {
    if (!socket) return undefined;

    const programarViajes = () => {
      if (!activaRef.current) {
        pendienteViajesRef.current = true;
        return;
      }
      if (Date.now() - ultimoFetchViajesRef.current < 250) return;
      if (timerViajesRef.current) clearTimeout(timerViajesRef.current);
      timerViajesRef.current = setTimeout(() => {
        timerViajesRef.current = null;
        cargarViajes();
      }, 180);
    };

    const programarMoviles = () => {
      if (!activaRef.current) {
        pendienteMovilesRef.current = true;
        return;
      }
      if (timerMovilesRef.current) clearTimeout(timerMovilesRef.current);
      timerMovilesRef.current = setTimeout(() => {
        timerMovilesRef.current = null;
        cargarMoviles();
      }, 180);
    };

    const alRecibirConfig = (cfg) => {
      if (cfg?.minutosAvisoProgramado != null) setMinutosAviso(cfg.minutosAvisoProgramado);
      if (cfg?.mostrarNombreRecepcion != null) setMostrarNombre(cfg.mostrarNombreRecepcion);
      if (cfg?.animacionTaxiNuevoViaje != null) setAnimacionTaxi(cfg.animacionTaxiNuevoViaje);
    };

    socket.on('viajes', programarViajes);
    socket.on('moviles', programarMoviles);
    socket.on('choferes', programarMoviles);
    socket.on('configuracion', alRecibirConfig);
    return () => {
      if (timerViajesRef.current) clearTimeout(timerViajesRef.current);
      if (timerMovilesRef.current) clearTimeout(timerMovilesRef.current);
      socket.off('viajes', programarViajes);
      socket.off('moviles', programarMoviles);
      socket.off('choferes', programarMoviles);
      socket.off('configuracion', alRecibirConfig);
    };
  }, [socket, cargarViajes, cargarMoviles]);

  // Todos los viajes sin móvil (ni chofer legacy) y no cancelados
  const todosSinAsignar = useMemo(() => {
    return viajes.filter((v) => !v.movil_id && !v.chofer_id && !v.cancelado);
  }, [viajes]);

  // Programados que entraron en la ventana de aviso previo (o cuya hora ya llegó) y aún no tienen móvil
  const programadosEnAvisoSinAsignar = useMemo(() => {
    return viajes.filter((v) => {
      if (!v.programado || v.cancelado || v.movil_id || v.chofer_id) return false;
      const mins = minutosHasta(v.hora_programada);
      return v.numero != null || (mins != null && mins <= minutosAviso);
    });
  }, [viajes, minutosAviso]);

  // Programados que entraron en ventana de aviso previo pero aún no fueron avisados
  const programadosEnAvisoSinAvisar = useMemo(() => {
    return viajes.filter((v) => {
      if (!v.programado || v.cancelado || v.hora_avisado) return false;
      const mins = minutosHasta(v.hora_programada);
      return v.numero != null || (mins != null && mins <= minutosAviso);
    });
  }, [viajes, minutosAviso]);

  // El viaje a despachar: solo cuando el operador lo atiende manualmente (ej: F2 o atajo)
  // No colocar viajes automáticamente en el panel superior al llegar la hora o aviso previo
  const viajeADespachar = useMemo(() => {
    if (atendiendoManual) {
      const sigue = todosSinAsignar.find((v) => v.id === atendiendoManual.id);
      if (sigue) return sigue;
    }
    return null;
  }, [atendiendoManual, todosSinAsignar]);

  function handlePosponer(v) {
    setPospuestos((prev) => new Set([...prev, v.id]));
    setAtendiendoManual(null);
    setTimeout(() => formRef.current?.focus(), 50);
  }

  function handleAsignado(v) {
    setPospuestos((prev) => {
      const next = new Set(prev);
      next.delete(v.id);
      return next;
    });
    setAtendiendoManual(null);
    setTimeout(() => formRef.current?.focus(), 50);
  }

  function handleAtenderManual(v) {
    setAtendiendoManual(v);
    setPospuestos((prev) => {
      const next = new Set(prev);
      next.delete(v.id);
      return next;
    });
  }

  // Atajos de teclado globales en Recepción:
  // F2: atender el primer viaje en aviso o sin móvil
  // F1: volver el foco al formulario
  useEffect(() => {
    if (!activa) return undefined;
    function onKeyDown(e) {
      if (e.key === 'F2') {
        e.preventDefault();
        const objetivo = programadosEnAvisoSinAsignar[0] || todosSinAsignar[0];
        if (objetivo) handleAtenderManual(objetivo);
      } else if (e.key === 'F1') {
        e.preventDefault();
        setAtendiendoManual(null);
        formRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activa, programadosEnAvisoSinAsignar, todosSinAsignar]);

  const totalViajes = viajes.filter((v) => v.numero != null && !v.cancelado).length;
  const sinAvisarCount = viajes.filter((v) => !v.cancelado && (v.movil_id || v.chofer_id) && !v.hora_avisado).length;
  const anuladosCount = viajes.filter((v) => v.cancelado).length;

  const viajesFiltrados = useMemo(() => {
    if (!filtro) return viajes;
    return filtrarViajes(viajes, filtro);
  }, [viajes, filtro]);

  async function cambiarCanceladoFuturo(e, f) {
    e.stopPropagation();
    try {
      await api(`/viajes/${f.id}/cancelado`, {
        method: 'PUT',
        body: { cancelado: !f.cancelado },
      });
      cargarDatos();
    } catch (err) {
      console.warn('Error al cambiar estado del viaje programado:', err.message);
    }
  }

  const handleNuevoViajeGuardado = useCallback(async (viaje) => {
    if (!animacionTaxi) {
      cargarViajes();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setAnimandoFase('arriba');
    await cargarViajes();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    setTimeout(() => {
      setNuevoViajeId(viaje?.id ?? null);
      setAnimandoFase('fila');

      setTimeout(() => {
        setAnimandoFase(null);
        setNuevoViajeId(null);
      }, 950);
    }, 750);
  }, [animacionTaxi, cargarViajes]);

  return (
    <div className="recepcion-contenedor">
      {/* Panel dinámico flotante: Despacho O Formulario de nuevo viaje */}
      <div className="bloque-ingreso-flotante">
        <section className="tarjeta seccion-panel-ingreso">
          {viajeADespachar ? (
            <Despacho
              ref={despachoRef}
              viaje={viajeADespachar}
              moviles={moviles}
              mostrarNombre={mostrarNombre}
              pendientes={todosSinAsignar.length}
              onPosponer={handlePosponer}
              onAsignado={handleAsignado}
            />
          ) : puedeTomar ? (
            <FormViaje
              ref={formRef}
              moviles={moviles}
              minutosAviso={minutosAviso}
              mostrarNombre={mostrarNombre}
              modoFiltro={Boolean(filtro)}
              animandoFase={animandoFase}
              onFiltrar={(criterios) => setFiltro(criterios)}
              onLimpiarFiltro={() => setFiltro(null)}
              onGuardado={handleNuevoViajeGuardado}
              onVacioCambio={setFormVacio}
            />
          ) : (
            <div style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>
              🔒 No tenés permisos para ingresar nuevos viajes (Tomar viajes).
            </div>
          )}
        </section>
      </div>

      {/* Listado de viajes del turno */}
      <section className="seccion-listado">
        <div className="listado-cabecera">
          <div className="titulos-listado">
            <h2>Viajes del turno actual</h2>
            <span className="resumen-viajes">
              {filtro ? (
                <>
                  <span className="badge-filtro-activo-resumen">
                    🔍 Filtrados: <b>{viajesFiltrados.length}</b> de {viajes.length}
                  </span>
                  {' · '}
                  <button
                    type="button"
                    className="btn-link chico"
                    style={{ color: '#f59e0b', textDecoration: 'underline', padding: '0 4px', fontSize: '0.82rem' }}
                    onClick={() => {
                      setFiltro(null);
                      formRef.current?.limpiar?.();
                    }}
                    title="Eliminar filtro y volver a la vista común"
                  >
                    Limpiar filtro
                  </button>
                </>
              ) : (
                <>
                  <b>{totalViajes}</b> activos · <b>{moviles.length}</b> móviles en turno
                  {sinAvisarCount > 0 && (
                    <> · <b style={{ color: '#dc2626' }}>{sinAvisarCount}</b> por asignar</>
                  )}
                  {anuladosCount > 0 && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="btn-link chico"
                        style={{ color: '#94a3b8', textDecoration: 'underline', padding: '0 4px', fontSize: '0.82rem' }}
                        onClick={() => setMostrarAnulados(!mostrarAnulados)}
                        title={mostrarAnulados ? 'Ocultar viajes anulados de la lista' : 'Ver viajes anulados para consultar o restaurar'}
                      >
                        {mostrarAnulados ? 'Ocultar anulados' : `${anuladosCount} anulado(s)`}
                      </button>
                    </>
                  )}
                </>
              )}
            </span>
          </div>
          {moviles.length === 0 && (
            <div className="alerta-sin-choferes">
              Atención: No hay móviles asignados a este turno. Podés habilitarlos en <i>Móviles del turno</i> o en <i>Administración → Móviles</i>.
            </div>
          )}
        </div>

        <div className="tarjeta listado-tarjeta">
          <ListaViajes
            viajes={viajesFiltrados}
            moviles={moviles}
            minutosAviso={minutosAviso}
            mostrarNombre={mostrarNombre}
            editable={true}
            ocultarAnulados={!mostrarAnulados}
            esFiltro={Boolean(filtro)}
            nuevoViajeId={nuevoViajeId}
            animandoFase={animandoFase}
            onAtender={handleAtenderManual}
            onActualizado={cargarViajes}
          />
        </div>
      </section>
    </div>
  );
}

