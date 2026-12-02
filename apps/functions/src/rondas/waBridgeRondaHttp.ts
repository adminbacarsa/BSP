/**
 * HTTP para el wa-bridge (grupo SP / Baileys).
 * Auth: header x-wa-bridge-secret = WA_BRIDGE_RONDA_SECRET (o legacy WA_CLOUD_VERIFY_TOKEN).
 */
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { normPhoneWa } from '../whatsapp/waCloudTypes';
import { esCandidatoRondaWa, procesarMensajeRondaCore } from './procesarMensajeRondaCore';

function secretOk(req: functions.https.Request): boolean {
  const expected = [
    String(process.env.WA_BRIDGE_RONDA_SECRET || '').trim(),
    String(process.env.WA_CLOUD_VERIFY_TOKEN || '').trim(),
  ].filter(Boolean);
  // Sin secreto en Functions: el bridge de la red Bacar puede llamar igual.
  if (!expected.length) return true;
  const got = String(req.get('x-wa-bridge-secret') || req.get('x-ronda-secret') || '').trim();
  return !!got && expected.includes(got);
}

export const waBridgeRonda = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 120, memory: '512MB' })
  .https.onRequest(async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, x-wa-bridge-secret, x-ronda-secret');
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'POST only' });
      return;
    }
    if (!secretOk(req)) {
      res.status(401).json({ ok: false, error: 'unauthorized' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const empresaId = String(body.empresaId || '').trim();
    const phone = normPhoneWa(body.phone);
    const type = String(body.type || 'text').toLowerCase();
    const text = String(body.text || '').trim();
    const location = body.location as { lat?: number; lng?: number } | null;
    const qrPayload = String(body.qrPayload || '').trim();

    if (!empresaId || !phone) {
      res.status(400).json({ ok: false, error: 'empresaId y phone requeridos' });
      return;
    }

    if (
      !esCandidatoRondaWa({
        type,
        text: text || qrPayload,
        hasLocation: type === 'location' && !!location,
      })
    ) {
      res.status(200).json({ ok: true, handled: false, reply: null, skip: 'no_candidato' });
      return;
    }

    try {
      const db = admin.firestore();
      const result = await procesarMensajeRondaCore(db, {
        empresaId,
        phone,
        type,
        text,
        location,
        qrPayload: qrPayload || undefined,
        nowMs: Number(body.ts) > 0 ? Number(body.ts) : Date.now(),
      });
      res.status(200).json({
        ok: true,
        handled: result.handled,
        reply: result.reply,
        skip: result.skip || null,
        action: result.action || null,
        sesionId: result.sesionId || null,
      });
    } catch (e) {
      console.error('[waBridgeRonda]', e);
      res.status(500).json({
        ok: false,
        error: e instanceof Error ? e.message : 'error',
      });
    }
  });
