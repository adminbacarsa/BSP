import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LocationSubscription } from 'expo-location';
import { usePortalAuth } from '../src/context/PortalAuthContext';
import { useEmployeeShifts } from '../src/hooks/useEmployeeShifts';
import { useRondasObjetivo } from '../src/hooks/useRondasObjetivo';
import { heroShift, isShiftInProgress } from '../src/lib/shifts';
import { getPortalCallables } from '../src/lib/portal';
import { mapPortalCallableError } from '../src/lib/mapPortalCallableError';
import { leerCoordsRonda, watchCoordsRonda } from '../src/lib/rondaLocation';
import { puntosActivosApp, type ObjetivoRondaApp } from '../src/lib/rondaTipos';
import { CommandButton } from '../src/components/ui/CommandButton';
import { CommandCard } from '../src/components/ui/CommandCard';
import { RequireAuth } from '../src/hooks/useRequireAuth';
import { PortalErrorPanel } from '../src/components/PortalErrorPanel';
import { radius, spacing } from '../src/theme/tokens';
import { useTheme } from '../src/theme/ThemeContext';
import { useResponsiveLayout } from '../src/hooks/useResponsiveLayout';
import { appAlert } from '@/lib/appAlert';
import { extraerPayloadQrRonda, RONDA_QR_MARCA_URL } from '../src/lib/rondaQrPayload';

const TICK_MIN_MS = 12_000;

function nombreEmpleado(employee: {
  lastName?: string;
  firstName?: string;
  nombre?: string;
} | null): string {
  if (!employee) return 'Guardia';
  const ln = String(employee.lastName || '').trim();
  const fn = String(employee.firstName || '').trim();
  if (ln || fn) return `${ln}${ln && fn ? ', ' : ''}${fn}`.trim();
  return String(employee.nombre || '').trim() || 'Guardia';
}

function formatExpira(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

export default function RondasScreen() {
  return (
    <RequireAuth>
      <RondasScreenContent />
    </RequireAuth>
  );
}

function RondasScreenContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useTheme();
  const { contentMaxWidth, horizontalPadding } = useResponsiveLayout();
  const params = useLocalSearchParams<{
    objectiveId?: string;
    empresaId?: string;
    shiftId?: string;
    rondaId?: string;
    objectiveName?: string;
    clientName?: string;
  }>();

  const {
    user,
    employee,
    empDocId,
    isPreviewMode,
  } = usePortalAuth();
  const { shifts, loading: shiftsLoading, error: shiftsError } = useEmployeeShifts(
    empDocId,
    user?.uid ?? null,
  );

  const mainShift = useMemo(
    () => heroShift(shifts, new Date(), { empDocId, authUid: user?.uid ?? null }),
    [shifts, empDocId, user?.uid],
  );

  const shiftIdParam = String(params.shiftId || '').trim();
  const shift =
    (shiftIdParam ? shifts.find((s) => s.id === shiftIdParam) : null) || mainShift || null;

  const empresaId =
    String(params.empresaId || '').trim() ||
    String(shift?.empresaId || employee?.empresaId || '').trim();
  const objectiveId =
    String(params.objectiveId || '').trim() || String(shift?.objectiveId || '').trim();
  const shiftId = String(shift?.id || shiftIdParam || '').trim();

  const { rondas, loading: rondasLoading, error: rondasError } = useRondasObjetivo(
    empresaId,
    objectiveId,
  );

  const [rondaId, setRondaId] = useState(() => String(params.rondaId || '').trim());
  const [sesionId, setSesionId] = useState<string | null>(null);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [puntosHechos, setPuntosHechos] = useState<string[]>([]);
  const [sesionEstado, setSesionEstado] = useState('');
  const [rondaNombreSesion, setRondaNombreSesion] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const watchRef = useRef<LocationSubscription | null>(null);
  const lastTickRef = useRef(0);
  const sesionIdRef = useRef<string | null>(null);

  useEffect(() => {
    sesionIdRef.current = sesionId;
  }, [sesionId]);

  useEffect(() => {
    const fromParam = String(params.rondaId || '').trim();
    if (fromParam && rondas.some((r) => r.id === fromParam)) {
      setRondaId(fromParam);
      return;
    }
    if (!rondaId && rondas[0]?.id) setRondaId(rondas[0].id);
    if (rondaId && rondas.length && !rondas.some((r) => r.id === rondaId) && rondas[0]?.id) {
      setRondaId(rondas[0].id);
    }
  }, [rondas, rondaId, params.rondaId]);

  const ronda: ObjetivoRondaApp | null = useMemo(() => {
    if (!rondas.length) return null;
    return rondas.find((r) => r.id === rondaId) || rondas[0] || null;
  }, [rondas, rondaId]);

  const activos = useMemo(() => puntosActivosApp(ronda), [ronda]);
  const hechosSet = useMemo(() => new Set(puntosHechos), [puntosHechos]);
  const trackActivo = !!sesionId && sesionEstado === 'ACTIVA';
  const enTurno = !!shift && !shift.isFranco && (isShiftInProgress(shift) || !!objectiveId);
  const hayCircuitos = rondas.length > 0;
  const lugarLabel = [
    String(params.objectiveName || shift?.objectiveName || ronda?.objectiveName || '').trim(),
    String(params.clientName || shift?.clientName || ronda?.clientName || '').trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  const detenerWatch = useCallback(() => {
    if (watchRef.current) {
      watchRef.current.remove();
      watchRef.current = null;
    }
  }, []);

  useEffect(() => () => detenerWatch(), [detenerWatch]);

  const enviarTick = useCallback(async (lat: number, lng: number, sid: string) => {
    const now = Date.now();
    if (now - lastTickRef.current < TICK_MIN_MS) return;
    lastTickRef.current = now;
    try {
      const res = await getPortalCallables().rondaSesionGpsTick({
        sesionId: sid,
        lat,
        lng,
        canal: 'APP',
      });
      const payload = res.data;
      setPuntosHechos(payload.puntosHechos || []);
      setSesionEstado(payload.estado || '');
      if (payload.nuevasMarcas?.length) {
        setMsg(`Marcado: ${payload.nuevasMarcas.map((m) => m.puntoNombre).join(', ')}`);
      }
      if (payload.vencida || payload.estado === 'COMPLETA' || payload.estado === 'VENCIDA') {
        detenerWatch();
        if (payload.estado === 'COMPLETA') setMsg('Circuito completo');
        if (payload.vencida || payload.estado === 'VENCIDA') setMsg('Sesión vencida');
      }
    } catch (e) {
      setMsg(mapPortalCallableError(e));
    }
  }, [detenerWatch]);

  const iniciarWatch = useCallback(
    async (sid: string) => {
      detenerWatch();
      try {
        watchRef.current = await watchCoordsRonda((lat, lng) => {
          if (sesionIdRef.current !== sid) return;
          void enviarTick(lat, lng, sid);
        });
      } catch (e) {
        setMsg(
          e instanceof Error
            ? `${e.message} Podés marcar con QR.`
            : 'Sin GPS. Usá el QR del sticker.',
        );
      }
    },
    [detenerWatch, enviarTick],
  );

  // Sesión ACTIVA previa (App/WA): retomar al abrir sin crear otra.
  useEffect(() => {
    if (!empresaId || !objectiveId || !empDocId || sesionId || isPreviewMode) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await getPortalCallables().rondaSesionStart({
          empresaId,
          objectiveId,
          employeeId: empDocId,
          empleadoNombre: nombreEmpleado(employee),
          ...(rondaId ? { rondaId } : {}),
          ...(shiftId ? { shiftId } : {}),
          canal: 'APP',
          resumeOnly: true,
        });
        const data = res.data;
        if (cancelled || !data.reused || !data.sesionId) return;
        setSesionId(data.sesionId);
        setExpiresAtMs(data.expiresAtMs);
        setPuntosHechos(data.puntosHechos || []);
        setSesionEstado(data.estado || 'ACTIVA');
        if (data.rondaNombre) setRondaNombreSesion(data.rondaNombre);
        if (data.rondaId) setRondaId(data.rondaId);
        setMsg('Retomaste la ronda activa. Podés marcar con QR o Detener.');
        await iniciarWatch(data.sesionId);
      } catch {
        /* sin sesión previa */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    empresaId,
    objectiveId,
    empDocId,
    sesionId,
    isPreviewMode,
    employee,
    rondaId,
    shiftId,
    iniciarWatch,
  ]);

  const onIniciar = async () => {
    if (!empDocId) {
      appAlert('Ronda', 'No se encontró tu legajo.');
      return;
    }
    if (!empresaId || !objectiveId) {
      appAlert('Ronda', 'Necesitás un turno con objetivo para iniciar la ronda.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const res = await getPortalCallables().rondaSesionStart({
        empresaId,
        objectiveId,
        employeeId: empDocId,
        empleadoNombre: nombreEmpleado(employee),
        ...(ronda?.id ? { rondaId: ronda.id } : {}),
        ...(shiftId ? { shiftId } : {}),
        canal: 'APP',
      });
      const data = res.data;
      if (!data.sesionId) {
        throw new Error('No se pudo crear la sesión de ronda.');
      }
      setSesionId(data.sesionId);
      setExpiresAtMs(data.expiresAtMs);
      setPuntosHechos(data.puntosHechos || []);
      setSesionEstado(data.estado || 'ACTIVA');
      setRondaNombreSesion(data.rondaNombre || ronda?.nombre || 'Ronda');
      if (data.rondaId) setRondaId(data.rondaId);
      setMsg(
        data.reused
          ? 'Retomaste la ronda activa. Seguí el circuito; el GPS marca solo.'
          : 'Ronda iniciada (~30 min). Recorré los puntos; el GPS marca al detenerte.',
      );
      await iniciarWatch(data.sesionId);
    } catch (e) {
      const text = mapPortalCallableError(e);
      setMsg(text);
      appAlert('No se pudo iniciar', text);
    } finally {
      setBusy(false);
    }
  };

  const onDetener = async () => {
    setBusy(true);
    try {
      detenerWatch();
      if (sesionId) {
        await getPortalCallables().rondaSesionEnd({ sesionId });
      }
      setSesionId(null);
      setExpiresAtMs(null);
      setSesionEstado('CANCELADA');
      setMsg('Ronda detenida');
    } catch (e) {
      const text = mapPortalCallableError(e);
      setMsg(text);
      appAlert('Error', text);
    } finally {
      setBusy(false);
    }
  };

  const aplicarPayloadQr = async (raw: string) => {
    const payload = extraerPayloadQrRonda(raw) || raw.trim();
    if (!sesionId) {
      appAlert('Ronda', 'Primero iniciá la ronda.');
      return;
    }
    if (!payload) {
      appAlert('QR', 'No pude leer un QR de ronda válido.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      let coords: { lat: number; lng: number } | null = null;
      try {
        coords = await leerCoordsRonda();
      } catch {
        coords = null;
      }

      // Mismo endpoint que el sticker web; si falla, callable autenticado.
      let data: {
        ok?: boolean;
        puntosHechos?: string[];
        estado?: string;
        puntoNombre?: string | null;
        mensaje?: string | null;
        validacion?: string;
        error?: string;
        marca?: { puntoNombre?: string } | null;
      } | null = null;

      try {
        const httpRes = await fetch(RONDA_QR_MARCA_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            p: payload,
            sesionId,
            canal: 'APP',
            ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
          }),
        });
        data = (await httpRes.json()) as typeof data;
      } catch {
        data = null;
      }

      if (!data || data.ok == null) {
        const res = await getPortalCallables().rondaSesionQr({
          sesionId,
          qrPayload: payload,
          ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
          canal: 'APP',
        });
        data = res.data;
      }

      setPuntosHechos(data.puntosHechos || []);
      setSesionEstado(data.estado || '');
      const nombre = data.marca?.puntoNombre || data.puntoNombre;
      if (data.ok && nombre) {
        setMsg(`OK: ${nombre}`);
      } else {
        setMsg(data.mensaje || data.error || `Validación: ${data.validacion || '—'}`);
      }
      if (data.estado === 'COMPLETA') {
        detenerWatch();
        setMsg('Circuito completo');
      }
    } catch (e) {
      const text = mapPortalCallableError(e);
      setMsg(text);
      appAlert('QR', text);
    } finally {
      setBusy(false);
    }
  };

  const onAbrirScanner = async () => {
    if (!sesionId) {
      appAlert('Ronda', 'Primero iniciá la ronda.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      // Cámara del sistema (ImagePicker). No importar expo-camera al montar /rondas.
      const { escanearOCapturarQrRonda } = await import('../src/lib/capturarQrRonda');
      const cap = await escanearOCapturarQrRonda();
      if (!cap.ok) {
        if (!cap.cancelled) {
          setMsg(cap.error);
          appAlert('QR', cap.error);
        }
        return;
      }
      await aplicarPayloadQr(cap.payload);
    } finally {
      setBusy(false);
    }
  };

  const scrollBottomPad = Math.max(insets.bottom, 12) + 24;
  const loading = shiftsLoading || rondasLoading;

  return (
    <>
      <Stack.Screen options={{ title: 'Rondas' }} />
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: scrollBottomPad,
              ...(contentMaxWidth
                ? { maxWidth: contentMaxWidth, alignSelf: 'center' as const, width: '100%' }
                : {}),
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {isPreviewMode ? (
            <Text style={[styles.banner, { color: palette.warning || '#b45309' }]}>
              Preview SuperAdmin: la ronda se inicia con el legajo que estás viendo.
            </Text>
          ) : null}

          {shiftsError ? <PortalErrorPanel error={shiftsError} /> : null}

          {!objectiveId ? (
            <CommandCard title="Sin objetivo">
              <Text style={{ color: palette.onSurfaceMuted, lineHeight: 20 }}>
                No hay un turno con objetivo para asociar la ronda. Cuando estés de servicio, abrí
                Rondas desde Hoy.
              </Text>
              <CommandButton label="Volver a Hoy" variant="secondary" onPress={() => router.back()} />
            </CommandCard>
          ) : loading ? (
            <CommandCard title="Rondas">
              <ActivityIndicator color={palette.primary} />
              <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                Buscando circuitos del objetivo…
              </Text>
            </CommandCard>
          ) : !hayCircuitos ? (
            <CommandCard title="Sin circuitos">
              {lugarLabel ? (
                <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>{lugarLabel}</Text>
              ) : null}
              <Text style={{ color: palette.onSurfaceMuted, lineHeight: 20 }}>
                Este objetivo no tiene rondas activas configuradas. El botón no debería aparecer en
                Hoy; si llegaste acá desde Más, no hay nada para iniciar.
              </Text>
              {rondasError ? (
                <Text style={[styles.warn, { color: palette.warning || '#b45309' }]}>
                  {rondasError}
                </Text>
              ) : null}
              <CommandButton label="Volver" variant="secondary" onPress={() => router.back()} />
            </CommandCard>
          ) : (
            <>
              <CommandCard title={ronda?.nombre || rondaNombreSesion || 'Circuito'}>
                {lugarLabel ? (
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>{lugarLabel}</Text>
                ) : null}
                {rondas.length > 1 ? (
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                    Este objetivo tiene {rondas.length} circuitos. Elegí cuál iniciar.
                  </Text>
                ) : null}
                {ronda?.frecuenciaMinutos ? (
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                    Frecuencia: cada {ronda.frecuenciaMinutos} min
                  </Text>
                ) : (
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                    Frecuencia: 1 vuelta por turno (según config)
                  </Text>
                )}
                {!enTurno ? (
                  <Text style={[styles.warn, { color: palette.warning || '#b45309' }]}>
                    El turno no figura en curso; igual podés iniciar si el circuito está activo.
                  </Text>
                ) : null}

                {rondas.length > 1 ? (
                  <View style={styles.rondaPick}>
                    {rondas.map((r) => (
                      <CommandButton
                        key={r.id}
                        label={r.nombre}
                        variant={r.id === (ronda?.id || rondaId) ? 'primary' : 'secondary'}
                        disabled={trackActivo || busy}
                        onPress={() => setRondaId(r.id)}
                        style={styles.rondaPickBtn}
                      />
                    ))}
                  </View>
                ) : null}

                {trackActivo ? (
                  <View
                    style={[
                      styles.statusBox,
                      {
                        backgroundColor: palette.mode === 'darkOps' ? '#14532d33' : '#ecfdf5',
                        borderColor: palette.success,
                      },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: palette.success }]}>Ronda activa</Text>
                    <Text style={{ color: palette.onSurface }}>
                      {ronda?.nombre || rondaNombreSesion || 'Circuito'} · vence ~
                      {formatExpira(expiresAtMs)} · {puntosHechos.length}/{activos.length || '?'}{' '}
                      puntos
                    </Text>
                  </View>
                ) : null}

                {msg ? (
                  <Text style={[styles.msg, { color: palette.onSurface }]}>{msg}</Text>
                ) : null}

                {!trackActivo ? (
                  <CommandButton
                    label={
                      busy
                        ? 'Iniciando…'
                        : ronda?.nombre
                          ? `Iniciar · ${ronda.nombre}`
                          : 'Iniciar ronda'
                    }
                    variant="success"
                    loading={busy}
                    disabled={busy || !ronda?.id}
                    onPress={() => void onIniciar()}
                  />
                ) : (
                  <CommandButton
                    label="Detener ronda"
                    variant="danger"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void onDetener()}
                  />
                )}
              </CommandCard>

              <CommandCard title={`Puntos · ${ronda?.nombre || 'circuito'}`}>
                {activos.length === 0 ? (
                  <Text style={{ color: palette.onSurfaceMuted }}>
                    Este circuito no tiene puntos activos.
                  </Text>
                ) : (
                  activos.map((p) => {
                    const ok = hechosSet.has(p.id);
                    return (
                      <View
                        key={p.id}
                        style={[
                          styles.puntoRow,
                          {
                            borderColor: ok ? palette.success : palette.outline,
                            backgroundColor: ok
                              ? palette.mode === 'darkOps'
                                ? '#14532d22'
                                : '#f0fdf4'
                              : palette.mode === 'darkOps'
                                ? palette.card
                                : '#f8fafc',
                          },
                        ]}
                      >
                        <Text style={[styles.puntoOrden, { color: palette.onSurfaceMuted }]}>
                          {p.orden}
                        </Text>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.puntoNombre, { color: palette.onSurface }]}>
                            {p.nombre}
                          </Text>
                          <Text style={{ color: palette.onSurfaceMuted, fontSize: 12 }}>
                            {String(p.modo).replace(/_/g, ' · ')}
                            {ok ? ' · hecho' : ''}
                          </Text>
                        </View>
                        <Text
                          style={{
                            fontWeight: '800',
                            color: ok ? palette.success : palette.onSurfaceMuted,
                          }}
                        >
                          {ok ? 'OK' : '—'}
                        </Text>
                      </View>
                    );
                  })
                )}
              </CommandCard>

              {trackActivo ? (
                <CommandCard title="Marcar con QR">
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                    Abrí la cámara, enfocá el sticker del punto y confirmá. La app lee el QR sola.
                  </Text>
                  <CommandButton
                    label="Abrir cámara QR"
                    variant="primary"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void onAbrirScanner()}
                  />
                </CommandCard>
              ) : null}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { gap: spacing.md, paddingTop: spacing.md },
  banner: { fontSize: 12, fontWeight: '700', lineHeight: 18 },
  meta: { fontSize: 13, lineHeight: 18 },
  warn: { fontSize: 12, fontWeight: '600', lineHeight: 18 },
  msg: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
  statusBox: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
    gap: 4,
  },
  statusTitle: { fontSize: 12, fontWeight: '900', letterSpacing: 0.6, textTransform: 'uppercase' },
  rondaPick: { gap: 8 },
  rondaPickBtn: { alignSelf: 'stretch' },
  puntoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  puntoOrden: { fontSize: 14, fontWeight: '900', width: 22 },
  puntoNombre: { fontSize: 15, fontWeight: '800' },
});
