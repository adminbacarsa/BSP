import { useCallback, useMemo, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePortalAuth } from '../../src/context/PortalAuthContext';
import { CommandButton } from '../../src/components/ui/CommandButton';
import { CommandCard } from '../../src/components/ui/CommandCard';
import { RequireAuth } from '../../src/hooks/useRequireAuth';
import { spacing } from '../../src/theme/tokens';
import { useTheme } from '../../src/theme/ThemeContext';
import { useResponsiveLayout } from '../../src/hooks/useResponsiveLayout';
import { useConvocatoriasPendientes } from '../../src/hooks/useConvocatoriasPendientes';
import { useEmployeeShifts } from '../../src/hooks/useEmployeeShifts';
import { useRondasObjetivo } from '../../src/hooks/useRondasObjetivo';
import { useUltimasRondasCompletas } from '../../src/hooks/useUltimasRondasCompletas';
import { useClockNow } from '../../src/hooks/useClockNow';
import { heroShift } from '../../src/lib/shifts';
import { etiquetaBotonRondasHoy, turnoPresenteParaRonda } from '../../src/lib/rondaTipos';
import { checkAndApplyAppUpdate, getAppVersionLabel } from '../../src/lib/appUpdate';
import { appAlert } from '@/lib/appAlert';

const PRIVACIDAD_URL = 'https://comtroldata.web.app/privacidad/';

export default function MasScreen() {
  return (
    <RequireAuth>
      <MasScreenContent />
    </RequireAuth>
  );
}

function MasScreenContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { portalFeatures, signOut, employee, empDocId, isEventual, eventualLegajos, user } =
    usePortalAuth();
  const { palette, mode, setThemeMode } = useTheme();
  const { contentMaxWidth, horizontalPadding } = useResponsiveLayout();
  const { convocatoriasPendientes } = useConvocatoriasPendientes(employee?.empresaId, empDocId);
  const { shifts } = useEmployeeShifts(empDocId, user?.uid ?? null);
  const mainShift = useMemo(
    () => heroShift(shifts, new Date(), { empDocId, authUid: user?.uid ?? null }),
    [shifts, empDocId, user?.uid],
  );
  const rondaEmpresaId = String(mainShift?.empresaId || employee?.empresaId || '').trim();
  const rondaObjectiveId =
    mainShift && !mainShift.isFranco ? String(mainShift.objectiveId || '').trim() : '';
  const { rondas: rondasObjetivo, loading: rondasLoading } = useRondasObjetivo(
    rondaEmpresaId || null,
    rondaObjectiveId || null,
  );
  const { lastCompletaMsByRondaId } = useUltimasRondasCompletas(
    rondaEmpresaId || null,
    empDocId,
    rondaObjectiveId || null,
  );
  const nowRonda = useClockNow(30_000);
  const mostrarRondasMas =
    !!rondaObjectiveId &&
    turnoPresenteParaRonda(mainShift) &&
    !rondasLoading &&
    rondasObjetivo.length > 0;
  const labelRondasMas = etiquetaBotonRondasHoy(rondasObjetivo, {
    nowMs: nowRonda.getTime(),
    lastCompletaMsByRondaId,
  });
  const canNovedad = portalFeatures.reportAbsence || portalFeatures.requestLicense;
  const scrollBottomPad = Math.max(insets.bottom, 12) + 16;
  const [updateBusy, setUpdateBusy] = useState(false);

  const onCheckUpdate = useCallback(async () => {
    setUpdateBusy(true);
    try {
      const result = await checkAndApplyAppUpdate({ apply: true });
      if (result.reloading) return;
      appAlert('Actualización', result.message);
    } finally {
      setUpdateBusy(false);
    }
  }, []);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} edges={[]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingTop: spacing.container,
            paddingBottom: scrollBottomPad,
            ...(contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center' as const, width: '100%' }
              : {}),
          },
        ]}
        showsVerticalScrollIndicator
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.intro, { color: palette.onSurfaceMuted }]}>
          Servicios del portal. Los módulos deshabilitados por RRHH no aparecen. Las alertas están el
          tab Alertas.
        </Text>

        {Platform.OS !== 'web' ? (
          <CommandCard title="Actualización de la app">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              Descarga mejoras sin desinstalar. Después de descargar, cerrá la app por completo
              (recientes) y volvé a abrirla. No reinicia sola (evita pantalla gris en Android).
            </Text>
            <Text style={[styles.versionLine, { color: palette.onSurface }]}>{getAppVersionLabel()}</Text>
            <CommandButton
              label={updateBusy ? 'Buscando…' : 'Buscar / descargar actualización'}
              variant="primary"
              loading={updateBusy}
              onPress={onCheckUpdate}
              disabled={updateBusy}
            />
          </CommandCard>
        ) : (
          <CommandCard title="Versión web">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              Portal en el navegador (sin OTA). Para iPhone: agregá COSP a la pantalla de inicio desde
              Safari.
            </Text>
            <Text style={[styles.versionLine, { color: palette.onSurface }]}>{getAppVersionLabel()}</Text>
          </CommandCard>
        )}

        <CommandCard title="Apariencia">
          <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
            Core (claro) para uso diurno · Dark Ops para patrullas nocturnas.
          </Text>
          <View style={styles.themeRow}>
            <CommandButton
              label="Core"
              variant={mode === 'core' ? 'primary' : 'secondary'}
              onPress={() => setThemeMode('core')}
              style={styles.themeBtn}
            />
            <CommandButton
              label="Dark Ops"
              variant={mode === 'darkOps' ? 'success' : 'secondary'}
              onPress={() => setThemeMode('darkOps')}
              style={styles.themeBtn}
            />
          </View>
        </CommandCard>

        <CommandCard title="Credencial digital">
          <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
            Foto, legajo, QR y código de verificación (misma lógica que el portal web).
          </Text>
          <CommandButton label="Ver credencial" onPress={() => router.push('/credencial')} />
        </CommandCard>

        {mostrarRondasMas && mainShift ? (
          <CommandCard title="Rondas">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              {rondasObjetivo.length === 1
                ? `Circuito «${rondasObjetivo[0].nombre}» en tu objetivo actual.`
                : `${rondasObjetivo.length} circuitos en tu objetivo: ${rondasObjetivo
                    .map((r) => r.nombre)
                    .join(', ')}.`}
            </Text>
            <CommandButton
              label={labelRondasMas}
              onPress={() =>
                router.push({
                  pathname: '/rondas',
                  params: {
                    objectiveId: String(mainShift.objectiveId),
                    ...(rondaEmpresaId ? { empresaId: rondaEmpresaId } : {}),
                    ...(mainShift.id ? { shiftId: String(mainShift.id) } : {}),
                    ...(rondasObjetivo.length === 1 && rondasObjetivo[0]?.id
                      ? { rondaId: rondasObjetivo[0].id }
                      : {}),
                    ...(mainShift.objectiveName
                      ? { objectiveName: String(mainShift.objectiveName) }
                      : {}),
                    ...(mainShift.clientName ? { clientName: String(mainShift.clientName) } : {}),
                  },
                })
              }
            />
          </CommandCard>
        ) : null}

        {isEventual ? (
          <CommandCard title="Mis contratos">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              Contratos eventuales vigentes y pasados: empresa, período, jornadas y acuse de recibo.
              {eventualLegajos.length > 0 ? ` · ${eventualLegajos.length} empresa(s)` : ''}
            </Text>
            <CommandButton label="Ver mis contratos" onPress={() => router.push('/contratos')} />
          </CommandCard>
        ) : null}

        {portalFeatures.viewEvents ? (
          <CommandCard title="Eventos (EV)">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              Servicios especiales: solicitá cupo o respondé convocatorias del administrador.
              {convocatoriasPendientes.length > 0
                ? ` · ${convocatoriasPendientes.length} convocatoria(s) pendiente(s)`
                : ''}
            </Text>
            <CommandButton
              label={
                convocatoriasPendientes.length > 0
                  ? `Eventos · ${convocatoriasPendientes.length} pendiente(s)`
                  : 'Eventos y convocatorias'
              }
              variant={convocatoriasPendientes.length > 0 ? 'primary' : 'secondary'}
              onPress={() => router.push('/eventos')}
            />
          </CommandCard>
        ) : null}

        {portalFeatures.swapShifts ? (
          <CommandCard title="Permutas de turno">
            <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
              Pedí cambio con un compañero del mismo objetivo. Tras tu confirmación, un supervisor
              debe autorizar.
            </Text>
            <CommandButton label="Gestionar permutas" onPress={() => router.push('/permutas')} />
          </CommandCard>
        ) : null}

        <CommandCard title="Mis novedades">
          <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
            Las que avisaste y las que cargó RRHH, con el estado de cada una.
          </Text>
          <CommandButton label="Ver mis novedades" variant="secondary" onPress={() => router.push('/mis-novedades')} />
          {canNovedad ? (
            <CommandButton label="Solicitar novedad" onPress={() => router.push('/novedad')} />
          ) : null}
        </CommandCard>

        <CommandCard title="Privacidad">
          <Text style={[styles.cardSub, { color: palette.onSurfaceMuted }]}>
            Qué datos usa COSP Guardia, para qué, y cómo pedir acceso o supresión (Ley 25.326).
          </Text>
          <CommandButton label="Ver política de privacidad" variant="secondary" onPress={() => void Linking.openURL(PRIVACIDAD_URL)} />
        </CommandCard>

        <CommandCard title="Sesión">
          <CommandButton
            label="Cerrar sesión"
            variant="secondary"
            onPress={() => {
              appAlert(
                'Cerrar sesión',
                'Vas a salir de tu cuenta. La app sigue instalada; para volver a usarla tenés que ingresar de nuevo.',
                [
                  { text: 'Cancelar', style: 'cancel' },
                  {
                    text: 'Cerrar sesión',
                    style: 'destructive',
                    onPress: () => {
                      void (async () => {
                        await signOut();
                        router.replace('/login');
                      })();
                    },
                  },
                ],
              );
            }}
          />
        </CommandCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { gap: spacing.md },
  intro: { fontSize: 14, lineHeight: 21 },
  cardSub: { fontSize: 13, marginBottom: 4 },
  versionLine: { fontSize: 12, fontWeight: '800', marginBottom: 10 },
  themeRow: { flexDirection: 'row', gap: 10 },
  themeBtn: { flex: 1 },
});
