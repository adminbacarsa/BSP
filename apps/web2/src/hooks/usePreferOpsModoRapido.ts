import { useCallback, useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import { useEmpresa } from '@/context/EmpresaContext';
import {
  readPreferOpsModoRapido,
  syncOpsPreferModoRapidoEmpresa,
  writePreferOpsModoRapido,
} from '@/lib/panelViewPrefs';

/**
 * Preferencia empresa: Centro de Control = Modo Rápido (true) o Clásico (false).
 * Vive en `empresas/{id}/config/ops.preferModoRapido`.
 * Espeja a localStorage para el menú antes del primer snap.
 */
export function usePreferOpsModoRapido(): {
  preferModoRapido: boolean;
  setPreferModoRapido: (on: boolean) => Promise<void>;
  ready: boolean;
} {
  const { user } = useAuth();
  const { empresaId } = useEmpresa();
  const [preferModoRapido, setPrefer] = useState(() => readPreferOpsModoRapido(user?.uid));
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!empresaId) {
      setPrefer(readPreferOpsModoRapido(user?.uid));
      setReady(true);
      return;
    }
    const ref = doc(db, 'empresas', empresaId, 'config', 'ops');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        const on = snap.data()?.preferModoRapido === true;
        setPrefer(on);
        writePreferOpsModoRapido(user?.uid, on);
        setReady(true);
      },
      () => {
        setPrefer(readPreferOpsModoRapido(user?.uid));
        setReady(true);
      },
    );
    return () => unsub();
  }, [empresaId, user?.uid]);

  const setPreferModoRapido = useCallback(
    async (on: boolean) => {
      setPrefer(on);
      writePreferOpsModoRapido(user?.uid, on);
      await syncOpsPreferModoRapidoEmpresa(empresaId, on);
    },
    [empresaId, user?.uid],
  );

  return { preferModoRapido, setPreferModoRapido, ready };
}
