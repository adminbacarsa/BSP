import * as ImagePicker from 'expo-image-picker';
import { extraerPayloadQrRonda, RONDA_QR_MARCA_URL } from './rondaQrPayload';

/**
 * Cámara nativa vía ImagePicker (ya está en el binario).
 * No usa expo-camera (pantalla negra en OTA sin rebuild).
 * Decodifica el QR en el endpoint rondaQrMarca.
 */
export async function capturarYDecodificarQrRonda(): Promise<
  { ok: true; payload: string } | { ok: false; error: string; cancelled?: boolean }
> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    return { ok: false, error: 'Necesitamos permiso de cámara para leer el sticker.' };
  }

  const shot = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.75,
    base64: true,
    allowsEditing: false,
    exif: false,
  });

  if (shot.canceled || !shot.assets?.[0]) {
    return { ok: false, error: 'Cancelado', cancelled: true };
  }

  const asset = shot.assets[0];
  const b64 = String(asset.base64 || '').trim();
  if (!b64) {
    return { ok: false, error: 'No se pudo leer la foto. Probá de nuevo con buena luz.' };
  }

  const mime = asset.mimeType || 'image/jpeg';
  const dataUrl = `data:${mime};base64,${b64}`;

  try {
    const res = await fetch(RONDA_QR_MARCA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ imageBase64: dataUrl, decodeOnly: true }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      payload?: string | null;
      error?: string;
    };
    const payload = extraerPayloadQrRonda(String(data.payload || '')) || String(data.payload || '').trim();
    if (payload && extraerPayloadQrRonda(payload)) {
      return { ok: true, payload: extraerPayloadQrRonda(payload)! };
    }
    if (payload) return { ok: true, payload };
    return {
      ok: false,
      error: data.error || 'No leí un QR de ronda en la foto. Enfocá el sticker de cerca.',
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'No se pudo decodificar el QR',
    };
  }
}
