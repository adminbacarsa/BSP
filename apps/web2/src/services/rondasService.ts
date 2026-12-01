import { db, onSnapshotFresh } from '@/lib/firebase';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  limit,
  type Timestamp,
} from 'firebase/firestore';
import type { ObjetivoRonda, PuntoRonda } from '@/lib/rondas/rondasTypes';
import { puntosActivos } from '@/lib/rondas/rondasLogic';

const RONDAS = 'objetivo_rondas';

export type ObjetivoRondaDoc = ObjetivoRonda & {
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
};

export type ObjetivoLiteRonda = {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
};

function cleanPuntos(puntos: PuntoRonda[] | undefined): PuntoRonda[] {
  return (Array.isArray(puntos) ? puntos : []).map((p, idx) => ({
    id: String(p.id || '').trim(),
    nombre: String(p.nombre || '').trim() || `Punto ${idx + 1}`,
    orden: Number(p.orden) || idx + 1,
    activo: p.activo !== false,
    modo: p.modo || 'qr_o_gps',
    lat: p.lat == null || !Number.isFinite(Number(p.lat)) ? null : Number(p.lat),
    lng: p.lng == null || !Number.isFinite(Number(p.lng)) ? null : Number(p.lng),
    radioM: Number(p.radioM) > 0 ? Number(p.radioM) : 80,
    qrToken: String(p.qrToken || '').trim(),
    minutosHastaSiguiente:
      p.minutosHastaSiguiente == null || !Number.isFinite(Number(p.minutosHastaSiguiente))
        ? null
        : Math.max(0, Math.round(Number(p.minutosHastaSiguiente))),
    minutosEnPunto:
      p.minutosEnPunto == null || !Number.isFinite(Number(p.minutosEnPunto))
        ? null
        : Math.max(0, Math.round(Number(p.minutosEnPunto))),
  }));
}

function cleanAgenda(data: Partial<ObjetivoRonda>): {
  horaInicio: string | null;
  diasSemana: ObjetivoRonda['diasSemana'];
  bandasAplicables: ObjetivoRonda['bandasAplicables'];
  margenAlertaMinutos: number | null;
  duracionEstimadaMinutos: number | null;
} {
  const horaRaw = String(data.horaInicio || '').trim();
  const horaInicio = /^([01]?\d|2[0-3]):([0-5]\d)$/.test(horaRaw) ? horaRaw : null;
  const dias = Array.isArray(data.diasSemana)
    ? data.diasSemana
        .map((d) => Number(d))
        .filter((n): n is 1 | 2 | 3 | 4 | 5 | 6 | 7 => n >= 1 && n <= 7)
    : [];
  const bandasOk = new Set(['M', 'T', 'N', 'D12', 'N12', 'RET']);
  const bandas = Array.isArray(data.bandasAplicables)
    ? data.bandasAplicables
        .map((b) => String(b || '').trim().toUpperCase())
        .filter((b): b is NonNullable<ObjetivoRonda['bandasAplicables']>[number] => bandasOk.has(b))
    : [];
  return {
    horaInicio,
    diasSemana: [...new Set(dias)].sort((a, b) => a - b),
    bandasAplicables: [...new Set(bandas)],
    margenAlertaMinutos:
      data.margenAlertaMinutos == null || !Number.isFinite(Number(data.margenAlertaMinutos))
        ? null
        : Math.max(0, Math.round(Number(data.margenAlertaMinutos))),
    duracionEstimadaMinutos:
      data.duracionEstimadaMinutos == null || !Number.isFinite(Number(data.duracionEstimadaMinutos))
        ? null
        : Math.max(0, Math.round(Number(data.duracionEstimadaMinutos))),
  };
}

export const rondasService = {
  async loadObjectivesForEmpresa(empresaId: string): Promise<ObjetivoLiteRonda[]> {
    const tenant = empresaId.trim();
    if (!tenant) return [];
    const snap = await getDocs(
      query(collection(db, 'clients'), where('empresaId', '==', tenant)),
    );
    const out: ObjetivoLiteRonda[] = [];
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (String(data.status || '').toUpperCase() === 'INACTIVE') continue;
      const clientName = String(data.name || data.razonSocial || data.nombre || d.id);
      const objetivos = Array.isArray(data.objetivos) ? data.objetivos : [];
      for (const raw of objetivos) {
        const o = raw as Record<string, unknown>;
        const id = String(o.id || o.objectiveId || '').trim();
        if (!id) continue;
        if (o.activo === false || String(o.status || '').toUpperCase() === 'INACTIVE') continue;
        out.push({
          id,
          name: String(o.name || o.nombre || id),
          clientId: d.id,
          clientName,
          address: o.address ? String(o.address) : undefined,
          lat: o.lat != null ? Number(o.lat) : o.latitude != null ? Number(o.latitude) : null,
          lng: o.lng != null ? Number(o.lng) : o.longitude != null ? Number(o.longitude) : null,
        });
      }
    }
    out.sort((a, b) =>
      `${a.clientName} ${a.name}`.localeCompare(`${b.clientName} ${b.name}`, 'es'),
    );
    return out;
  },

  subscribeRondasEmpresa(
    empresaId: string,
    onData: (items: ObjetivoRondaDoc[]) => void,
  ): () => void {
    const tenant = empresaId.trim();
    if (!tenant) {
      onData([]);
      return () => {};
    }
    const q = query(
      collection(db, RONDAS),
      where('empresaId', '==', tenant),
      where('activo', '==', true),
      orderBy('objectiveName', 'asc'),
      limit(500),
    );
    return onSnapshotFresh(
      q,
      (snap) => {
        onData(
          snap.docs.map((d) => {
            const data = d.data() as Omit<ObjetivoRondaDoc, 'id'>;
            return {
              id: d.id,
              ...data,
              puntos: cleanPuntos(data.puntos as PuntoRonda[]),
            };
          }),
        );
      },
      () => onData([]),
    );
  },

  subscribeRondasObjetivo(
    empresaId: string,
    objectiveId: string,
    onData: (items: ObjetivoRondaDoc[]) => void,
  ): () => void {
    const tenant = empresaId.trim();
    const obj = objectiveId.trim();
    if (!tenant || !obj) {
      onData([]);
      return () => {};
    }
    const q = query(
      collection(db, RONDAS),
      where('empresaId', '==', tenant),
      where('objectiveId', '==', obj),
      where('activo', '==', true),
      limit(20),
    );
    return onSnapshotFresh(
      q,
      (snap) => {
        onData(
          snap.docs.map((d) => {
            const data = d.data() as Omit<ObjetivoRondaDoc, 'id'>;
            return {
              id: d.id,
              ...data,
              puntos: cleanPuntos(data.puntos as PuntoRonda[]),
            };
          }),
        );
      },
      () => onData([]),
    );
  },

  async createRonda(
    data: Omit<ObjetivoRonda, 'id' | 'activo'> & { activo?: boolean },
  ): Promise<string> {
    const empresaId = String(data.empresaId || '').trim();
    const objectiveId = String(data.objectiveId || '').trim();
    if (!empresaId || !objectiveId) throw new Error('Falta empresa u objetivo');
    const puntos = cleanPuntos(data.puntos);
    if (!puntos.length) throw new Error('Agregá al menos un punto de control');
    if (puntos.some((p) => !p.id || !p.qrToken)) {
      throw new Error('Cada punto necesita id y token QR');
    }
    const agenda = cleanAgenda(data);
    const ref = await addDoc(collection(db, RONDAS), {
      empresaId,
      clientId: String(data.clientId || '').trim(),
      clientName: String(data.clientName || '').trim(),
      objectiveId,
      objectiveName: String(data.objectiveName || '').trim(),
      nombre: String(data.nombre || 'Ronda').trim() || 'Ronda',
      activo: data.activo !== false,
      frecuenciaMinutos:
        data.frecuenciaMinutos == null || Number(data.frecuenciaMinutos) <= 0
          ? null
          : Number(data.frecuenciaMinutos),
      ...agenda,
      puntos,
      creadoPorUid: data.creadoPorUid || '',
      creadoPorNombre: data.creadoPorNombre || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  },

  async updateRonda(
    id: string,
    patch: Partial<
      Pick<
        ObjetivoRonda,
        | 'nombre'
        | 'frecuenciaMinutos'
        | 'horaInicio'
        | 'diasSemana'
        | 'bandasAplicables'
        | 'margenAlertaMinutos'
        | 'duracionEstimadaMinutos'
        | 'puntos'
        | 'activo'
        | 'objectiveName'
        | 'clientName'
      >
    > & {
      actualizadoPorUid?: string;
      actualizadoPorNombre?: string;
    },
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.nombre != null) payload.nombre = String(patch.nombre).trim() || 'Ronda';
    if (patch.frecuenciaMinutos !== undefined) {
      payload.frecuenciaMinutos =
        patch.frecuenciaMinutos == null || Number(patch.frecuenciaMinutos) <= 0
          ? null
          : Number(patch.frecuenciaMinutos);
    }
    if (
      patch.horaInicio !== undefined
      || patch.diasSemana !== undefined
      || patch.bandasAplicables !== undefined
      || patch.margenAlertaMinutos !== undefined
      || patch.duracionEstimadaMinutos !== undefined
    ) {
      const agenda = cleanAgenda(patch);
      if (patch.horaInicio !== undefined) payload.horaInicio = agenda.horaInicio;
      if (patch.diasSemana !== undefined) payload.diasSemana = agenda.diasSemana;
      if (patch.bandasAplicables !== undefined) payload.bandasAplicables = agenda.bandasAplicables;
      if (patch.margenAlertaMinutos !== undefined) {
        payload.margenAlertaMinutos = agenda.margenAlertaMinutos;
      }
      if (patch.duracionEstimadaMinutos !== undefined) {
        payload.duracionEstimadaMinutos = agenda.duracionEstimadaMinutos;
      }
    }
    if (patch.puntos) {
      const puntos = cleanPuntos(patch.puntos);
      if (!puntosActivos({ puntos }).length && patch.activo !== false) {
        // permitir guardar puntos todos inactivos solo si se desactiva la ronda
      }
      payload.puntos = puntos;
    }
    if (patch.activo !== undefined) payload.activo = patch.activo !== false;
    if (patch.objectiveName != null) payload.objectiveName = String(patch.objectiveName).trim();
    if (patch.clientName != null) payload.clientName = String(patch.clientName).trim();
    if (patch.actualizadoPorUid != null) payload.actualizadoPorUid = patch.actualizadoPorUid;
    if (patch.actualizadoPorNombre != null) payload.actualizadoPorNombre = patch.actualizadoPorNombre;
    await updateDoc(doc(db, RONDAS, id), payload);
  },

  async softDeleteRonda(
    id: string,
    meta?: { actualizadoPorUid?: string; actualizadoPorNombre?: string },
  ): Promise<void> {
    await updateDoc(doc(db, RONDAS, id), {
      activo: false,
      updatedAt: serverTimestamp(),
      ...(meta?.actualizadoPorUid ? { actualizadoPorUid: meta.actualizadoPorUid } : {}),
      ...(meta?.actualizadoPorNombre ? { actualizadoPorNombre: meta.actualizadoPorNombre } : {}),
    });
  },
};
