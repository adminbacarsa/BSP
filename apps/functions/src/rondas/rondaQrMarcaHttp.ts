/**
 * Endpoint público: sticker QR → marca punto.
 * GET  ?p=COSP-RONDA|…  → landing móvil (pide celular si hace falta).
 * POST { p|qrRaw, phone?, sesionId?, lat?, lng?, canal? } → JSON (App / form).
 */
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { decodificarImagen, leerQr } from '../marcosLote/leerQr';
import { marcarPuntoQrPublico } from './rondaQrMarcaCore';
import { extraerPayloadQrRonda } from './rondasLogic';
import type { CanalMarcaRonda } from './rondasTypes';

function payloadDesdeImagenBase64(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const b64 = s.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  if (b64.length < 32) return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    const rgba = decodificarImagen(buf);
    if (!rgba) return null;
    const decoded = leerQr(rgba);
    if (!decoded) return null;
    return extraerPayloadQrRonda(decoded) || decoded.trim() || null;
  } catch (e) {
    console.warn('[rondaQrMarca] imagen', e instanceof Error ? e.message : e);
    return null;
  }
}

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlPage(opts: {
  title: string;
  body: string;
  ok?: boolean;
}): string {
  const color = opts.ok ? '#059669' : '#0f172a';
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
  <title>${esc(opts.title)}</title>
  <style>
    :root { color-scheme: light; }
    body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:linear-gradient(160deg,#eef2ff,#f8fafc 40%,#ecfdf5);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
    .card{width:100%;max-width:420px;background:#fff;border-radius:24px;box-shadow:0 12px 40px rgba(15,23,42,.08);padding:24px}
    h1{margin:0 0 8px;font-size:1.25rem;color:${color}}
    p{margin:0 0 12px;color:#475569;line-height:1.45;font-size:.95rem}
    label{display:block;font-size:.75rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;margin:16px 0 6px}
    input{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:14px;padding:14px 12px;font-size:1rem}
    button{margin-top:16px;width:100%;border:0;border-radius:14px;padding:14px;font-weight:800;font-size:1rem;background:#4f46e5;color:#fff}
    .hint{font-size:.8rem;color:#94a3b8;margin-top:14px}
    .ok{color:#059669;font-weight:700}
    .err{color:#e11d48;font-weight:700}
  </style>
</head>
<body><div class="card">${opts.body}</div></body>
</html>`;
}

function canalDe(raw: unknown): CanalMarcaRonda {
  const v = String(raw || '').toUpperCase();
  if (v === 'APP' || v === 'WA' || v === 'LIBRO' || v === 'WEB') return v;
  return 'WEB';
}

export const rondaQrMarca = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 60, memory: '256MB' })
  .https.onRequest(async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }

    const db = admin.firestore();
    const q = req.query || {};
    const body = (req.method === 'POST' ? req.body || {} : {}) as Record<string, unknown>;

    const fromImage = req.method === 'POST' ? payloadDesdeImagenBase64(body.imageBase64 || body.image) : null;
    const qrRaw = String(
      fromImage
        || body.p
        || body.qrRaw
        || body.payload
        || body.qr
        || q.p
        || q.payload
        || q.qr
        || '',
    ).trim();
    const phone = String(body.phone || q.phone || '').trim();
    const sesionId = String(body.sesionId || q.sesionId || '').trim();
    const lat = body.lat != null ? Number(body.lat) : q.lat != null ? Number(q.lat) : null;
    const lng = body.lng != null ? Number(body.lng) : q.lng != null ? Number(q.lng) : null;
    const canal = canalDe(body.canal || q.canal);
    const decodeOnly = body.decodeOnly === true || String(q.decodeOnly || '') === '1';
    const wantsJson =
      req.method === 'POST'
      || String(req.get('accept') || '').includes('application/json')
      || String(q.format || '') === 'json'
      || decodeOnly;

    if (decodeOnly) {
      const payload = extraerPayloadQrRonda(qrRaw);
      if (!payload) {
        res.status(200).json({
          ok: false,
          error: fromImage
            ? 'No leí un QR de ronda en la foto. Enfocá el sticker de cerca y con buena luz.'
            : 'Falta imagen o payload QR',
          payload: null,
        });
        return;
      }
      res.status(200).json({ ok: true, payload });
      return;
    }

    if (!qrRaw || !extraerPayloadQrRonda(qrRaw)) {
      const msgFoto = body.imageBase64 || body.image
        ? 'No leí un QR de ronda en la foto. Enfocá el sticker de cerca.'
        : 'Falta parámetro p (payload QR)';
      if (wantsJson) {
        res.status(400).json({ ok: false, error: msgFoto });
        return;
      }
      res.status(400).send(
        htmlPage({
          title: 'QR inválido',
          body: `<h1>QR inválido</h1><p class="err">Este enlace no es un punto de ronda COSP.</p><p class="hint">Pedí a operaciones un sticker nuevo desde Rondas → Config.</p>`,
        }),
      );
      return;
    }

    // GET sin teléfono: formulario (la cámara del celu cae acá).
    if (req.method === 'GET' && !phone && !sesionId && !wantsJson) {
      const payloadSafe = esc(extraerPayloadQrRonda(qrRaw) || qrRaw);
      res.status(200).send(
        htmlPage({
          title: 'Marcar punto · COSP',
          body: `
            <h1>Marcar punto</h1>
            <p>Iniciá la ronda con «ronda» en el grupo SP o desde la App. Después escaneá el sticker.</p>
            <form method="GET" action="">
              <input type="hidden" name="p" value="${payloadSafe}" />
              <label for="phone">Celular del turno</label>
              <input id="phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="351…" required />
              <button type="submit">Marcar punto</button>
            </form>
            <p class="hint">El celular se recuerda en este navegador para los próximos puntos.</p>
            <script>
              (function(){
                try {
                  var k='cosp_ronda_phone';
                  var el=document.getElementById('phone');
                  var f=document.querySelector('form');
                  var saved=localStorage.getItem(k);
                  if(saved && el && !el.value) el.value=saved;
                  if(f) f.addEventListener('submit', function(){
                    if(el && el.value) localStorage.setItem(k, el.value);
                  });
                  if(saved && el && el.value) setTimeout(function(){ f && f.submit(); }, 40);
                } catch(e) {}
              })();
            </script>`,
        }),
      );
      return;
    }

    try {
      const result = await marcarPuntoQrPublico(db, {
        qrRaw,
        phone: phone || null,
        sesionId: sesionId || null,
        lat,
        lng,
        canal,
      });

      if (wantsJson || req.method === 'POST') {
        res.status(result.ok ? 200 : result.needPhone ? 200 : 400).json(result);
        return;
      }

      if (result.needPhone) {
        const payload = extraerPayloadQrRonda(qrRaw) || qrRaw;
        res.status(200).send(
          htmlPage({
            title: 'Celular · COSP',
            body: `
              <h1>Celular del turno</h1>
              <p>${esc(result.error || '')}</p>
              <form method="GET" action="">
                <input type="hidden" name="p" value="${esc(payload)}" />
                <label for="phone">Celular</label>
                <input id="phone" name="phone" type="tel" required placeholder="351…" />
                <button type="submit">Marcar</button>
              </form>`,
          }),
        );
        return;
      }

      if (!result.ok) {
        res.status(200).send(
          htmlPage({
            title: 'No marcado',
            body: `<h1>No se pudo marcar</h1><p class="err">${esc(result.error || result.mensaje || 'Error')}</p><p class="hint">Si no iniciaste la ronda, escribí «ronda» en el grupo o usá la App.</p>`,
          }),
        );
        return;
      }

      const hechos = (result.puntosHechos || []).length;
      res.status(200).send(
        htmlPage({
          title: 'Punto OK',
          ok: true,
          body: `
            <h1 class="ok">Punto marcado</h1>
            <p><strong>${esc(result.puntoNombre || 'Punto')}</strong></p>
            <p>${esc(result.mensaje || '')}</p>
            <p class="hint">${esc(result.objectiveName || '')} · ${hechos} punto(s) · ${esc(result.estado || '')}</p>
            <p class="hint">Podés cerrar esta pestaña y seguir al próximo sticker.</p>`,
        }),
      );
    } catch (e) {
      console.error('[rondaQrMarca]', e);
      const msg = e instanceof Error ? e.message : 'error';
      if (wantsJson || req.method === 'POST') {
        res.status(500).json({ ok: false, error: msg });
        return;
      }
      res.status(500).send(
        htmlPage({
          title: 'Error',
          body: `<h1>Error</h1><p class="err">${esc(msg)}</p>`,
        }),
      );
    }
  });
