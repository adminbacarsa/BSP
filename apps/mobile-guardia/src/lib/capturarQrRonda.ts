import * as ImagePicker from 'expo-image-picker';
import { extraerPayloadQrRonda, RONDA_QR_MARCA_URL } from './rondaQrPayload';

type Resultado =
  | { ok: true; payload: string }
  | { ok: false; error: string; cancelled?: boolean };

async function decodificarPayloadLocal(uri: string): Promise<string | null> {
  try {
    const camera = await import('expo-camera');
    const hits = await camera.scanFromURLAsync(uri, ['qr']);
    for (const hit of hits || []) {
      const payload = extraerPayloadQrRonda(String(hit?.data || ''));
      if (payload) return payload;
    }
  } catch {
    /* sin módulo o sin QR en imagen */
  }
  return null;
}

async function decodificarPayloadServidor(dataUrl: string): Promise<Resultado> {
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
    const extracted =
      extraerPayloadQrRonda(String(data.payload || '')) || String(data.payload || '').trim();
    if (extracted && extraerPayloadQrRonda(extracted)) {
      return { ok: true, payload: extraerPayloadQrRonda(extracted)! };
    }
    if (extracted) return { ok: true, payload: extracted };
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

/**
 * Abre la cámara nativa del celular (ImagePicker), lee el QR y devuelve el payload.
 * No usa CameraView ni launchScanner (pantalla negra / no abre en estos builds).
 */
export async function capturarYDecodificarQrRonda(): Promise<Resultado> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    return { ok: false, error: 'Necesitamos permiso de cámara para leer el sticker.' };
  }

  const shot = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.85,
    base64: true,
    allowsEditing: false,
    exif: false,
  });

  if (shot.canceled || !shot.assets?.[0]) {
    return { ok: false, error: 'Cancelado', cancelled: true };
  }

  const asset = shot.assets[0];
  const uri = String(asset.uri || '').trim();
  if (uri) {
    const local = await decodificarPayloadLocal(uri);
    if (local) return { ok: true, payload: local };
  }

  const b64 = String(asset.base64 || '').trim();
  if (!b64) {
    return { ok: false, error: 'No se pudo leer la foto. Probá de nuevo con buena luz.' };
  }

  const mime = asset.mimeType || 'image/jpeg';
  return decodificarPayloadServidor(`data:${mime};base64,${b64}`);
}

/** Alias estable para la pantalla de rondas. */
export async function escanearOCapturarQrRonda(): Promise<Resultado> {
  return capturarYDecodificarQrRonda();
}
