import * as Location from 'expo-location';
import { Platform } from 'react-native';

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

export async function leerCoordsRonda(): Promise<{ lat: number; lng: number }> {
  await pedirPermisoUbicacionRonda();
  const pos = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/** Watch GPS con intervalo ~10 s (el tick al servidor se frena aparte a 12 s). */
export async function watchCoordsRonda(
  onCoords: (lat: number, lng: number) => void,
): Promise<Location.LocationSubscription> {
  await pedirPermisoUbicacionRonda();
  return Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.High,
      timeInterval: 10_000,
      distanceInterval: 8,
    },
    (pos) => {
      onCoords(pos.coords.latitude, pos.coords.longitude);
    },
  );
}
