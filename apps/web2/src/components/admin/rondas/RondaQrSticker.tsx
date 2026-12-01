import React, { useEffect, useState } from 'react';
import { Copy, Printer, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  copiarImagenQrRonda,
  generarStickerQrRondaPng,
  type StickerQrRondaInput,
} from '@/lib/rondas/rondaQrImagen';

export default function RondaQrSticker({
  empresaId,
  objectiveId,
  objectiveName,
  rondaNombre,
  puntoId,
  puntoNombre,
  qrToken,
  onClose,
}: {
  empresaId: string;
  objectiveId: string;
  objectiveName: string;
  rondaNombre: string;
  puntoId: string;
  puntoNombre: string;
  qrToken: string;
  onClose: () => void;
}) {
  const [dataUrl, setDataUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const input: StickerQrRondaInput = {
    empresaId,
    objectiveId,
    objectiveName,
    rondaNombre,
    puntoId,
    puntoNombre,
    qrToken,
  };

  useEffect(() => {
    let cancelled = false;
    setDataUrl('');
    setError('');
    generarStickerQrRondaPng(input)
      .then(async (blob) => {
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setDataUrl(url);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'No se pudo generar el QR');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, objectiveId, objectiveName, rondaNombre, puntoId, puntoNombre, qrToken]);

  useEffect(() => {
    return () => {
      if (dataUrl.startsWith('blob:')) URL.revokeObjectURL(dataUrl);
    };
  }, [dataUrl]);

  const imprimir = () => {
    if (!dataUrl) return;
    const w = window.open('', '_blank', 'noopener,noreferrer,width=520,height=700');
    if (!w) return;
    const titulo = puntoNombre.replace(/</g, '');
    const sub = `${objectiveName} · ${rondaNombre}`.replace(/</g, '');
    w.document.write(`<!DOCTYPE html><html><head><title>QR ${titulo}</title>
      <style>
        body{font-family:system-ui,sans-serif;text-align:center;padding:16px;color:#0f172a;margin:0}
        img{width:min(90vw,360px);height:auto}
      </style></head><body>
      <img src="${dataUrl}" alt="QR ${titulo}" />
      <p style="font-size:12px;color:#64748b">${sub}</p>
      <script>window.onload=function(){window.print()}</script>
      </body></html>`);
    w.document.close();
  };

  const copiar = async () => {
    setBusy(true);
    try {
      const modo = await copiarImagenQrRonda(input);
      toast.success(modo === 'clipboard' ? 'Imagen QR copiada' : 'PNG descargado');
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo copiar la imagen');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[10px] font-black uppercase text-violet-500">Sticker QR</p>
            <h3 className="text-base font-black text-slate-900">{puntoNombre}</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {objectiveName} · {rondaNombre}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl bg-slate-100">
            <X size={16} />
          </button>
        </div>

        {error ? (
          <p className="text-sm text-rose-600 font-bold">{error}</p>
        ) : dataUrl ? (
          <img
            src={dataUrl}
            alt={`QR ${puntoNombre}`}
            className="mx-auto w-full max-w-[280px] rounded-2xl border border-slate-100 shadow-sm"
          />
        ) : (
          <p className="text-center text-xs text-slate-400 font-bold py-16">Generando QR…</p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!dataUrl || busy}
            onClick={copiar}
            className="py-3 rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-black uppercase flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Copy size={14} /> Copiar imagen
          </button>
          <button
            type="button"
            disabled={!dataUrl}
            onClick={imprimir}
            className="py-3 rounded-2xl bg-indigo-600 text-white text-xs font-black uppercase flex items-center justify-center gap-2 disabled:opacity-50 shadow-lg"
          >
            <Printer size={14} /> Imprimir
          </button>
        </div>
      </div>
    </div>
  );
}
