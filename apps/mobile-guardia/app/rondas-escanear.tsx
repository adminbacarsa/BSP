import { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RequireAuth } from '../src/hooks/useRequireAuth';
import { CommandButton } from '../src/components/ui/CommandButton';
import { emitRondaScanResult } from '../src/lib/rondaScanBridge';
import { appAlert } from '@/lib/appAlert';

/**
 * Ruta de respaldo. No importa expo-camera al cargar el bundle de /rondas.
 * Preferí el botón Escanear en /rondas (import dinámico).
 */
export default function RondasEscanearScreen() {
  return (
    <RequireAuth>
      <RondasEscanearContent />
    </RequireAuth>
  );
}

function RondasEscanearContent() {
  const router = useRouter();
  const params = useLocalSearchParams<{ sesionId?: string }>();
  const sesionId = String(params.sesionId || '').trim();
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    const cerrar = () => {
      if (router.canGoBack()) router.back();
      else router.replace('/rondas');
    };

    void (async () => {
      if (!sesionId) {
        appAlert('Ronda', 'Falta la sesión. Volvé e iniciá la ronda.');
        cerrar();
        return;
      }

      try {
        const [{ escanearQrRondaNativo }, { marcarQrRondaSesion }] = await Promise.all([
          import('../src/lib/escanearQrRonda'),
          import('../src/lib/marcarQrRondaSesion'),
        ]);
        const scan = await escanearQrRondaNativo();
        if (!scan.ok) {
          if (!scan.cancelled) {
            appAlert('Escanear QR', scan.mensaje);
          }
          cerrar();
          return;
        }
        const result = await marcarQrRondaSesion({ sesionId, rawQr: scan.payload });
        emitRondaScanResult(result);
        if (!result.ok) {
          appAlert('QR', result.mensaje);
        }
      } catch (e) {
        appAlert('QR', e instanceof Error ? e.message : 'Error al marcar');
      }
      cerrar();
    })();
  }, [sesionId, router]);

  return (
    <>
      <Stack.Screen options={{ title: 'Escanear QR', headerShown: true }} />
      <View style={styles.root}>
        <ActivityIndicator color="#a5b4fc" size="large" />
        <Text style={styles.hint}>Abriendo escáner…</Text>
        <Text style={styles.sub}>
          Si queda en negro, cerrá y usá la cámara del teléfono apuntando al sticker: se marca solo.
        </Text>
        <CommandButton
          label="Cancelar"
          variant="secondary"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/rondas');
          }}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0f172a',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 16,
  },
  hint: {
    color: '#e2e8f0',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  sub: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    maxWidth: 320,
  },
});
