/**
 * Descarga media de WhatsApp Cloud API (foto QR).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { leerTokenWaCloud } from '../whatsapp/waCloudToken';

const GRAPH_VERSION = 'v21.0';

export async function descargarMediaWaCloud(
  db: Firestore,
  opts: { empresaId: string; mediaId: string },
): Promise<{ buffer: Buffer; mime?: string } | null> {
  const empresaId = String(opts.empresaId || '').trim();
  const mediaId = String(opts.mediaId || '').trim();
  if (!empresaId || !mediaId) return null;
  const token = await leerTokenWaCloud(db, empresaId);
  if (!token) return null;

  const metaRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!metaRes.ok) {
    console.warn('[waCloudMedia] meta fail', metaRes.status);
    return null;
  }
  const meta = (await metaRes.json()) as { url?: string; mime_type?: string };
  const url = String(meta.url || '').trim();
  if (!url) return null;

  const binRes = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!binRes.ok) {
    console.warn('[waCloudMedia] download fail', binRes.status);
    return null;
  }
  const ab = await binRes.arrayBuffer();
  return { buffer: Buffer.from(ab), mime: meta.mime_type };
}
