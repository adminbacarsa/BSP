import QRCode from 'qrcode';
import { urlQrPunto } from '@/lib/rondas/rondasLogic';

export type StickerQrRondaInput = {
  empresaId: string;
  objectiveId: string;
  objectiveName: string;
  rondaNombre: string;
  puntoId: string;
  puntoNombre: string;
  qrToken: string;
};

function cortar(ctx: CanvasRenderingContext2D, texto: string, maxWidth: number): string {
  const t = String(texto || '').trim();
  if (!t) return '';
  if (ctx.measureText(t).width <= maxWidth) return t;
  let out = t;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/** PNG del sticker: título del punto + descripción + imagen QR. */
export async function generarStickerQrRondaPng(input: StickerQrRondaInput): Promise<Blob> {
  // Sticker = URL del endpoint (cámara del celu → marca web; App lee la misma URL).
  const raw = urlQrPunto({
    empresaId: input.empresaId,
    objectiveId: input.objectiveId,
    puntoId: input.puntoId,
    qrToken: input.qrToken,
  });
  const qrDataUrl = await QRCode.toDataURL(raw, {
    width: 560,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  const W = 720;
  const H = 900;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo crear el canvas del QR');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.font = 'bold 40px system-ui, Segoe UI, sans-serif';
  ctx.fillText(cortar(ctx, input.puntoNombre, W - 80), W / 2, 70);

  ctx.fillStyle = '#64748b';
  ctx.font = '24px system-ui, Segoe UI, sans-serif';
  const desc = [input.objectiveName, input.rondaNombre].filter(Boolean).join(' · ');
  ctx.fillText(cortar(ctx, desc, W - 80), W / 2, 115);

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('No se pudo dibujar el QR'));
    el.src = qrDataUrl;
  });
  const qrSize = 560;
  const qrX = (W - qrSize) / 2;
  const qrY = 150;
  ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '20px system-ui, Segoe UI, sans-serif';
  ctx.fillText('COSP · Escaneá con la cámara', W / 2, qrY + qrSize + 50);
  ctx.font = '18px system-ui, Segoe UI, sans-serif';
  ctx.fillText('No compartir fuera del puesto', W / 2, qrY + qrSize + 80);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });
  if (!blob) throw new Error('No se pudo exportar el PNG del QR');
  return blob;
}

export async function copiarImagenQrRonda(input: StickerQrRondaInput): Promise<'clipboard' | 'download'> {
  const blob = await generarStickerQrRondaPng(input);
  const canImageClipboard =
    typeof ClipboardItem !== 'undefined'
    && !!navigator.clipboard
    && typeof navigator.clipboard.write === 'function';

  if (canImageClipboard) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      return 'clipboard';
    } catch {
      // Safari / permisos: cae a descarga
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safe = String(input.puntoNombre || 'punto')
    .replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/gi, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 40) || 'punto';
  a.href = url;
  a.download = `ronda-qr-${safe}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'download';
}
