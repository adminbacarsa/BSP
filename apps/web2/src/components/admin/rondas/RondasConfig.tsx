import React, { useMemo, useState } from 'react';
import {
  Copy, MapPin, Navigation, Plus, QrCode, RefreshCw, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import SupervisionClienteObjetivoPicker from '@/components/admin/supervision/SupervisionClienteObjetivoPicker';
import type { SupervisorObjective } from '@/hooks/useSupervisorScope';
import RondaQrSticker from '@/components/admin/rondas/RondaQrSticker';
import {
  crearPuntoRondaDraft,
  etiquetaModoPunto,
  formatearCoordenadas,
  nuevoQrToken,
  parseCoordenadasPegadas,
  puntosActivos,
  RADIO_PUNTO_DEFAULT_M,
} from '@/lib/rondas/rondasLogic';
import { copiarImagenQrRonda } from '@/lib/rondas/rondaQrImagen';
import type { ModoPuntoRonda, ObjetivoRonda, PuntoRonda } from '@/lib/rondas/rondasTypes';
import { rondasService, type ObjetivoLiteRonda } from '@/services/rondasService';

const MODOS: ModoPuntoRonda[] = ['qr_o_gps', 'qr', 'gps', 'qr_y_gps'];

function emptyDraft(orden = 1): PuntoRonda {
  return crearPuntoRondaDraft({ nombre: `Punto ${orden}` }, orden);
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
  const [puntos, setPuntos] = useState<PuntoRonda[]>([emptyDraft(1)]);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [stickerPunto, setStickerPunto] = useState<PuntoRonda | null>(null);
  /** Texto libre de coords mientras se pega/edita (evita pelear con lat/lng ya parseados). */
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

  const resetForm = () => {
    setEditId(null);
    setNombre('Ronda perímetro');
    setFrecuenciaMinutos('120');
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

    setSaving(true);
    try {
      const freq = frecuenciaMinutos.trim() === '' ? null : Number(frecuenciaMinutos);
      const payloadPuntos = puntos.map((p, i) => ({
        ...p,
        orden: i + 1,
        nombre: p.nombre.trim() || `Punto ${i + 1}`,
        qrToken: p.qrToken || nuevoQrToken(),
      }));

      if (editId) {
        await rondasService.updateRonda(editId, {
          nombre: nombre.trim() || 'Ronda',
          frecuenciaMinutos: freq != null && Number.isFinite(freq) ? freq : null,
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-black uppercase text-slate-400 ml-1">Nombre</label>
              <input
                value={nombre}
                disabled={!canEdit}
                onChange={(e) => setNombre(e.target.value)}
                className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-slate-50 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="text-[10px] font-black uppercase text-slate-400 ml-1">
                Frecuencia (min) — vacío = 1 vuelta/turno
              </label>
              <input
                type="number"
                min={15}
                step={15}
                value={frecuenciaMinutos}
                disabled={!canEdit}
                onChange={(e) => setFrecuenciaMinutos(e.target.value)}
                placeholder="Ej. 120"
                className="w-full mt-1 px-3 py-2.5 rounded-2xl border border-slate-200 text-sm font-bold bg-slate-50 disabled:opacity-60"
              />
            </div>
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

            {puntos.map((p, idx) => (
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
                      <input
                        type="number"
                        disabled={!canEdit}
                        value={p.radioM}
                        onChange={(e) =>
                          updatePunto(p.id, {
                            radioM: Number(e.target.value) > 0 ? Number(e.target.value) : RADIO_PUNTO_DEFAULT_M,
                          })
                        }
                        placeholder="Radio m"
                        className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white disabled:opacity-60"
                      />
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => usarGpsObjetivo(p.id)}
                          className="py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase flex items-center justify-center gap-1"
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
            ))}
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
          rondas.map((r) => (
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
          ))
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
