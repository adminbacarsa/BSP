import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePortalAuth } from '../src/context/PortalAuthContext';
import { useEmployeeShifts } from '../src/hooks/useEmployeeShifts';
import { useRondasObjetivo } from '../src/hooks/useRondasObjetivo';
import { heroShift } from '../src/lib/shifts';
import { getPortalCallables } from '../src/lib/portal';
import { mapPortalCallableError } from '../src/lib/mapPortalCallableError';
import {
  anguloFlechaAlPuntoApp,
  distanciaAlPuntoApp,
  formatearDistanciaApp,
  puntosActivosApp,
  suavizarDistanciaGpsApp,
  turnoPresenteParaRonda,
  type ObjetivoRondaApp,
} from '../src/lib/rondaTipos';
import type { CoordsRonda } from '../src/lib/rondaLocation';
import { CommandButton } from '../src/components/ui/CommandButton';
import { CommandCard } from '../src/components/ui/CommandCard';
import { RequireAuth } from '../src/hooks/useRequireAuth';
import { PortalErrorPanel } from '../src/components/PortalErrorPanel';
import { radius, spacing } from '../src/theme/tokens';
import { useTheme } from '../src/theme/ThemeContext';
import { useResponsiveLayout } from '../src/hooks/useResponsiveLayout';
import { appAlert } from '@/lib/appAlert';
import { setRondaScanListener } from '../src/lib/rondaScanBridge';

/** Tick al servidor: más frecuente que el dwell (3 s) para poder marcar al detenerte. */
const TICK_MIN_MS = 5_000;

type RondaBoundaryProps = { children: ReactNode; onBack: () => void };
type RondaBoundaryState = { error: string | null };

class RondaErrorBoundary extends Component<RondaBoundaryProps, RondaBoundaryState> {
  state: RondaBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): RondaBoundaryState {
    return { error: error instanceof Error ? error.message : 'Error al abrir rondas' };
  }

  render() {
    if (this.state.error) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: '#fff5f5', padding: 16 }}>
          <Stack.Screen options={{ title: 'Rondas' }} />
          <CommandCard title="No se pudo abrir la ronda">
            <Text style={{ color: '#334155', lineHeight: 20, marginBottom: 12 }}>
              {this.state.error}
            </Text>
            <Text style={{ color: '#64748b', lineHeight: 20, marginBottom: 16 }}>
              Alternativa: abrí la cámara del teléfono, apuntá al sticker del punto y se marca solo.
            </Text>
            <CommandButton label="Volver a Hoy" variant="secondary" onPress={this.props.onBack} />
          </CommandCard>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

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
  const router = useRouter();
  return (
    <RequireAuth>
      <RondaErrorBoundary onBack={() => router.back()}>
        <RondasScreenContent />
      </RondaErrorBoundary>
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
  const [coords, setCoords] = useState<CoordsRonda | null>(null);
  const [distSuaveM, setDistSuaveM] = useState<number | null>(null);

  const watchRef = useRef<{ remove: () => void } | null>(null);
  const lastTickRef = useRef(0);
  const sesionIdRef = useRef<string | null>(null);
  const distSuaveRef = useRef<number | null>(null);
  const siguienteIdRef = useRef<string | null>(null);
  const siguientePuntoRef = useRef<{ id: string; lat: number | null; lng: number | null } | null>(
    null,
  );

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
  const siguientePunto = useMemo(
    () => activos.find((p) => !hechosSet.has(p.id)) || null,
    [activos, hechosSet],
  );
  useEffect(() => {
    const id = siguientePunto?.id || null;
    siguientePuntoRef.current = siguientePunto
      ? { id: siguientePunto.id, lat: siguientePunto.lat, lng: siguientePunto.lng }
      : null;
    if (siguienteIdRef.current !== id) {
      siguienteIdRef.current = id;
      distSuaveRef.current = null;
      setDistSuaveM(null);
    }
  }, [siguientePunto]);

  const flechaDeg = useMemo(() => {
    if (!coords || !siguientePunto) return null;
    const plat = Number(siguientePunto.lat);
    const plng = Number(siguientePunto.lng);
    if (!Number.isFinite(plat) || !Number.isFinite(plng) || (plat === 0 && plng === 0)) {
      return null;
    }
    return anguloFlechaAlPuntoApp(
      { lat: coords.lat, lng: coords.lng },
      { lat: plat, lng: plng },
      coords.headingDeg,
    );
  }, [coords, siguientePunto]);

  const trackActivo = !!sesionId && sesionEstado === 'ACTIVA';
  const presenteEnObjetivo = isPreviewMode || turnoPresenteParaRonda(shift);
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

  const cerrarSesionCompleta = useCallback(
    (mensaje?: string) => {
      detenerWatch();
      setSesionId(null);
      setExpiresAtMs(null);
      setSesionEstado('COMPLETA');
      setMsg(mensaje || 'Circuito completo · ronda cerrada');
      appAlert('Ronda completa', 'Circuito cerrado. La próxima se ve en el botón de Hoy.', [
        { text: 'Volver', onPress: () => router.back() },
      ]);
    },
    [detenerWatch, router],
  );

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
      if (payload.estado === 'COMPLETA') {
        cerrarSesionCompleta('Circuito completo · ronda cerrada');
        return;
      }
      if (
        payload.vencida
        || payload.estado === 'VENCIDA'
        || payload.estado === 'INCOMPLETA'
      ) {
        detenerWatch();
        setSesionId(null);
        setExpiresAtMs(null);
        setSesionEstado(payload.estado || 'INCOMPLETA');
        setMsg(
          payload.estado === 'INCOMPLETA'
            ? 'Ronda incompleta (tiempo agotado)'
            : 'Sesión vencida',
        );
      }
    } catch (e) {
      setMsg(mapPortalCallableError(e));
    }
  }, [cerrarSesionCompleta, detenerWatch]);

  const iniciarWatch = useCallback(
    async (sid: string) => {
      detenerWatch();
      try {
        // expo-location solo al iniciar GPS (import estático puede tumbar /rondas en web).
        const { watchCoordsRonda } = await import('../src/lib/rondaLocation');
        watchRef.current = await watchCoordsRonda((c) => {
          setCoords(c);
          const sig = siguientePuntoRef.current;
          if (sig) {
            const raw = distanciaAlPuntoApp(sig, c);
            if (raw != null) {
              const suave = suavizarDistanciaGpsApp({
                rawM: raw,
                prevM: distSuaveRef.current,
                accuracyM: c.accuracyM,
              });
              distSuaveRef.current = suave;
              setDistSuaveM(suave);
            }
          }
          if (sesionIdRef.current !== sid) return;
          void enviarTick(c.lat, c.lng, sid);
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
    if (!turnoPresenteParaRonda(shift) && !isPreviewMode) return;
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
    shift,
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
    if (!presenteEnObjetivo) {
      appAlert('Ronda', 'Primero marcá Presente en el objetivo. Sin fichada no podés iniciar la ronda.');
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
      setSesionEstado('INCOMPLETA');
      setMsg('Ronda incompleta');
    } catch (e) {
      const text = mapPortalCallableError(e);
      setMsg(text);
      appAlert('Error', text);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setRondaScanListener((result) => {
      setPuntosHechos(result.puntosHechos || []);
      if (result.estado) setSesionEstado(result.estado);
      setMsg(result.mensaje);
      if (result.estado === 'COMPLETA') {
        cerrarSesionCompleta(result.mensaje || 'Circuito completo · ronda cerrada');
      }
    });
    return () => setRondaScanListener(null);
  }, [cerrarSesionCompleta]);

  const onAbrirScanner = () => {
    if (!sesionId) {
      appAlert('Ronda', 'Primero iniciá la ronda.');
      return;
    }
    // expo-camera solo al tocar Escanear (import estático dejaba /rondas en negro).
    void (async () => {
      setBusy(true);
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
          return;
        }
        const result = await marcarQrRondaSesion({ sesionId, rawQr: scan.payload });
        setPuntosHechos(result.puntosHechos || []);
        if (result.estado) setSesionEstado(result.estado);
        setMsg(result.mensaje);
        if (result.estado === 'COMPLETA') {
          cerrarSesionCompleta(result.mensaje || 'Circuito completo · ronda cerrada');
          return;
        }
        if (!result.ok) {
          appAlert('QR', result.mensaje);
        }
      } catch (e) {
        const text = e instanceof Error ? e.message : 'Error al escanear';
        setMsg(text);
        appAlert('QR', text);
      } finally {
        setBusy(false);
      }
    })();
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
                {!presenteEnObjetivo && !trackActivo ? (
                  <Text style={[styles.warn, { color: palette.warning || '#b45309' }]}>
                    Marcá Presente en el objetivo para poder iniciar la ronda. Sin fichada no
                    aparece el inicio.
                  </Text>
                ) : null}

                {rondas.length > 1 && (presenteEnObjetivo || trackActivo) ? (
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

                {!trackActivo && presenteEnObjetivo ? (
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
                ) : null}
                {trackActivo ? (
                  <CommandButton
                    label="Detener ronda"
                    variant="danger"
                    loading={busy}
                    disabled={busy}
                    onPress={() => void onDetener()}
                  />
                ) : null}
              </CommandCard>

              <CommandCard title={`Puntos · ${ronda?.nombre || 'circuito'}`}>
                {activos.length === 0 ? (
                  <Text style={{ color: palette.onSurfaceMuted }}>
                    Este circuito no tiene puntos activos.
                  </Text>
                ) : (
                  activos.map((p) => {
                    const ok = hechosSet.has(p.id);
                    const esSiguiente = !ok && siguientePunto?.id === p.id;
                    const pendiente = !ok && !esSiguiente;
                    const distM = esSiguiente
                      ? distSuaveM != null
                        ? distSuaveM
                        : distanciaAlPuntoApp(p, coords)
                      : null;
                    const borderColor = ok
                      ? palette.success
                      : esSiguiente
                        ? palette.primary
                        : palette.outline;
                    const bg = ok
                      ? palette.mode === 'darkOps'
                        ? '#14532d22'
                        : '#f0fdf4'
                      : esSiguiente
                        ? palette.mode === 'darkOps'
                          ? '#1e3a5f44'
                          : '#eef2ff'
                        : palette.mode === 'darkOps'
                          ? palette.card
                          : '#f8fafc';
                    const accTxt =
                      esSiguiente && coords?.accuracyM != null && Number.isFinite(coords.accuracyM)
                        ? ` · ±${Math.round(coords.accuracyM)} m`
                        : '';
                    return (
                      <View
                        key={p.id}
                        style={[
                          styles.puntoRow,
                          {
                            borderColor,
                            backgroundColor: bg,
                            opacity: pendiente ? 0.55 : 1,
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
                            {esSiguiente ? ' · siguiente' : ''}
                            {pendiente ? ' · en cola' : ''}
                          </Text>
                          {esSiguiente ? (
                            <Text
                              style={{
                                color: palette.primary,
                                fontSize: 13,
                                fontWeight: '700',
                                marginTop: 2,
                              }}
                            >
                              {coords
                                ? `A ${formatearDistanciaApp(distM)} de vos${accTxt}`
                                : trackActivo
                                  ? 'Buscando GPS…'
                                  : 'Iniciá la ronda para ver distancia'}
                            </Text>
                          ) : null}
                        </View>
                        {esSiguiente && flechaDeg != null ? (
                          <View style={styles.flechaWrap}>
                            <Ionicons
                              name="arrow-up"
                              size={28}
                              color={palette.primary}
                              style={{ transform: [{ rotate: `${flechaDeg}deg` }] }}
                            />
                          </View>
                        ) : null}
                        <Text
                          style={{
                            fontWeight: '800',
                            color: ok
                              ? palette.success
                              : esSiguiente
                                ? palette.primary
                                : palette.onSurfaceMuted,
                            minWidth: 48,
                            textAlign: 'right',
                          }}
                        >
                          {ok ? 'OK' : esSiguiente ? formatearDistanciaApp(distM) : '—'}
                        </Text>
                      </View>
                    );
                  })
                )}
              </CommandCard>

              {trackActivo ? (
                <CommandCard title="Marcar con QR">
                  <Text style={[styles.meta, { color: palette.onSurfaceMuted }]}>
                    Tocá Escanear para el lector de la app. Si no está disponible en esta
                    instalación: abrí la cámara del teléfono, apuntá al sticker y se marca solo.
                  </Text>
                  <CommandButton
                    label="Escanear QR"
                    variant="primary"
                    loading={busy}
                    disabled={busy}
                    onPress={onAbrirScanner}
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
  flechaWrap: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
