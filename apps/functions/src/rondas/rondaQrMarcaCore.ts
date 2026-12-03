/**
 * Marca de punto por QR vía endpoint público (web) o App.
 * Misma validación que rondaSesionQr (aplicarQrSesion).
 */
import * as admin from 'firebase-admin';
import { aplicarQrSesion, normPhoneRonda } from './rondaSesionMotor';
import {
  buscarSesionActivaPorPhone,
  cargarRonda,
  persistirSesionYMarcas,
} from './rondaSesionPersist';
import { extraerPayloadQrRonda, parsePayloadQrPunto } from './rondasLogic';
import type { CanalMarcaRonda, RondaSesion } from './rondasTypes';

export type MarcaQrPublicInput = {
  qrRaw: string;
  phone?: string | null;
  sesionId?: string | null;
  lat?: number | null;
  lng?: number | null;
  canal?: CanalMarcaRonda;
  nowMs?: number;
};

export type MarcaQrPublicResult = {
  ok: boolean;
  needPhone?: boolean;
  error?: string;
  mensaje?: string | null;
  validacion?: string;
  estado?: string;
  puntoNombre?: string | null;
  puntosHechos?: string[];
  sesionId?: string | null;
  objectiveName?: string | null;
};

export async function marcarPuntoQrPublico(
  db: FirebaseFirestore.Firestore,
  input: MarcaQrPublicInput,
): Promise<MarcaQrPublicResult> {
  const payload = extraerPayloadQrRonda(input.qrRaw);
  if (!payload) {
    return { ok: false, error: 'QR inválido. Escaneá el sticker COSP del punto.' };
  }
  const parsed = parsePayloadQrPunto(payload);
  if (!parsed) {
    return { ok: false, error: 'QR inválido.' };
  }

  const canal: CanalMarcaRonda =
    input.canal === 'APP' || input.canal === 'WA' || input.canal === 'LIBRO' || input.canal === 'WEB'
      ? input.canal
      : 'WEB';
  const nowMs = Number(input.nowMs) > 0 ? Number(input.nowMs) : Date.now();
  const lat = input.lat != null ? Number(input.lat) : NaN;
  const lng = input.lng != null ? Number(input.lng) : NaN;
  const coords =
    Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

  let sesion: (RondaSesion & { id: string }) | null = null;
  const sesionIdIn = String(input.sesionId || '').trim();
  if (sesionIdIn) {
    const snap = await db.collection('ronda_sesiones').doc(sesionIdIn).get();
    if (snap.exists) {
      sesion = { ...(snap.data() as RondaSesion), id: snap.id };
    }
  }

  const phone = normPhoneRonda(input.phone);
  if (!sesion && phone) {
    sesion = await buscarSesionActivaPorPhone(db, parsed.empresaId, phone);
  }

  if (!sesion) {
    if (!phone && !sesionIdIn) {
      return {
        ok: false,
        needPhone: true,
        error: 'Ingresá el celular del turno para marcar el punto.',
        objectiveName: null,
      };
    }
    return {
      ok: false,
      error:
        'No hay ronda activa para este teléfono. Escribí «ronda» en el grupo SP o iniciá desde la App COSP Guardia.',
    };
  }

  if (sesion.empresaId !== parsed.empresaId) {
    return { ok: false, error: 'El QR no corresponde a esta empresa.' };
  }
  if (sesion.objectiveId !== parsed.objectiveId) {
    return {
      ok: false,
      error: `Este QR es de otro objetivo (tu ronda activa es «${sesion.objectiveName || 'otro'}»).`,
      sesionId: sesion.id,
    };
  }

  const ronda = await cargarRonda(db, sesion.rondaId);
  if (!ronda) {
    return { ok: false, error: 'No se encontró el circuito de la sesión.', sesionId: sesion.id };
  }

  const result = aplicarQrSesion({
    sesion,
    ronda,
    qrPayload: payload,
    coords,
    nowMs,
    canal,
  });
  const nuevas = result.marca ? [result.marca] : [];
  await persistirSesionYMarcas(db, sesion.id, result.sesion, nuevas);

  return {
    ok: result.ok,
    mensaje: result.mensaje || null,
    validacion: result.validacion,
    estado: result.sesion.estado,
    puntoNombre: result.marca?.puntoNombre || null,
    puntosHechos: result.sesion.puntosHechos || [],
    sesionId: sesion.id,
    objectiveName: sesion.objectiveName || ronda.objectiveName || null,
    ...(result.ok ? {} : { error: result.mensaje || 'No se pudo marcar el punto' }),
  };
}
