import React, { useMemo } from 'react';
import { MapPin, Navigation, RefreshCw } from 'lucide-react';
import RondaCircuitoStepper from '@/components/admin/rondas/RondaCircuitoStepper';
import {
  etiquetaDiasRonda,
  etiquetaMedioRonda,
  etiquetaEstadoCumplimiento,
  evaluarDemoraRonda,
  puntosActivos,
  resumenCumplimientoRonda,
  resumenTiemposRonda,
  tonoEstadoCumplimiento,
} from '@/lib/rondas/rondasLogic';
import type { MarcaRondaLite, ObjetivoRonda } from '@/lib/rondas/rondasTypes';
import type { ObjetivoLiteRonda } from '@/services/rondasService';

const TONO_CLS = {
  slate: 'bg-slate-100 text-slate-600 border-slate-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
} as const;

function fmtHora(ms: number | null): string {
  if (ms == null) return '—';
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export default function RondasTablero({
  objectives,
  rondas,
  marcas,
  nowMs,
  loading,
  filtro,
  onFiltro,
}: {
  objectives: ObjetivoLiteRonda[];
  rondas: ObjetivoRonda[];
  marcas: MarcaRondaLite[];
  nowMs: number;
  loading?: boolean;
  filtro: string;
  onFiltro: (v: string) => void;
}) {
  const rows = useMemo(() => {
    const porObj = new Map<string, ObjetivoRonda[]>();
    for (const r of rondas) {
      if (!r.activo) continue;
      const list = porObj.get(r.objectiveId) || [];
      list.push(r);
      porObj.set(r.objectiveId, list);
    }

    const q = filtro.trim().toLowerCase();
    const out: {
      objective: ObjetivoLiteRonda;
      rondasObj: ObjetivoRonda[];
      key: string;
    }[] = [];

    for (const objective of objectives) {
      const rondasObj = porObj.get(objective.id) || [];
      if (!rondasObj.length) continue;
      const hay = `${objective.clientName} ${objective.name} ${rondasObj.map((r) => r.nombre).join(' ')}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      out.push({ objective, rondasObj, key: objective.id });
    }

    for (const [objectiveId, rondasObj] of porObj) {
      if (objectives.some((o) => o.id === objectiveId)) continue;
      const objective: ObjetivoLiteRonda = {
        id: objectiveId,
        name: rondasObj[0]?.objectiveName || objectiveId,
        clientId: rondasObj[0]?.clientId || '',
        clientName: rondasObj[0]?.clientName || '—',
      };
      const hay = `${objective.clientName} ${objective.name}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      out.push({ objective, rondasObj, key: `orphan-${objectiveId}` });
    }

    out.sort((a, b) =>
      `${a.objective.clientName} ${a.objective.name}`.localeCompare(
        `${b.objective.clientName} ${b.objective.name}`,
        'es',
      ),
    );
    return out;
  }, [objectives, rondas, filtro]);

  const contadores = useMemo(() => {
    let alDia = 0;
    let atencion = 0;
    let pendientes = 0;
    for (const row of rows) {
      for (const r of row.rondasObj) {
        const res = resumenCumplimientoRonda({ ronda: r, marcas, nowMs });
        const demora = evaluarDemoraRonda({ ronda: r, marcas, nowMs });
        if (demora || res.estado === 'ATRASADA' || res.estado === 'INCOMPLETA') atencion++;
        else if (res.estado === 'AL_DIA') alDia++;
        else if (res.estado === 'PENDIENTE' || res.estado === 'EN_CURSO' || res.estado === 'SIN_PUNTOS') {
          pendientes++;
        }
      }
    }
    return { alDia, atencion, pendientes, total: rows.length };
  }, [rows, marcas, nowMs]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-slate-400 text-sm font-bold">
        <RefreshCw size={16} className="animate-spin" /> Cargando tablero…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm p-3">
          <p className="text-[10px] font-black uppercase text-slate-400">Objetivos con ronda</p>
          <p className="text-2xl font-black text-slate-800 mt-1">{contadores.total}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 shadow-sm p-3">
          <p className="text-[10px] font-black uppercase text-emerald-600">Al día</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{contadores.alDia}</p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 shadow-sm p-3">
          <p className="text-[10px] font-black uppercase text-amber-600">Pendiente / curso</p>
          <p className="text-2xl font-black text-amber-700 mt-1">{contadores.pendientes}</p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/80 shadow-sm p-3">
          <p className="text-[10px] font-black uppercase text-rose-600">Atrasada / demora</p>
          <p className="text-2xl font-black text-rose-700 mt-1">{contadores.atencion}</p>
        </div>
      </div>

      <input
        value={filtro}
        onChange={(e) => onFiltro(e.target.value)}
        placeholder="Buscar cliente u objetivo…"
        className="w-full px-4 py-3 rounded-2xl border border-slate-200 bg-white text-sm font-medium shadow-sm outline-none focus:border-indigo-400"
      />

      {!rows.length ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center">
          <Navigation className="mx-auto text-slate-300 mb-3" size={28} />
          <p className="text-sm font-bold text-slate-600">Todavía no hay rondas activas</p>
          <p className="text-xs text-slate-400 mt-1">
            Creá una en la solapa Configurar (puntos con QR o GPS).
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(({ objective, rondasObj, key }) => (
            <div
              key={key}
              className="rounded-3xl border border-slate-200 bg-white shadow-sm overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    {objective.clientName}
                  </p>
                  <h3 className="text-sm font-black text-slate-900 truncate">{objective.name}</h3>
                  {objective.address && (
                    <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                      <MapPin size={10} /> {objective.address}
                    </p>
                  )}
                </div>
              </div>
              <div className="divide-y divide-slate-50">
                {rondasObj.map((ronda) => {
                  const res = resumenCumplimientoRonda({ ronda, marcas, nowMs });
                  const tiempos = resumenTiemposRonda(ronda);
                  const demora = evaluarDemoraRonda({ ronda, marcas, nowMs });
                  const tono = demora ? 'rose' : tonoEstadoCumplimiento(res.estado);
                  const activos = puntosActivos(ronda);
                  const marcasObj = marcas.filter((m) => m.objectiveId === ronda.objectiveId);
                  return (
                    <div key={ronda.id || ronda.nombre} className="px-4 py-3 space-y-1">
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-slate-800">{ronda.nombre}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {res.puntosHechos}/{res.puntosActivos} puntos
                            {ronda.frecuenciaMinutos
                              ? ` · cada ${ronda.frecuenciaMinutos} min`
                              : ' · 1 vuelta / turno'}
                            {ronda.horaInicio ? ` · inicia ${ronda.horaInicio}` : ''}
                            {` · ~${tiempos.duracionEstimadaMinutos} min/vuelta`}
                            {' · '}última {fmtHora(res.ultimaMarcaMs)}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            {etiquetaDiasRonda(ronda.diasSemana)} · {etiquetaMedioRonda(ronda.medioDesplazamiento)}
                          </p>
                          {demora && (
                            <p className="text-[11px] font-bold text-rose-700 mt-1 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5 inline-block">
                              {demora.mensaje}
                            </p>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase ${TONO_CLS[tono]}`}
                        >
                          {demora ? 'Demora' : etiquetaEstadoCumplimiento(res.estado)}
                        </span>
                      </div>

                      {activos.length > 0 && (
                        <RondaCircuitoStepper
                          ronda={ronda}
                          marcas={marcasObj}
                          nowMs={nowMs}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
