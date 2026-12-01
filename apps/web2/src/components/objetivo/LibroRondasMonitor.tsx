import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Navigation, RefreshCw } from 'lucide-react';
import {
  etiquetaEstadoCumplimiento,
  etiquetaMedioRonda,
  puntosActivos,
  resumenCumplimientoRonda,
  tonoEstadoCumplimiento,
} from '@/lib/rondas/rondasLogic';
import type { MarcaRondaLite } from '@/lib/rondas/rondasTypes';
import { fechaDe } from '@/lib/libroGuardia/libroGuardia';
import { rondasService, type ObjetivoRondaDoc } from '@/services/rondasService';

const TONO_CLS = {
  slate: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600',
  amber: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
} as const;

export type MarcaLibroRonda = {
  id: string;
  rondaId?: string;
  puntoRondaId?: string;
  puntoRondaNombre?: string;
  rondaNombre?: string;
  validacion?: string;
  canal?: string;
  empleadoNombre?: string;
  createdAt?: unknown;
  text?: string;
};

function fmtHora(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function fmtDiaHora(ms: number): string {
  return new Date(ms).toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Monitor de rondas en el Libro (PC del puesto): solo lectura.
 * Las marcas se hacen desde App o WhatsApp.
 */
export default function LibroRondasMonitor({
  empresaId,
  objectiveId,
  marcasLibro,
}: {
  empresaId: string;
  objectiveId: string;
  marcasLibro: MarcaLibroRonda[];
}) {
  const [rondas, setRondas] = useState<ObjetivoRondaDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setLoading(true);
    return rondasService.subscribeRondasObjetivo(empresaId, objectiveId, (items) => {
      setRondas(items);
      setLoading(false);
    });
  }, [empresaId, objectiveId]);

  const marcas: MarcaRondaLite[] = useMemo(
    () =>
      marcasLibro
        .map((e) => {
          const createdAtMs = fechaDe(e.createdAt)?.getTime() ?? 0;
          return {
            puntoRondaId: e.puntoRondaId,
            rondaId: e.rondaId,
            objectiveId,
            createdAtMs,
            validacion: e.validacion,
          } satisfies MarcaRondaLite;
        })
        .filter((m) => m.createdAtMs > 0)
        .sort((a, b) => b.createdAtMs - a.createdAtMs),
    [marcasLibro, objectiveId],
  );

  const ordenadasLibro = useMemo(
    () =>
      [...marcasLibro]
        .map((e) => ({ e, ms: fechaDe(e.createdAt)?.getTime() ?? 0 }))
        .filter((x) => x.ms > 0)
        .sort((a, b) => b.ms - a.ms),
    [marcasLibro],
  );

  if (loading) {
    return (
      <div className="rounded-2xl border border-violet-100 dark:border-violet-800 bg-violet-50/50 dark:bg-violet-950/30 px-3 py-4 text-xs font-bold text-violet-600 dark:text-violet-300 flex items-center gap-2">
        <RefreshCw size={14} className="animate-spin" /> Cargando rondas…
      </div>
    );
  }

  if (!rondas.length) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 px-4 py-3 text-[11px] text-slate-500 dark:text-slate-400">
        Este objetivo no tiene circuito configurado. Se arma en Admin → Rondas → Configurar.
        El guardia marca desde la App o WhatsApp; acá solo se ven las marcas.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2 px-0.5">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-violet-600 dark:text-violet-300">
            Rondas del objetivo
          </p>
          <p className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mt-0.5">
            Solo monitor · se marcan desde App o WhatsApp
          </p>
        </div>
        <Navigation size={16} className="text-violet-400 shrink-0 mt-0.5" />
      </div>

      {rondas.map((ronda) => {
        const res = resumenCumplimientoRonda({ ronda, marcas, nowMs });
        const tono = tonoEstadoCumplimiento(res.estado);
        const activos = puntosActivos(ronda);
        const freq = ronda.frecuenciaMinutos;
        return (
          <article
            key={ronda.id}
            className="rounded-2xl border border-violet-200 dark:border-violet-800 bg-white/90 dark:bg-slate-900/80 p-3 shadow-sm space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div className="min-w-0">
                <p className="text-sm font-black text-slate-800 dark:text-slate-100 truncate">{ronda.nombre}</p>
                <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mt-0.5">
                  {freq != null && freq > 0 ? `Cada ${freq} min` : '1 vuelta / turno'}
                  {ronda.medioDesplazamiento ? ` · ${etiquetaMedioRonda(ronda.medioDesplazamiento)}` : ''}
                  {` · ${activos.length} puntos`}
                </p>
              </div>
              <span className={`text-[10px] font-black px-2.5 py-1 rounded-full border ${TONO_CLS[tono]}`}>
                {etiquetaEstadoCumplimiento(res.estado)}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-[10px] font-bold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700">
                Hechos {res.puntosHechos}/{res.puntosActivos}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700">
                <Clock size={10} /> Última {fmtHora(res.ultimaMarcaMs)}
              </span>
              {res.faltan.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-800 text-amber-700 dark:text-amber-300">
                  Faltan: {res.faltan.join(', ')}
                </span>
              )}
            </div>
          </article>
        );
      })}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/80 overflow-hidden shadow-sm">
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
            Marcas registradas
          </p>
          <span className="text-[10px] font-bold text-slate-400">{ordenadasLibro.length}</span>
        </div>
        {ordenadasLibro.length === 0 ? (
          <p className="px-3 py-6 text-center text-[11px] text-slate-400 dark:text-slate-500">
            Todavía no hay marcas en esta ventana. El guardia inicia con la App o enviando «ronda» por WhatsApp.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {ordenadasLibro.map(({ e, ms }) => (
              <li key={e.id} className="px-3 py-2.5 flex items-start gap-3">
                <div className="w-12 shrink-0 text-right">
                  <p className="text-xs font-black text-slate-800 dark:text-slate-100 tabular-nums">{fmtHora(ms)}</p>
                  <p className="text-[9px] text-slate-400 tabular-nums">{fmtDiaHora(ms).slice(0, 5)}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                    {e.puntoRondaNombre || e.text || 'Punto'}
                  </p>
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                    {[e.rondaNombre, e.empleadoNombre, e.validacion, e.canal]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
