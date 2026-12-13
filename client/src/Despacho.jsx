import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api } from './api.js';
import { CampoMovil } from './Campos.jsx';
import { hora, formatearNumeroViaje } from './formato.js';
import TelefonoWhatsApp from './TelefonoWhatsApp.jsx';

/**
 * Llegó la hora de un viaje programado o sin móvil: se muestran sus datos y se pide el móvil.
 * Enter asigna · Esc pospone (para atender otro llamado).
 */
const Despacho = forwardRef(function Despacho(
  { viaje, moviles = [], pendientes, mostrarNombre = true, onPosponer, onAsignado },
  ref,
) {
  const [movilId, setMovilId] = useState(null);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const movilRef = useRef(null);
  const movilIdPrevio = useRef(null);
  movilIdPrevio.current = movilId;

  useImperativeHandle(ref, () => ({ focus: () => movilRef.current?.focus() }));

  useEffect(() => {
    setMovilId(null);
    setError('');
    const t = setTimeout(() => movilRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [viaje.id]);

  async function asignar(id = movilId) {
    if (!id) { setError('Elegí un móvil'); movilRef.current?.focus(); return; }
    setGuardando(true);
    try {
      await api(`/viajes/${viaje.id}/movil`, { method: 'PUT', body: { movilId: id } });
      onAsignado?.(viaje);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div
      className="despacho"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); onPosponer(viaje); }
      }}
    >
      <div className="despacho-titulo">
        <span className="alerta-pulso">⏰</span>
        {viaje.programado ? (
          <>
            <b>AVISO DE VIAJE PROGRAMADO {viaje.numero != null ? `· N° ${viaje.numero_formateado || formatearNumeroViaje(viaje.numero, viaje.tipo_turno)}` : ''}</b>
            <span>para las <b>{hora(viaje.hora_programada)}</b> (inicio: {hora(viaje.hora_toma)})</span>
          </>
        ) : (
          <>
            <b>ASIGNAR MÓVIL · VIAJE N° {viaje.numero_formateado || formatearNumeroViaje(viaje.numero, viaje.tipo_turno)}</b>
            <span>iniciado a las {hora(viaje.hora_toma)}</span>
          </>
        )}
        {pendientes > 1 && <span className="chip">{pendientes - 1} más sin asignar</span>}
      </div>

      <div className="campos">
        <div className="campo">
          <span>Teléfono / Cliente</span>
          <div className="dato">
            <TelefonoWhatsApp telefono={viaje.telefono} nombre={mostrarNombre ? viaje.nombre_cliente : ''} />
          </div>
        </div>
        <div className="campo campo-dir">
          <span>Dirección</span>
          <div className="dato dato-grande">{viaje.direccion}</div>
        </div>
        <label className="campo campo-chofer">
          <span>Móvil</span>
          <CampoMovil
            ref={movilRef}
            moviles={moviles}
            movilId={movilId}
            incluirSinAsignar={false}
            onCambio={setMovilId}
            onListo={() => { if (movilIdPrevio.current) asignar(movilIdPrevio.current); }}
          />
        </label>
        <div className="despacho-acciones">
          <button className="btn primario" disabled={guardando} onClick={() => asignar()}>
            Asignar <kbd>Enter</kbd>
          </button>
          <button className="btn" onClick={() => onPosponer(viaje)}>
            Posponer <kbd>Esc</kbd>
          </button>
        </div>
      </div>

      <div className="form-pie">
        {error ? <span className="error">{error}</span> : (
          <span className="ayuda">
            Tomado por {viaje.operador || '—'} a las {hora(viaje.hora_toma)}.
            Elegí el móvil y <kbd>Enter</kbd> para asignar (un segundo <kbd>Enter</kbd> confirma).
          </span>
        )}
      </div>
    </div>
  );
});

export default Despacho;
