import React, { useMemo, useState } from 'react';
import {
  Clock3, Copy, MapPin, Navigation, Plus, QrCode, RefreshCw, Route, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import SupervisionClienteObjetivoPicker from '@/components/admin/supervision/SupervisionClienteObjetivoPicker';
import type { SupervisorObjective } from '@/hooks/useSupervisorScope';
import RondaQrSticker from '@/components/admin/rondas/RondaQrSticker';
import {
  crearPuntoRondaDraft,
  DIAS_SEMANA_RONDA,
  etiquetaDiasRonda,
  etiquetaMedioRonda,
  etiquetaModoPunto,
  formatearCoordenadas,
  MARGEN_ALERTA_DEFAULT_MIN,
  MEDIOS_RONDA,
  nuevoQrToken,
  parseCoordenadasPegadas,
  parseHoraHhMm,
  puntosActivos,
  RADIO_PUNTO_DEFAULT_M,
  resumenTiemposRonda,
  sugerirTiemposDesdeGps,
} from '@/lib/rondas/rondasLogic';
import { copiarImagenQrRonda } from '@/lib/rondas/rondaQrImagen';
import type {
  DiaSemanaRonda,
  MedioDesplazamientoRonda,
  ModoPuntoRonda,
  ObjetivoRonda,
  PuntoRonda,
} from '@/lib/rondas/rondasTypes';
import { rondasService, type ObjetivoLiteRonda } from '@/services/rondasService';

const MODOS: ModoPuntoRonda[] = ['qr_o_gps', 'qr', 'gps', 'qr_y_gps'];

function emptyDraft(orden = 1): PuntoRonda {
  return crearPuntoRondaDraft(
    { nombre: `Punto ${orden}`, minutosEnPunto: 1, minutosHastaSiguiente: null },
    orden,
  );
}

function toggleDia(list: DiaSemanaRonda[], id: DiaSemanaRonda): DiaSemanaRonda[] {
  return list.includes(id) ? list.filter((d) => d !== id) : [...list, id].sort((a, b) => a - b);
}

export default function RondasConfig({
  empresaId,
  objectives,
  rondas,
  userUid,
  userName,
  canEdit,
}: {
  empresaId: string;
  objectives: ObjetivoLiteRonda[];
  rondas: ObjetivoRonda[];
  userUid: string;
  userName: string;
  canEdit: boolean;
}) {
  const [clientId, setClientId] = useState('');
  const [objectiveId, setObjectiveId] = useState('');
  const [nombre, setNombre] = useState('Ronda perímetro');
  const [frecuenciaMinutos, setFrecuenciaMinutos] = useState<string>('120');
  const [horaInicio, setHoraInicio] = useState('');
  const [diasSemana, setDiasSemana] = useState<DiaSemanaRonda[]>([]);
  const [medioDesplazamiento, setMedioDesplazamiento] = useState<MedioDesplazamientoRonda>('PIE');
  const [margenAlertaMinutos, setMargenAlertaMinutos] = useState(String(MARGEN_ALERTA_DEFAULT_MIN));
  const [duracionOverride, setDuracionOverride] = useState('');
  const [puntos, setPuntos] = useState<PuntoRonda[]>([emptyDraft(1)]);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [stickerPunto, setStickerPunto] = useState<PuntoRonda | null>(null);
  const [coordsDraft, setCoordsDraft] = useState<Record<string, string>>({});

  const pickerObjectives: SupervisorObjective[] = useMemo(
    () =>
      objectives.map((o) => ({
        id: o.id,
        name: o.name,
        clientId: o.clientId,
        clientName: o.clientName,
      })),
    [objectives],
  );

  const objetivoSel = objectives.find((o) => o.id === objectiveId);

  const tiempos = useMemo(
    () =>
      resumenTiemposRonda({
        puntos,
        medioDesplazamiento,
        margenAlertaMinutos:
          margenAlertaMinutos.trim() === '' ? MARGEN_ALERTA_DEFAULT_MIN : Number(margenAlertaMinutos),
        duracionEstimadaMinutos:
          duracionOverride.trim() === '' ? null : Number(duracionOverride),
      }),
    [puntos, medioDesplazamiento, margenAlertaMinutos, duracionOverride],
  );

  const resetForm = () => {
    setEditId(null);
    setNombre('Ronda perímetro');
    setFrecuenciaMinutos('120');
    setHoraInicio('');
    setDiasSemana([]);
    setMedioDesplazamiento('PIE');
    setMargenAlertaMinutos(String(MARGEN_ALERTA_DEFAULT_MIN));
    setDuracionOverride('');
    setPuntos([emptyDraft(1)]);
    setCoordsDraft({});
  };

  const loadRonda = (r: ObjetivoRonda) => {
    if (!r.id) return;
    setEditId(r.id);
    setClientId(r.clientId);
    setObjectiveId(r.objectiveId);
    setNombre(r.nombre);
    setFrecuenciaMinutos(r.frecuenciaMinutos != null ? String(r.frecuenciaMinutos) : '');
    setHoraInicio(r.horaInicio || '');
    setDiasSemana(Array.isArray(r.diasSemana) ? [...r.diasSemana] : []);
    const medio = String(r.medioDesplazamiento || 'PIE').toUpperCase();
    setMedioDesplazamiento(medio === 'MOTO' || medio === 'AUTO' ? medio : 'PIE');
    setMargenAlertaMinutos(
      r.margenAlertaMinutos != null ? String(r.margenAlertaMinutos) : String(MARGEN_ALERTA_DEFAULT_MIN),
    );
    setDuracionOverride(
      r.duracionEstimadaMinutos != null ? String(r.duracionEstimadaMinutos) : '',
    );
    const next =
      (r.puntos || []).length
        ? r.puntos.map((p, i) => crearPuntoRondaDraft(p, p.orden || i + 1))
        : [emptyDraft(1)];
    setPuntos(next);
    const drafts: Record<string, string> = {};
    for (const p of next) {
      drafts[p.id] = formatearCoordenadas(p.lat, p.lng);
    }
    setCoordsDraft(drafts);
  };

  const aplicarCoordsPunto = (puntoId: string, raw: string, { toastOk = false } = {}) => {
    const text = raw.trim();
    setCoordsDraft((prev) => ({ ...prev, [puntoId]: raw }));
    if (!text) {
      updatePunto(puntoId, { lat: null, lng: null });
      return true;
    }
    const par = parseCoordenadasPegadas(text);
    if (!par) return false;
    updatePunto(puntoId, { lat: par.lat, lng: par.lng });
    setCoordsDraft((prev) => ({ ...prev, [puntoId]: formatearCoordenadas(par.lat, par.lng) }));
    if (toastOk) toast.success('Coordenadas aplicadas');
    return true;
  };

  const updatePunto = (id: string, patch: Partial<PuntoRonda>) => {
    setPuntos((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addPunto = () => {
    const p = emptyDraft(puntos.length + 1);
    setPuntos((prev) => [...prev, p]);
    setCoordsDraft((prev) => ({ ...prev, [p.id]: '' }));
  };

  const removePunto = (id: string) => {
    setPuntos((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((p) => p.id !== id).map((p, i) => ({ ...p, orden: i + 1 }));
    });
    setCoordsDraft((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const usarGpsObjetivo = (puntoId: string) => {
    if (!objetivoSel) {
      toast.error('Elegí el objetivo primero');
      return;
    }
    if (objetivoSel.lat == null || objetivoSel.lng == null) {
      toast.error('Este objetivo no tiene coordenadas en CRM');
      return;
    }
    const lat = Number(objetivoSel.lat);
    const lng = Number(objetivoSel.lng);
    updatePunto(puntoId, {
      lat,
      lng,
      radioM: RADIO_PUNTO_DEFAULT_M,
    });
    setCoordsDraft((prev) => ({ ...prev, [puntoId]: formatearCoordenadas(lat, lng) }));
    toast.success('GPS del objetivo aplicado al punto');
  };

  const estimarTramosGps = (pisarManual: boolean) => {
    const next = sugerirTiemposDesdeGps(puntos, {
      keepManual: !pisarManual,
      medio: medioDesplazamiento,
    });
    setPuntos(next);
    setDuracionOverride('');
    const vel = MEDIOS_RONDA.find((m) => m.id === medioDesplazamiento)?.velocidadKmh || 4;
    toast.success(
      pisarManual
        ? `Tiempos recalculados (${etiquetaMedioRonda(medioDesplazamiento)} ~${vel} km/h)`
        : `Completé tramos vacíos (${etiquetaMedioRonda(medioDesplazamiento)})`,
    );
  };

  const copiarQrImagen = async (punto: PuntoRonda) => {
    if (!empresaId || !objectiveId) {
      toast.error('Elegí el objetivo');
      return;
    }
    try {
      const modo = await copiarImagenQrRonda({
        empresaId,
        objectiveId,
        objectiveName: objetivoSel?.name || 'Objetivo',
        rondaNombre: nombre.trim() || 'Ronda',
        puntoId: punto.id,
        puntoNombre: punto.nombre,
        qrToken: punto.qrToken,
      });
      toast.success(
        modo === 'clipboard'
          ? `Imagen QR de «${punto.nombre}» copiada`
          : `Se descargó el PNG de «${punto.nombre}»`,
      );
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo generar la imagen del QR');
    }
  };

  const save = async () => {
    if (!canEdit) return;
    if (!objetivoSel) {
      toast.error('Elegí cliente y objetivo');
      return;
    }
    const activos = puntosActivos({ puntos });
    if (!activos.length) {
      toast.error('Dejá al menos un punto activo');
      return;
    }
    for (const p of activos) {
      if ((p.modo === 'gps' || p.modo === 'qr_y_gps') && (p.lat == null || p.lng == null)) {
        toast.error(`«${p.nombre}» necesita coordenadas GPS`);
        return;
      }
    }
    if (horaInicio.trim() && !parseHoraHhMm(horaInicio)) {
      toast.error('Hora de inicio inválida (usá HH:mm)');
      return;
    }

    setSaving(true);
    try {
      const freq = frecuenciaMinutos.trim() === '' ? null : Number(frecuenciaMinutos);
      const margen =
        margenAlertaMinutos.trim() === ''
          ? MARGEN_ALERTA_DEFAULT_MIN
          : Number(margenAlertaMinutos);
      const duracion =
        duracionOverride.trim() === ''
          ? tiempos.duracionEstimadaMinutos
          : Number(duracionOverride);
      const payloadPuntos = puntos.map((p, i) => ({
        ...p,
        orden: i + 1,
        nombre: p.nombre.trim() || `Punto ${i + 1}`,
        qrToken: p.qrToken || nuevoQrToken(),
      }));

      const agenda = {
        horaInicio: horaInicio.trim() || null,
        diasSemana,
        medioDesplazamiento,
        margenAlertaMinutos: Number.isFinite(margen) ? margen : MARGEN_ALERTA_DEFAULT_MIN,
        duracionEstimadaMinutos: Number.isFinite(duracion) && duracion > 0 ? duracion : null,
      };

      if (editId) {
        await rondasService.updateRonda(editId, {
          nombre: nombre.trim() || 'Ronda',
          frecuenciaMinutos: freq != null && Number.isFinite(freq) ? freq : null,
          ...agenda,
          puntos: payloadPuntos,
          actualizadoPorUid: userUid,
          actualizadoPorNombre: userName,
        });
        toast.success('Ronda actualizada');
      } else {
        await rondasService.createRonda({
          empresaId,
          clientId: objetivoSel.clientId,
          clientName: objetivoSel.clientName,
          objectiveId: objetivoSel.id,
          objectiveName: objetivoSel.name,
          nombre: nombre.trim() || 'Ronda',
          frecuenciaMinutos: freq != null && Number.isFinite(freq) ? freq : null,
          ...agenda,
          puntos: payloadPuntos,
          creadoPorUid: userUid,
          creadoPorNombre: userName,
        });
        toast.success('Ronda creada');
        resetForm();
      }
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  const desactivar = async (r: ObjetivoRonda) => {
    if (!canEdit || !r.id) return;
    if (!window.confirm(`¿Desactivar la ronda «${r.nombre}»?`)) return;
    try {
      await rondasService.softDeleteRonda(r.id, {
        actualizadoPorUid: userUid,
        actualizadoPorNombre: userName,
      });
      toast.success('Ronda desactivada');
      if (editId === r.id) resetForm();
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo desactivar');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
      <div className="xl:col-span-3 space-y-4">
        <div className="rounded-3xl border border-slate-200 bg-white shadow-sm p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide">
              {editId ? 'Editar ronda' : 'Nueva ronda'}
            </h3>
            {editId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-[11px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1"
              >
                <X size={12} /> Nueva
              </button>
            )}
          </div>

          {!canEdit && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-3 py-2">
              Tu rol solo puede ver. Para crear o editar hace falta permiso de crear/editar en Rondas.
            </p>
          )}

          <SupervisionClienteObjetivoPicker
            objectives={pickerObjectives}
            clientId={clientId}
            objectiveId={objectiveId}
            onClientChange={(id) => {
              setClientId(id);
              setObjectiveId('');
            }}
            onObjectiveChange={setObjectiveId}
          />

          <div>
            <label className="text-[10px] font-black uppercase text-slate-400 ml-1">Nombre</label>
            <input
              value={nombre}
              disabled={!canEdit}
              onChange={(e) => setNombre(e.target.value)}
              className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-slate-50 disabled:opacity-60"
            />
          </div>

          {/* Cuándo se hace / inicia / en qué */}
          <div className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-indigo-600 flex items-center gap-1.5">
              <Clock3 size={12} /> Agenda operativa
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 ml-0.5">
                  Cuándo se hace · frecuencia (min)
                </label>
                <input
                  type="number"
                  min={15}
                  step={15}
                  value={frecuenciaMinutos}
                  disabled={!canEdit}
                  onChange={(e) => setFrecuenciaMinutos(e.target.value)}
                  placeholder="Vacío = 1 / turno"
                  className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-white disabled:opacity-60"
                />
                <p className="text-[10px] text-slate-400 mt-1">Cada cuánto debe cerrar una vuelta.</p>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 ml-0.5">
                  Cuándo inicia · hora
                </label>
                <input
                  type="time"
                  value={horaInicio}
                  disabled={!canEdit}
                  onChange={(e) => setHoraInicio(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-white disabled:opacity-60"
                />
                <p className="text-[10px] text-slate-400 mt-1">Primera vuelta del turno (opcional).</p>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 ml-0.5">
                  Margen alerta (min)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={margenAlertaMinutos}
                  disabled={!canEdit}
                  onChange={(e) => setMargenAlertaMinutos(e.target.value)}
                  className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-white disabled:opacity-60"
                />
                <p className="text-[10px] text-slate-400 mt-1">Holgura sobre cada tramo / vuelta.</p>
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black uppercase text-slate-500">
                Días · vacío = todos
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {DIAS_SEMANA_RONDA.map((d) => {
                  const on = diasSemana.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setDiasSemana((prev) => toggleDia(prev, d.id))}
                      className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase border transition-all disabled:opacity-50 ${
                        on
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-500 border-slate-200 hover:border-indigo-200'
                      }`}
                    >
                      {d.corto}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black uppercase text-slate-500">
                En qué se hace · medio
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {MEDIOS_RONDA.map((m) => {
                  const on = medioDesplazamiento === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setMedioDesplazamiento(m.id)}
                      className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase border transition-all disabled:opacity-50 ${
                        on
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-white text-slate-500 border-slate-200 hover:border-emerald-200'
                      }`}
                    >
                      {m.label}
                      <span className="ml-1 opacity-70 normal-case font-bold">~{m.velocidadKmh} km/h</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Define la velocidad para estimar minutos entre puntos por GPS.
              </p>
            </div>
          </div>

          {/* Tiempos del circuito */}
          <div className="rounded-2xl border border-violet-100 bg-violet-50/40 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-black uppercase tracking-widest text-violet-700 flex items-center gap-1.5">
                <Route size={12} /> Tiempos del circuito
              </p>
              {canEdit && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => estimarTramosGps(false)}
                    className="px-2.5 py-1.5 rounded-xl border border-violet-200 bg-white text-violet-700 text-[10px] font-black uppercase"
                  >
                    Estimar vacíos
                  </button>
                  <button
                    type="button"
                    onClick={() => estimarTramosGps(true)}
                    className="px-2.5 py-1.5 rounded-xl border border-violet-300 bg-violet-600 text-white text-[10px] font-black uppercase"
                  >
                    Recalcular GPS
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-white border border-violet-100 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase text-slate-400">En puntos</p>
                <p className="text-sm font-black text-slate-800">{tiempos.minutosEnPuntos} min</p>
              </div>
              <div className="rounded-xl bg-white border border-violet-100 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase text-slate-400">Tramos</p>
                <p className="text-sm font-black text-slate-800">{tiempos.minutosDesplazamiento} min</p>
              </div>
              <div className="rounded-xl bg-white border border-violet-100 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase text-slate-400">Vuelta total</p>
                <p className="text-sm font-black text-indigo-700">{tiempos.duracionEstimadaMinutos} min</p>
              </div>
              <div className="rounded-xl bg-white border border-violet-100 px-2.5 py-2">
                <p className="text-[9px] font-black uppercase text-slate-400">Alerta vuelta</p>
                <p className="text-sm font-black text-amber-700">{tiempos.umbralAlertaVueltaMinutos} min</p>
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black uppercase text-slate-500 ml-0.5">
                Duración total (override, min) — vacío = calculada
              </label>
              <input
                type="number"
                min={1}
                value={duracionOverride}
                disabled={!canEdit}
                onChange={(e) => setDuracionOverride(e.target.value)}
                placeholder={String(tiempos.minutosEnPuntos + tiempos.minutosDesplazamiento || '')}
                className="w-full mt-1 px-3 py-2 rounded-2xl border border-slate-200 text-sm font-bold bg-white disabled:opacity-60"
              />
            </div>

            {tiempos.tramos.length > 0 && (
              <div className="space-y-1">
                {tiempos.tramos.map((t) => (
                  <div
                    key={`${t.desdePuntoId}-${t.hastaPuntoId}`}
                    className="flex items-center justify-between gap-2 text-[11px] bg-white/80 border border-violet-100 rounded-xl px-2.5 py-1.5"
                  >
                    <span className="font-bold text-slate-700 truncate">
                      {t.desdeNombre} → {t.hastaNombre}
                    </span>
                    <span className="font-black text-violet-700 whitespace-nowrap">
                      {t.minutos} min
                      {t.metros != null ? ` · ${t.metros} m` : ''}
                      <span className="text-[9px] text-slate-400 font-bold ml-1 uppercase">
                        {t.fuente === 'manual' ? 'manual' : t.fuente === 'gps_estimado' ? 'gps' : 'def'}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase text-slate-500">Puntos de control</p>
              {canEdit && (
                <button
                  type="button"
                  onClick={addPunto}
                  className="text-[11px] font-black uppercase text-indigo-600 flex items-center gap-1 hover:text-indigo-800"
                >
                  <Plus size={12} /> Punto
                </button>
              )}
            </div>

            {puntos.map((p, idx) => {
              const siguiente = puntos[(idx + 1) % puntos.length];
              return (
                <div
                  key={p.id}
                  className={`rounded-2xl border p-3 space-y-2 ${
                    p.activo === false ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-slate-200 bg-slate-50/80'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black text-slate-400 w-6">{idx + 1}</span>
                    <input
                      value={p.nombre}
                      disabled={!canEdit}
                      onChange={(e) => updatePunto(p.id, { nombre: e.target.value })}
                      className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 text-sm font-bold bg-white disabled:opacity-60"
                      placeholder="Nombre del punto"
                    />
                    {canEdit && puntos.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removePunto(p.id)}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-50"
                        title="Quitar punto"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={p.modo}
                      disabled={!canEdit}
                      onChange={(e) => updatePunto(p.id, { modo: e.target.value as ModoPuntoRonda })}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white disabled:opacity-60"
                    >
                      {MODOS.map((m) => (
                        <option key={m} value={m}>
                          {etiquetaModoPunto(m)}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => copiarQrImagen(p)}
                        className="flex-1 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase flex items-center justify-center gap-1"
                      >
                        <Copy size={12} /> Copiar imagen
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!objectiveId) {
                            toast.error('Elegí el objetivo');
                            return;
                          }
                          setStickerPunto(p);
                        }}
                        className="flex-1 py-2 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-[10px] font-black uppercase flex items-center justify-center gap-1"
                      >
                        <QrCode size={12} /> Sticker
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => updatePunto(p.id, { qrToken: nuevoQrToken() })}
                          className="px-2.5 py-2 rounded-xl border border-slate-200 text-slate-500 text-[10px] font-black"
                          title="Regenerar token"
                        >
                          <RefreshCw size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[9px] font-black uppercase text-slate-400">
                        Min en punto
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!canEdit}
                        value={p.minutosEnPunto ?? ''}
                        onChange={(e) =>
                          updatePunto(p.id, {
                            minutosEnPunto:
                              e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value)),
                          })
                        }
                        placeholder="1"
                        className="w-full mt-0.5 px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-black uppercase text-slate-400">
                        Min hasta {siguiente?.nombre || 'siguiente'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!canEdit || puntos.length < 2}
                        value={p.minutosHastaSiguiente ?? ''}
                        onChange={(e) =>
                          updatePunto(p.id, {
                            minutosHastaSiguiente:
                              e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value)),
                          })
                        }
                        placeholder="auto / GPS"
                        className="w-full mt-0.5 px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {p.modo !== 'qr' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        disabled={!canEdit}
                        value={
                          coordsDraft[p.id] !== undefined
                            ? coordsDraft[p.id]
                            : formatearCoordenadas(p.lat, p.lng)
                        }
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCoordsDraft((prev) => ({ ...prev, [p.id]: raw }));
                          const par = parseCoordenadasPegadas(raw);
                          if (par) {
                            updatePunto(p.id, { lat: par.lat, lng: par.lng });
                          } else if (!raw.trim()) {
                            updatePunto(p.id, { lat: null, lng: null });
                          }
                        }}
                        onPaste={(e) => {
                          const raw = e.clipboardData.getData('text');
                          if (!parseCoordenadasPegadas(raw)) return;
                          e.preventDefault();
                          aplicarCoordsPunto(p.id, raw, { toastOk: true });
                        }}
                        onBlur={() => {
                          const raw = coordsDraft[p.id];
                          if (raw == null) return;
                          if (!raw.trim()) {
                            updatePunto(p.id, { lat: null, lng: null });
                            setCoordsDraft((prev) => ({ ...prev, [p.id]: '' }));
                            return;
                          }
                          if (!parseCoordenadasPegadas(raw)) {
                            toast.error('Usá el formato lat, lng (ej. -31.44, -64.35)');
                            setCoordsDraft((prev) => ({
                              ...prev,
                              [p.id]: formatearCoordenadas(p.lat, p.lng),
                            }));
                          }
                        }}
                        placeholder="Pegá lat, lng  (−31.44, −64.35)"
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-mono bg-white disabled:opacity-60"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-0.5">
                          <span className="text-[10px] font-black uppercase text-slate-400 ml-0.5">
                            Radio GPS (m)
                          </span>
                          <input
                            type="number"
                            min={1}
                            disabled={!canEdit}
                            value={p.radioM}
                            onChange={(e) =>
                              updatePunto(p.id, {
                                radioM:
                                  Number(e.target.value) > 0
                                    ? Number(e.target.value)
                                    : RADIO_PUNTO_DEFAULT_M,
                              })
                            }
                            placeholder="ej. 25"
                            title="Metros de tolerancia para marcar por GPS. Este valor es el que usa la App."
                            className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white disabled:opacity-60"
                          />
                        </label>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => usarGpsObjetivo(p.id)}
                            className="self-end py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase flex items-center justify-center gap-1"
                          >
                            <MapPin size={12} /> GPS obj.
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <p className="text-[10px] text-slate-400 font-mono truncate">
                    token {p.qrToken}
                  </p>
                </div>
              );
            })}
          </div>

          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className="w-full py-3.5 rounded-2xl bg-indigo-600 text-white text-sm font-black uppercase shadow-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.99]"
            >
              {saving ? <RefreshCw size={16} className="animate-spin" /> : <Plus size={16} />}
              {editId ? 'Guardar cambios' : 'Crear ronda'}
            </button>
          )}
        </div>
      </div>

      <div className="xl:col-span-2 space-y-3">
        <p className="text-[10px] font-black uppercase text-slate-400 px-1">Rondas activas</p>
        {!rondas.length ? (
          <div className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-400">
            Ninguna ronda todavía.
          </div>
        ) : (
          rondas.map((r) => {
            const t = resumenTiemposRonda(r);
            return (
              <div
                key={r.id}
                className="rounded-2xl border border-slate-200 bg-white shadow-sm p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase text-slate-400 truncate">
                      {r.clientName}
                    </p>
                    <p className="text-sm font-black text-slate-900 truncate">{r.objectiveName}</p>
                    <p className="text-xs font-bold text-indigo-700 mt-0.5 flex items-center gap-1">
                      <Navigation size={12} /> {r.nombre}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {puntosActivos(r).length} puntos
                  {r.frecuenciaMinutos ? ` · cada ${r.frecuenciaMinutos} min` : ' · 1 vuelta/turno'}
                  {r.horaInicio ? ` · inicia ${r.horaInicio}` : ''}
                  {` · ~${t.duracionEstimadaMinutos} min/vuelta`}
                </p>
                <p className="text-[10px] text-slate-400">
                  {etiquetaDiasRonda(r.diasSemana)} · {etiquetaMedioRonda(r.medioDesplazamiento)}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => loadRonda(r)}
                    className="flex-1 py-2 rounded-xl border border-slate-200 text-[10px] font-black uppercase text-slate-600 hover:bg-slate-50"
                  >
                    Abrir
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => desactivar(r)}
                      className="px-3 py-2 rounded-xl border border-rose-200 text-rose-600 text-[10px] font-black uppercase hover:bg-rose-50"
                    >
                      Baja
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {stickerPunto && objectiveId && (
        <RondaQrSticker
          empresaId={empresaId}
          objectiveId={objectiveId}
          objectiveName={objetivoSel?.name || 'Objetivo'}
          rondaNombre={nombre.trim() || 'Ronda'}
          puntoId={stickerPunto.id}
          puntoNombre={stickerPunto.nombre}
          qrToken={stickerPunto.qrToken}
          onClose={() => setStickerPunto(null)}
        />
      )}
    </div>
  );
}
