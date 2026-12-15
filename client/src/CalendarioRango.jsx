import { useState, useEffect, useRef, useMemo } from 'react';
import {
  NOMBRES_MESES,
  DIAS_SEMANA_CORTOS,
  aFechaISO,
  parsearFechaISO,
  formatearFechaES,
  sumarDiasISO,
  obtenerRangoSemana,
  obtenerRangoMes,
  obtenerUltimosDias,
  contarDiasRango,
  normalizarRango,
  esMesCompleto,
  obtenerGrillaMes,
  formatearResumenRango,
} from '../../shared/calendario.js';

const MODOS = [
  { id: 'exacta', etiqueta: 'Fecha exacta' },
  { id: 'semana', etiqueta: 'Semana' },
  { id: 'mes', etiqueta: 'Todo un mes' },
  { id: 'rango', etiqueta: 'Rango' },
];

export default function CalendarioRango({
  desde,
  hasta,
  modo = 'exacta',
  sinTurno = false,
  onChange,
  onToggleSinTurno,
}) {
  const [abierto, setAbierto] = useState(false);
  const [modoLocal, setModoLocal] = useState(modo);
  const [inicioRangoPendiente, setInicioRangoPendiente] = useState(null);
  const [hoverIso, setHoverIso] = useState(null);

  const hoyIso = useMemo(() => aFechaISO(new Date()), []);
  const refFechaInicial = parsearFechaISO(desde) || new Date();
  const [anioVista, setAnioVista] = useState(() => refFechaInicial.getFullYear());
  const [mesVista, setMesVista] = useState(() => refFechaInicial.getMonth());

  const contenedorRef = useRef(null);

  useEffect(() => {
    setModoLocal(modo);
  }, [modo]);

  useEffect(() => {
    if (!abierto) return undefined;
    const ref = parsearFechaISO(desde) || new Date();
    setAnioVista(ref.getFullYear());
    setMesVista(ref.getMonth());
    setInicioRangoPendiente(null);
    setHoverIso(null);

    function alClickAfuera(e) {
      if (contenedorRef.current && !contenedorRef.current.contains(e.target)) {
        setAbierto(false);
        setInicioRangoPendiente(null);
      }
    }
    function alTecla(e) {
      if (e.key === 'Escape') {
        setAbierto(false);
        setInicioRangoPendiente(null);
      }
    }
    document.addEventListener('mousedown', alClickAfuera);
    document.addEventListener('keydown', alTecla);
    return () => {
      document.removeEventListener('mousedown', alClickAfuera);
      document.removeEventListener('keydown', alTecla);
    };
  }, [abierto, desde]);

  const grilla = useMemo(() => obtenerGrillaMes(anioVista, mesVista), [anioVista, mesVista]);

  // Rango visualmente resaltado (tiene en cuenta la previsualización al pasar el mouse en Semana o Rango)
  const rangoVisual = useMemo(() => {
    if (modoLocal === 'rango' && inicioRangoPendiente) {
      return normalizarRango(inicioRangoPendiente, hoverIso || inicioRangoPendiente);
    }
    if (modoLocal === 'semana' && hoverIso) {
      return obtenerRangoSemana(hoverIso);
    }
    return normalizarRango(desde, hasta || desde);
  }, [modoLocal, inicioRangoPendiente, hoverIso, desde, hasta]);

  const esPreview = Boolean(
    (modoLocal === 'rango' && inicioRangoPendiente && hoverIso) ||
    (modoLocal === 'semana' && hoverIso),
  );

  function aplicarSeleccion(nuevoDesde, nuevoHasta, nuevoModo, cerrar = true) {
    const norm = normalizarRango(nuevoDesde, nuevoHasta);
    setModoLocal(nuevoModo);
    setInicioRangoPendiente(null);
    onChange?.({ desde: norm.desde, hasta: norm.hasta, modo: nuevoModo });
    if (cerrar) setAbierto(false);
  }

  function cambiarModo(nuevoModo) {
    setModoLocal(nuevoModo);
    setInicioRangoPendiente(null);
    setHoverIso(null);
    if (nuevoModo === 'mes') {
      const r = obtenerRangoMes(anioVista, mesVista);
      onChange?.({ desde: r.desde, hasta: r.hasta, modo: 'mes' });
    } else if (nuevoModo === 'semana') {
      const base = desde || hoyIso;
      const r = obtenerRangoSemana(base);
      onChange?.({ desde: r.desde, hasta: r.hasta, modo: 'semana' });
    } else if (nuevoModo === 'exacta' && desde && hasta && desde !== hasta) {
      onChange?.({ desde, hasta: desde, modo: 'exacta' });
    }
  }

  function cambiarMes(delta) {
    const d = new Date(anioVista, mesVista + delta, 1, 12);
    const nuevoAnio = d.getFullYear();
    const nuevoMes = d.getMonth();
    setAnioVista(nuevoAnio);
    setMesVista(nuevoMes);
    if (modoLocal === 'mes') {
      const r = obtenerRangoMes(nuevoAnio, nuevoMes);
      onChange?.({ desde: r.desde, hasta: r.hasta, modo: 'mes' });
    }
  }

  function seleccionarMesDirecto(nuevoAnio, nuevoMes) {
    setAnioVista(nuevoAnio);
    setMesVista(nuevoMes);
    if (modoLocal === 'mes') {
      const r = obtenerRangoMes(nuevoAnio, nuevoMes);
      onChange?.({ desde: r.desde, hasta: r.hasta, modo: 'mes' });
    }
  }

  function alClickDia(iso) {
    if (modoLocal === 'exacta') {
      aplicarSeleccion(iso, iso, 'exacta', true);
      return;
    }
    if (modoLocal === 'semana') {
      const r = obtenerRangoSemana(iso);
      aplicarSeleccion(r.desde, r.hasta, 'semana', true);
      return;
    }
    if (modoLocal === 'mes') {
      const d = parsearFechaISO(iso);
      if (d) {
        const r = obtenerRangoMes(d.getFullYear(), d.getMonth());
        setAnioVista(d.getFullYear());
        setMesVista(d.getMonth());
        aplicarSeleccion(r.desde, r.hasta, 'mes', true);
      }
      return;
    }
    // Modo 'rango': primer clic fija inicio, segundo clic fija fin
    if (!inicioRangoPendiente) {
      setInicioRangoPendiente(iso);
      setHoverIso(iso);
    } else {
      const r = normalizarRango(inicioRangoPendiente, iso);
      aplicarSeleccion(r.desde, r.hasta, r.desde === r.hasta ? 'exacta' : 'rango', true);
    }
  }

  function aplicarAtajo(tipoAtajo) {
    const hoyDate = parsearFechaISO(hoyIso);
    if (tipoAtajo === 'hoy') {
      aplicarSeleccion(hoyIso, hoyIso, 'exacta', true);
    } else if (tipoAtajo === 'ayer') {
      const ayer = sumarDiasISO(hoyIso, -1);
      aplicarSeleccion(ayer, ayer, 'exacta', true);
    } else if (tipoAtajo === 'esta_semana') {
      const r = obtenerRangoSemana(hoyIso);
      aplicarSeleccion(r.desde, r.hasta, 'semana', true);
    } else if (tipoAtajo === 'ultimos_7') {
      const r = obtenerUltimosDias(hoyIso, 7);
      aplicarSeleccion(r.desde, r.hasta, 'rango', true);
    } else if (tipoAtajo === 'este_mes') {
      const r = obtenerRangoMes(hoyDate.getFullYear(), hoyDate.getMonth());
      aplicarSeleccion(r.desde, r.hasta, 'mes', true);
    } else if (tipoAtajo === 'mes_pasado') {
      const dPrev = new Date(hoyDate.getFullYear(), hoyDate.getMonth() - 1, 1, 12);
      const r = obtenerRangoMes(dPrev.getFullYear(), dPrev.getMonth());
      aplicarSeleccion(r.desde, r.hasta, 'mes', true);
    }
  }

  const diasCount = contarDiasRango(desde, hasta || desde);
  const badgeTipo =
    diasCount <= 1
      ? 'Día'
      : esMesCompleto(desde, hasta)
        ? 'Mes'
        : modo === 'semana' && diasCount === 7
          ? 'Semana'
          : `${diasCount} días`;

  const anioActual = new Date().getFullYear();
  const aniosDisponibles = [];
  for (let a = anioActual - 5; a <= anioActual + 1; a += 1) {
    aniosDisponibles.push(a);
  }

  return (
    <div className="calendario-rango-wrap" ref={contenedorRef}>
      <button
        type="button"
        className={`calendario-rango-trigger ${abierto ? 'abierto' : ''}`}
        onClick={() => setAbierto((prev) => !prev)}
        aria-expanded={abierto}
        title="Abrir calendario para elegir fecha exacta, semana, mes completo o rango personalizado"
      >
        <span className="calendario-rango-icono" aria-hidden="true">📅</span>
        <span className="calendario-rango-texto">{formatearResumenRango(desde, hasta)}</span>
        <span className="calendario-rango-badge">{badgeTipo}</span>
        <span className="calendario-rango-flecha" aria-hidden="true">▾</span>
      </button>

      {abierto && (
        <div className="calendario-rango-popover tarjeta" role="dialog" aria-label="Selector de fecha o rango">
          {/* Modos rápidos */}
          <div className="cal-modos-bar" role="tablist" aria-label="Modo de selección de fechas">
            {MODOS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={modoLocal === m.id}
                className={`cal-modo-btn ${modoLocal === m.id ? 'activo' : ''}`}
                onClick={() => cambiarModo(m.id)}
              >
                {m.etiqueta}
              </button>
            ))}
          </div>

          {/* Atajos de un clic */}
          <div className="cal-atajos-bar">
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('hoy')}>Hoy</button>
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('ayer')}>Ayer</button>
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('esta_semana')}>Esta semana</button>
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('ultimos_7')}>Últimos 7 días</button>
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('este_mes')}>Este mes</button>
            <button type="button" className="cal-atajo-chip" onClick={() => aplicarAtajo('mes_pasado')}>Mes pasado</button>
          </div>

          {/* Ayuda contextual del modo activo */}
          <div className="cal-ayuda-modo">
            {modoLocal === 'exacta' && 'Hacé clic en un día del calendario para buscar esa fecha exacta.'}
            {modoLocal === 'semana' && 'Hacé clic en cualquier día para seleccionar su semana completa (Lun a Dom).'}
            {modoLocal === 'mes' && 'Se selecciona el mes completo mostrado. Cambiá de mes o hacé clic en un día para confirmar.'}
            {modoLocal === 'rango' && (
              inicioRangoPendiente
                ? <>Inicio: <b>{formatearFechaES(inicioRangoPendiente)}</b> · Ahora elegí la fecha final.</>
                : 'Hacé clic en la fecha de inicio y luego en la fecha de fin del rango.'
            )}
          </div>

          {/* Cabecera de navegación de mes y año */}
          <div className="cal-nav-mes">
            <button
              type="button"
              className="cal-nav-btn"
              onClick={() => cambiarMes(-1)}
              title="Mes anterior"
              aria-label="Mes anterior"
            >
              ◀
            </button>
            <div className="cal-selectores-mes">
              <select
                value={mesVista}
                onChange={(e) => seleccionarMesDirecto(anioVista, Number(e.target.value))}
                aria-label="Mes"
              >
                {NOMBRES_MESES.map((nombre, idx) => (
                  <option key={nombre} value={idx}>{nombre}</option>
                ))}
              </select>
              <select
                value={anioVista}
                onChange={(e) => seleccionarMesDirecto(Number(e.target.value), mesVista)}
                aria-label="Año"
              >
                {aniosDisponibles.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="cal-nav-btn"
              onClick={() => cambiarMes(1)}
              title="Mes siguiente"
              aria-label="Mes siguiente"
            >
              ▶
            </button>
          </div>

          {/* Encabezados días de la semana */}
          <div className="cal-grid-dias cal-encabezados">
            {DIAS_SEMANA_CORTOS.map((d) => (
              <span key={d} className="cal-dia-semana">{d}</span>
            ))}
          </div>

          {/* Grilla de días */}
          <div
            className="cal-grid-dias"
            onMouseLeave={() => setHoverIso(null)}
          >
            {grilla.map((celda) => {
              const esInicio = rangoVisual.desde && celda.iso === rangoVisual.desde;
              const esFin = rangoVisual.hasta && celda.iso === rangoVisual.hasta;
              const enRango =
                rangoVisual.desde &&
                rangoVisual.hasta &&
                celda.iso >= rangoVisual.desde &&
                celda.iso <= rangoVisual.hasta;

              const clases = [
                'cal-dia',
                !celda.esMesActual && 'fuera-mes',
                celda.iso === hoyIso && 'es-hoy',
                enRango && 'en-rango',
                esInicio && 'inicio-rango',
                esFin && 'fin-rango',
                esPreview && enRango && 'preview-rango',
              ].filter(Boolean).join(' ');

              return (
                <button
                  key={celda.iso}
                  type="button"
                  className={clases}
                  onClick={() => alClickDia(celda.iso)}
                  onMouseEnter={() => {
                    if (modoLocal === 'semana' || (modoLocal === 'rango' && inicioRangoPendiente)) {
                      setHoverIso(celda.iso);
                    }
                  }}
                >
                  {celda.dia}
                </button>
              );
            })}
          </div>

          {/* Pie del calendario: opción sin saber turno + resumen */}
          <div className="cal-pie">
            <label className="cal-check-sin-turno">
              <input
                type="checkbox"
                checked={sinTurno}
                onChange={(e) => onToggleSinTurno?.(e.target.checked)}
              />
              <span>Sin saber el turno (buscar en A y B)</span>
            </label>
            <div className="cal-pie-acciones">
              <span className="cal-pie-resumen">
                {desde === hasta || !hasta
                  ? formatearFechaES(desde)
                  : `${formatearFechaES(desde)} → ${formatearFechaES(hasta)} (${diasCount}d)`}
              </span>
              <button
                type="button"
                className="btn chico primario"
                onClick={() => {
                  if (modoLocal === 'rango' && inicioRangoPendiente) {
                    aplicarSeleccion(inicioRangoPendiente, inicioRangoPendiente, 'exacta', true);
                  } else {
                    setAbierto(false);
                  }
                }}
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
