import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, MapPin, QrCode, RefreshCw } from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  etiquetaModoPunto,
  nuevoIdPunto,
  parsePayloadQrPunto,
  puntosActivos,
  validarMarcaPunto,
} from '@/lib/rondas/rondasLogic';
import type { ObjetivoRonda, PuntoRonda, ValidacionMarcaRonda } from '@/lib/rondas/rondasTypes';
import { rondasService, type ObjetivoRondaDoc } from '@/services/rondasService';
import QrRondaScannerModal from '@/components/objetivo/QrRondaScannerModal';

export type MarcaCircuitoPayload = {
  rondaId: string;
  rondaNombre: string;
  punto: PuntoRonda;
  rondaVueltaId: string;
  validacion: ValidacionMarcaRonda;
  distanciaM: number | null;
  lat?: number;
  lng?: number;
  canal: 'LIBRO';
  text: string;
};

function resolverPuntoDesdeQr(
  raw: string,
  empresaId: string,
  objectiveId: string,
  rondas: ObjetivoRondaDoc[],
): { ronda: ObjetivoRondaDoc; punto: PuntoRonda; payload: string } | { error: string } {
  const parsed = parsePayloadQrPunto(raw);
  if (!parsed) return { error: 'El texto no es un QR de ronda COSP' };
  if (parsed.empresaId !== empresaId || parsed.objectiveId !== objectiveId) {
    return { error: 'Ese QR es de otro objetivo' };
  }
  const matchRonda = rondas.find((r) =>
    puntosActivos(r).some((p) => p.id === parsed.puntoId && p.qrToken === parsed.qrToken),
  );
  const matchPunto = matchRonda
    ? puntosActivos(matchRonda).find((p) => p.id === parsed.puntoId)
    : null;
  if (!matchRonda?.id || !matchPunto) {
    return { error: 'QR no coincide con ningún punto activo' };
  }
  return { ronda: matchRonda, punto: matchPunto, payload: raw.trim() };
}

export default function MarcarCircuitoRonda({
  empresaId,
  objectiveId,
  onMarcar,
  busy,
}: {
  empresaId: string;
  objectiveId: string;
  onMarcar: (payload: MarcaCircuitoPayload) => Promise<void> | void;
  busy?: boolean;
}) {
  const [rondas, setRondas] = useState<ObjetivoRondaDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [rondaId, setRondaId] = useState('');
  const [puntoId, setPuntoId] = useState('');
  const [qrText, setQrText] = useState('');
  const [msg, setMsg] = useState('');
  const [localBusy, setLocalBusy] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const vueltaRef = useRef(nuevoIdPunto());

  useEffect(() => {
    setLoading(true);
    return rondasService.subscribeRondasObjetivo(empresaId, objectiveId, (items) => {
      setRondas(items);
      setLoading(false);
      if (!rondaId && items[0]?.id) setRondaId(items[0].id!);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, objectiveId]);

  const ronda: ObjetivoRonda | null = useMemo(
    () => rondas.find((r) => r.id === rondaId) || rondas[0] || null,
    [rondas, rondaId],
  );
  const activos = useMemo(() => puntosActivos(ronda), [ronda]);
  const punto = activos.find((p) => p.id === puntoId) || null;

  const ubicacionActual = () =>
    new Promise<{ lat: number; lng: number } | null>((resolve) => {
      if (!navigator.geolocation) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 },
      );
    });

  const aplicarQr = (raw: string): boolean => {
    const res = resolverPuntoDesdeQr(raw, empresaId, objectiveId, rondas);
    if ('error' in res) {
      setMsg(res.error);
      return false;
    }
    setRondaId(res.ronda.id!);
    setPuntoId(res.punto.id);
    setQrText(res.payload);
    setMsg(`Punto «${res.punto.nombre}» reconocido`);
    return true;
  };

  const marcar = async (opts: {
    usarQr: boolean;
    usarGps: boolean;
    puntoOverride?: PuntoRonda;
    rondaOverride?: ObjetivoRondaDoc;
    qrOverride?: string;
  }) => {
    const rondaActiva = opts.rondaOverride || ronda;
    const puntoActivo = opts.puntoOverride || punto;
    if (!rondaActiva?.id || !puntoActivo) {
      setMsg('Elegí un punto del circuito');
      return;
    }
    setLocalBusy(true);
    setMsg('');
    try {
      const coords = opts.usarGps || puntoActivo.modo !== 'qr' ? await ubicacionActual() : null;
      const qrPayload = opts.qrOverride
        ?? (opts.usarQr ? qrText.trim() : qrText.trim() || null);
      const res = validarMarcaPunto({
        punto: puntoActivo,
        empresaId,
        objectiveId,
        qrPayload,
        coords,
      });
      if (!res.ok) {
        setMsg(res.mensaje || 'No se pudo validar el punto');
        if (res.validacion === 'FUERA_RADIO') {
          try {
            await addDoc(collection(db, 'novedades'), {
              type: 'RONDA_FUERA_RADIO',
              status: 'PENDIENTE',
              source: 'LIBRO_GUARDIA',
              empresaId,
              objectiveId,
              objectiveName: rondaActiva.objectiveName || '',
              clientId: rondaActiva.clientId || '',
              clientName: rondaActiva.clientName || '',
              title: `Ronda fuera de radio · ${puntoActivo.nombre}`,
              description: res.mensaje || 'Intento de marca fuera del radio del punto',
              rondaId: rondaActiva.id,
              puntoRondaId: puntoActivo.id,
              puntoRondaNombre: puntoActivo.nombre,
              ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
              ...(res.distanciaM != null ? { distanciaM: res.distanciaM } : {}),
              createdAt: serverTimestamp(),
            });
          } catch {
            /* la marca falló igual; el aviso a Ops es best-effort */
          }
        }
        return;
      }
      await onMarcar({
        rondaId: rondaActiva.id,
        rondaNombre: rondaActiva.nombre,
        punto: puntoActivo,
        rondaVueltaId: vueltaRef.current,
        validacion: res.validacion,
        distanciaM: res.distanciaM,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        canal: 'LIBRO',
        text: `Ronda · ${puntoActivo.nombre} (${etiquetaModoPunto(puntoActivo.modo)}) · ${res.validacion}`,
      });
    } finally {
      setLocalBusy(false);
    }
  };

  const pegarYValidarQr = async () => {
    let raw = qrText.trim();
    if (!raw) {
      try {
        raw = (await navigator.clipboard.readText()).trim();
      } catch {
        setMsg('Pegá el código del QR o permití leer el portapapeles');
        return;
      }
    }
    aplicarQr(raw);
  };

  const onScanResult = async (raw: string) => {
    setScanOpen(false);
    const res = resolverPuntoDesdeQr(raw, empresaId, objectiveId, rondas);
    if ('error' in res) {
      setMsg(res.error);
      return;
    }
    setRondaId(res.ronda.id!);
    setPuntoId(res.punto.id);
    setQrText(res.payload);
    setMsg(`QR leído · ${res.punto.nombre}`);
    // Tras escanear, intenta marcar (GPS si el modo lo pide).
    await marcar({
      usarQr: true,
      usarGps: res.punto.modo !== 'qr',
      puntoOverride: res.punto,
      rondaOverride: res.ronda,
      qrOverride: res.payload,
    });
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-violet-100 bg-violet-50/50 px-3 py-4 text-xs font-bold text-violet-600 flex items-center gap-2">
        <RefreshCw size={14} className="animate-spin" /> Cargando circuito…
      </div>
    );
  }

  if (!rondas.length || !activos.length) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-[11px] text-slate-500">
        Este objetivo no tiene circuito configurado. Podés dejar una ronda libre abajo, o pedile al
        supervisor que arme los puntos en el módulo Rondas.
      </div>
    );
  }

  const disabled = busy || localBusy;

  return (
    <div className="rounded-2xl border-2 border-violet-200 bg-violet-50/40 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-violet-600">
          Circuito de ronda
        </p>
        {rondas.length > 1 && (
          <select
            value={ronda?.id || ''}
            onChange={(e) => {
              setRondaId(e.target.value);
              setPuntoId('');
            }}
            className="text-[11px] font-bold rounded-xl border border-violet-200 bg-white px-2 py-1"
          >
            {rondas.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nombre}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="space-y-1.5">
        {activos.map((p) => {
          const active = p.id === puntoId;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setPuntoId(p.id)}
              className={`w-full text-left px-3 py-2.5 rounded-xl border-2 transition-all active:scale-[0.99] ${
                active
                  ? 'border-violet-500 bg-white shadow-sm'
                  : 'border-transparent bg-white/70 hover:border-violet-200'
              }`}
            >
              <p className="text-sm font-black text-slate-800">
                {p.orden}. {p.nombre}
              </p>
              <p className="text-[10px] font-bold text-slate-400 mt-0.5">
                {etiquetaModoPunto(p.modo)}
                {p.lat != null && p.lng != null ? ` · radio ${p.radioM} m` : ''}
              </p>
            </button>
          );
        })}
      </div>

      <div className="space-y-2">
        <label className="text-[10px] font-black uppercase text-slate-400">Código QR</label>
        <div className="flex gap-2">
          <input
            value={qrText}
            onChange={(e) => setQrText(e.target.value)}
            placeholder="Pegá COSP-RONDA|v1|…"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-[11px] font-mono bg-white"
          />
          <button
            type="button"
            onClick={pegarYValidarQr}
            disabled={disabled}
            className="px-3 py-2 rounded-xl border border-violet-200 bg-white text-violet-700 text-[10px] font-black uppercase flex items-center gap-1"
          >
            <QrCode size={14} /> Pegar
          </button>
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            disabled={disabled}
            className="px-3 py-2 rounded-xl bg-violet-600 text-white text-[10px] font-black uppercase flex items-center gap-1 disabled:opacity-50"
          >
            <Camera size={14} /> Scan
          </button>
        </div>
      </div>

      {msg && (
        <p className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {msg}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled || !punto}
          onClick={() => marcar({ usarQr: true, usarGps: true })}
          className="py-3 rounded-2xl bg-violet-600 text-white text-xs font-black uppercase flex items-center justify-center gap-2 disabled:opacity-50 shadow-md"
        >
          {disabled ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
          Marcar punto
        </button>
        <button
          type="button"
          disabled={disabled || !punto || punto.modo === 'qr'}
          onClick={() => marcar({ usarQr: false, usarGps: true })}
          className="py-3 rounded-2xl border-2 border-violet-200 bg-white text-violet-700 text-xs font-black uppercase flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <MapPin size={14} /> Solo GPS
        </button>
      </div>

      {scanOpen && (
        <QrRondaScannerModal onClose={() => setScanOpen(false)} onResult={onScanResult} />
      )}
    </div>
  );
}
