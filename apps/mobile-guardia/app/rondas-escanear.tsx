import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { RequireAuth } from '../src/hooks/useRequireAuth';
import { CommandButton } from '../src/components/ui/CommandButton';
import { extraerPayloadQrRonda } from '../src/lib/rondaQrPayload';
import { marcarQrRondaSesion } from '../src/lib/marcarQrRondaSesion';
import { emitRondaScanResult } from '../src/lib/rondaScanBridge';
import { appAlert } from '@/lib/appAlert';

type Fase = 'boot' | 'preview' | 'sending' | 'done';

/**
 * Escaneo QR en vivo: cámara a pantalla completa, lee sola, marca y vuelve.
 * Sin foto, sin ImagePicker, sin Modal.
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
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ sesionId?: string }>();
  const sesionId = String(params.sesionId || '').trim();
  const [permission, requestPermission] = useCameraPermissions();
  const [fase, setFase] = useState<Fase>('boot');
  const [hint, setHint] = useState('Preparando cámara…');
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  const mounted = useRef(true);

  const cerrar = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/rondas');
  }, [router]);

  const procesarRaw = useCallback(
    async (raw: string) => {
      if (lockedRef.current || !mounted.current) return;
      const payload = extraerPayloadQrRonda(raw);
      if (!payload) {
        setHint('Ese QR no es de ronda COSP. Seguí apuntando…');
        return;
      }
      lockedRef.current = true;
      setLocked(true);
      setFase('sending');
      setHint('QR leído. Marcando…');
      try {
        if (!sesionId) {
          appAlert('Ronda', 'Falta la sesión. Volvé e iniciá la ronda.');
          cerrar();
          return;
        }
        const result = await marcarQrRondaSesion({ sesionId, rawQr: payload });
        emitRondaScanResult(result);
        setFase('done');
        setHint(result.mensaje);
        if (!result.ok) {
          appAlert('QR', result.mensaje);
          lockedRef.current = false;
          setLocked(false);
          setFase('preview');
          setHint('Apuntá al sticker del punto');
          return;
        }
        setTimeout(() => {
          if (mounted.current) cerrar();
        }, 700);
      } catch (e) {
        lockedRef.current = false;
        setLocked(false);
        setFase('preview');
        setHint(e instanceof Error ? e.message : 'Error al marcar');
        appAlert('QR', e instanceof Error ? e.message : 'Error al marcar');
      }
    },
    [sesionId, cerrar],
  );

  const onBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      void procesarRaw(String(result?.data || ''));
    },
    [procesarRaw],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!sesionId) {
      appAlert('Ronda', 'Falta la sesión. Volvé e iniciá la ronda.');
      cerrar();
      return;
    }
    setFase('preview');
    setHint('Apuntá al sticker del punto');
  }, [sesionId, cerrar]);

  const scanningEnabled = fase === 'preview' && !locked && !!permission?.granted;

  return (
    <>
      <Stack.Screen options={{ title: 'Escanear QR', headerShown: true }} />
      <View style={styles.root}>
        {fase === 'boot' ? (
          <View style={styles.center}>
            <ActivityIndicator color="#a5b4fc" size="large" />
            <Text style={styles.hint}>{hint}</Text>
          </View>
        ) : null}

        {fase !== 'boot' ? (
          !permission?.granted ? (
            <View style={styles.center}>
              <Text style={styles.hint}>Necesitamos la cámara para leer el QR.</Text>
              <CommandButton
                label="Permitir cámara"
                variant="primary"
                onPress={() => void requestPermission()}
              />
              <CommandButton label="Volver" variant="secondary" onPress={cerrar} />
            </View>
          ) : (
            <View style={styles.cameraWrap}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={scanningEnabled ? onBarcode : undefined}
              />
              <View pointerEvents="none" style={styles.overlay}>
                <View style={styles.frame} />
              </View>
              <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
                <Text style={styles.hint}>{hint}</Text>
                {fase === 'sending' ? (
                  <ActivityIndicator color="#a5b4fc" />
                ) : (
                  <Pressable onPress={cerrar} hitSlop={12}>
                    <Text style={styles.close}>Cerrar</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0f172a' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 16,
  },
  cameraWrap: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: {
    width: 240,
    height: 240,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: 'rgba(165, 180, 252, 0.95)',
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
    alignItems: 'center',
    backgroundColor: 'rgba(15,23,42,0.72)',
  },
  hint: {
    color: '#e2e8f0',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 20,
  },
  close: { color: '#a5b4fc', fontWeight: '800', fontSize: 15 },
});
