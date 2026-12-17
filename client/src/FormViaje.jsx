import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api } from './api.js';
import { CampoDireccion, CampoMovil } from './Campos.jsx';
import { parsearHora, proximaOcurrencia } from '../../shared/turnos.js';
import { horaConDia } from './formato.js';
import { urlWhatsApp, IconoWhatsApp } from './TelefonoWhatsApp.jsx';

/** Formulario de nuevo viaje: Teléfono → (Nombre) → Dirección → Móvil → Programado → Enter guarda o Filtra. */
const FormViaje = forwardRef(function FormViaje(
  {
    moviles = [],
    minutosAviso = 5,
    mostrarNombre = true,
    onGuardado,
    onVacioCambio,
    onFiltrar,
    onLimpiarFiltro,
    modoFiltro = false,
    animandoFase = null,
  },
  ref,
) {
  const [telefono, setTelefono] = useState('');
  const [nombre, setNombre] = useState('');
  const [direccion, setDireccion] = useState('');
  const [movilId, setMovilId] = useState(null);
  const [movilTexto, setMovilTexto] = useState('');
  const [movilTocado, setMovilTocado] = useState(false);
  const [hora, setHora] = useState('');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  const telRef = useRef(null);
  const nombreRef = useRef(null);
  const dirRef = useRef(null);
  const movilRef = useRef(null);
  const horaRef = useRef(null);
  const editadoManualRef = useRef(false);

  function limpiarTodo() {
    setTelefono('');
    setNombre('');
    setDireccion('');
    setMovilId(null);
    setMovilTexto('');
    setMovilTocado(false);
    setHora('');
    setError('');
    editadoManualRef.current = false;
    telRef.current?.focus();
  }

  function limpiarFiltro() {
    limpiarTodo();
    onLimpiarFiltro?.();
  }

  useImperativeHandle(ref, () => ({
    focus: () => telRef.current?.focus(),
    limpiar: () => limpiarFiltro(),
  }));

  const vacio = !telefono && !nombre && !direccion && !movilId && !hora && !movilTocado;
  useEffect(() => { onVacioCambio?.(vacio); }, [vacio, onVacioCambio]);

  // Si el móvil elegido deja de estar en el turno, se limpia.
  useEffect(() => {
    if (movilId && !moviles.some((m) => m.id === movilId)) {
      setMovilId(null);
      setMovilTexto('');
      setMovilTocado(false);
    }
  }, [moviles, movilId]);

  // Sugerir nombre automáticamente si el teléfono ya tenía un nombre registrado previamente (con debounce)
  useEffect(() => {
    const limpioTel = telefono.replace(/\D/g, '');
    if (!limpioTel || limpioTel.length < 4 || editadoManualRef.current || nombre) return undefined;
    let cancelado = false;
    const timer = setTimeout(() => {
      api(`/clientes/nombre?telefono=${limpioTel}`)
        .then((res) => {
          if (!cancelado && res?.nombre && !editadoManualRef.current && !nombre) {
            setNombre(res.nombre);
          }
        })
        .catch(() => {});
    }, 300);
    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
  }, [telefono, nombre]);

  const programado = hora.trim() !== '';
  const hm = programado ? parsearHora(hora) : null;
  const programadaPara = hm ? proximaOcurrencia(hm, new Date()) : null;

  async function guardar() {
    if (guardando) return;
    setError('');
    if (!direccion.trim()) { setError('Falta la dirección'); dirRef.current?.focus(); return; }
    if (programado && !hm) { setError('Hora programada inválida (ej: 1830)'); horaRef.current?.focus(); return; }
    setGuardando(true);
    try {
      const viaje = await api('/viajes', {
        method: 'POST',
        body: {
          telefono,
          nombreCliente: nombre,
          direccion,
          movilId,
          horaProgramada: hora,
        },
      });
      onGuardado?.(viaje);
      limpiarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  function ejecutarFiltro() {
    setError('');
    const tieneTerminos = Boolean(
      telefono.trim() ||
      nombre.trim() ||
      direccion.trim() ||
      movilTocado ||
      hora.trim()
    );

    if (!tieneTerminos) {
      setError('Ingresá al menos un término para filtrar');
      telRef.current?.focus();
      return;
    }

    onFiltrar?.({
      telefono: telefono.trim(),
      nombre: nombre.trim(),
      direccion: direccion.trim(),
      movilId,
      movilTexto: movilTexto.trim(),
      movilTocado,
      hora: hora.trim(),
    });
  }

  // Ctrl+Enter guarda desde cualquier campo (o re-filtra si está en modo filtro)
  function onKeyDownForm(e) {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      if (modoFiltro) {
        ejecutarFiltro();
      } else {
        guardar();
      }
    } else if (e.key === 'Escape' && modoFiltro) {
      e.preventDefault();
      limpiarFiltro();
    }
  }

  const linkWA = urlWhatsApp(telefono);

  return (
    <div className={`form-viaje ${mostrarNombre ? 'con-campo-nombre' : ''}`} onKeyDown={onKeyDownForm}>
      {animandoFase === 'arriba' && (
        <div className="taxi-pista-form" aria-hidden="true">
          <img src="/taxi.svg" className="taxi-fase-arriba" alt="" />
        </div>
      )}
      <div className="campos">
        <label className="campo campo-tel">
          <span>Teléfono</span>
          <div className="input-con-whatsapp">
            <input
              ref={telRef}
              value={telefono}
              onChange={(e) => setTelefono(e.target.value.replace(/[^\d\s+-]/g, ''))}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)) {
                  e.preventDefault();
                  if (mostrarNombre) {
                    nombreRef.current?.focus();
                  } else {
                    dirRef.current?.focus();
                  }
                }
              }}
              placeholder="Número"
              inputMode="tel"
              autoComplete="off"
              autoFocus
            />
            {linkWA && (
              <a
                href={linkWA}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-whatsapp-input"
                title="Enviar WhatsApp a este número"
                tabIndex={-1}
              >
                <IconoWhatsApp size={18} />
              </a>
            )}
          </div>
        </label>

        {mostrarNombre && (
          <label className="campo campo-nombre">
            <span>Nombre (opc)</span>
            <input
              ref={nombreRef}
              value={nombre}
              onChange={(e) => {
                editadoManualRef.current = true;
                setNombre(e.target.value);
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)) {
                  e.preventDefault();
                  dirRef.current?.focus();
                }
              }}
              placeholder="Opcional"
              autoComplete="off"
            />
          </label>
        )}

        <label className="campo campo-dir">
          <span>Dirección</span>
          <CampoDireccion
            ref={dirRef}
            valor={direccion}
            onCambio={setDireccion}
            telefono={telefono.replace(/\D/g, '')}
            onListo={() => movilRef.current?.focus()}
          />
        </label>

        <label className="campo campo-chofer">
          <span>Móvil</span>
          <CampoMovil
            ref={movilRef}
            moviles={moviles}
            movilId={movilId}
            onCambio={(id, textoNombre) => {
              setMovilId(id);
              setMovilTexto(textoNombre ?? '');
              setMovilTocado(true);
            }}
            onListo={() => horaRef.current?.focus()}
          />
        </label>

        <label className="campo campo-prog">
          <span>Programado</span>
          <div className={`prog ${programado ? 'si' : 'no'}`}>
            <b>{programado ? 'SÍ' : 'NO'}</b>
            <input
              ref={horaRef}
              value={hora}
              onChange={(e) => setHora(e.target.value.replace(/[^\d:.]/g, '').slice(0, 5))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (modoFiltro) {
                    ejecutarFiltro();
                  } else {
                    guardar();
                  }
                }
                if (e.key === 'Escape') {
                  if (hora) {
                    e.stopPropagation();
                    setHora('');
                  } else if (modoFiltro) {
                    e.stopPropagation();
                    limpiarFiltro();
                  }
                }
              }}
              placeholder="hora"
              inputMode="numeric"
              autoComplete="off"
            />
          </div>
        </label>

        <div className="form-botones">
          {modoFiltro ? (
            <button
              type="button"
              className="btn btn-limpiar-filtro"
              onClick={limpiarFiltro}
              title="Eliminar filtro y volver a la vista común (Esc)"
            >
              Limpiar
            </button>
          ) : (
            <button
              type="button"
              className="btn primario btn-guardar"
              onClick={guardar}
              disabled={guardando}
            >
              Guardar <kbd>Enter</kbd>
            </button>
          )}

          <button
            type="button"
            className={`btn btn-filtrar ${modoFiltro ? 'filtro-activo' : ''}`}
            onClick={ejecutarFiltro}
            title={
              modoFiltro
                ? 'Actualizar filtro con los términos ingresados'
                : 'Filtrar viajes existentes por los términos ingresados'
            }
          >
            Filtrar
          </button>
        </div>
      </div>

      <div className="form-pie">
        {error ? (
          <span className="error">{error}</span>
        ) : modoFiltro ? (
          <span className="info">
            🔍 <b>Modo filtro activo:</b> mostrando viajes existentes que coinciden con los términos ingresados.
          </span>
        ) : programado ? (
          programadaPara ? (
            <span className="info">
              ⏰ Programado para las <b>{horaConDia(programadaPara)}</b> (aviso previo: {minutosAviso} min antes). Podés asignar móvil ahora o más tarde.
            </span>
          ) : (
            <span className="error">Hora inválida (ej: 1830, 9, 0130)</span>
          )
        ) : (
          <span className="ayuda">
            <kbd>Tab</kbd> usar sugerencia · <kbd>↑</kbd><kbd>↓</kbd> elegir · <kbd>Enter</kbd> siguiente / guardar ·
            móvil por defecto: <b>Sin asignar</b>
          </span>
        )}
        {modoFiltro ? (
          <button type="button" className="btn-link" onClick={limpiarFiltro}>
            Limpiar filtro
          </button>
        ) : (
          !vacio && <button type="button" className="btn-link" onClick={limpiarTodo}>Limpiar</button>
        )}
      </div>
    </div>
  );
});

export default FormViaje;
