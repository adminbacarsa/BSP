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

function esWeb(): boolean {
  return Platform.OS === 'web' || typeof window !== 'undefined';
}

function assertSecureContextWeb(): void {
  if (!esWeb() || typeof window === 'undefined') return;
  if (!window.isSecureContext) {
    throw new Error(
      'La ubicación en el navegador requiere HTTPS (o localhost). Abrí el portal por HTTPS.',
    );
  }
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    throw new Error('Este navegador no soporta geolocalización. Probá Chrome actualizado.');
  }
}

export async function pedirPermisoUbicacionRonda(): Promise<void> {
  assertSecureContextWeb();
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error(
      esWeb()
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

function coordsFromGeo(pos: GeolocationPosition): CoordsRonda {
  const h = pos.coords.heading;
  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracyM:
      pos.coords.accuracy != null && Number.isFinite(pos.coords.accuracy)
        ? pos.coords.accuracy
        : null,
    headingDeg:
      h != null && Number.isFinite(h) && h >= 0 ? ((h % 360) + 360) % 360 : null,
  };
}

function geoErrorMessage(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return 'Permiso de ubicación denegado. Permití «Ubicación» para este sitio.';
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return 'GPS no disponible. Activá la ubicación del celular y reintentá.';
  }
  if (err.code === err.TIMEOUT) {
    return 'Timeout al leer GPS. Salí al exterior o reintentá.';
  }
  return 'No se pudo obtener la ubicación.';
}

/** Lectura puntual: en web usa Geolocation API nativa (más fiable que expo-location). */
export async function leerCoordsRonda(): Promise<CoordsRonda> {
  await pedirPermisoUbicacionRonda();

  if (esWeb() && typeof navigator !== 'undefined' && navigator.geolocation) {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(coordsFromGeo(pos)),
        (err) => reject(new Error(geoErrorMessage(err))),
        { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
      );
    });
  }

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
 * Web: navigator.geolocation directo.
 * expo-location en web emite el watchId del browser (≠ id interno) y el primer
 * fix no encuentra callback → clearWatch → queda «Buscando GPS…» para siempre.
 */
async function watchCoordsRondaWeb(
  onCoords: (coords: CoordsRonda) => void,
): Promise<WatchCoordsRondaHandle> {
  let cleared = false;
  let watchId: number | null = null;

  const emit = (pos: GeolocationPosition) => {
    if (cleared) return;
    onCoords(coordsFromGeo(pos));
  };

  // Primer fix obligatorio: si falla permiso/timeout, el caller muestra el error.
  const first = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 5_000,
      timeout: 20_000,
    });
  }).catch((err: GeolocationPositionError) => {
    throw new Error(geoErrorMessage(err));
  });
  emit(first);

  watchId = navigator.geolocation.watchPosition(
    emit,
    (err) => {
      if (!cleared) {
        console.warn('[rondaLocation] watchPosition web:', geoErrorMessage(err));
      }
    },
    { enableHighAccuracy: true, maximumAge: 2_000, timeout: 25_000 },
  );

  return {
    remove: () => {
      cleared = true;
      if (watchId != null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
    },
  };
}

/**
 * Watch GPS frecuente (~2 s / 2 m) + brújula para flecha al punto.
 * El tick al servidor se frena aparte (~12 s).
 */
export async function watchCoordsRonda(
  onCoords: (coords: CoordsRonda) => void,
): Promise<WatchCoordsRondaHandle> {
  await pedirPermisoUbicacionRonda();

  if (esWeb() && typeof navigator !== 'undefined' && navigator.geolocation) {
    return await watchCoordsRondaWeb(onCoords);
  }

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

  // Semilla: primer fix sin esperar al watch (UI deja de decir «Buscando GPS…»).
  try {
    const first = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.BestForNavigation,
    });
    onCoords({
      lat: first.coords.latitude,
      lng: first.coords.longitude,
      accuracyM:
        first.coords.accuracy != null && Number.isFinite(first.coords.accuracy)
          ? first.coords.accuracy
          : null,
      headingDeg: lastHeading != null ? lastHeading : headingFromPos(first),
    });
  } catch {
    /* el watch igual puede entregar después */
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
