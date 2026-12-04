/**
 * Marca de punto por QR vía endpoint público (web) o App.
 * Misma validación que rondaSesionQr (aplicarQrSesion).
 */
import * as admin from 'firebase-admin';
import { aplicarQrSesion, normPhoneRonda, sesionExpirada } from './rondaSesionMotor';
import {
  buscarSesionActivaPorPhone,
  buscarSesionesActivasPorObjetivo,
  cargarRonda,
  persistirSesionYMarcas,
} from './rondaSesionPersist';
import { extraerPayloadQrRonda, parsePayloadQrPunto } from './rondasLogic';
import type { CanalMarcaRonda, RondaSesion } from './rondasTypes';

function sesionUsable(
  sesion: (RondaSesion & { id: string }) | null,
  nowMs: number,
): sesion is RondaSesion & { id: string } {
  if (!sesion) return false;
  if (sesion.estado !== 'ACTIVA') return false;
  if (sesionExpirada(sesion, nowMs)) return false;
  return true;
}

export type MarcaQrPublicInput = {
  qrRaw: string;
  phone?: string | null;
  sesionId?: string | null;
  lat?: number | null;
  lng?: number | null;
  canal?: CanalMarcaRonda;
  nowMs?: number;
};

export type SesionActivaLite = {
  id: string;
  empleadoNombre: string;
  rondaNombre: string;
  phoneNorm?: string;
};

export type MarcaQrPublicResult = {
  ok: boolean;
  needPhone?: boolean;
  /** Hay varias sesiones en el objetivo: elegir por nombre (no pedir celular). */
  needSesionPick?: boolean;
  sesiones?: SesionActivaLite[];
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
  // localStorage del browser puede traer un sesionId viejo (CANCELADA/VENCIDA):
  // no bloquear el mark — caer a phone / objetivo.
  if (sesionIdIn) {
    const snap = await db.collection('ronda_sesiones').doc(sesionIdIn).get();
    if (snap.exists) {
      const candidate = { ...(snap.data() as RondaSesion), id: snap.id };
      if (sesionUsable(candidate, nowMs)) {
        sesion = candidate;
      }
    }
  }

  const phone = normPhoneRonda(input.phone);
  if (!sesion && phone) {
    sesion = await buscarSesionActivaPorPhone(db, parsed.empresaId, phone);
  }

  // Sin celular: usar la sesión activa del objetivo (quien inició «ronda» / App).
  if (!sesion) {
    const activas = await buscarSesionesActivasPorObjetivo(
      db,
      parsed.empresaId,
      parsed.objectiveId,
    );
    if (activas.length === 1) {
      sesion = activas[0];
    } else if (activas.length > 1) {
      return {
        ok: false,
        needSesionPick: true,
        sesiones: activas.map((s) => ({
          id: s.id,
          empleadoNombre: String(s.empleadoNombre || 'Guardia').trim() || 'Guardia',
          rondaNombre: String(s.rondaNombre || 'Ronda').trim() || 'Ronda',
          ...(s.phoneNorm ? { phoneNorm: s.phoneNorm } : {}),
        })),
        error: 'Hay más de una ronda activa en este objetivo. Elegí quién marca.',
        objectiveName: activas[0]?.objectiveName || null,
      };
    }
  }

  if (!sesionUsable(sesion, nowMs)) {
    return {
      ok: false,
      error:
        'No hay ronda activa en este objetivo. Escribí «ronda» en el grupo SP o iniciá desde la App COSP Guardia.',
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
