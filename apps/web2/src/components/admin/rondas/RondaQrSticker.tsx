import React, { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import { payloadQrPunto } from '@/lib/rondas/rondasLogic';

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

  useEffect(() => {
    let cancelled = false;
    try {
      const raw = payloadQrPunto({ empresaId, objectiveId, puntoId, qrToken });
      QRCode.toDataURL(raw, { width: 320, margin: 2, errorCorrectionLevel: 'M' })
        .then((url) => {
          if (!cancelled) setDataUrl(url);
        })
        .catch((e) => {
          if (!cancelled) setError(e?.message || 'No se pudo generar el QR');
        });
    } catch (e: any) {
      setError(e?.message || 'Datos incompletos para el QR');
    }
    return () => {
      cancelled = true;
    };
  }, [empresaId, objectiveId, puntoId, qrToken]);

  const imprimir = () => {
    if (!dataUrl) return;
    const w = window.open('', '_blank', 'noopener,noreferrer,width=480,height=640');
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><title>QR ${puntoNombre}</title>
      <style>
        body{font-family:system-ui,sans-serif;text-align:center;padding:24px;color:#0f172a}
        h1{font-size:18px;margin:0 0 4px}
        p{font-size:12px;color:#64748b;margin:0 0 16px}
        img{width:280px;height:280px}
        .meta{margin-top:12px;font-size:11px;color:#94a3b8}
      </style></head><body>
      <h1>${puntoNombre.replace(/</g, '')}</h1>
      <p>${objectiveName.replace(/</g, '')} · ${rondaNombre.replace(/</g, '')}</p>
      <img src="${dataUrl}" alt="QR ronda" />
      <p class="meta">COSP Ronda · no compartir fuera del puesto</p>
      <script>window.onload=function(){window.print()}</script>
      </body></html>`);
    w.document.close();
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
          <img src={dataUrl} alt={`QR ${puntoNombre}`} className="mx-auto w-56 h-56 rounded-2xl border border-slate-100" />
        ) : (
          <p className="text-center text-xs text-slate-400 font-bold py-16">Generando QR…</p>
        )}

        <button
          type="button"
          disabled={!dataUrl}
          onClick={imprimir}
          className="w-full py-3 rounded-2xl bg-indigo-600 text-white text-xs font-black uppercase flex items-center justify-center gap-2 disabled:opacity-50 shadow-lg"
        >
          <Printer size={14} /> Imprimir sticker
        </button>
      </div>
    </div>
  );
}
