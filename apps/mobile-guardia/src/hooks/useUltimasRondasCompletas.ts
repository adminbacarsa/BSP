import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where, limit } from 'firebase/firestore';
import { getPortalFirebase } from '../lib/portal';

/**
 * Última COMPLETA por rondaId (para el contador «en X min» del botón Hoy).
 * Lee sesiones del legajo en el objetivo; filtra en cliente.
 */
export function useUltimasRondasCompletas(
  empresaId: string | null | undefined,
  employeeId: string | null | undefined,
  objectiveId: string | null | undefined,
): { lastCompletaMsByRondaId: Record<string, number>; loading: boolean } {
  const [rows, setRows] = useState<Array<{ rondaId: string; completedAtMs: number }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const tenant = String(empresaId || '').trim();
    const emp = String(employeeId || '').trim();
    const obj = String(objectiveId || '').trim();
    if (!tenant || !emp || !obj) {
      setRows([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const { db } = getPortalFirebase();
    // Índice: empresaId + employeeId + estado (objectiveId se filtra acá).
    const q = query(
      collection(db, 'ronda_sesiones'),
      where('empresaId', '==', tenant),
      where('employeeId', '==', emp),
      where('estado', '==', 'COMPLETA'),
      limit(30),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Array<{ rondaId: string; completedAtMs: number }> = [];
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          if (String(data.objectiveId || '').trim() !== obj) continue;
          const rondaId = String(data.rondaId || '').trim();
          if (!rondaId) continue;
          const completedAtMs = Number(
            data.completedAtMs != null
              ? data.completedAtMs
              : data.updatedAtMs != null
                ? data.updatedAtMs
                : data.startedAtMs,
          );
          if (!Number.isFinite(completedAtMs) || completedAtMs <= 0) continue;
          list.push({ rondaId, completedAtMs });
        }
        setRows(list);
        setLoading(false);
      },
      () => {
        setRows([]);
        setLoading(false);
      },
    );

    return () => unsub();
  }, [empresaId, employeeId, objectiveId]);

  const lastCompletaMsByRondaId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of rows) {
      const prev = map[row.rondaId];
      if (prev == null || row.completedAtMs > prev) {
        map[row.rondaId] = row.completedAtMs;
      }
    }
    return map;
  }, [rows]);

  return { lastCompletaMsByRondaId, loading };
}
