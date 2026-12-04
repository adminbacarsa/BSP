import React, { useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import DashboardLayout from '@/components/layout/DashboardLayout';
import { Navigation, Settings2, LayoutGrid } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useEmpresa } from '@/context/EmpresaContext';
import { usePersistedState } from '@/hooks/usePersistedState';
import RondasTablero from '@/components/admin/rondas/RondasTablero';
import RondasConfig from '@/components/admin/rondas/RondasConfig';
import {
  rondasService,
  type ObjetivoLiteRonda,
  type ObjetivoRondaDoc,
} from '@/services/rondasService';
import type {
  MarcaRondaLite,
  SesionActivaTablero,
  SesionHistorialTablero,
} from '@/lib/rondas/rondasTypes';
import { db, onSnapshotFresh } from '@/lib/firebase';
import {
  collection,
  doc,
  getDoc,
  limit,
  orderBy,
  query,
  where,
  Timestamp,
} from 'firebase/firestore';

type TabRondas = 'TABLERO' | 'CONFIG';

export default function RondasPage() {
  const { user, canReadModule, isSuperAdmin, rolePermissions } = useAuth();
  const { empresaId } = useEmpresa();
  const [tab, setTab] = usePersistedState<TabRondas>('cosp:rondas:tab', 'TABLERO');
  const [objectives, setObjectives] = useState<ObjetivoLiteRonda[]>([]);
  const [assignedIds, setAssignedIds] = useState<string[]>([]);
  const [rondas, setRondas] = useState<ObjetivoRondaDoc[]>([]);
  const [marcas, setMarcas] = useState<MarcaRondaLite[]>([]);
  const [sesionesActivas, setSesionesActivas] = useState<SesionActivaTablero[]>([]);
  const [sesionesHistorial, setSesionesHistorial] = useState<SesionHistorialTablero[]>([]);
  const [loadingObj, setLoadingObj] = useState(true);
  const [filtro, setFiltro] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const canRead = isSuperAdmin || canReadModule('RONDAS');
  const canEdit =
    isSuperAdmin ||
    (rolePermissions['RONDAS'] || []).includes('create') ||
    (rolePermissions['RONDAS'] || []).includes('update');

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!user?.uid || isSuperAdmin) {
      setAssignedIds([]);
      return;
    }
    getDoc(doc(db, 'system_users', user.uid))
      .then((snap) => {
        if (snap.exists()) setAssignedIds(snap.data().objetivosAsignados || []);
        else setAssignedIds([]);
      })
      .catch(() => setAssignedIds([]));
  }, [user?.uid, isSuperAdmin]);

  useEffect(() => {
    if (!empresaId || !canRead) {
      setObjectives([]);
      setLoadingObj(false);
      return;
    }
    setLoadingObj(true);
    rondasService
      .loadObjectivesForEmpresa(empresaId)
      .then(setObjectives)
      .catch(() => setObjectives([]))
      .finally(() => setLoadingObj(false));
  }, [empresaId, canRead]);

  const scopedObjectives = useMemo(() => {
    if (isSuperAdmin || canReadModule('OPERATIONS')) return objectives;
    if (assignedIds.length) {
      const set = new Set(assignedIds);
      return objectives.filter((o) => set.has(o.id));
    }
    return objectives;
  }, [objectives, assignedIds, isSuperAdmin, canReadModule]);

  useEffect(() => {
    if (!empresaId || !canRead) {
      setRondas([]);
      return;
    }
    return rondasService.subscribeRondasEmpresa(empresaId, (items) => {
      if (isSuperAdmin || canReadModule('OPERATIONS') || !assignedIds.length) {
        setRondas(items);
        return;
      }
      const set = new Set(assignedIds);
      setRondas(items.filter((r) => set.has(r.objectiveId)));
    });
  }, [empresaId, canRead, assignedIds, isSuperAdmin, canReadModule]);

  // Marcas de circuito desde el libro (type ronda + puntoRondaId), últimas 24 h.
  useEffect(() => {
    if (!empresaId || !canRead) {
      setMarcas([]);
      return;
    }
    const desde = Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000);
    const q = query(
      collection(db, 'libro_guardia'),
      where('empresaId', '==', empresaId),
      where('type', '==', 'ronda'),
      where('createdAt', '>=', desde),
      orderBy('createdAt', 'desc'),
      limit(500),
    );
    return onSnapshotFresh(
      q,
      (snap) => {
        const rows: MarcaRondaLite[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const createdAt = data.createdAt as { toMillis?: () => number } | undefined;
          return {
            objectiveId: String(data.objectiveId || ''),
            puntoRondaId: data.puntoRondaId ? String(data.puntoRondaId) : undefined,
            rondaId: data.rondaId ? String(data.rondaId) : undefined,
            createdAtMs: createdAt?.toMillis?.() ?? 0,
            validacion: data.validacion ? String(data.validacion) : undefined,
            empleadoNombre: data.empleadoNombre
              ? String(data.empleadoNombre).trim()
              : data.employeeName
                ? String(data.employeeName).trim()
                : undefined,
          };
        });
        if (isSuperAdmin || canReadModule('OPERATIONS') || !assignedIds.length) {
          setMarcas(rows);
          return;
        }
        const set = new Set(assignedIds);
        setMarcas(rows.filter((m) => set.has(m.objectiveId)));
      },
      () => setMarcas([]),
    );
  }, [empresaId, canRead, assignedIds, isSuperAdmin, canReadModule]);

  // Sesiones ACTIVA: quién está haciendo cada circuito ahora.
  useEffect(() => {
    if (!empresaId || !canRead) {
      setSesionesActivas([]);
      return;
    }
    const q = query(
      collection(db, 'ronda_sesiones'),
      where('empresaId', '==', empresaId),
      where('estado', '==', 'ACTIVA'),
      limit(100),
    );
    return onSnapshotFresh(
      q,
      (snap) => {
        const now = Date.now();
        let rows: SesionActivaTablero[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              rondaId: String(data.rondaId || ''),
              objectiveId: String(data.objectiveId || ''),
              empleadoNombre: String(data.empleadoNombre || 'Guardia').trim() || 'Guardia',
              canalInicio: data.canalInicio ? String(data.canalInicio) : undefined,
              startedAtMs: Number(data.startedAtMs) || 0,
              expiresAtMs: Number(data.expiresAtMs) || 0,
            };
          })
          .filter((s) => s.expiresAtMs > now && s.rondaId);
        if (!(isSuperAdmin || canReadModule('OPERATIONS') || !assignedIds.length)) {
          const set = new Set(assignedIds);
          rows = rows.filter((s) => set.has(s.objectiveId));
        }
        setSesionesActivas(rows);
      },
      () => setSesionesActivas([]),
    );
  }, [empresaId, canRead, assignedIds, isSuperAdmin, canReadModule]);

  // Historial 24 h: rondas completas / incompletas (quién + horarios).
  useEffect(() => {
    if (!empresaId || !canRead) {
      setSesionesHistorial([]);
      return;
    }
    const desdeMs = Date.now() - 24 * 60 * 60 * 1000;
    const q = query(
      collection(db, 'ronda_sesiones'),
      where('empresaId', '==', empresaId),
      where('startedAtMs', '>=', desdeMs),
      orderBy('startedAtMs', 'desc'),
      limit(200),
    );
    return onSnapshotFresh(
      q,
      (snap) => {
        let rows: SesionHistorialTablero[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const hechos = Array.isArray(data.puntosHechos) ? data.puntosHechos.length : 0;
          const endedRaw = data.endedAtMs ?? data.completedAtMs;
          const endedAtMs =
            endedRaw != null && Number(endedRaw) > 0 ? Number(endedRaw) : null;
          return {
            id: d.id,
            rondaId: String(data.rondaId || ''),
            rondaNombre: String(data.rondaNombre || 'Ronda').trim() || 'Ronda',
            objectiveId: String(data.objectiveId || ''),
            empleadoNombre: String(data.empleadoNombre || 'Guardia').trim() || 'Guardia',
            employeeId: data.employeeId ? String(data.employeeId) : undefined,
            canalInicio: data.canalInicio ? String(data.canalInicio) : undefined,
            estado: String(data.estado || ''),
            startedAtMs: Number(data.startedAtMs) || 0,
            endedAtMs,
            puntosHechos: hechos,
            puntosTotal: null,
            closedReason: data.closedReason ? String(data.closedReason) : null,
          };
        });
        if (!(isSuperAdmin || canReadModule('OPERATIONS') || !assignedIds.length)) {
          const set = new Set(assignedIds);
          rows = rows.filter((s) => set.has(s.objectiveId));
        }
        setSesionesHistorial(rows);
      },
      () => setSesionesHistorial([]),
    );
  }, [empresaId, canRead, assignedIds, isSuperAdmin, canReadModule]);

  if (!canRead) {
    return (
      <DashboardLayout>
        <Head><title>Rondas | COSP</title></Head>
        <div className="max-w-lg mx-auto mt-20 rounded-3xl border border-slate-200 bg-white shadow-sm p-8 text-center">
          <Navigation className="mx-auto text-slate-300 mb-3" size={32} />
          <p className="font-black text-slate-800">Sin permiso para Rondas</p>
          <p className="text-xs text-slate-500 mt-2">
            Pedí a un admin que active el módulo RONDAS (lectura) en tu rol.
          </p>
        </div>
      </DashboardLayout>
    );
  }

  if (!empresaId) {
    return (
      <DashboardLayout>
        <Head><title>Rondas | COSP</title></Head>
        <div className="max-w-lg mx-auto mt-20 rounded-3xl border border-amber-200 bg-amber-50 p-8 text-center text-sm font-bold text-amber-800">
          Seleccioná una empresa para ver las rondas.
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <Head><title>Rondas | COSP</title></Head>
      <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-indigo-500">Campo</p>
            <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
              <Navigation size={22} className="text-indigo-600" /> Rondas
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Cumplimiento en vivo para el operador · diseño de puntos para el supervisor
            </p>
          </div>
          <div className="inline-flex rounded-2xl border border-slate-200 bg-white shadow-sm p-1">
            <button
              type="button"
              onClick={() => setTab('TABLERO')}
              className={`px-3 py-2 rounded-xl text-[11px] font-black uppercase flex items-center gap-1.5 transition-colors ${
                tab === 'TABLERO'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-500 hover:bg-slate-50'
              }`}
            >
              <LayoutGrid size={13} /> Tablero
            </button>
            <button
              type="button"
              onClick={() => setTab('CONFIG')}
              className={`px-3 py-2 rounded-xl text-[11px] font-black uppercase flex items-center gap-1.5 transition-colors ${
                tab === 'CONFIG'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-500 hover:bg-slate-50'
              }`}
            >
              <Settings2 size={13} /> Configurar
            </button>
          </div>
        </div>

        {tab === 'TABLERO' ? (
          <RondasTablero
            objectives={scopedObjectives}
            rondas={rondas}
            marcas={marcas}
            sesionesActivas={sesionesActivas}
            sesionesHistorial={sesionesHistorial}
            nowMs={nowMs}
            loading={loadingObj}
            filtro={filtro}
            onFiltro={setFiltro}
          />
        ) : (
          <RondasConfig
            empresaId={empresaId}
            objectives={scopedObjectives}
            rondas={rondas}
            userUid={user?.uid || ''}
            userName={user?.displayName || user?.email || 'Usuario'}
            canEdit={canEdit}
          />
        )}
      </div>
    </DashboardLayout>
  );
}
