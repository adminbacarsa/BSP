import * as Location from 'expo-location';
import { Platform } from 'react-native';

export type CoordsRonda = {
  lat: number;
  lng: number;
  /** Precisión horizontal en metros (si el SO la informa). */
  accuracyM?: number | null;
  /** Rumbo del dispositivo 0–360 (norte=0). Null si no hay brújula/GPS course. */
  headingDeg?: number | null;
};

export async function pedirPermisoUbicacionRonda(): Promise<void> {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (!window.isSecureContext) {
      throw new Error(
        'La ubicación en el navegador requiere HTTPS (o localhost). Abrí el portal por HTTPS.',
      );
    }
  }
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error(
      Platform.OS === 'web'
        ? 'Permiso de ubicación denegado. Permití «Ubicación» para este sitio.'
        : 'Permiso de ubicación denegado. Activá GPS en ajustes.',
    );
  }
}

function headingFromPos(pos: Location.LocationObject): number | null {
  const h = pos.coords.heading;
  if (h == null || !Number.isFinite(h) || h < 0) return null;
  return ((h % 360) + 360) % 360;
}

export async function leerCoordsRonda(): Promise<CoordsRonda> {
  await pedirPermisoUbicacionRonda();
  const pos = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.BestForNavigation,
  });
  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracyM:
      pos.coords.accuracy != null && Number.isFinite(pos.coords.accuracy)
        ? pos.coords.accuracy
        : null,
    headingDeg: headingFromPos(pos),
  };
}

export type WatchCoordsRondaHandle = {
  remove: () => void;
};

/**
 * Watch GPS frecuente (~2 s / 2 m) + brújula para flecha al punto.
 * El tick al servidor se frena aparte (~12 s).
 */
export async function watchCoordsRonda(
  onCoords: (coords: CoordsRonda) => void,
): Promise<WatchCoordsRondaHandle> {
  await pedirPermisoUbicacionRonda();

  let lastHeading: number | null = null;
  let headingSub: Location.LocationSubscription | null = null;

  try {
    headingSub = await Location.watchHeadingAsync((h) => {
      const mag = Number(h.trueHeading >= 0 ? h.trueHeading : h.magHeading);
      if (!Number.isFinite(mag) || mag < 0) return;
      lastHeading = ((mag % 360) + 360) % 360;
    });
  } catch {
    /* web / sin brújula: usamos course del GPS si viene */
  }

  const posSub = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: 2_000,
      distanceInterval: 2,
      mayShowUserSettingsDialog: true,
    },
    (pos) => {
      const fromGps = headingFromPos(pos);
      onCoords({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyM:
          pos.coords.accuracy != null && Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : null,
        headingDeg: lastHeading != null ? lastHeading : fromGps,
      });
    },
  );

  return {
    remove: () => {
      posSub.remove();
      headingSub?.remove();
    },
  };
}
