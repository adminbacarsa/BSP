import { CameraView, requestCameraPermissionsAsync } from 'expo-camera';
import { extraerPayloadQrRonda } from './rondaQrPayload';

type Resultado =
  | { ok: true; payload: string }
  | { ok: false; error: string; cancelled?: boolean };

/**
 * Escáner nativo del sistema (Google Code Scanner / DataScanner iOS).
 * No monta CameraView: evita la pantalla negra del preview embebido en OTA.
 */
export async function escanearQrRonda(): Promise<Resultado> {
  const perm = await requestCameraPermissionsAsync();
  if (!perm.granted) {
    return { ok: false, error: 'Necesitamos permiso de cámara para leer el sticker.' };
  }

  if (!CameraView.isModernBarcodeScannerAvailable) {
    return {
      ok: false,
      error: 'Este celular no tiene el escáner de códigos. Actualizá la app desde la tienda.',
    };
  }

  let raw = '';
  const sub = CameraView.onModernBarcodeScanned((event) => {
    raw = String(event?.data || '').trim();
  });

  try {
    await CameraView.launchScanner({ barcodeTypes: ['qr'] });
    sub.remove();
    try {
      await CameraView.dismissScanner();
    } catch {
      /* Android cierra solo */
    }

    const payload = extraerPayloadQrRonda(raw);
    if (!payload) {
      return { ok: false, error: 'Ese QR no es de ronda COSP. Apuntá al sticker del punto.' };
    }
    return { ok: true, payload };
  } catch (e) {
    sub.remove();
    const msg = e instanceof Error ? e.message : String(e || '');
    if (/cancel/i.test(msg)) {
      return { ok: false, error: 'Cancelado', cancelled: true };
    }
    return {
      ok: false,
      error: msg || 'No se pudo abrir el escáner de QR.',
    };
  }
}
