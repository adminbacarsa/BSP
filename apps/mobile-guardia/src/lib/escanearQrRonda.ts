/**
 * Escaneo QR sin montar CameraView (en OTA el preview queda negro).
 * Usa el escáner del sistema (Google Code Scanner / DataScanner iOS).
 */
import { CameraView } from 'expo-camera';
import { Platform } from 'react-native';
import { extraerPayloadQrRonda } from './rondaQrPayload';

export type EscanearQrRondaResult =
  | { ok: true; payload: string }
  | { ok: false; cancelled?: boolean; mensaje: string };

/**
 * Abre el escáner nativo, espera un QR COSP y lo devuelve.
 * No monta preview embebido.
 */
export async function escanearQrRondaNativo(): Promise<EscanearQrRondaResult> {
  if (Platform.OS === 'web') {
    return {
      ok: false,
      mensaje: 'En la web usá la cámara del celular apuntando al sticker (abre el link solo).',
    };
  }

  try {
    if (!CameraView.isModernBarcodeScannerAvailable) {
      return {
        ok: false,
        mensaje:
          'Este celular no tiene escáner QR del sistema. Abrí la cámara del teléfono, apuntá al sticker y se marca solo.',
      };
    }

    return await new Promise<EscanearQrRondaResult>((resolve) => {
      let settled = false;
      const finish = (result: EscanearQrRondaResult) => {
        if (settled) return;
        settled = true;
        try {
          sub.remove();
        } catch {
          /* ok */
        }
        resolve(result);
      };

      const sub = CameraView.onModernBarcodeScanned((event) => {
        const raw = String(event?.data || '');
        void CameraView.dismissScanner().catch(() => undefined);
        const payload = extraerPayloadQrRonda(raw);
        if (!payload) {
          finish({
            ok: false,
            mensaje: 'Ese QR no es de ronda COSP. Apuntá al sticker del punto.',
          });
          return;
        }
        finish({ ok: true, payload });
      });

      void (async () => {
        try {
          await CameraView.launchScanner({ barcodeTypes: ['qr'] });
          // Android: al leer o cancelar se resuelve. Si canceló sin leer:
          if (!settled) {
            finish({ ok: false, cancelled: true, mensaje: 'Escaneo cancelado.' });
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e || '');
          if (/cancel/i.test(msg)) {
            finish({ ok: false, cancelled: true, mensaje: 'Escaneo cancelado.' });
            return;
          }
          finish({
            ok: false,
            mensaje:
              'No se pudo abrir el escáner. Abrí la cámara del teléfono, apuntá al sticker del punto y se marca solo.',
          });
        }
      })();
    });
  } catch (e) {
    return {
      ok: false,
      mensaje:
        e instanceof Error
          ? e.message
          : 'No se pudo abrir el escáner. Usá la cámara del teléfono sobre el sticker.',
    };
  }
}
