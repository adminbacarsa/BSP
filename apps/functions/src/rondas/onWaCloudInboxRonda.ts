/**
 * Inbox Cloud API → motor de ronda. Preferir texto del QR sobre foto.
 */
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import { enviarTextoWaCloud } from '../whatsapp/waCloudGraph';
import { WA_CLOUD_INBOX } from '../whatsapp/waCloudInbox';
import { normPhoneWa } from '../whatsapp/waCloudTypes';
import { procesarMensajeRondaCore } from './procesarMensajeRondaCore';

async function responderWa(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phone: string,
  text: string,
): Promise<void> {
  try {
    await enviarTextoWaCloud(db, { empresaId, toPhone: phone, text });
  } catch (e) {
    console.warn('[onWaCloudInboxRonda] reply fail', e instanceof Error ? e.message : e);
  }
}

async function marcarProcesado(
  ref: FirebaseFirestore.DocumentReference,
  patch: Record<string, unknown>,
): Promise<void> {
  await ref.set(
    {
      rondaProcessedAt: FieldValue.serverTimestamp(),
      ...patch,
    },
    { merge: true },
  );
}

export const onWaCloudInboxRonda = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 120, memory: '512MB' })
  .firestore.document(`${WA_CLOUD_INBOX}/{empresaId}/messages/{messageId}`)
  .onCreate(async (snap, context) => {
    const empresaId = String(context.params.empresaId || '').trim();
    const data = snap.data() || {};
    if (data.rondaProcessedAt) return null;

    const phone = normPhoneWa(data.phone);
    const type = String(data.type || '').toLowerCase();
    const text = String(data.text || '').trim();
    const location = data.location as { lat?: number; lng?: number } | null;
    const mediaId = String(data.mediaId || '').trim();
    const db = admin.firestore();

    if (!empresaId || !phone) {
      await marcarProcesado(snap.ref, { rondaSkip: 'sin_phone' });
      return null;
    }

    const result = await procesarMensajeRondaCore(db, {
      empresaId,
      phone,
      type,
      text,
      location,
      mediaId,
      nowMs: Number(data.ts) > 0 ? Number(data.ts) : Date.now(),
    });

    if (result.reply) {
      await responderWa(db, empresaId, phone, result.reply);
    }

    await marcarProcesado(snap.ref, {
      ...(result.skip ? { rondaSkip: result.skip } : {}),
      ...(result.action ? { rondaAction: result.action } : {}),
      ...(result.sesionId ? { rondaSesionId: result.sesionId } : {}),
      ...(result.meta || {}),
    });
    return null;
  });
