import React, { useMemo } from 'react';
import { Check, MapPin } from 'lucide-react';
import {
  puntosActivos,
  resumenTiemposRonda,
  umbralAlertaTramoMin,
} from '@/lib/rondas/rondasLogic';
import type { MarcaRondaLite, ObjetivoRonda } from '@/lib/rondas/rondasTypes';

function fmtHora(ms: number | null | undefined): string {
  if (ms == null) return '';
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export default function RondaCircuitoStepper({
  ronda,
  marcas,
  nowMs,
}: {
  ronda: ObjetivoRonda;
  marcas: readonly MarcaRondaLite[];
  nowMs: number;
}) {
  const activos = useMemo(() => puntosActivos(ronda), [ronda]);
  const tiempos = useMemo(() => resumenTiemposRonda(ronda), [ronda]);

  const { hechos, ultimaPorPunto, primerPendienteId, demoraEn } = useMemo(() => {
    const freqMin = ronda.frecuenciaMinutos;
    const ventanaMs =
      freqMin != null && Number(freqMin) > 0
        ? Number(freqMin) * 60_000
        : tiempos.umbralAlertaVueltaMinutos * 60_000;
    const desdeMs = nowMs - Math.max(ventanaMs, 60_000);

    const hechosSet = new Set<string>();
    const ultima = new Map<string, number>();
    for (const m of marcas) {
      if (m.objectiveId !== ronda.objectiveId) continue;
      if (m.rondaId && ronda.id && m.rondaId !== ronda.id) continue;
      const pid = String(m.puntoRondaId || '').trim();
      if (!pid) continue;
      if (m.createdAtMs < desdeMs) continue;
      if (!activos.some((p) => p.id === pid)) continue;
      hechosSet.add(pid);
      const prev = ultima.get(pid) || 0;
      if (m.createdAtMs > prev) ultima.set(pid, m.createdAtMs);
    }

    let pendiente: string | null = null;
    for (const p of activos) {
      if (!hechosSet.has(p.id)) {
        pendiente = p.id;
        break;
      }
    }

    let demora: string | null = null;
    if (pendiente) {
      const idx = activos.findIndex((p) => p.id === pendiente);
      if (idx > 0) {
        const prev = activos[idx - 1];
        const prevAt = ultima.get(prev.id);
        const umbral = umbralAlertaTramoMin(ronda, prev.id);
        if (prevAt != null && umbral != null && nowMs - prevAt > umbral * 60_000) {
          demora = pendiente;
        }
      } else if (idx === 0 && hechosSet.size === 0) {
        // sin marcas: demora de inicio si pasó umbral desde horaInicio no la resolvemos acá sin turno
      }
    }

    return {
      hechos: hechosSet,
      ultimaPorPunto: ultima,
      primerPendienteId: pendiente,
      demoraEn: demora,
    };
  }, [activos, marcas, nowMs, ronda, tiempos.umbralAlertaVueltaMinutos]);

  if (!activos.length) {
    return (
      <p className="text-[11px] text-slate-400 mt-2">Sin puntos activos en el circuito.</p>
    );
  }

  return (
    <div className="mt-3 overflow-x-auto pb-1">
      <div className="flex items-start min-w-max px-1">
        {activos.map((p, idx) => {
          const hecho = hechos.has(p.id);
          const esActual = !hecho && p.id === primerPendienteId;
          const demorado = esActual && demoraEn === p.id;
          const tramo = tiempos.tramos.find((t) => t.desdePuntoId === p.id);

          // Verde = hecho a tiempo · Amarillo = siguiente / en ventana · Rojo = demora de tramo
          let circleCls =
            'bg-slate-200 text-slate-500 border-slate-300 shadow-sm';
          if (hecho) circleCls = 'bg-emerald-500 text-white border-emerald-500 shadow-md shadow-emerald-500/30';
          else if (demorado) circleCls = 'bg-rose-500 text-white border-rose-500 shadow-md shadow-rose-500/30 animate-pulse';
          else if (esActual) circleCls = 'bg-amber-400 text-amber-950 border-amber-500 shadow-md shadow-amber-400/40';

          let lineCls = 'bg-slate-200';
          if (hecho && idx < activos.length - 1) {
            if (hechos.has(activos[idx + 1].id)) lineCls = 'bg-emerald-400';
            else if (demoraEn === activos[idx + 1].id) lineCls = 'bg-rose-400';
            else if (activos[idx + 1].id === primerPendienteId) lineCls = 'bg-amber-300';
          }

          return (
            <div key={p.id} className="flex items-start">
              <div className="flex flex-col items-center w-[4.5rem] sm:w-[5.5rem]">
                <div
                  className={`w-9 h-9 rounded-full border-2 flex items-center justify-center ${circleCls}`}
                  title={p.nombre}
                >
                  {hecho ? <Check size={16} strokeWidth={3} /> : <MapPin size={14} />}
                </div>
                <p
                  className={`mt-1.5 text-[10px] font-black text-center leading-tight line-clamp-2 px-0.5 ${
                    hecho
                      ? 'text-emerald-700'
                      : demorado
                        ? 'text-rose-700'
                        : esActual
                          ? 'text-amber-800'
                          : 'text-slate-500'
                  }`}
                >
                  {p.nombre}
                </p>
                <p className="text-[9px] font-bold text-slate-400 mt-0.5">
                  {hecho
                    ? fmtHora(ultimaPorPunto.get(p.id))
                    : esActual
                      ? demorado
                        ? ' demora'
                        : 'siguiente'
                      : tramo
                        ? `+${tramo.minutos}′`
                        : '—'}
                </p>
              </div>
              {idx < activos.length - 1 && (
                <div className="pt-[1.05rem] w-6 sm:w-10 flex-shrink-0">
                  <div className={`h-1 rounded-full ${lineCls}`} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
