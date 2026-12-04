import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useAuth } from '@/context/AuthContext';
import { useEmpresa } from '@/context/EmpresaContext';
import { auth, db, onSnapshotFresh } from '@/lib/firebase';
import { collection, query, where, writeBatch, doc, getDoc } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { PageHeaderProvider, usePageHeader } from '@/context/PageHeaderContext';
import {
  Menu, X, LogOut, Briefcase, BarChart3, Users,
  Settings, Calendar, LayoutDashboard, Radio, ShieldCheck, Activity, AlertCircle, BookOpen, Building2, ChevronDown, TrendingUp, Shield, FlaskConical, ClipboardList, GraduationCap, Lock, Database, Navigation
} from 'lucide-react';
import { getStoredTheme, type AppTheme } from '@/lib/themeManager';
import { applyCompanyTheme } from '@/lib/companyTheme';
import { solicitudRefuerzoService } from '@/services/solicitudRefuerzoService';
import { filterSolicitudesByObjectives } from '@/lib/supervision/supervisionUtils';
import { canAccessAutoLab } from '@/lib/planificacion/autoLabAccess';
import HoursLedgerJobBar from '@/components/hours/HoursLedgerJobBar';
import { readSessionString, writeSessionString } from '@/lib/persistSession';
import { useTrainingSession } from '@/hooks/useTrainingSession';
import {
  PendingGuardDeviceCountProvider,
  usePendingGuardDeviceCount,
} from '@/hooks/usePendingGuardDeviceCount';
import { TrainingProgressPanel } from '@/components/training/TrainingProgressPanel';
import { MovilBottomNav } from '@/components/movil/MovilBottomNav';
import { MovilDesktopOnly } from '@/components/movil/MovilDesktopOnly';
import { MovilMenuModulos } from '@/components/movil/MovilMenuModulos';
import { useMovilMode } from '@/lib/movil/useMovilMode';
import { GuardiaPuntajeProvider } from '@/context/GuardiaPuntajeContext';
import { movilModuleForPath, movilRouteHasMobileVersion } from '@/lib/movil/navItems';
import { useAusenciasPorRevisar } from '@/hooks/useAusenciasPorRevisar';
import { opsLandingHref } from '@/lib/panelViewPrefs';
import { usePreferOpsModoRapido } from '@/hooks/usePreferOpsModoRapido';
import { firstAllowedAdminPath, moduleKeyForAdminPath } from '@/lib/moduleAccess';

/** Título del header según el módulo (ruta) actual */
function getTitleByPath(pathname: string): string | null {
  if (pathname.startsWith('/admin/dashboard'))       return 'Dashboard';
  if (pathname.startsWith('/admin/operaciones'))     return 'Operaciones';
  if (pathname.startsWith('/admin/planificacion/auto-lab')) return 'Auto Lab';
  if (pathname.startsWith('/admin/planificacion'))   return 'Planificador';
  if (pathname.startsWith('/admin/vplan'))           return 'VPLAN Lab';
  if (pathname.startsWith('/admin/crm'))             return 'CRM';
  if (pathname.startsWith('/admin/servicios'))       return 'Servicios';
  if (pathname.startsWith('/admin/reportes/marcaciones')) return 'Marcaciones';
  if (pathname.startsWith('/admin/reportes'))        return 'Reportes';
  if (pathname.startsWith('/admin/rrhh/eventuales')) return 'Eventuales';
  if (pathname.startsWith('/admin/rrhh'))            return 'RRHH';
  if (pathname.startsWith('/admin/guia'))            return 'Guía';
  if (pathname.startsWith('/admin/liquidaciones'))    return 'Liquidaciones';
  if (pathname.startsWith('/admin/configuracion'))   return 'Config';
  if (pathname.startsWith('/admin/empleados'))       return 'Empleados';
  if (pathname.startsWith('/admin/cotizador'))       return 'Cotizador';
  if (pathname.startsWith('/admin/analisis'))        return 'Análisis';
  if (pathname.startsWith('/admin/supervision'))     return 'Supervisión';
  if (pathname.startsWith('/admin/rondas'))          return 'Rondas';
  if (pathname.startsWith('/admin/capacitacion'))    return 'Capacitación';
  return null;
}

// ─── BOTTOM NAV (mobile) ─────────────────────────────────────────────────────
const BOTTOM_NAV = [
  { href: '/admin/dashboard',   icon: LayoutDashboard, label: 'Inicio'   },
  { href: '/admin/operaciones', icon: Radio,           label: 'CC'       },
  { href: '/admin/rrhh',        icon: Users,           label: 'RRHH'     },
  { href: '/admin/reportes',    icon: BarChart3,        label: 'Reportes' },
];

function BottomNav() {
  const router = useRouter();
  const { canReadModule } = useAuth();
  const { empresaId } = useEmpresa();
  const { count: guardDevicePendingCount } = usePendingGuardDeviceCount();
  const { count: ausenciasPorRevisar } = useAusenciasPorRevisar(empresaId);
  const isActive = (href: string) => router.pathname.startsWith(href);
  // Móvil siempre al CC clásico (OperacionMovil); la preferencia modo rápido es de escritorio.
  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-50 flex items-stretch border-t lg:hidden safe-area-bottom"
      style={{ backgroundColor: 'var(--topbar-bg)', borderColor: 'var(--sb-border)' }}
      aria-label="Navegación mobile"
    >
      {BOTTOM_NAV.map(({ href, icon: Icon, label }) => (
        <Link
          key={href}
          href={href}
          prefetch={false}
          className="relative flex-1 flex flex-col items-center justify-center gap-0.5 py-2 transition-opacity active:opacity-60 min-h-[52px]"
          style={{
            color: isActive(href) ? 'var(--company-primary, #6366f1)' : 'var(--sb-muted)',
          }}
        >
          <Icon size={20} strokeWidth={isActive(href) ? 2.5 : 1.8} />
          {href === '/admin/rrhh' && (guardDevicePendingCount > 0 || ausenciasPorRevisar > 0) && (
            <span className="absolute top-1.5 right-[calc(50%-22px)] flex items-center gap-0.5">
              {ausenciasPorRevisar > 0 && (
                <span
                  data-rrhh-por-revisar={ausenciasPorRevisar}
                  title="Ausencias por revisar"
                  className="min-w-[16px] h-4 px-1 bg-amber-500 text-white text-[8px] font-black rounded-full flex items-center justify-center"
                >
                  {ausenciasPorRevisar > 99 ? '99+' : ausenciasPorRevisar}
                </span>
              )}
              {guardDevicePendingCount > 0 && (
                <span
                  title="Dispositivos pendientes de aprobación"
                  className="min-w-[16px] h-4 px-1 bg-indigo-600 text-white text-[8px] font-black rounded-full flex items-center justify-center"
                >
                  {guardDevicePendingCount > 99 ? '99+' : guardDevicePendingCount}
                </span>
              )}
            </span>
          )}
          <span className="text-[9px] font-black uppercase tracking-wide">{label}</span>
          {isActive(href) && (
            <span className="absolute bottom-0 w-8 h-0.5 rounded-full" style={{ backgroundColor: 'var(--company-primary, #6366f1)' }} />
          )}
        </Link>
      ))}
    </nav>
  );
}

// ─── TOPBAR ──────────────────────────────────────────────────────────────────
function DashboardHeader({ isSidebarOpen, onToggleSidebar, onLogout }: { isSidebarOpen: boolean; onToggleSidebar: () => void; onLogout: () => void }) {
  const router = useRouter();
  const { user, assignedClientId, isSuperAdmin, allEmpresas, empresaIds, userRole: authUserRole } = useAuth();
  const { empresa, empresas, switchEmpresa, empresaId } = useEmpresa();
  const pageHeader = usePageHeader();
  const [isOnline, setIsOnline] = useState(true);
  const [claimRole, setClaimRole] = useState('');
  const [showEmpresaDrop, setShowEmpresaDrop] = useState(false);
  const [empresaDropPos, setEmpresaDropPos] = useState<{ x: number; y: number } | null>(null);
  const empresaBtnRef = useRef<HTMLButtonElement>(null);
  const canSwitchEmpresa = isSuperAdmin || allEmpresas || empresaIds.length > 1;
  const switchableEmpresas = (isSuperAdmin || allEmpresas)
    ? empresas
    : empresaIds.length > 1
      ? empresas.filter(e => empresaIds.includes(e.id))
      : empresas.filter(e => e.id === empresaId);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // En modo emulador todo va a localhost — la conectividad a internet no aplica.
    if (process.env.NEXT_PUBLIC_USE_EMULATOR === 'true') {
      setIsOnline(true);
      return;
    }

    // Verificación real: navigator.onLine solo detecta red, no internet
    const checkRealConnectivity = async () => {
      if (!navigator.onLine) { setIsOnline(false); return; }
      try {
        await fetch('https://www.google.com/favicon.ico', {
          method: 'HEAD', mode: 'no-cors', cache: 'no-store',
          signal: AbortSignal.timeout(4000),
        });
        setIsOnline(true);
      } catch {
        setIsOnline(false);
      }
    };

    checkRealConnectivity();
    const interval = setInterval(checkRealConnectivity, 30000);
    const on  = () => checkRealConnectivity();
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    if (!user) { setClaimRole(''); return; }
    user.getIdTokenResult()
      .then(res => { const r = (res?.claims?.role ?? res?.claims?.type ?? '') as string; setClaimRole(r || ''); })
      .catch(() => setClaimRole(''));
  }, [user]);

  const repositionEmpresaDrop = useCallback(() => {
    const rect = empresaBtnRef.current?.getBoundingClientRect();
    if (rect) setEmpresaDropPos({ x: rect.left, y: rect.bottom + 4 });
  }, []);

  useEffect(() => {
    if (!showEmpresaDrop) return;
    repositionEmpresaDrop();
    window.addEventListener('scroll', repositionEmpresaDrop, true);
    window.addEventListener('resize', repositionEmpresaDrop);
    return () => {
      window.removeEventListener('scroll', repositionEmpresaDrop, true);
      window.removeEventListener('resize', repositionEmpresaDrop);
    };
  }, [showEmpresaDrop, repositionEmpresaDrop]);

  useEffect(() => {
    if (!showEmpresaDrop) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (empresaBtnRef.current?.contains(t)) return;
      setShowEmpresaDrop(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [showEmpresaDrop]);

  const title = pageHeader.title ?? getTitleByPath(router.pathname) ?? 'Panel';
  const operatorName = user?.displayName?.split(' ')[0] || user?.email?.split('@')[0] || 'Usuario';
  const roleLabel = isSuperAdmin ? 'SuperAdmin' : (authUserRole || claimRole || 'Operador');
  const isEmulator = process.env.NEXT_PUBLIC_USE_EMULATOR === 'true';

  return (
    <div
      className="shadow-sm border-b sticky z-[1000]"
      style={{ backgroundColor: 'var(--topbar-bg)', borderColor: 'var(--topbar-border)', color: 'var(--topbar-text)', top: 0 }}
    >
      {isEmulator && (
        <div className="w-full bg-amber-400 text-amber-900 text-[10px] font-bold text-center py-0.5 tracking-wide">
          ⚠ MODO EMULADOR LOCAL — datos de prueba
        </div>
      )}
      <div style={{ height: 'env(titlebar-area-height, 0px)', WebkitAppRegion: 'drag' } as React.CSSProperties} />

      {/* Topbar row */}
      <div className={`h-14 flex items-center gap-2 overflow-visible pr-3 transition-[padding] duration-300 ease-in-out ${isSidebarOpen ? 'pl-3 lg:pl-[268px]' : 'pl-3 lg:pl-[76px]'}`}>
        {/* Hamburger — solo en desktop (mobile usa bottom nav) */}
        <button
          onClick={onToggleSidebar}
          aria-label={isSidebarOpen ? 'Cerrar menú' : 'Abrir menú'}
          aria-expanded={isSidebarOpen}
          aria-controls="sidebar-nav"
          className="hidden lg:flex p-2 rounded-lg hover:bg-white/10 transition-colors shrink-0"
          style={{ color: 'var(--topbar-text)' }}
        >
          <Menu size={20} aria-hidden="true" />
        </button>

        {/* Título del módulo */}
        <span className="font-black uppercase tracking-tight text-sm shrink-0" style={{ color: 'var(--topbar-text)' }}>
          {title}
        </span>

        {/* Badges compactos */}
        {isSuperAdmin && (
          <span className="hidden sm:inline text-[9px] font-black uppercase text-amber-900 bg-amber-200 border border-amber-400 px-1.5 py-0.5 rounded-full shrink-0">
            SA
          </span>
        )}

        {/* Selector de empresa */}
        {empresa && (
          <div className="relative shrink-0">
            <button
              ref={empresaBtnRef}
              onClick={(e) => {
                e.stopPropagation();
                if (!canSwitchEmpresa) return;
                if (showEmpresaDrop) {
                  setShowEmpresaDrop(false);
                } else {
                  repositionEmpresaDrop();
                  setShowEmpresaDrop(true);
                }
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-black border transition-colors max-w-[100px] sm:max-w-[140px]"
              style={canSwitchEmpresa ? {
                backgroundColor: 'var(--company-primary, #4f46e5)',
                color: '#ffffff',
                borderColor: 'var(--company-primary, #4338ca)',
              } : { backgroundColor: 'var(--surf2)', borderColor: 'var(--border)', color: 'var(--txt2)' }}
              title={empresa.name}
            >
              <Building2 size={11} className="shrink-0" />
              <span className="truncate">{empresa.name || empresa.id}</span>
              {canSwitchEmpresa && <ChevronDown size={10} className="shrink-0" />}
            </button>
            {canSwitchEmpresa && showEmpresaDrop && empresaDropPos && typeof document !== 'undefined' && createPortal(
              <>
                <div className="fixed inset-0 z-[9998]" aria-hidden onClick={() => setShowEmpresaDrop(false)} />
                <div
                  className="fixed z-[9999] border rounded-xl shadow-xl min-w-[180px] max-h-64 overflow-y-auto"
                  style={{ left: empresaDropPos.x, top: empresaDropPos.y, backgroundColor: 'var(--surf)', borderColor: 'var(--border)' }}
                  onClick={e => e.stopPropagation()}
                >
                  {switchableEmpresas.filter(e => e.active !== false).map(e => (
                    <button
                      key={e.id}
                      onClick={() => { switchEmpresa(e.id); setShowEmpresaDrop(false); }}
                      className="w-full text-left px-4 py-2.5 text-sm font-semibold transition-colors first:rounded-t-xl last:rounded-b-xl border-b last:border-0"
                      style={{
                        backgroundColor: e.id === empresaId ? 'var(--company-primary, #6366f1)' : undefined,
                        color: e.id === empresaId ? '#fff' : 'var(--txt)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      {e.name || e.id}
                    </button>
                  ))}
                </div>
              </>,
              document.body,
            )}
          </div>
        )}

        {/* Acciones derecha */}
        <div className="flex items-center gap-2 ml-auto min-w-0 shrink-0">
          {pageHeader.right != null && <div className="flex items-center gap-2">{pageHeader.right}</div>}

          {/* Nombre usuario — solo sm+ */}
          <span className="hidden sm:block text-xs font-medium truncate max-w-[120px]" style={{ color: 'var(--topbar-text)', opacity: 0.7 }}>
            <b style={{ opacity: 1 }}>{operatorName}</b>
          </span>

          {/* Estado online */}
          {isOnline ? (
            <span role="status" aria-label="Sistema en línea"
              className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-400 px-2 py-1 rounded-full border border-emerald-200 dark:border-emerald-800 shrink-0">
              <Activity size={10} aria-hidden="true" />
              <span className="hidden sm:inline">ONLINE</span>
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[10px] font-bold text-red-600 bg-red-50 px-2 py-1 rounded-full border border-red-300 animate-pulse shrink-0"
              title="Sin conexión a internet — los datos no se actualizan">
              <AlertCircle size={10} />
              <span>SIN INTERNET</span>
            </span>
          )}

          {/* Logout — solo en mobile (el sidebar está oculto) */}
          <button
            onClick={onLogout}
            aria-label="Cerrar Sesión"
            title="Cerrar Sesión"
            className="lg:hidden p-2 rounded-lg transition-colors shrink-0 hover:bg-white/10 active:opacity-60"
            style={{ color: 'var(--topbar-text)', opacity: 0.75 }}
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── TRAINING BANNER + PROGRESS ───────────────────────────────────────────────
function TrainingBanner({ empresa }: { empresa: import('@/context/EmpresaContext').Empresa | null }) {
  const { session } = useTrainingSession();
  if (!empresa?.isTrainingEmpresa) return null;
  return (
    <>
      <div className="flex items-center gap-2 px-4 py-2 border-b text-sm font-medium shrink-0"
        style={{ backgroundColor: 'rgba(251,191,36,0.15)', borderColor: 'rgba(251,191,36,0.4)' }}>
        <FlaskConical size={15} className="shrink-0 text-amber-500" />
        <span className="text-amber-700 dark:text-amber-300">
          Modo Capacitación — empresa sandbox. Los datos de práctica no afectan producción.
        </span>
      </div>
      {session && <TrainingProgressPanel session={session} />}
    </>
  );
}

// ─── INNER LAYOUT ─────────────────────────────────────────────────────────────
function LayoutInner({ children }: { children: React.ReactNode }) {
  const [isPinned, setIsPinned]       = useState(false);
  const [isHovered, setIsHovered]     = useState(false);
  const [topbarVisible, setTopbarVisible] = useState(false);
  const router = useRouter();
  const movil = useMovilMode();
  const isSupervisionApp = router.pathname.startsWith('/admin/supervision');
  const { canReadModule, user, isSuperAdmin, rolePermissions, loading: authLoading } = useAuth();
  const showAutoLabNav = canReadModule('PLANNING') && canAccessAutoLab(isSuperAdmin, rolePermissions);
  const isEmulatorMode = process.env.NEXT_PUBLIC_USE_EMULATOR === 'true';
  const { compactSidebar } = usePageHeader();
  const { empresa, empresaId } = useEmpresa();
  const { preferModoRapido } = usePreferOpsModoRapido();
  const [opsNavHref, setOpsNavHref] = useState('/admin/operaciones');
  useEffect(() => {
    setOpsNavHref(preferModoRapido ? '/admin/operaciones/modo-rapido' : opsLandingHref(user?.uid));
  }, [user?.uid, router.pathname, preferModoRapido]);
  // Sin permiso de DASHBOARD (u otro módulo): no dejar la URL abierta; ir al primer módulo con VER.
  useEffect(() => {
    if (authLoading || isSuperAdmin || !user) return;
    if (!router.pathname.startsWith('/admin')) return;
    const mod = moduleKeyForAdminPath(router.pathname);
    if (!mod) return;
    if (canReadModule(mod)) return;
    const dest = firstAllowedAdminPath(rolePermissions);
    if (dest && dest !== router.pathname) {
      void router.replace(dest);
      return;
    }
    if (mod === 'DASHBOARD' && !canReadModule('DASHBOARD')) {
      const fallback = firstAllowedAdminPath(rolePermissions);
      if (fallback) void router.replace(fallback);
    }
  }, [authLoading, isSuperAdmin, user, router.pathname, canReadModule, rolePermissions, router]);
  const isTraining = !!empresa?.isTrainingEmpresa;
  const { session: trainingSession } = useTrainingSession();
  // Módulos desbloqueados: completados + el módulo activo actual
  const trainingUnlocked = React.useMemo(() => {
    if (!isTraining || !trainingSession) return null;
    const s = new Set<string>();
    for (const key of (trainingSession.modulePlan || [])) {
      s.add(key);
      if (trainingSession.progress[key]?.status !== 'completed') break;
    }
    return s;
  }, [isTraining, trainingSession]);
  const isModuleLocked = (moduleKey: string) => !!trainingUnlocked && !trainingUnlocked.has(moduleKey);
  const mainScrollRef = useRef<HTMLElement>(null);
  const [pendientesCount, setPendientesCount] = useState(0);
  const [rfzPlanifCount, setRfzPlanifCount] = useState(0);
  const [rfzPlanifIds, setRfzPlanifIds] = useState<string[]>([]);
  const [rfzEstructuralCount, setRfzEstructuralCount] = useState(0);
  const [rfzEstructuralIds, setRfzEstructuralIds] = useState<string[]>([]);
  const [opsTaskCount, setOpsTaskCount] = useState(0);
  const [opsTaskIds, setOpsTaskIds] = useState<string[]>([]);
  const [serviciosTaskCount, setServiciosTaskCount] = useState(0);
  useEffect(() => {
    const path = router.pathname;
    const key = `cosp:scroll:${path}`;
    const el = compactSidebar ? mainScrollRef.current : null;

    const restore = () => {
      const y = Number(readSessionString(key) || 0);
      if (!(y > 0)) return;
      if (el) el.scrollTop = y;
      else window.scrollTo(0, y);
    };
    const t0 = window.setTimeout(restore, 0);
    const t1 = window.setTimeout(restore, 280);

    const onScroll = () => {
      const y = el ? el.scrollTop : window.scrollY;
      writeSessionString(key, String(Math.round(y)));
    };
    const target: EventTarget = el || window;
    target.addEventListener('scroll', onScroll, { passive: true } as AddEventListenerOptions);

    return () => {
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      target.removeEventListener('scroll', onScroll);
    };
  }, [router.pathname, compactSidebar]);
  const canViewSupervision = canReadModule('SUPERVISION');
  const canViewPlanning = canReadModule('PLANNING');
  const canViewServices = canReadModule('SERVICES') || canReadModule('CLIENTS');
  const canViewOps = canReadModule('OPERATIONS') || canReadModule('DASHBOARD') || canReadModule('PLANNING');
  const canViewRrhh = canReadModule('RRHH');
  const { count: guardDevicePendingCount } = usePendingGuardDeviceCount();
  const { count: ausenciasPorRevisar } = useAusenciasPorRevisar(canViewRrhh ? empresaId : null);

  useEffect(() => {
    if (!empresaId || !canViewSupervision || !user?.uid) return;

    let assignedIds: string[] = [];
    let unsub: (() => void) | undefined;
    let cancelled = false;

    const startSubscription = () => {
      unsub?.();
      unsub = solicitudRefuerzoService.subscribeByEmpresa(empresaId, items => {
        const canViewAll = isSuperAdmin;
        const scoped = filterSolicitudesByObjectives(items, assignedIds, canViewAll);
        if (!cancelled) setPendientesCount(scoped.filter(s => s.estado === 'PENDIENTE').length);
      });
    };

    getDoc(doc(db, 'system_users', user.uid))
      .then(snap => {
        if (cancelled) return;
        assignedIds = snap.exists() ? (snap.data().objetivosAsignados || []) : [];
        startSubscription();
      })
      .catch(() => {
        if (!cancelled) startSubscription();
      });

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [empresaId, canViewSupervision, user?.uid, isSuperAdmin]);

  useEffect(() => {
    if (!empresaId || !canViewPlanning) return;
    const q = query(
      collection(db, 'novedades'),
      where('empresaId', '==', empresaId),
      where('type', '==', 'REFUERZO_CLIENTE_PENDIENTE'),
      where('status', '==', 'pending'),
    );
    const unsub = onSnapshotFresh(q, snap => {
      setRfzPlanifCount(snap.size);
      setRfzPlanifIds(snap.docs.map(d => d.id));
    }, () => {});
    return unsub;
  }, [empresaId, canViewPlanning]);

  useEffect(() => {
    if (!empresaId || !(canViewPlanning || canViewRrhh)) return;
    const q = query(
      collection(db, 'novedades'),
      where('empresaId', '==', empresaId),
      where('type', '==', 'REFUERZO_ESTRUCTURAL'),
      where('status', '==', 'pending'),
    );
    const unsub = onSnapshotFresh(q, snap => {
      setRfzEstructuralCount(snap.size);
      setRfzEstructuralIds(snap.docs.map(d => d.id));
    }, () => {});
    return unsub;
  }, [empresaId, canViewPlanning, canViewRrhh]);

  useEffect(() => {
    if (!empresaId || !canViewOps) return;
    const q = query(
      collection(db, 'novedades'),
      where('empresaId', '==', empresaId),
      where('type', 'in', ['VACANTE_OPERATIVA', 'AUSENCIA_AUTO', 'LLEGADA_TARDE', 'VACANTE_PROTOCOLO_COBERTURA']),
      where('status', '==', 'pending'),
    );
    const unsub = onSnapshotFresh(q, snap => {
      setOpsTaskCount(snap.size);
      setOpsTaskIds(snap.docs.map(d => d.id));
    }, () => {});
    return unsub;
  }, [empresaId, canViewOps]);

  useEffect(() => {
    if (!empresaId || !canViewServices) return;
    return solicitudRefuerzoService.subscribeByEmpresa(empresaId, items => {
      const n = items.filter(s =>
        s.tipo === 'REFUERZO_PUESTO'
        && s.alcance === 'ESTRUCTURAL'
        && (s.estado === 'PENDIENTE' || (s.estado === 'APROBADA' && !s.slaApplied)),
      ).length;
      setServiciosTaskCount(n);
    });
  }, [empresaId, canViewServices]);

  const sidebarOpen = !compactSidebar && (isPinned || isHovered);

  useEffect(() => {
    setIsPinned(false);
    setIsHovered(false);
  }, [router.pathname]);

  // Cerrar sidebar en mobile al hacer resize a desktop
  useEffect(() => {
    const handler = () => { if (window.innerWidth >= 1024) setIsPinned(false); };
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  useEffect(() => {
    applyCompanyTheme(empresa?.primaryColor || '#6366f1');
  }, [empresa?.primaryColor]);

  // Bloquear scroll del body cuando el sidebar mobile está abierto
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isPinned && window.innerWidth < 1024) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [isPinned]);

  const closeSidebar = useCallback(() => { setIsPinned(false); setIsHovered(false); }, []);

  const handleLogout = async () => {
    try { await signOut(auth); window.location.href = '/login'; } catch (e) { console.error(e); }
  };

  const isActive = (path: string) => {
    if (path === '/admin/reportes') {
      return router.pathname.startsWith('/admin/reportes')
        && !router.pathname.startsWith('/admin/reportes/marcaciones');
    }
    return router.pathname.startsWith(path);
  };

  const _linkJustify = !sidebarOpen ? 'justify-center' : '';
  const linkBase = 'flex items-center gap-3 px-3 py-3 rounded-xl transition-all text-sm font-medium ' + _linkJustify;

  const getLinkStyle = (path: string, special = false) => {
    if (isActive(path)) return { backgroundColor: 'var(--sb-active-bg)', color: 'var(--sb-active-text)' };
    if (special) return { backgroundColor: 'var(--sb-special-bg)', color: 'var(--sb-special-text)', border: '1px solid var(--sb-special-border)' };
    return { color: 'var(--sb-text)' };
  };

  function getLinkHoverClass(path: string) {
    return isActive(path) ? linkBase : (linkBase + ' hover:opacity-90');
  }

  const _sbW = sidebarOpen ? 'w-64' : 'w-16';
  const _sbT = !sidebarOpen ? '-translate-x-full lg:translate-x-0' : 'translate-x-0';
  const _sbZ = sidebarOpen ? 'z-[1001]' : 'z-[999]';
  const _sbCls = 'fixed top-0 left-0 ' + _sbZ + ' h-screen transition-all duration-300 ease-in-out border-r flex flex-col overflow-hidden ' + _sbW + ' ' + _sbT;

  // Modo celular: el selector de módulos, y las páginas sin versión móvil no muestran el escritorio.
  if (movil && router.pathname === '/admin/dashboard') {
    return <MovilMenuModulos entrada />;
  }
  if (movil && !isSupervisionApp && !movilRouteHasMobileVersion(router.pathname, router.query as Record<string, string | string[] | undefined>)) {
    const current = movilModuleForPath(router.pathname, router.query as Record<string, string | string[] | undefined>);
    return (
      <>
        <MovilDesktopOnly moduleLabel={current?.label || getTitleByPath(router.pathname) || 'Panel'} />
        <MovilBottomNav />
      </>
    );
  }

  return (
    <>
      {/* ── BACKDROP MOBILE ───────────────────────────────────────────── */}
      {isPinned && (
        <div
          className="fixed inset-0 z-[990] bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}

      {/* ── SIDEBAR ───────────────────────────────────────────────────── */}
      <aside
        id="sidebar-nav"
        aria-label="Navegación principal"
        onMouseEnter={() => !compactSidebar && window.innerWidth >= 1024 && setIsHovered(true)}
        onMouseLeave={() => { setIsHovered(false); if (!isPinned) setIsPinned(false); }}
        className={_sbCls}
        style={{ backgroundColor: 'var(--sb-bg)', borderColor: 'var(--sb-border)', color: 'var(--sb-text)' }}
      >
        <div style={{ height: 'env(titlebar-area-height, 0px)', flexShrink: 0 }} />
        {isEmulatorMode && (
          <div className="w-full bg-amber-400 text-[10px] font-bold text-center py-0.5 tracking-wide shrink-0" aria-hidden="true" style={{color:'transparent'}}>&#8203;</div>
        )}

        {/* Logo / Header del sidebar */}
        <div
          className={'flex items-center shrink-0 border-b overflow-hidden h-14 ' + (sidebarOpen ? 'px-4 justify-between' : 'px-3 justify-center')}
          style={{ borderColor: 'var(--sb-border)' }}
        >
          {sidebarOpen ? (
            <div className="flex flex-col min-w-0 animate-in fade-in duration-150">
              <span className="text-base font-black tracking-tighter whitespace-nowrap" style={{ color: 'var(--sb-logo)' }}>COSP V 1.0</span>
              <span className="text-[10px] font-semibold whitespace-nowrap" style={{ color: 'var(--sb-logo-sub)' }}>Seguridad Privada</span>
            </div>
          ) : (
            <ShieldCheck size={18} style={{ color: 'var(--sb-logo)' }} />
          )}
          {sidebarOpen && (
            <button
              onClick={closeSidebar}
              className="p-1.5 rounded-lg opacity-60 hover:opacity-100 shrink-0 transition-opacity"
              style={{ color: 'var(--sb-text)' }}
              aria-label="Cerrar menú"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Navegación */}
        <nav className="px-2 space-y-0.5 mt-2 flex-1 overflow-y-auto overflow-x-hidden pb-4">
          {sidebarOpen && (
            <div className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest animate-in fade-in"
              style={{ color: 'var(--sb-section)' }}>Operativa</div>
          )}

          {canReadModule('DASHBOARD') && (
            <Link href="/admin/dashboard" prefetch={false} title="Dashboard"
              className={getLinkHoverClass('/admin/dashboard')}
              style={getLinkStyle('/admin/dashboard')}>
              <LayoutDashboard size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Dashboard</span>}
            </Link>
          )}

          {canReadModule('OPERATIONS') && (
            <Link href={opsNavHref} prefetch={false} title="Centro Control"
              className={`${getLinkHoverClass('/admin/operaciones')} relative${isModuleLocked('OPERATIONS') ? ' opacity-40 pointer-events-none' : ''}`}
              style={getLinkStyle('/admin/operaciones', true)}>
              <Radio size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Centro Control</span>}
              {isTraining && isModuleLocked('OPERATIONS') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
              {opsTaskCount > 0 && (
                <button
                  type="button"
                  title="Marcar vacantes operativas como leídas"
                  onClick={async e => {
                    e.preventDefault(); e.stopPropagation();
                    if (!opsTaskIds.length) return;
                    const batch = writeBatch(db);
                    opsTaskIds.forEach(id => batch.update(doc(db, 'novedades', id), { status: 'read', viewed: true }));
                    await batch.commit();
                  }}
                  className={`${sidebarOpen ? '' : 'absolute -top-1 -right-1'} min-w-[18px] h-[18px] px-1 bg-red-500 hover:bg-red-700 text-white text-[9px] font-black rounded-full flex items-center justify-center transition-colors cursor-pointer`}
                >
                  {opsTaskCount > 99 ? '99+' : opsTaskCount}
                </button>
              )}
            </Link>
          )}

          {canReadModule('PLANNING') && (
            <Link href="/admin/planificacion" prefetch={false} title="Planificador"
              className={`${getLinkHoverClass('/admin/planificacion')} relative${isModuleLocked('PLANNING') ? ' opacity-40 pointer-events-none' : ''}`}
              style={getLinkStyle('/admin/planificacion')}>
              <Calendar size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Planificador</span>}
              {isTraining && isModuleLocked('PLANNING') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
              {(rfzPlanifCount + rfzEstructuralCount) > 0 && (
                <button
                  type="button"
                  title="Marcar notificaciones RFZ como leídas"
                  onClick={async e => {
                    e.preventDefault(); e.stopPropagation();
                    const ids = [...rfzPlanifIds, ...rfzEstructuralIds];
                    if (!ids.length) return;
                    const batch = writeBatch(db);
                    ids.forEach(id => batch.update(doc(db, 'novedades', id), { status: 'read', viewed: true }));
                    await batch.commit();
                  }}
                  className={`${sidebarOpen ? '' : 'absolute -top-1 -right-1'} min-w-[18px] h-[18px] px-1 bg-red-500 hover:bg-red-700 text-white text-[9px] font-black rounded-full flex items-center justify-center transition-colors cursor-pointer`}
                >
                  {(rfzPlanifCount + rfzEstructuralCount) > 99 ? '99+' : (rfzPlanifCount + rfzEstructuralCount)}
                </button>
              )}
            </Link>
          )}

          {showAutoLabNav && !isTraining && (
            <Link href="/admin/planificacion/auto-lab" prefetch={false} title="Auto Lab — casos de planificación"
              className={getLinkHoverClass('/admin/planificacion/auto-lab')}
              style={getLinkStyle('/admin/planificacion/auto-lab')}>
              <FlaskConical size={18} className="shrink-0" />
              {sidebarOpen && (
                <span className="animate-in fade-in whitespace-nowrap flex items-center gap-1">
                  Auto Lab
                  <span className="text-[8px] font-black uppercase bg-indigo-200 text-indigo-900 px-1 rounded">β</span>
                </span>
              )}
            </Link>
          )}

          {(canReadModule('CLIENTS') || canReadModule('SERVICES')) && (
            <>
              {sidebarOpen && (
                <div className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest mt-2 animate-in fade-in"
                  style={{ color: 'var(--sb-section)' }}>Gestión</div>
              )}
              {!sidebarOpen && <div className="h-2" />}
              {canReadModule('CLIENTS') && (
                <Link href="/admin/crm" prefetch={false} title="CRM Clientes"
                  className={`${getLinkHoverClass('/admin/crm')}${isModuleLocked('CLIENTS') ? ' opacity-40 pointer-events-none' : ''}`}
                  style={getLinkStyle('/admin/crm')}>
                  <Briefcase size={18} className="shrink-0" />
                  {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">CRM Clientes</span>}
                  {isTraining && isModuleLocked('CLIENTS') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
                </Link>
              )}
              {(canReadModule('SERVICES') || canReadModule('CLIENTS')) && (
                <Link href="/admin/servicios" prefetch={false} title="Servicios"
                  className={`${getLinkHoverClass('/admin/servicios')} relative${isModuleLocked('SERVICES') ? ' opacity-40 pointer-events-none' : ''}`}
                  style={getLinkStyle('/admin/servicios')}>
                  <ShieldCheck size={18} className="shrink-0" />
                  {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Servicios</span>}
                  {isTraining && isModuleLocked('SERVICES') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
                  {serviciosTaskCount > 0 && (
                    <span className={`${sidebarOpen ? '' : 'absolute -top-1 -right-1'} min-w-[18px] h-[18px] px-1 bg-amber-500 text-white text-[9px] font-black rounded-full flex items-center justify-center`}>
                      {serviciosTaskCount > 99 ? '99+' : serviciosTaskCount}
                    </span>
                  )}
                </Link>
              )}
            </>
          )}

          {canReadModule('REPORTS') && (
            <Link href="/admin/reportes" prefetch={false} title="Reportes"
              className={`${getLinkHoverClass('/admin/reportes')}${isModuleLocked('REPORTS') ? ' opacity-40 pointer-events-none' : ''}`}
              style={getLinkStyle('/admin/reportes')}>
              <BarChart3 size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Reportes</span>}
              {isTraining && isModuleLocked('REPORTS') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
            </Link>
          )}

          {canReadModule('ANALYSIS') && !isTraining && (
            <Link href="/admin/analisis" prefetch={false} title="Análisis"
              className={getLinkHoverClass('/admin/analisis')}
              style={getLinkStyle('/admin/analisis')}>
              <TrendingUp size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Análisis</span>}
            </Link>
          )}

          {canReadModule('EVENTUALES') && (
            <Link href="/admin/rrhh/eventuales" prefetch={false} title="Eventuales"
              className={getLinkHoverClass('/admin/rrhh/eventuales')}
              style={getLinkStyle('/admin/rrhh/eventuales')}>
              <Users size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Eventuales</span>}
            </Link>
          )}

          {canReadModule('HOURS_BANK') && (
            <Link href="/admin/banco-horas" prefetch={false} title="Banco de Horas"
              className={getLinkHoverClass('/admin/banco-horas')}
              style={getLinkStyle('/admin/banco-horas')}>
              <Database size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Banco de Horas</span>}
            </Link>
          )}

          {canReadModule('RRHH') && (
            <Link href="/admin/rrhh" prefetch={false} title="RRHH"
              className={`${getLinkHoverClass('/admin/rrhh')} relative${isModuleLocked('RRHH') ? ' opacity-40 pointer-events-none' : ''}`}
              style={getLinkStyle('/admin/rrhh')}>
              <Users size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">RRHH</span>}
              {isTraining && isModuleLocked('RRHH') && <Lock size={11} className="shrink-0 ml-auto opacity-60" />}
              {(guardDevicePendingCount > 0 || rfzEstructuralCount > 0 || ausenciasPorRevisar > 0) && (
                <span
                  className={`flex items-center gap-1 shrink-0 ${sidebarOpen ? '' : 'absolute -top-1 -right-1'}`}
                >
                  {ausenciasPorRevisar > 0 && (
                    <span
                      data-rrhh-por-revisar={ausenciasPorRevisar}
                      title="Ausencias por revisar"
                      className="min-w-[18px] h-[18px] px-1 bg-amber-500 text-white text-[9px] font-black rounded-full flex items-center justify-center"
                    >
                      {ausenciasPorRevisar > 99 ? '99+' : ausenciasPorRevisar}
                    </span>
                  )}
                  {guardDevicePendingCount > 0 && (
                    <span
                      title="Dispositivos pendientes de aprobación"
                      className="min-w-[18px] h-[18px] px-1 bg-indigo-600 text-white text-[9px] font-black rounded-full flex items-center justify-center"
                    >
                      {guardDevicePendingCount > 99 ? '99+' : guardDevicePendingCount}
                    </span>
                  )}
                  {rfzEstructuralCount > 0 && (
                    <button
                      type="button"
                      title="Cambio de pax en SLA — marcar como visto"
                      onClick={async e => {
                        e.preventDefault(); e.stopPropagation();
                        if (!rfzEstructuralIds.length) return;
                        const batch = writeBatch(db);
                        rfzEstructuralIds.forEach(id => batch.update(doc(db, 'novedades', id), { status: 'read', viewed: true }));
                        await batch.commit();
                      }}
                      className="min-w-[18px] h-[18px] px-1 bg-amber-500 hover:bg-amber-700 text-white text-[9px] font-black rounded-full flex items-center justify-center transition-colors cursor-pointer"
                    >
                      {rfzEstructuralCount > 99 ? '99+' : rfzEstructuralCount}
                    </button>
                  )}
                </span>
              )}
            </Link>
          )}

          {canReadModule('SUPERVISION') && !isTraining && (
            <Link href="/admin/supervision" prefetch={false} title="Supervisión"
              className={`${getLinkHoverClass('/admin/supervision')} relative`}
              style={getLinkStyle('/admin/supervision')}>
              <Shield size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Supervisión</span>}
              {pendientesCount > 0 && (
                <span className={`${sidebarOpen ? '' : 'absolute -top-1 -right-1'} min-w-[18px] h-[18px] px-1 bg-rose-500 text-white text-[9px] font-black rounded-full flex items-center justify-center`}>
                  {pendientesCount > 99 ? '99+' : pendientesCount}
                </span>
              )}
            </Link>
          )}

          {canReadModule('RONDAS') && !isTraining && (
            <Link href="/admin/rondas" prefetch={false} title="Rondas"
              className={getLinkHoverClass('/admin/rondas')}
              style={getLinkStyle('/admin/rondas')}>
              <Navigation size={18} className="shrink-0" />
              {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap flex-1">Rondas</span>}
            </Link>
          )}

          {empresa?.isTrainingEmpresa && (
            <>
              {sidebarOpen && (
                <div className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest mt-2 animate-in fade-in"
                  style={{ color: 'var(--sb-section)' }}>Capacitación</div>
              )}
              {!sidebarOpen && <div className="h-2" />}
              <Link href="/admin/capacitacion" prefetch={false} title="Vista Instructor"
                className={getLinkHoverClass('/admin/capacitacion')}
                style={getLinkStyle('/admin/capacitacion')}>
                <GraduationCap size={18} className="shrink-0" />
                {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Vista Instructor</span>}
              </Link>
            </>
          )}

          {(canReadModule('CONFIG') || canReadModule('API_KEYS')) && (
            <>
              {sidebarOpen && (
                <div className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest mt-2 animate-in fade-in"
                  style={{ color: 'var(--sb-section)' }}>Sistema</div>
              )}
              {!sidebarOpen && <div className="h-2" />}
              {!isTraining && (
                <Link href="/admin/liquidaciones" prefetch={false} title="Liquidaciones"
                  className={getLinkHoverClass('/admin/liquidaciones')}
                  style={getLinkStyle('/admin/liquidaciones')}>
                  <ClipboardList size={18} className="shrink-0" />
                  {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Liquidaciones</span>}
                </Link>
              )}
              {!isTraining && (
                <Link href="/admin/configuracion" prefetch={false} title="Configuración"
                  className={getLinkHoverClass('/admin/configuracion')}
                  style={getLinkStyle('/admin/configuracion')}>
                  <Settings size={18} className="shrink-0" />
                  {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Configuración</span>}
                </Link>
              )}
              {!isTraining && (
                <Link href="/admin/guia" prefetch={false} title="Guía"
                  className={getLinkHoverClass('/admin/guia')}
                  style={getLinkStyle('/admin/guia')}>
                  <BookOpen size={18} className="shrink-0" />
                  {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Guía interactiva</span>}
                </Link>
              )}
            </>
          )}
        </nav>

        {/* Logout */}
        <div className="p-2 border-t shrink-0" style={{ borderColor: 'var(--sb-border)' }}>
          <button
            onClick={handleLogout}
            className={'w-full flex items-center ' + (sidebarOpen ? 'gap-3 px-3' : 'justify-center') + ' py-2.5 rounded-xl transition-all font-medium text-sm hover:opacity-80'}
            style={{ color: 'var(--sb-logout)' }}
            title="Cerrar Sesión"
          >
            <LogOut size={18} className="shrink-0" />
            {sidebarOpen && <span className="animate-in fade-in whitespace-nowrap">Salir</span>}
          </button>
        </div>
      </aside>

      {/* ── CONTENIDO PRINCIPAL ───────────────────────────────────────── */}
      {compactSidebar ? (
        <div className="flex-1 lg:ml-16 h-screen overflow-hidden relative">
          <div className="absolute top-0 left-0 right-0 h-2 z-50 cursor-n-resize"
            onMouseEnter={() => setTopbarVisible(true)} />
          <div
            className={'absolute top-0 left-0 right-0 z-[100] transition-transform duration-200 ease-out shadow-2xl ' + (topbarVisible ? 'translate-y-0' : '-translate-y-full')}
            onMouseLeave={() => setTopbarVisible(false)}
          >
            <DashboardHeader isSidebarOpen={isPinned} onToggleSidebar={() => setIsPinned(p => !p)} onLogout={handleLogout} />
          </div>
          <div className={'absolute top-0 left-1/2 -translate-x-1/2 z-50 transition-opacity duration-300 ' + (topbarVisible ? 'opacity-0' : 'opacity-60')}>
            <div className="w-12 h-1 rounded-b-full bg-slate-500/60" />
          </div>
          <main ref={mainScrollRef} className="h-full overflow-y-auto min-h-0">
            <TrainingBanner empresa={empresa} />
            {children}
          </main>
        </div>
      ) : (
        <div className={'flex-1 transition-all duration-300 ease-in-out ' + (isPinned ? 'lg:ml-64' : 'lg:ml-16') + ' min-w-0'}>
          <DashboardHeader isSidebarOpen={sidebarOpen} onToggleSidebar={() => setIsPinned(p => !p)} onLogout={handleLogout} />
          <TrainingBanner empresa={empresa} />
          {/* Supervisión usa su propia bottom nav en mobile */}
          <main ref={compactSidebar ? undefined : mainScrollRef} className={'overflow-x-hidden ' + (isSupervisionApp ? 'p-0 pb-0' : 'p-3 sm:p-5 lg:p-8 pb-24 lg:pb-8')}>
            {children}
          </main>
        </div>
      )}

      {/* ── BOTTOM NAVIGATION (mobile) ────────────────────────────────── */}
      {!isSupervisionApp && (movil ? <MovilBottomNav /> : <BottomNav />)}
      <HoursLedgerJobBar />
    </>
  );
}

function PendingGuardDeviceCountBoundary({ children }: { children: React.ReactNode }) {
  const { canReadModule } = useAuth();
  const { empresaId } = useEmpresa();
  return (
    <PendingGuardDeviceCountProvider enabled={canReadModule('RRHH')} empresaId={empresaId}>
      {children}
    </PendingGuardDeviceCountProvider>
  );
}

// ─── PUBLIC WRAPPER ───────────────────────────────────────────────────────────
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <PageHeaderProvider>
      <PendingGuardDeviceCountBoundary>
        <GuardiaPuntajeProvider>
          <LayoutInner>{children}</LayoutInner>
        </GuardiaPuntajeProvider>
      </PendingGuardDeviceCountBoundary>
    </PageHeaderProvider>
  );
}
