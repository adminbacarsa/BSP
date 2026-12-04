import React, { useMemo, useState } from 'react';
import { ChevronDown, MapPin, Navigation, RefreshCw, User } from 'lucide-react';
import RondaCircuitoStepper from '@/components/admin/rondas/RondaCircuitoStepper';
import {
  clasificarAgendaRonda,
  etiquetaDiasRonda,
  etiquetaMedioRonda,
  etiquetaEstadoCumplimiento,
  evaluarDemoraRonda,
  puntosActivos,
  resumenCumplimientoRonda,
  resumenTiemposRonda,
  tonoEstadoCumplimiento,
} from '@/lib/rondas/rondasLogic';
import type {
  MarcaRondaLite,
  ObjetivoRonda,
  SesionActivaTablero,
  SesionHistorialTablero,
} from '@/lib/rondas/rondasTypes';
import type { ObjetivoLiteRonda } from '@/services/rondasService';

const TONO_BADGE = {
  slate: 'bg-slate-100 text-slate-600 border-slate-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-300',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  rose: 'bg-rose-50 text-rose-800 border-rose-300',
  indigo: 'bg-indigo-50 text-indigo-800 border-indigo-300',
} as const;

/** Superficie de la tarjeta colapsada: verde / amarillo / rojo (indigo → ámbar = en curso). */
const TONO_CARD = {
  slate: 'border-slate-200 bg-white',
  amber: 'border-amber-300 bg-amber-50/90 shadow-amber-100/80',
  emerald: 'border-emerald-300 bg-emerald-50/90 shadow-emerald-100/80',
  rose: 'border-rose-300 bg-rose-50/90 shadow-rose-100/80',
  indigo: 'border-amber-300 bg-amber-50/90 shadow-amber-100/80',
} as const;

function fmtHora(ms: number | null): string {
  if (ms == null || ms <= 0) return '—';
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function tonoTablero(
  estado: ReturnType<typeof resumenCumplimientoRonda>['estado'],
  demora: boolean,
  porIniciar = false,
): keyof typeof TONO_CARD {
  if (demora) return 'rose';
  if (porIniciar) return 'amber';
  const t = tonoEstadoCumplimiento(estado);
  if (t === 'indigo') return 'amber';
  return t;
}

function esSesionIncompleta(estado: string): boolean {
  const e = String(estado || '').toUpperCase();
  return e === 'INCOMPLETA' || e === 'CANCELADA' || e === 'VENCIDA';
}

function etiquetaSesionLog(estado: string): string {
  const e = String(estado || '').toUpperCase();
  if (e === 'COMPLETA') return 'Completa';
  if (e === 'ACTIVA') return 'En curso';
  if (esSesionIncompleta(e)) return 'Incompleta';
  return e || '—';
}

function tonoSesionLog(estado: string): keyof typeof TONO_BADGE {
  const e = String(estado || '').toUpperCase();
  if (e === 'COMPLETA') return 'emerald';
  if (e === 'ACTIVA') return 'indigo';
  if (esSesionIncompleta(e)) return 'rose';
  return 'slate';
}

export default function RondasTablero({
  objectives,
  rondas,
  marcas,
  sesionesActivas = [],
  sesionesHistorial = [],
  nowMs,
  loading,
  filtro,
  onFiltro,
}: {
  objectives: ObjetivoLiteRonda[];
  rondas: ObjetivoRonda[];
  marcas: MarcaRondaLite[];
  sesionesActivas?: SesionActivaTablero[];
  sesionesHistorial?: SesionHistorialTablero[];
  nowMs: number;
  loading?: boolean;
  filtro: string;
  onFiltro: (v: string) => void;
}) {
  const [abiertas, setAbiertas] = useState<Record<string, boolean>>({});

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
        const agenda = clasificarAgendaRonda({ ronda: r, marcas, nowMs });
        const rid = String(r.id || '');
        const ultimaSesion = sesionesHistorial
          .filter((s) => s.rondaId === rid)
          .sort((a, b) => b.startedAtMs - a.startedAtMs)[0];
        const incompletaReciente =
          !!ultimaSesion
          && esSesionIncompleta(String(ultimaSesion.estado))
          && !sesionesActivas.some((s) => s.rondaId === rid && s.expiresAtMs > nowMs);
        if (demora || res.estado === 'ATRASADA' || res.estado === 'INCOMPLETA' || incompletaReciente) {
          atencion++;
        } else if (res.estado === 'AL_DIA') alDia++;
        else if (
          agenda.porIniciar
          || res.estado === 'PENDIENTE'
          || res.estado === 'EN_CURSO'
          || res.estado === 'SIN_PUNTOS'
        ) {
          pendientes++;
        }
      }
    }
    return { alDia, atencion, pendientes, total: rows.length };
  }, [rows, marcas, nowMs, sesionesHistorial, sesionesActivas]);

  const toggleRonda = (id: string) => {
    setAbiertas((prev) => ({ ...prev, [id]: !prev[id] }));
  };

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
                <p className="text-[10px] font-bold text-slate-400">
                  {rondasObj.length} circuito{rondasObj.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="p-3 space-y-2">
                {rondasObj.map((ronda) => {
                  const rid = String(ronda.id || ronda.nombre);
                  const res = resumenCumplimientoRonda({ ronda, marcas, nowMs });
                  const tiempos = resumenTiemposRonda(ronda);
                  const demora = evaluarDemoraRonda({ ronda, marcas, nowMs });
                  const agenda = clasificarAgendaRonda({ ronda, marcas, nowMs });
                  const activos = puntosActivos(ronda);
                  const marcasObj = marcas.filter((m) => m.objectiveId === ronda.objectiveId);
                  const abierta = !!abiertas[rid];
                  const quienes = sesionesActivas
                    .filter(
                      (s) =>
                        s.rondaId === String(ronda.id || '')
                        && s.expiresAtMs > nowMs,
                    )
                    .sort((a, b) => b.startedAtMs - a.startedAtMs);

                  const historialRonda = sesionesHistorial
                    .filter((s) => s.rondaId === String(ronda.id || ''))
                    .sort((a, b) => b.startedAtMs - a.startedAtMs)
                    .slice(0, 8);

                  const ultimaCerrada = historialRonda.find((s) => String(s.estado) !== 'ACTIVA');
                  const incompletaReciente =
                    !quienes.length
                    && !!ultimaCerrada
                    && esSesionIncompleta(String(ultimaCerrada.estado));

                  let tono = tonoTablero(res.estado, !!demora, agenda.porIniciar);
                  let etiqueta = demora
                    ? 'Demora'
                    : agenda.porIniciar
                      ? 'Por iniciar'
                      : etiquetaEstadoCumplimiento(res.estado);
                  // Vuelta actual OK (completa o en curso con puntos) → no pisar con incompleta vieja.
                  if (
                    incompletaReciente
                    && !demora
                    && !agenda.porIniciar
                    && res.estado !== 'AL_DIA'
                    && res.estado !== 'ATRASADA'
                    && res.estado !== 'EN_CURSO'
                  ) {
                    tono = 'rose';
                    etiqueta = 'Incompleta';
                  }

                  let quienTxt = quienes
                    .map((s) => s.empleadoNombre)
                    .filter(Boolean)
                    .join(' · ');
                  // Sin sesión ACTIVA: última marca del circuito (libro) si está EN_CURSO.
                  if (!quienTxt && (res.estado === 'EN_CURSO' || demora || incompletaReciente)) {
                    if (ultimaCerrada?.empleadoNombre) {
                      quienTxt = ultimaCerrada.empleadoNombre;
                    } else {
                      const ultimaConNombre = marcas
                        .filter(
                          (m) =>
                            m.rondaId === String(ronda.id || '')
                            && m.empleadoNombre
                            && m.createdAtMs > 0,
                        )
                        .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
                      if (ultimaConNombre?.empleadoNombre) {
                        quienTxt = ultimaConNombre.empleadoNombre;
                      }
                    }
                  }

                  return (
                    <div
                      key={rid}
                      className={`rounded-2xl border shadow-sm overflow-hidden transition-colors ${TONO_CARD[tono]}`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleRonda(rid)}
                        className="w-full text-left px-3.5 py-3 flex flex-wrap items-center gap-3 hover:brightness-[0.98] active:scale-[0.995] transition-all"
                        aria-expanded={abierta}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-black text-slate-900">{ronda.nombre}</p>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${TONO_BADGE[tono]}`}
                            >
                              {etiqueta}
                            </span>
                          </div>
                          {quienTxt ? (
                            <p className="text-[12px] font-bold text-indigo-700 mt-1 flex items-center gap-1.5">
                              <User size={12} className="flex-shrink-0" />
                              {quienTxt}
                              {quienes[0]?.canalInicio
                                ? ` · ${String(quienes[0].canalInicio).toUpperCase()}`
                                : ultimaCerrada?.canalInicio
                                  ? ` · ${String(ultimaCerrada.canalInicio).toUpperCase()}`
                                  : ''}
                            </p>
                          ) : null}
                          <p className="text-[11px] text-slate-600 mt-0.5 font-medium">
                            {res.puntosHechos}/{res.puntosActivos} puntos
                            {ronda.frecuenciaMinutos
                              ? ` · cada ${ronda.frecuenciaMinutos} min`
                              : ' · 1 vuelta / turno'}
                            {ronda.horaInicio ? ` · inicia ${ronda.horaInicio}` : ''}
                            {ronda.frecuenciaMinutos && (res.vueltasEsperadas ?? 0) >= 0
                              ? ` · ${res.vueltasHechas ?? 0}/${res.vueltasEsperadas ?? 0} vueltas`
                              : ''}
                            {(res.vueltasNoRealizadas ?? 0) > 0
                              ? ` · ${res.vueltasNoRealizadas} no hecha${(res.vueltasNoRealizadas ?? 0) === 1 ? '' : 's'}`
                              : ''}
                            {res.proximaVueltaMs
                              ? ` · próxima ${fmtHora(res.proximaVueltaMs)}`
                              : ''}
                            {` · ~${tiempos.duracionEstimadaMinutos} min/vuelta`}
                            {' · '}última {fmtHora(res.ultimaMarcaMs)}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {etiquetaDiasRonda(ronda.diasSemana)} ·{' '}
                            {etiquetaMedioRonda(ronda.medioDesplazamiento)}
                          </p>
                        </div>
                        <ChevronDown
                          size={18}
                          className={`flex-shrink-0 text-slate-500 transition-transform ${abierta ? 'rotate-180' : ''}`}
                        />
                      </button>

                      {abierta && (
                        <div className="px-3.5 pb-3.5 border-t border-black/5 bg-white/70">
                          {demora && (
                            <p className="text-[11px] font-bold text-rose-700 mt-3 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5 inline-block">
                              {demora.mensaje}
                            </p>
                          )}
                          {activos.length > 0 ? (
                            <RondaCircuitoStepper
                              ronda={ronda}
                              marcas={marcasObj}
                              nowMs={nowMs}
                              sesionStartedAtMs={quienes[0]?.startedAtMs ?? null}
                            />
                          ) : (
                            <p className="text-[11px] text-slate-400 mt-3">Sin puntos activos.</p>
                          )}

                          <div className="mt-3 rounded-2xl border border-slate-200 bg-white/90 p-3 shadow-sm">
                            <p className="text-[10px] font-black uppercase tracking-wide text-slate-400 mb-2">
                              Log de rondas (24 h)
                            </p>
                            {!historialRonda.length ? (
                              <p className="text-[11px] text-slate-400">Sin sesiones registradas hoy.</p>
                            ) : (
                              <ul className="space-y-1.5">
                                {historialRonda.map((s) => {
                                  const total = activos.length || s.puntosTotal || null;
                                  const score =
                                    total != null
                                      ? `${s.puntosHechos}/${total}`
                                      : `${s.puntosHechos} pts`;
                                  const tonoLog = tonoSesionLog(String(s.estado));
                                  return (
                                    <li
                                      key={s.id}
                                      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-700"
                                    >
                                      <span
                                        className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase ${TONO_BADGE[tonoLog]}`}
                                      >
                                        {etiquetaSesionLog(String(s.estado))}
                                      </span>
                                      <span className="font-bold text-slate-800">{s.empleadoNombre}</span>
                                      <span className="text-slate-500">
                                        {fmtHora(s.startedAtMs)}
                                        {s.endedAtMs ? `–${fmtHora(s.endedAtMs)}` : ''}
                                      </span>
                                      <span className="text-slate-500">{score}</span>
                                      {s.canalInicio ? (
                                        <span className="text-slate-400 uppercase">{s.canalInicio}</span>
                                      ) : null}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                        </div>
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
