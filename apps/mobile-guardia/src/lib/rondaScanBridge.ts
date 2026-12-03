import type { MarcaQrRondaResult } from './marcarQrRondaSesion';

type Listener = (result: MarcaQrRondaResult) => void;

let listener: Listener | null = null;

export function setRondaScanListener(next: Listener | null): void {
  listener = next;
}

export function emitRondaScanResult(result: MarcaQrRondaResult): void {
  listener?.(result);
}
