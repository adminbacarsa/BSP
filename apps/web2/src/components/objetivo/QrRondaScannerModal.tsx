import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { parsePayloadQrPunto } from '@/lib/rondas/rondasLogic';

/**
 * Escáner de QR de circuito (BarcodeDetector). Si el navegador no lo soporta,
 * el padre sigue con pegar código.
 */
export default function QrRondaScannerModal({
  onResult,
  onClose,
}: {
  onResult: (payload: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const doneRef = useRef(false);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const [fase, setFase] = useState<'init' | 'scan' | 'noSupport' | 'noCamera'>('init');

  useEffect(() => {
    let cancelled = false;
    const cleanup = () => {
      if (loopRef.current) clearInterval(loopRef.current);
      loopRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };

    const init = async () => {
      if (!('BarcodeDetector' in window)) {
        setFase('noSupport');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setFase('scan');

        const detector = new (window as unknown as {
          BarcodeDetector: new (opts: { formats: string[] }) => {
            detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
          };
        }).BarcodeDetector({ formats: ['qr_code'] });

        loopRef.current = setInterval(async () => {
          if (doneRef.current || !videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const codes = await detector.detect(videoRef.current);
            for (const code of codes) {
              const raw = String(code.rawValue || '').trim();
              if (!raw) continue;
              if (!parsePayloadQrPunto(raw)) continue;
              doneRef.current = true;
              cleanup();
              onResultRef.current(raw);
              return;
            }
          } catch {
            /* seguir escaneando */
          }
        }, 350);
      } catch {
        setFase('noCamera');
      }
    };

    init();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[80] bg-black flex flex-col">
      <div className="px-5 pt-10 pb-4 flex items-center justify-between flex-shrink-0">
        <div>
          <p className="text-white font-black text-lg">Escanear QR de ronda</p>
          <p className="text-slate-400 text-xs mt-0.5">Apuntá al sticker del punto de control</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center active:bg-white/20"
        >
          <X size={20} className="text-white" />
        </button>
      </div>

      <div className="flex-1 relative overflow-hidden">
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-cover" playsInline muted />

        {fase === 'scan' && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="relative w-[70vw] max-w-[280px] aspect-square">
              <div className="absolute inset-0 rounded-3xl border border-white/20" />
              {[
                'top-0 left-0 border-t-[3px] border-l-[3px] rounded-tl-3xl',
                'top-0 right-0 border-t-[3px] border-r-[3px] rounded-tr-3xl',
                'bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-3xl',
                'bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-3xl',
              ].map((cls, i) => (
                <div key={i} className={`absolute w-10 h-10 border-violet-400 ${cls}`} />
              ))}
            </div>
          </div>
        )}

        {fase === 'init' && (
          <div className="absolute inset-0 flex items-center justify-center text-white text-sm font-bold">
            Abriendo cámara…
          </div>
        )}
        {fase === 'noSupport' && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
            <p className="text-white text-sm font-bold">
              Este navegador no lee QR con la cámara. Usá Chrome/Edge o pegá el código a mano.
            </p>
          </div>
        )}
        {fase === 'noCamera' && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
            <p className="text-white text-sm font-bold">
              No se pudo abrir la cámara. Revisá el permiso de este sitio.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
