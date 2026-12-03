/**
 * Reexport: el flujo real abre la cámara del sistema (ImagePicker).
 * No usar CameraView/launchScanner acá — en estos builds no abre o queda negro.
 */
export {
  capturarYDecodificarQrRonda,
  escanearOCapturarQrRonda,
} from './capturarQrRonda';
