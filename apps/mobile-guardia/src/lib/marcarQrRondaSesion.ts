import { getPortalCallables } from './portal';
import { mapPortalCallableError } from './mapPortalCallableError';
import { leerCoordsRonda } from './rondaLocation';
import { extraerPayloadQrRonda, RONDA_QR_MARCA_URL } from './rondaQrPayload';

export type MarcaQrRondaResult = {
  ok: boolean;
  puntosHechos: string[];
  estado: string;
  mensaje: string;
  puntoNombre?: string | null;
};

async function coordsRapidas(): Promise<{ lat: number; lng: number } | null> {
  try {
    return await Promise.race([
      leerCoordsRonda(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
  } catch {
    return null;
  }
}

/** Marca un punto con el payload del QR (HTTP público o callable). */
export async function marcarQrRondaSesion(input: {
  sesionId: string;
  rawQr: string;
}): Promise<MarcaQrRondaResult> {
  const payload = extraerPayloadQrRonda(input.rawQr) || String(input.rawQr || '').trim();
  if (!payload || !extraerPayloadQrRonda(payload)) {
    return {
      ok: false,
      puntosHechos: [],
      estado: '',
      mensaje: 'Ese QR no es de ronda COSP.',
    };
  }
  if (!input.sesionId) {
    return { ok: false, puntosHechos: [], estado: '', mensaje: 'No hay sesión de ronda activa.' };
  }

  const coords = await coordsRapidas();
  let data: {
    ok?: boolean;
    puntosHechos?: string[];
    estado?: string;
    puntoNombre?: string | null;
    mensaje?: string | null;
    validacion?: string;
    error?: string;
    marca?: { puntoNombre?: string } | null;
  } | null = null;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const httpRes = await fetch(RONDA_QR_MARCA_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          p: payload,
          sesionId: input.sesionId,
          canal: 'APP',
          ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        }),
      });
      data = (await httpRes.json()) as typeof data;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    data = null;
  }

  if (!data || data.ok == null) {
    try {
      const res = await getPortalCallables().rondaSesionQr({
        sesionId: input.sesionId,
        qrPayload: payload,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        canal: 'APP',
      });
      data = res.data;
    } catch (e) {
      return {
        ok: false,
        puntosHechos: [],
        estado: '',
        mensaje: mapPortalCallableError(e),
      };
    }
  }

  const puntoNombre = data.marca?.puntoNombre || data.puntoNombre || null;
  const ok = !!data.ok;
  return {
    ok,
    puntosHechos: data.puntosHechos || [],
    estado: data.estado || '',
    puntoNombre,
    mensaje: ok && puntoNombre
      ? `OK: ${puntoNombre}`
      : data.mensaje || data.error || `Validación: ${data.validacion || '—'}`,
  };
}
