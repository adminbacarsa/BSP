import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where, limit } from 'firebase/firestore';
import { getPortalFirebase } from '../lib/portal';
import { cleanObjetivoRondaApp, type ObjetivoRondaApp } from '../lib/rondaTipos';

/**
 * Circuitos activos del objetivo (Firestore). Si las reglas fallan, lista vacía
 * y el callable `rondaSesionStart` igual puede arrancar con la ronda default.
 */
export function useRondasObjetivo(
  empresaId: string | null | undefined,
  objectiveId: string | null | undefined,
): { rondas: ObjetivoRondaApp[]; loading: boolean; error: string | null } {
  const [rondas, setRondas] = useState<ObjetivoRondaApp[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tenant = String(empresaId || '').trim();
    const obj = String(objectiveId || '').trim();
    if (!tenant || !obj) {
      setRondas([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    const { db } = getPortalFirebase();
    const q = query(
      collection(db, 'objetivo_rondas'),
      where('empresaId', '==', tenant),
      where('objectiveId', '==', obj),
      where('activo', '==', true),
      limit(20),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        setRondas(
          snap.docs.map((d) => cleanObjetivoRondaApp(d.id, d.data() as Record<string, unknown>)),
        );
        setLoading(false);
        setError(null);
      },
      (err) => {
        setRondas([]);
        setLoading(false);
        setError(err.message || 'No se pudieron leer los circuitos');
      },
    );

    return () => unsub();
  }, [empresaId, objectiveId]);

  return { rondas, loading, error };
}
