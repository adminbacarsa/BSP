import { functions } from '@/lib/firebase';
import { httpsCallable } from 'firebase/functions';
import type { CanalMarcaRonda } from '@/lib/rondas/rondasTypes';

export type RondaSesionStartResult = {
  ok: boolean;
  reused?: boolean;
  sesionId: string;
  expiresAtMs: number;
  puntosHechos: string[];
  estado: string;
  phoneNorm?: string | null;
  rondaId?: string;
  rondaNombre?: string;
};

export type RondaSesionTickResult = {
  ok: boolean;
  estado: string;
  vencida: boolean;
  puntosHechos: string[];
  nuevasMarcas: Array<{ puntoId: string; puntoNombre: string; validacion: string }>;
  expiresAtMs: number;
};

export type RondaSesionQrResult = {
  ok: boolean;
  estado: string;
  validacion: string;
  mensaje: string | null;
  marca: { puntoId: string; puntoNombre: string } | null;
  puntosHechos: string[];
};

export const rondaSesionesService = {
  async start(input: {
    empresaId: string;
    objectiveId: string;
    employeeId: string;
    empleadoNombre: string;
    rondaId?: string;
    shiftId?: string;
    phone?: string;
    canal: CanalMarcaRonda;
    duracionMs?: number;
  }): Promise<RondaSesionStartResult> {
    const fn = httpsCallable(functions, 'rondaSesionStart');
    const res = await fn(input);
    return res.data as RondaSesionStartResult;
  },

  async gpsTick(input: {
    sesionId: string;
    lat: number;
    lng: number;
    canal: CanalMarcaRonda;
  }): Promise<RondaSesionTickResult> {
    const fn = httpsCallable(functions, 'rondaSesionGpsTick');
    const res = await fn(input);
    return res.data as RondaSesionTickResult;
  },

  async qr(input: {
    sesionId: string;
    qrPayload: string;
    lat?: number;
    lng?: number;
    canal: CanalMarcaRonda;
  }): Promise<RondaSesionQrResult> {
    const fn = httpsCallable(functions, 'rondaSesionQr');
    const res = await fn(input);
    return res.data as RondaSesionQrResult;
  },

  async end(sesionId: string): Promise<{ ok: boolean; estado: string }> {
    const fn = httpsCallable(functions, 'rondaSesionEnd');
    const res = await fn({ sesionId });
    return res.data as { ok: boolean; estado: string };
  },
};
