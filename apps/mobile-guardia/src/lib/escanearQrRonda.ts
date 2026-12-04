/**
 * Escaneo QR sin montar CameraView (en OTA el preview queda negro).
 * Importa expo-camera solo al tocar Escanear.
 * Si el binario no trae el módulo nativo → mensaje claro (hace falta EAS build).
 */
import { Platform } from 'react-native';
import { extraerPayloadQrRonda } from './rondaQrPayload';

export type EscanearQrRondaResult =
  | { ok: true; payload: string }
  | { ok: false; cancelled?: boolean; mensaje: string; needsNativeBuild?: boolean };

const MSG_SIN_NATIVO =
  'El escáner de la app no está en esta instalación (hace falta actualizar el APK).\n\nMientras tanto: abrí la cámara del teléfono, apuntá al sticker del punto y se marca solo.';

const MSG_SIN_SISTEMA =
  'Este celular no tiene escáner QR del sistema.\n\nAbrí la cámara del teléfono, apuntá al sticker y se marca solo.';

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
    const mod = await import('expo-camera');
    const CameraView = mod.CameraView ?? (mod as { default?: typeof mod.CameraView }).default;

    if (!CameraView || typeof CameraView.launchScanner !== 'function') {
      return { ok: false, needsNativeBuild: true, mensaje: MSG_SIN_NATIVO };
    }

    if (CameraView.isModernBarcodeScannerAvailable !== true) {
      return { ok: false, mensaje: MSG_SIN_SISTEMA };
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
          if (!settled) {
            finish({ ok: false, cancelled: true, mensaje: 'Escaneo cancelado.' });
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e || '');
          if (/cancel/i.test(msg)) {
            finish({ ok: false, cancelled: true, mensaje: 'Escaneo cancelado.' });
            return;
          }
          if (/undefined|native|ExpoCamera|isModernBarcode/i.test(msg)) {
            finish({ ok: false, needsNativeBuild: true, mensaje: MSG_SIN_NATIVO });
            return;
          }
          finish({
            ok: false,
            mensaje:
              'No se pudo abrir el escáner.\n\nAbrí la cámara del teléfono, apuntá al sticker del punto y se marca solo.',
          });
        }
      })();
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e || '');
    if (/undefined|native|ExpoCamera|Cannot find|isModernBarcode/i.test(msg)) {
      return { ok: false, needsNativeBuild: true, mensaje: MSG_SIN_NATIVO };
    }
    return {
      ok: false,
      mensaje:
        'No se pudo abrir el escáner.\n\nUsá la cámara del teléfono sobre el sticker: se marca solo.',
    };
  }
}
