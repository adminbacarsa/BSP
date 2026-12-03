import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommandButton } from './ui/CommandButton';
import { useTheme } from '../theme/ThemeContext';
import { extraerPayloadQrRonda } from '../lib/rondaQrPayload';

type Props = {
  visible: boolean;
  onClose: () => void;
  onPayload: (payload: string) => void;
};

export function RondaQrScanner({ visible, onClose, onPayload }: Props) {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (visible) setLocked(false);
  }, [visible]);

  const onBarcode = (result: BarcodeScanningResult) => {
    if (locked) return;
    const raw = String(result?.data || '').trim();
    const payload = extraerPayloadQrRonda(raw);
    if (!payload) return;
    setLocked(true);
    onPayload(payload);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: '#0f172a', paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text style={styles.title}>Escanear sticker QR</Text>
          <Pressable onPress={onClose} hitSlop={12}>
            <Text style={styles.close}>Cerrar</Text>
          </Pressable>
        </View>

        {!permission?.granted ? (
          <View style={styles.center}>
            <Text style={[styles.meta, { color: '#cbd5e1' }]}>
              Necesitamos la cámara para leer el QR del punto.
            </Text>
            <CommandButton label="Permitir cámara" variant="primary" onPress={() => void requestPermission()} />
          </View>
        ) : (
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={locked ? undefined : onBarcode}
          />
        )}

        <Text style={[styles.hint, { color: palette.onSurfaceMuted || '#94a3b8', paddingBottom: insets.bottom + 12 }]}>
          Apuntá al sticker del puesto. También podés escanearlo con la cámara del sistema (abre el link web).
        </Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  title: { color: '#fff', fontWeight: '800', fontSize: 16 },
  close: { color: '#a5b4fc', fontWeight: '700' },
  camera: { flex: 1, marginHorizontal: 12, borderRadius: 16, overflow: 'hidden' },
  center: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  meta: { fontSize: 14, lineHeight: 20 },
  hint: { fontSize: 12, lineHeight: 18, paddingHorizontal: 16, paddingTop: 12 },
});
