/** Extrae payload COSP-RONDA|… desde texto crudo o URL del endpoint rondaQrMarca. */

const PREFIX = 'COSP-RONDA';

export function parsePayloadQrPunto(raw: string): {
  empresaId: string;
  objectiveId: string;
  puntoId: string;
  qrToken: string;
} | null {
  const parts = String(raw || '').trim().split('|');
  if (parts.length !== 6) return null;
  if (parts[0] !== PREFIX || parts[1] !== 'v1') return null;
  const [, , empresaId, objectiveId, puntoId, qrToken] = parts;
  if (!empresaId || !objectiveId || !puntoId || !qrToken) return null;
  return { empresaId, objectiveId, puntoId, qrToken };
}

export function extraerPayloadQrRonda(raw: string): string | null {
  const t = String(raw || '').trim();
  if (!t) return null;
  if (parsePayloadQrPunto(t)) return t;

  const tryParam = (value: string | null | undefined): string | null => {
    if (!value) return null;
    let v = value;
    try {
      v = decodeURIComponent(value);
    } catch {
      /* keep */
    }
    return parsePayloadQrPunto(v) ? v : null;
  };

  try {
    const u = new URL(t);
    const fromQuery =
      tryParam(u.searchParams.get('p'))
      || tryParam(u.searchParams.get('payload'))
      || tryParam(u.searchParams.get('qr'));
    if (fromQuery) return fromQuery;
  } catch {
    /* no URL */
  }

  const q = t.match(/[?&](?:p|payload|qr)=([^&\s#]+)/i);
  if (q?.[1]) {
    const fromEmbed = tryParam(q[1]);
    if (fromEmbed) return fromEmbed;
  }

  const m = t.match(/COSP-RONDA\|v1\|[^|\s]+\|[^|\s]+\|[^|\s]+\|[^|\s]+/);
  if (m?.[0] && parsePayloadQrPunto(m[0])) return m[0];
  return null;
}

export const RONDA_QR_MARCA_URL =
  'https://us-central1-comtroldata.cloudfunctions.net/rondaQrMarca';
