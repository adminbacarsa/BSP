import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import DashboardLayout from '@/components/layout/DashboardLayout';
import {
    Users, Building, Download, Printer,
    Calendar, User, X, ChevronRight, ChevronDown, Sun, Moon, BarChart3, FileText, CalendarDays, TrendingUp,
    Shield, CheckCircle2, Minus, RotateCw, Zap, Search, Loader2, Clock
} from 'lucide-react';
import { PageShell, PageHeader, TabBar, ContentCard } from '@/components/ui';
import {
    ReportClearButton,
    ReportEmployeeLookup,
    ReportFilterSection,
    ReportSearchSelect,
    ReportSelectField,
    RPT_FIELD_LABEL,
    RPT_INPUT,
    RPT_SEARCH_INPUT,
    RPT_SELECT,
} from '@/components/admin/reportes/ReportFilterFields';
import { db } from '@/lib/firebase'; // Necesario para el log de descarga
import { getAuth } from 'firebase/auth'; 
import { collection, addDoc, serverTimestamp, getDocs, query, where } from 'firebase/firestore';
import { isSlaContractActive } from '@/lib/slaPlanningMatch';
import { toYyyyMmDd } from '@/lib/firestoreDates';
import { shouldScopeQueriesToEmpresa, filterSlaRowsByEmpresa } from '@/lib/multiempresa';
import { slaService } from '@/services/slaService';
import { useReportes, resolveShiftDurationHours, dedupeShiftsByAbsencePriority, mapAbsenceStatusLabel, LEAVE_REPORT_CODES, isLeaveReportShift, isReportVacancyShift, buildPayrollExportPayload, shouldBillShiftToObjective, isFrancoTrabajadoShift, propagateFrancoTrabajadoFlags, buildFrancoDocLiquidationSkipIds, resolveLiquidationWorkedHours, liquidacion200FromWorkedHours, collapseShiftsByEmployeeDayForLiquidation, liquidationBillableHoursForShift, resolveLiquidationPlannedWindow, type ReportPublishFilter, type ReportFetchScope } from '@/hooks/useReportes';
import { isOpsCoverageHoursOnSourceDoc } from '@/lib/cosp/coverageSemantics';
import { toast } from 'sonner';
import { huecosPlanificadosCortado, solapeHuecosMs, tramosPlanificadosCortado } from '@cosp/hours-core';
import { useAuth } from '@/context/AuthContext';
import { useEmpresa } from '@/context/EmpresaContext';
import { exportServiciosReportPdf } from '@/lib/reportes/serviciosReportPdf';
import { exportLiquidacionReportPdf } from '@/lib/reportes/liquidacionReportPdf';
import { liquidacionPayColumns } from '@/lib/reportes/liquidacionPayColumns';
import {
    formatCctPeriodLabel,
    formatCctPeriodRangeDisplay,
    getCctPayrollPeriodByOffset,
    getCctPayrollPeriodContaining,
    isSameCctPeriod,
} from '@/lib/cctPayrollPeriod';

// --- ESTILOS DE IMPRESIÓN (MANTENIDOS) ---
const PrintStyles = () => (
    <style>{`
        @media print {
            @page { margin: 0.5cm; size: landscape; }
            body { background: white !important; -webkit-print-color-adjust: exact; font-family: sans-serif; }
            .no-print, nav, aside, button, .dashboard-header { display: none !important; }
            .print-only { display: block !important; }
            .print-container { width: 100%; margin: 0; padding: 0; box-shadow: none !important; border: none !important; }
            table { width: 100%; border-collapse: collapse; font-size: 8pt; }
            th, td { border: 1px solid #ccc; padding: 4px; text-align: center; }
            th { background-color: #f3f4f6 !important; color: #000 !important; font-weight: bold; }
            .text-indigo-600, .text-emerald-400, .text-rose-400 { color: #000 !important; }
        }
        .print-only { display: none; }
    `}</style>
);

/** Timestamp Firestore / Date / ms → Date (para fichadas del detalle por objetivo). */
function tsToDate(v: unknown): Date | null {
    if (!v) return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    const asTs = v as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof asTs.toDate === 'function') {
        try {
            const d = asTs.toDate();
            return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
        } catch { /* ignore */ }
    }
    const sec = Number(asTs.seconds ?? asTs._seconds);
    if (Number.isFinite(sec) && sec > 0) return new Date(sec * 1000);
    if (typeof v === 'string' || typeof v === 'number') {
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    return null;
}

// Helpers visuales
const formatTime = (dateInput: any) => {
    const d = tsToDate(dateInput) || (dateInput?.seconds ? new Date(dateInput.seconds * 1000) : new Date(dateInput));
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
};

const formatDate = (dateInput: any) => {
    const d = dateInput?.seconds ? new Date(dateInput.seconds * 1000) : new Date(dateInput);
    if (isNaN(d.getTime())) return '-';
    return new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
};

const getNightDuration = (start: Date, end: Date) => {
    // Reutilizamos lógica visual simple si se necesita en render,
    // pero los datos ya vienen calculados del hook.
    let durationMins = 0;
    let current = new Date(start.getTime());
    const endTime = end.getTime();
    while (current.getTime() < endTime) {
        const h = current.getHours();
        if (h >= 21 || h < 6) durationMins++;
        current.setMinutes(current.getMinutes() + 1);
    }
    return durationMins / 60;
};

type PlanEmpMeta = {
    name: string;
    legajo: string;
    preferredObjectiveId?: string;
    experienciaObjetivos?: Record<string, unknown>;
    planificacionDotacion?: Record<string, unknown>;
};

/** Fichada de cada tramo de un turno cortado (`presenciaBloques`); null si no es cortado o aún hay un solo tramo con dato. */
function fichadaPorTramo(s: any): { ini: Date; fin: Date | null }[] | null {
    const tramos = tramosPlanificadosCortado(s);
    const pb = s?.presenciaBloques;
    if (!tramos || !pb || typeof pb !== 'object') return null;
    const aFecha = (v: any): Date | null => {
        const sec = Number(v?.seconds ?? v?._seconds);
        return Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000) : null;
    };
    const out: { ini: Date; fin: Date | null }[] = [];
    tramos.forEach((_, i) => {
        const b = pb[`b${i + 1}`] || {};
        const esUltimo = i === tramos.length - 1;
        const ini = aFecha(b.realStartTime) ?? (i === 0 ? aFecha(s.realStartTime) : null);
        const fin = aFecha(b.realEndTime) ?? (esUltimo ? aFecha(s.realEndTime) : null);
        if (ini) out.push({ ini, fin });
    });
    return out.length >= 2 ? out : null;
}

function collectEmployeeObjectiveKeys(
    meta: PlanEmpMeta | undefined,
    objectiveAliases: Record<string, { canonicalId: string; name: string; clientId: string }>,
): Set<string> {
    const keys = new Set<string>();
    if (!meta) return keys;
    const pref = String(meta.preferredObjectiveId ?? '').trim();
    if (pref) {
        keys.add(pref);
        const m = objectiveAliases[pref];
        if (m?.canonicalId) keys.add(m.canonicalId);
        if (m?.name) keys.add(m.name);
    }
    Object.keys(meta.experienciaObjetivos || {}).forEach((k) => keys.add(String(k)));
    Object.keys(meta.planificacionDotacion || {}).forEach((k) => keys.add(String(k)));
    return keys;
}

function employeeMatchesPlanObjective(
    empId: string,
    objectiveId: string,
    empMetaMap: Record<string, PlanEmpMeta>,
    objectiveAliases: Record<string, { canonicalId: string; name: string; clientId: string }>,
): boolean {
    const target = String(objectiveId).trim();
    if (!target) return true;
    const empKeys = collectEmployeeObjectiveKeys(empMetaMap[empId], objectiveAliases);
    if (empKeys.has(target)) return true;
    const targetMeta = objectiveAliases[target];
    if (!targetMeta) {
        return [...empKeys].some((k) => k === target);
    }
    for (const k of empKeys) {
        if (k === targetMeta.canonicalId || k === targetMeta.name) return true;
        const km = objectiveAliases[k];
        if (km && km.canonicalId === targetMeta.canonicalId) return true;
    }
    return false;
}

const DICTIONARY: Record<string, string> = {
    'MANUAL_CHECKIN': 'Fichada Manual', 'CHECKIN': 'Entrada', 'CHECKOUT': 'Salida',
    'ASIGNACION_TURNO': 'Asignación', 'ELIMINACION_TURNO': 'Eliminación',
    'CAMBIO_DOTACION': 'Cambio Dotación', 'ALTA_EMPLEADO': 'Alta Empleado',
    'BAJA_EMPLEADO': 'Baja Empleado', 'EDICION_CLIENTE': 'Edición Cliente',
    'AUTORIZACION_EXCEPCION': 'Excepción', 'ASIGNACION_MASIVA': 'Carga Masiva',
    'CAMBIO_FRANCO_TURNO': 'Franco Trab. (FT)', 'CAMBIO_DIAGRAMA': 'Enroque',
    'CAMBIO_TURNO_FRANCO': 'Devolución (FF)',
    'AJUSTE_LIQUIDACION': 'Ajuste liquidación',
    'ELIMINAR_AJUSTE_LIQUIDACION': 'Baja ajuste liquidación',
    'PAYROLL_API_HOURS_MODE': 'Modo endpoint liquidación',
    'EXPORT_REPORT': 'Exportó reporte',
};

export default function ReportsPage() {
    const { assignedClientId } = useAuth();
    const { empresaId, empresa } = useEmpresa();
    const {
        loading, loadingProgress, dateRange, setDateRange, publishFilter, setPublishFilter,
        usePlannedHours, setUsePlannedHours,
        generateReports, loadAudit,
        employeeReport, objectiveReport, auditLogs,
        objMap, empMap, empMetaMap, clientMap, objectiveAliases, holidaysData, SHIFT_HOURS_LOOKUP, OPERATIVE_CODES
    } = useReportes(assignedClientId);

    const [empSortBy, setEmpSortBy] = useState<'name' | 'legajo'>('name');
    const [liqQueryEmployeeId, setLiqQueryEmployeeId] = useState('');
    const [liqQueryEmployeeSearch, setLiqQueryEmployeeSearch] = useState('');
    const [liqTableSearch, setLiqTableSearch] = useState('');

    const [activeTab, setActiveTab] = useState<'EMPLOYEE' | 'OBJECTIVE' | 'AUDIT' | 'SHIFTS' | 'PLANIFICADO' | 'SERVICIOS'>('EMPLOYEE');
    const [selectedDetailEmployee, setSelectedDetailEmployee] = useState<string>('');
    const [shiftsFilterTimeFrom, setShiftsFilterTimeFrom] = useState('');
    const [shiftsFilterTimeTo, setShiftsFilterTimeTo] = useState('');
    const [shiftsFilterObjective, setShiftsFilterObjective] = useState('');
    const [shiftsFilterStatus, setShiftsFilterStatus] = useState('');
    const [shiftsObjectiveSearch, setShiftsObjectiveSearch] = useState('');
    const [shiftsEmployeeSearch, setShiftsEmployeeSearch] = useState('');
    const [detailItem, setDetailItem] = useState<any | null>(null);
    const [detailFilterTimeFrom, setDetailFilterTimeFrom] = useState('');
    const [detailFilterTimeTo, setDetailFilterTimeTo] = useState('');
    const [detailFilterEmployee, setDetailFilterEmployee] = useState('');
    const [detailFilterObjective, setDetailFilterObjective] = useState('');
    const [detailFilterStatus, setDetailFilterStatus] = useState('');
    const [leavePopoverId, setLeavePopoverId] = useState<string | null>(null);
    const [currentUserName, setCurrentUserName] = useState("Cargando...");
    const [expandedObjective, setExpandedObjective] = useState<string | null>(null);
    const [objFilterClient, setObjFilterClient] = useState<string>('');
    const [objFilterName, setObjFilterName] = useState<string>('');
    const [objFilterNameSearch, setObjFilterNameSearch] = useState('');
    const [planFilterObjective, setPlanFilterObjective] = useState<string>('');
    const [planFilterEmployee, setPlanFilterEmployee] = useState<string>('');
    const [planFilterDate, setPlanFilterDate] = useState<string>('');
    const [planQueryClientId, setPlanQueryClientId] = useState('');
    const [planQueryObjectiveId, setPlanQueryObjectiveId] = useState('');
    const [planQueryEmployeeId, setPlanQueryEmployeeId] = useState('');
    const [planObjectiveSearch, setPlanObjectiveSearch] = useState('');
    const [planClientSearch, setPlanClientSearch] = useState('');
    const [planQueryEmployeeSearch, setPlanQueryEmployeeSearch] = useState('');
    const [planVsRealCollapsed, setPlanVsRealCollapsed] = useState(false);
    const [planDetailCollapsed, setPlanDetailCollapsed] = useState(false);
    const [planEmployeeSearch, setPlanEmployeeSearch] = useState('');
    const [detailObjectiveSearch, setDetailObjectiveSearch] = useState('');
    const [detailDaySearch, setDetailDaySearch] = useState('');
    const [detailAdvancedOpen, setDetailAdvancedOpen] = useState(false);
    const [auditActorSearch, setAuditActorSearch] = useState('');
    const [objFilterClientSearch, setObjFilterClientSearch] = useState('');
    const [auditFilterActor, setAuditFilterActor] = useState<string>('');

    // --- Tab Servicios ---
    const [svcReportData, setSvcReportData] = useState<any[]>([]);
    const [svcReportLoading, setSvcReportLoading] = useState(false);
    const [svcReportLoaded, setSvcReportLoaded] = useState(false);
    const [svcStatusFilter, setSvcStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
    const [svcSearch, setSvcSearch] = useState('');
    const [svcDetailItem, setSvcDetailItem] = useState<any | null>(null);

    useEffect(() => {
        if (activeTab !== 'SERVICIOS' || svcReportLoaded || !empresaId) return;
        const load = async () => {
            setSvcReportLoading(true);
            try {
                const migracionCompleta = false;
                const scopeEmpresa = shouldScopeQueriesToEmpresa(empresaId, migracionCompleta);
                // Cargar clientes para poder filtrar por empresa (igual que la página Servicios)
                const clientRows = await slaService.getClients({ empresaId, scopeEmpresa });
                const clientIds = new Set<string>(clientRows.map((c: any) => String(c.id)));
                const q = scopeEmpresa
                    ? query(collection(db, 'servicios_sla'), where('empresaId', '==', empresaId))
                    : query(collection(db, 'servicios_sla'));
                const snap = await getDocs(q);
                const raw = snap.docs.map(d => ({ id: d.id, ...d.data() })) as any[];
                // Forzar filtro por empresa aunque scopeEmpresa=false (excluye docs de otras empresas)
                const filtered = filterSlaRowsByEmpresa(raw as any, empresaId, true, clientIds);
                setSvcReportData(filtered);
                setSvcReportLoaded(true);
            } catch (e) {
                console.error('Error cargando servicios para reporte:', e);
            } finally {
                setSvcReportLoading(false);
            }
        };
        load();
    }, [activeTab, svcReportLoaded, empresaId]);

    useEffect(() => {
        const auth = getAuth();
        if (auth.currentUser) setCurrentUserName(auth.currentUser.displayName || auth.currentUser.email || "Usuario");
    }, []);

    const liqCatalogEmployees = useMemo(() => {
        return Object.entries(empMap)
            .map(([id, name]) => ({
                id,
                name,
                legajo: empMetaMap[id]?.legajo || '',
            }))
            .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }, [empMap, empMetaMap]);

    const cctPeriodForSelectedRange = useMemo(
        () => getCctPayrollPeriodContaining(new Date(`${dateRange.end}T12:00:00`)),
        [dateRange.end],
    );

    const sortedEmployeeReport = useMemo(() => {
        const list = [...employeeReport];
        if (empSortBy === 'legajo') {
            list.sort((a, b) => {
                const la = String(a.legajo || '').trim();
                const lb = String(b.legajo || '').trim();
                if (!la && !lb) return a.name.localeCompare(b.name);
                if (!la) return 1;
                if (!lb) return -1;
                const na = /^\d+$/.test(la) && /^\d+$/.test(lb) ? Number(la) - Number(lb) : la.localeCompare(lb, 'es', { numeric: true });
                if (na !== 0) return na;
                return a.name.localeCompare(b.name);
            });
        } else {
            list.sort((a, b) => a.name.localeCompare(b.name));
        }
        const q = liqTableSearch.trim().toLowerCase();
        if (!q) return list;
        return list.filter((row) => {
            const hay = `${row.name} ${row.legajo || ''}`.toLowerCase();
            return hay.includes(q);
        });
    }, [employeeReport, empSortBy, liqTableSearch]);

    const shiftObjectiveName = useCallback((s: any) =>
        String(s.objectiveName || objMap[s.objectiveId] || '').trim(),
    [objMap]);

    const shiftsDetailMeta = useMemo(() => {
        if (!employeeReport.length) {
            return { allShifts: [] as any[], objectiveOptions: [] as string[], employeeOptions: [] as { id: string; name: string; legajo: string }[] };
        }
        const allShifts = employeeReport.flatMap(emp =>
            (emp.rawShifts || []).map((s: any) => ({
                ...s,
                _empName: emp.name,
                _empId: emp.id,
                _empLegajo: emp.legajo || '',
            })),
        );
        const objectiveOptions = [...new Set(allShifts.map(shiftObjectiveName).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'es'));
        const scopedByObjective = shiftsFilterObjective
            ? allShifts.filter(s => shiftObjectiveName(s) === shiftsFilterObjective)
            : allShifts;
        const employeeMap = new Map<string, { id: string; name: string; legajo: string }>();
        scopedByObjective.forEach(s => {
            if (s._empId) {
                employeeMap.set(s._empId, { id: s._empId, name: s._empName, legajo: s._empLegajo || '' });
            }
        });
        const employeeOptions = [...employeeMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
        return { allShifts, objectiveOptions, employeeOptions };
    }, [employeeReport, shiftsFilterObjective, shiftObjectiveName]);

    useEffect(() => {
        if (!selectedDetailEmployee) return;
        if (!shiftsDetailMeta.employeeOptions.some(e => e.id === selectedDetailEmployee)) {
            setSelectedDetailEmployee('');
        }
    }, [shiftsFilterObjective, shiftsDetailMeta.employeeOptions, selectedDetailEmployee]);

    const clearShiftsFilters = () => {
        setShiftsFilterObjective('');
        setShiftsObjectiveSearch('');
        setSelectedDetailEmployee('');
        setShiftsEmployeeSearch('');
        setShiftsFilterTimeFrom('');
        setShiftsFilterTimeTo('');
        setShiftsFilterStatus('');
    };

    const filteredObjectiveOptions = useMemo(() => {
        const q = shiftsObjectiveSearch.trim().toLowerCase();
        if (!q) return shiftsDetailMeta.objectiveOptions;
        return shiftsDetailMeta.objectiveOptions.filter(o => o.toLowerCase().includes(q));
    }, [shiftsDetailMeta.objectiveOptions, shiftsObjectiveSearch]);

    const filteredEmployeeOptions = useMemo(() => {
        const q = shiftsEmployeeSearch.trim().toLowerCase();
        if (!q) return shiftsDetailMeta.employeeOptions;
        return shiftsDetailMeta.employeeOptions.filter(e => {
            const hay = `${e.name} ${e.legajo}`.toLowerCase();
            return hay.includes(q);
        });
    }, [shiftsDetailMeta.employeeOptions, shiftsEmployeeSearch]);

    const isPlannedReportShift = useCallback((s: any) => {
        const origin = (s.origin || '').toUpperCase();
        return origin !== 'RETEN'
            && origin !== 'OPERATIONS_COVERAGE'
            && origin !== 'SLA_VIRTUAL'
            && !s.isReten
            && s.resolvedBy !== 'OPERACIONES';
    }, []);

    const planCatalogClients = useMemo(() => {
        return Object.entries(clientMap)
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }, [clientMap]);

    const planCatalogObjectives = useMemo(() => {
        const seen = new Set<string>();
        const list: { id: string; name: string; clientId: string; clientName: string }[] = [];
        Object.values(objectiveAliases).forEach((meta) => {
            const id = meta.canonicalId;
            if (!id || seen.has(id)) return;
            seen.add(id);
            if (planQueryClientId && meta.clientId !== planQueryClientId) return;
            list.push({
                id,
                name: meta.name,
                clientId: meta.clientId,
                clientName: clientMap[meta.clientId] || meta.client || '—',
            });
        });
        return list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }, [objectiveAliases, clientMap, planQueryClientId]);

    const planCatalogEmployees = useMemo(() => {
        const clientObjectiveIds = planQueryClientId
            ? new Set(planCatalogObjectives.map((o) => o.id))
            : null;

        return Object.entries(empMap)
            .filter(([id]) => {
                if (!planQueryClientId && !planQueryObjectiveId) return true;
                if (planQueryObjectiveId) {
                    return employeeMatchesPlanObjective(id, planQueryObjectiveId, empMetaMap, objectiveAliases);
                }
                if (clientObjectiveIds && clientObjectiveIds.size > 0) {
                    for (const objId of clientObjectiveIds) {
                        if (employeeMatchesPlanObjective(id, objId, empMetaMap, objectiveAliases)) return true;
                    }
                    return false;
                }
                return true;
            })
            .map(([id, name]) => ({
                id,
                name,
                legajo: empMetaMap[id]?.legajo || '',
            }))
            .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }, [
        empMap,
        empMetaMap,
        objectiveAliases,
        planCatalogObjectives,
        planQueryClientId,
        planQueryObjectiveId,
    ]);

    const filteredPlanCatalogClients = useMemo(() => {
        const q = planClientSearch.trim().toLowerCase();
        if (!q || q === 'todo' || q === 'todos' || q === 'todas') return planCatalogClients;
        return planCatalogClients.filter((c) => c.name.toLowerCase().includes(q));
    }, [planCatalogClients, planClientSearch]);

    const planScopedObjectives = useMemo(() => {
        if (planQueryEmployeeId) return [];
        return planCatalogObjectives;
    }, [planCatalogObjectives, planQueryEmployeeId]);

    const filteredPlanCatalogObjectives = useMemo(() => {
        const q = planObjectiveSearch.trim().toLowerCase();
        return planScopedObjectives.filter((o) => {
            if (!q) return true;
            return o.name.toLowerCase().includes(q) || o.clientName.toLowerCase().includes(q);
        });
    }, [planScopedObjectives, planObjectiveSearch]);

    const filteredPlanCatalogEmployees = useMemo(() => {
        const q = planQueryEmployeeSearch.trim().toLowerCase();
        if (!q) return planCatalogEmployees;
        return planCatalogEmployees.filter((e) => {
            const hay = `${e.name} ${e.legajo}`.toLowerCase();
            return hay.includes(q);
        });
    }, [planCatalogEmployees, planQueryEmployeeSearch]);

    useEffect(() => {
        if (!planQueryObjectiveId) return;
        if (planQueryClientId) {
            const ok = planCatalogObjectives.some((o) => o.id === planQueryObjectiveId);
            if (!ok) {
                setPlanQueryObjectiveId('');
                setPlanObjectiveSearch('');
            }
        }
    }, [planQueryClientId, planQueryObjectiveId, planCatalogObjectives]);

    useEffect(() => {
        if (!planQueryEmployeeId) return;
        const ok = planCatalogEmployees.some((e) => e.id === planQueryEmployeeId);
        if (!ok) setPlanQueryEmployeeId('');
    }, [planQueryEmployeeId, planCatalogEmployees]);

    /** Misma razón social puede tener varios docs en `clients` → un solo nombre en el combo. */
    const normClientName = useCallback((s: string) => {
        return String(s || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
            .replace(/\s+/g, ' ');
    }, []);

    const clientIdsByNormName = useMemo(() => {
        const m = new Map<string, string[]>();
        Object.entries(clientMap).forEach(([id, name]) => {
            const k = normClientName(String(name || ''));
            if (!k) return;
            const prev = m.get(k) || [];
            if (!prev.includes(id)) m.set(k, [...prev, id]);
        });
        return m;
    }, [clientMap, normClientName]);

    const uniqueObjClientNames = useMemo(() => {
        const byNorm = new Map<string, string>();
        Object.values(clientMap).forEach((name) => {
            const t = String(name || '').trim();
            const k = normClientName(t);
            if (k && !byNorm.has(k)) byNorm.set(k, t);
        });
        objectiveReport.forEach((r) => {
            const t = String(r.client || '').trim();
            const k = normClientName(t);
            if (k && !byNorm.has(k)) byNorm.set(k, t);
        });
        return [...byNorm.values()].sort((a, b) => a.localeCompare(b, 'es'));
    }, [clientMap, objectiveReport, normClientName]);

    const filteredObjCatalogClientNames = useMemo(() => {
        const q = normClientName(objFilterClientSearch);
        if (!q) return uniqueObjClientNames;
        return uniqueObjClientNames.filter((c) => normClientName(c).includes(q));
    }, [uniqueObjClientNames, objFilterClientSearch, normClientName]);

    const rowMatchesObjClientFilter = useCallback((row: { client?: string; clientId?: string }) => {
        const selected = String(objFilterClient || '').trim();
        const search = String(objFilterClientSearch || '').trim();
        if (!selected && !search) return true;
        const rowNorm = normClientName(String(row.client || ''));
        if (selected) {
            const selNorm = normClientName(selected);
            if (rowNorm === selNorm) return true;
            const ids = clientIdsByNormName.get(selNorm) || [];
            if (row.clientId && ids.includes(String(row.clientId))) return true;
            return false;
        }
        return rowNorm.includes(normClientName(search));
    }, [objFilterClient, objFilterClientSearch, normClientName, clientIdsByNormName]);

    const buildPlanFetchScope = useCallback((): ReportFetchScope | undefined => {
        const scope: ReportFetchScope = {};
        if (planQueryEmployeeId) {
            scope.employeeId = planQueryEmployeeId;
        } else if (planQueryObjectiveId) {
            scope.objectiveId = planQueryObjectiveId;
        } else if (planQueryClientId) {
            scope.clientId = planQueryClientId;
            scope.clientObjectiveIds = planCatalogObjectives.map((o) => o.id);
        } else {
            return undefined;
        }
        return scope;
    }, [planQueryClientId, planQueryObjectiveId, planQueryEmployeeId, planCatalogObjectives]);

    /** Acota Firestore al cliente/objetivo elegido en la pestaña Objetivos (antes solo filtraba la tabla). */
    const buildObjectiveFetchScope = useCallback((): ReportFetchScope | undefined => {
        const namePick = String(objFilterName || '').trim();
        const nameSearch = String(objFilterNameSearch || '').trim();
        const nameTarget = (namePick || nameSearch).toLowerCase();
        if (nameTarget) {
            const exact = !!namePick;
            const ids = new Set<string>();
            Object.entries(objectiveAliases).forEach(([key, meta]) => {
                const n = String(meta.name || '').trim().toLowerCase();
                if (!n) return;
                if (exact ? n === nameTarget : n === nameTarget || n.includes(nameTarget)) {
                    ids.add(meta.canonicalId || key);
                }
            });
            Object.entries(objMap).forEach(([id, n]) => {
                const nn = String(n || '').trim().toLowerCase();
                if (!nn) return;
                if (exact ? nn === nameTarget : nn === nameTarget || nn.includes(nameTarget)) {
                    ids.add(id);
                }
            });
            objectiveReport.forEach((r: { id?: string; name?: string }) => {
                const n = String(r.name || '').trim().toLowerCase();
                if (!n || !r.id) return;
                if (exact ? n === nameTarget : n === nameTarget || n.includes(nameTarget)) {
                    ids.add(String(r.id));
                }
            });
            const list = [...ids];
            if (list.length === 1) return { objectiveId: list[0] };
            if (list.length > 1) {
                return { objectiveId: list[0], clientObjectiveIds: list };
            }
            if (namePick) {
                toast.error(`No se encontró el objetivo «${namePick}» en el catálogo. Revisá el nombre o generá planta y filtrá.`);
                return undefined;
            }
        }

        const clientLabel = String(objFilterClient || objFilterClientSearch || '').trim();
        if (clientLabel) {
            const selNorm = normClientName(clientLabel);
            const cids = clientIdsByNormName.get(selNorm) || [];
            const objIds = new Set<string>();
            Object.values(objectiveAliases).forEach((meta) => {
                const metaClient = clientMap[meta.clientId] || '';
                if (cids.includes(meta.clientId) || normClientName(metaClient) === selNorm) {
                    if (meta.canonicalId) objIds.add(meta.canonicalId);
                }
            });
            if (objIds.size === 0 && cids.length === 0) {
                toast.error(`No se encontró el cliente «${clientLabel}» en el catálogo.`);
                return undefined;
            }
            return {
                ...(cids[0] ? { clientId: cids[0] } : {}),
                clientObjectiveIds: [...objIds],
            };
        }
        return undefined;
    }, [
        objFilterName,
        objFilterNameSearch,
        objFilterClient,
        objFilterClientSearch,
        objectiveAliases,
        objMap,
        objectiveReport,
        normClientName,
        clientIdsByNormName,
        clientMap,
    ]);

    const clearPlanFilters = useCallback(() => {
        setPlanFilterObjective('');
        setPlanObjectiveSearch('');
        setPlanFilterEmployee('');
        setPlanEmployeeSearch('');
        setPlanFilterDate('');
    }, []);

    const clearPlanQuery = useCallback(() => {
        setPlanQueryClientId('');
        setPlanQueryObjectiveId('');
        setPlanQueryEmployeeId('');
        setPlanObjectiveSearch('');
        setPlanClientSearch('');
        setPlanQueryEmployeeSearch('');
        clearPlanFilters();
    }, [clearPlanFilters]);

    const handleGenerateReport = useCallback(() => {
        if (activeTab === 'AUDIT') {
            loadAudit();
            return;
        }
        if (activeTab === 'PLANIFICADO') {
            const scope = buildPlanFetchScope();
            clearPlanFilters();
            generateReports(scope);
            return;
        }
        if (activeTab === 'EMPLOYEE' && liqQueryEmployeeId) {
            generateReports({ employeeId: liqQueryEmployeeId });
            return;
        }
        if (activeTab === 'OBJECTIVE') {
            const scope = buildObjectiveFetchScope();
            // Si eligió filtro y no resolvió IDs, no arrancar planta completa.
            if ((objFilterName || objFilterClient || objFilterClientSearch.trim() || objFilterNameSearch.trim()) && !scope) {
                return;
            }
            generateReports(scope);
            return;
        }
        generateReports();
    }, [
        activeTab,
        buildPlanFetchScope,
        buildObjectiveFetchScope,
        generateReports,
        loadAudit,
        clearPlanFilters,
        liqQueryEmployeeId,
        objFilterName,
        objFilterClient,
        objFilterClientSearch,
        objFilterNameSearch,
    ]);

    const planDetailMeta = useMemo(() => {
        if (!objectiveReport.length) {
            return { assignedShifts: [] as any[], objectiveOptions: [] as string[], employeeOptions: [] as string[] };
        }
        const seen = new Set<string>();
        const assignedShifts = objectiveReport.flatMap(row =>
            (row.rawShifts || [])
                .filter(isPlannedReportShift)
                .filter(s => !!s.employeeName)
                .map((s: any) => ({ ...s, _objName: row.name, _clientName: row.client }))
                .filter(s => {
                    if (seen.has(s.id)) return false;
                    seen.add(s.id);
                    return true;
                }),
        );
        const objectiveOptions = [...new Set(assignedShifts.map(s => s._objName).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'es'));
        const scoped = planFilterObjective
            ? assignedShifts.filter(s => s._objName === planFilterObjective)
            : assignedShifts;
        const employeeOptions = [...new Set(scoped.map(s => s.employeeName).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'es'));
        return { assignedShifts, objectiveOptions, employeeOptions };
    }, [objectiveReport, planFilterObjective, isPlannedReportShift]);

    const filteredPlanObjectiveOptions = useMemo(() => {
        const q = planObjectiveSearch.trim().toLowerCase();
        if (!q) return planDetailMeta.objectiveOptions;
        return planDetailMeta.objectiveOptions.filter(o => o.toLowerCase().includes(q));
    }, [planDetailMeta.objectiveOptions, planObjectiveSearch]);

    const filteredPlanEmployeeOptions = useMemo(() => {
        const q = planEmployeeSearch.trim().toLowerCase();
        if (!q) return planDetailMeta.employeeOptions;
        return planDetailMeta.employeeOptions.filter(n => n.toLowerCase().includes(q));
    }, [planDetailMeta.employeeOptions, planEmployeeSearch]);

    /** Objetivos del cliente elegido: primero del reporte; si no hay, del catálogo CRM. */
    const filteredObjNamesForClient = useMemo(() => {
        const fromReport = objectiveReport
            .filter((r) => rowMatchesObjClientFilter(r))
            .map((r) => String(r.name || '').trim())
            .filter(Boolean);

        let names = [...new Set(fromReport)];

        if (names.length === 0 && (objFilterClient || objFilterClientSearch.trim())) {
            const selNorm = normClientName(objFilterClient || objFilterClientSearch);
            const ids = new Set(clientIdsByNormName.get(selNorm) || []);
            const catalogNames: string[] = [];
            Object.values(objectiveAliases).forEach((meta) => {
                const metaClient = clientMap[meta.clientId] || (meta as { client?: string }).client || '';
                if (ids.has(meta.clientId) || normClientName(metaClient) === selNorm) {
                    const n = String(meta.name || '').trim();
                    if (n) catalogNames.push(n);
                }
            });
            names = [...new Set(catalogNames)];
        } else if (names.length === 0 && !objFilterClient && !objFilterClientSearch.trim()) {
            names = [...new Set(objectiveReport.map((r) => String(r.name || '').trim()).filter(Boolean))];
            if (names.length === 0) {
                names = [...new Set(
                    Object.values(objectiveAliases)
                        .map((m) => String(m.name || '').trim())
                        .filter(Boolean),
                )];
            }
        }

        names.sort((a, b) => a.localeCompare(b, 'es'));
        const q = objFilterNameSearch.trim().toLowerCase();
        if (!q) return names;
        return names.filter((n) => n.toLowerCase().includes(q));
    }, [
        objectiveReport,
        objFilterClient,
        objFilterClientSearch,
        objFilterNameSearch,
        rowMatchesObjClientFilter,
        normClientName,
        clientIdsByNormName,
        objectiveAliases,
        clientMap,
    ]);

    useEffect(() => {
        if (!objFilterName) return;
        const still = filteredObjNamesForClient.includes(objFilterName)
            || objectiveReport.some((r) => r.name === objFilterName && rowMatchesObjClientFilter(r));
        if (!still) {
            setObjFilterName('');
            setObjFilterNameSearch('');
        }
    }, [objFilterName, filteredObjNamesForClient, objectiveReport, rowMatchesObjClientFilter]);

    useEffect(() => {
        if (!planFilterEmployee) return;
        if (!planDetailMeta.employeeOptions.includes(planFilterEmployee)) {
            setPlanFilterEmployee('');
        }
    }, [planFilterObjective, planDetailMeta.employeeOptions, planFilterEmployee]);

    const downloadPayrollJson = () => {
        const rows = sortedEmployeeReport;
        if (!rows.length) {
            toast.error('Generá el reporte antes de exportar JSON.');
            return;
        }
        const payload = buildPayrollExportPayload(rows, {
            start: dateRange.start,
            end: dateRange.end,
            empresaId: empresaId || undefined,
            publishFilter,
        });
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `liquidacion_${dateRange.start}_${dateRange.end}.json`;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        const vacDias = rows.reduce((n, r) => n + (r.novedadesRRHH?.vacacionesDias || 0), 0);
        toast.success(`JSON exportado · ${rows.length} empleado(s)${vacDias ? ` · ${vacDias} días vacaciones` : ''}`);
    };

    // Función de descarga CSV (Mantenida local porque usa interacción con DOM)
    const downloadCSV = async (data: any[], filename: string) => {
        if (!data.length) return;
        const auth = getAuth();
        const u = auth.currentUser;
        await addDoc(collection(db, 'audit_logs'), { timestamp: serverTimestamp(), actorUid: u?.uid || 'system', actorName: currentUserName, action: 'EXPORT_REPORT', module: 'REPORTES', details: `Exportó ${filename}.csv` });

        const rows = data.map(obj => {
            const { rawShifts, type, id, clientId, ...rest } = obj; 
            return Object.values(rest).join(',');
        }).join('\n');
        const headers = Object.keys(data[0]).filter(k => !['rawShifts','type','id','clientId'].includes(k)).join(',');
        const blob = new Blob([`${headers}\n${rows}`], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename}.csv`;
        a.click();
    };

    // --- RENDERIZADO TABLA OBJETIVOS ---
    const renderObjectiveTable = () => {
        const filtered = objectiveReport.filter(row => {
            if (!rowMatchesObjClientFilter(row)) return false;
            if (objFilterName && !row.name.toLowerCase().includes(objFilterName.toLowerCase())) return false;
            return true;
        });
        const groupedByClient: any = {};
        filtered.forEach(row => {
            if (!groupedByClient[row.client]) groupedByClient[row.client] = [];
            groupedByClient[row.client].push(row);
        });

        const grandTotal = filtered.reduce((acc, curr) => {
            const vendidas = curr.vendidas || 0;
            const hsVacantes = vendidas > 0 ? Math.max(0, vendidas - curr.total) : (curr.vacantHours || 0);
            return {
                shifts: acc.shifts + curr.shifts,
                vacantShifts: acc.vacantShifts + (curr.vacantShifts || 0),
                vacantHours: acc.vacantHours + hsVacantes,
                vendidas: acc.vendidas + vendidas,
                total: acc.total + curr.total,
                diurnas: acc.diurnas + curr.diurnas,
                nocturnas: acc.nocturnas + curr.nocturnas,
                extra100: acc.extra100 + curr.extra100,
                plusFeriado: acc.plusFeriado + curr.plusFeriado
            };
        }, { shifts: 0, vacantShifts: 0, vacantHours: 0, vendidas: 0, total: 0, diurnas: 0, nocturnas: 0, extra100: 0, plusFeriado: 0 });

        return (
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden print-container">
                <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex flex-wrap gap-3 items-center justify-between bg-slate-50 dark:bg-slate-700/50 no-print">
                    <h3 className="font-black text-sm uppercase flex gap-2 text-slate-800 dark:text-white"><Building size={16}/> Costos por Objetivo</h3>
                    <div className="flex gap-2">
                        <button onClick={() => downloadCSV(filtered, 'reporte_objetivos')} aria-label="Descargar CSV de objetivos" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500"><Download size={16} aria-hidden="true"/></button>
                        <button onClick={() => window.print()} aria-label="Imprimir reporte de objetivos" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500"><Printer size={16} aria-hidden="true"/></button>
                    </div>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px]">
                            <tr>
                                <th className="p-4">Objetivo</th>
                                <th className="p-4 text-center text-teal-600">Hs. Vendidas</th>
                                <th className="p-4 text-center">Turnos</th>
                                <th className="p-4 text-center text-indigo-600">Total Hs</th>
                                <th className="p-4 text-center">Diurnas</th>
                                <th className="p-4 text-center">Noct.</th>
                                <th className="p-4 text-center text-rose-600">Ex 100%</th>
                                <th className="p-4 text-center text-emerald-600">Feriado</th>
                                <th className="p-4 text-center text-amber-600">Hs Vacantes</th>
                                <th className="p-4 w-8 no-print"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {Object.keys(groupedByClient).map(clientName => {
                                const rows = groupedByClient[clientName];
                                return (
                                    <React.Fragment key={clientName}>
                                        <tr className="bg-slate-100/50 border-b border-slate-200">
                                            <td colSpan={10} className="px-4 py-2 font-black text-xs text-slate-500 uppercase tracking-wider">{clientName}</td>
                                        </tr>
                                        {rows.map((row: any) => {
                                            const isOpen = expandedObjective === row.id;
                                            return (
                                                <React.Fragment key={row.id}>
                                                    <tr
                                                        className="hover:bg-indigo-50/30 cursor-pointer"
                                                        onClick={() => setExpandedObjective(isOpen ? null : row.id)}
                                                    >
                                                        <td className="p-4 pl-8 text-slate-700 font-bold">{row.name}</td>
                                                        <td className="p-4 text-center font-black text-teal-600">
                                                            {(row.vendidas || 0) > 0
                                                                ? <span>{row.vendidas.toFixed(1)}<span className="text-[9px] font-normal text-teal-400 ml-0.5">/mes</span></span>
                                                                : <span className="text-slate-300">—</span>}
                                                        </td>
                                                        <td className="p-4 text-center">{row.shifts}</td>
                                                        <td className="p-4 text-center font-black text-indigo-600">{row.total.toFixed(1)}</td>
                                                        <td className="p-4 text-center text-slate-500">{row.diurnas.toFixed(1)}</td>
                                                        <td className="p-4 text-center text-slate-500">{row.nocturnas.toFixed(1)}</td>
                                                        <td className="p-4 text-center font-bold text-rose-600">{row.extra100.toFixed(1)}</td>
                                                        <td className="p-4 text-center font-bold text-emerald-600">{row.plusFeriado.toFixed(1)}</td>
                                                        <td className="p-4 text-center font-bold text-amber-600">
                                                            {(() => {
                                                                const vendidas = row.vendidas || 0;
                                                                const hsVac = vendidas > 0
                                                                    ? Math.max(0, vendidas - row.total)
                                                                    : (row.vacantHours || 0);
                                                                if (hsVac <= 0) return <span className="text-slate-300">—</span>;
                                                                return (
                                                                    <span>
                                                                        {hsVac.toFixed(1)}
                                                                        {vendidas > 0
                                                                            ? <span className="text-[9px] font-normal text-amber-400 ml-0.5">hs</span>
                                                                            : <span className="text-[9px] font-normal text-amber-400"> ({row.vacantShifts}t)</span>}
                                                                    </span>
                                                                );
                                                            })()}
                                                        </td>
                                                        <td className="p-4 text-center text-slate-400 no-print">
                                                            <ChevronRight size={15} className={`transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}/>
                                                        </td>
                                                    </tr>
                                                    {isOpen && (
                                                        <tr>
                                                            <td colSpan={9} className="bg-slate-50 px-6 py-3 border-b border-slate-200">
                                                                <table className="w-full text-xs text-left border-collapse">
                                                                    <thead>
                                                                        <tr className="text-[9px] uppercase font-black text-slate-400 border-b border-slate-200">
                                                                            <th className="py-1.5 pr-3">Fecha</th>
                                                                            <th className="py-1.5 pr-3">Empleado</th>
                                                                            <th className="py-1.5 pr-3">Cód.</th>
                                                                            <th className="py-1.5 pr-3">Planificado</th>
                                                                            <th className="py-1.5 pr-3">Real</th>
                                                                            <th className="py-1.5 pr-3 text-right">Hs Teóricas</th>
                                                                            <th className="py-1.5 pr-3 text-right text-indigo-600">Hs Reales</th>
                                                                            <th className="py-1.5 text-right">Noct.</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-slate-100">
                                                                        {[...(row.rawShifts || [])]
                                                                            // ops_cov Ext/Adel: horas en el turno fuente; no listar el tramo fantasma.
                                                                            .filter((s: any) => !isOpsCoverageHoursOnSourceDoc(s as Record<string, unknown>))
                                                                            .sort((a: any, b: any) => (a.startTime?.seconds || 0) - (b.startTime?.seconds || 0)).map((s: any) => {
                                                                            const start = tsToDate(s.startTime);
                                                                            const end = tsToDate(s.endTime);
                                                                            const dur = resolveShiftDurationHours(s, SHIFT_HOURS_LOOKUP, { forObjectiveBilling: true });
                                                                            const plannedWindow = start && end
                                                                                ? resolveLiquidationPlannedWindow(s, start, end, SHIFT_HOURS_LOOKUP)
                                                                                : null;
                                                                            const planStart = plannedWindow?.start ?? start;
                                                                            const planEnd = plannedWindow?.end ?? end;
                                                                            const night = dur > 0 && planStart && planEnd ? getNightDuration(planStart, planEnd) : 0;
                                                                            const isVacant = isReportVacancyShift(s, empMap);
                                                                            const codeUpRow = String(s.code || '').trim().toUpperCase();
                                                                            const isAbsentRow = s._isAbsentRow === true
                                                                                || s.isAbsent === true
                                                                                || String(s.status || '').toUpperCase() === 'ABSENT'
                                                                                || (codeUpRow === 'AA' && !s.isFrancoTrabajado);
                                                                            const rStartRaw = tsToDate(s.realStartTime) || tsToDate(s.checkInTime) || tsToDate(s.checkInAt);
                                                                            const rEndMarked = tsToDate(s.realEndTime) || tsToDate(s.checkOutTime);
                                                                            const stUp = String(s.status || '').toUpperCase();
                                                                            const enCurso = !!rStartRaw && !rEndMarked && (
                                                                                s.isPresent === true
                                                                                || stUp === 'PRESENT'
                                                                                || (end != null && end.getTime() > Date.now())
                                                                            );
                                                                            // Sin egreso: en curso → ahora; fin planificado ya pasado → hasta el plan.
                                                                            let rEndRaw = rEndMarked;
                                                                            if (!rEndRaw && rStartRaw) {
                                                                                if (end && end.getTime() > Date.now()) rEndRaw = new Date();
                                                                                else if (end) rEndRaw = end;
                                                                                else rEndRaw = new Date();
                                                                            }
                                                                            const isEarlyStartShift = s.isEarlyStart === true;
                                                                            const isRetentionShift  = s.isRetention === true || (s.retentionMinutes ?? 0) > 0;
                                                                            const hasValidPlan = !!start && !!end;
                                                                            const rStart = rStartRaw && hasValidPlan && !isEarlyStartShift ? start : rStartRaw;
                                                                            const rEnd   = rEndRaw
                                                                                ? (hasValidPlan
                                                                                    ? (rEndRaw < end! ? end!
                                                                                      : isRetentionShift ? rEndRaw
                                                                                      : end!)
                                                                                    : rEndRaw)
                                                                                : null;
                                                                            const rDur   = rStart && rEnd ? Math.min(36, Math.max(0, (rEnd.getTime() - rStart.getTime() - solapeHuecosMs(huecosPlanificadosCortado(s), rStart.getTime(), rEnd.getTime())) / 3600000)) : null;
                                                                            const hasOvertime = isRetentionShift && rDur != null && rDur > dur + 0.1;
                                                                            const fmt = (d: Date) => d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',hour12:false});
                                                                            const isLeaveRow = isLeaveReportShift(s);
                                                                            return (
                                                                                <tr key={s.id} className={isVacant ? 'bg-amber-50/60' : isAbsentRow ? 'bg-rose-50/40' : s._isRetStandby ? 'bg-indigo-50/40' : hasOvertime ? 'bg-orange-50/40' : isLeaveRow ? 'bg-blue-50/30' : enCurso ? 'bg-emerald-50/40' : ''}>
                                                                                    <td className="py-1.5 pr-3 text-slate-600">{start ? start.toLocaleDateString('es-AR') : '-'}</td>
                                                                                    <td className={`py-1.5 pr-3 font-bold ${isVacant ? 'text-amber-600 italic' : isAbsentRow ? 'text-rose-700' : s._isRetStandby ? 'text-indigo-700' : 'text-slate-700'}`}>
                                                                                        {s.employeeName || 'Vacante'}
                                                                                        {isAbsentRow ? (
                                                                                            <span className="block text-[9px] font-bold text-rose-600 normal-case mt-0.5">
                                                                                                Ausente{s._coveredBy ? ` · cubierto por ${String(s._coveredBy).replace(/\s*\([^)]*\)\s*$/, '').trim()}` : ''}
                                                                                            </span>
                                                                                        ) : s._isRetStandby ? (
                                                                                            <span className="block text-[9px] font-bold text-indigo-600 normal-case mt-0.5">
                                                                                                RETÉN · stand-by (0 h facturables)
                                                                                            </span>
                                                                                        ) : s._coveringFor ? (
                                                                                            <span className="block text-[9px] font-bold text-emerald-700 normal-case mt-0.5">
                                                                                                (Cubrió a {s._coveringFor})
                                                                                            </span>
                                                                                        ) : null}
                                                                                    </td>
                                                                                    <td className="py-1.5 pr-3 text-slate-500">{s.code || '-'}</td>
                                                                                    <td className="py-1.5 pr-3 text-slate-500 text-[10px]">
                                                                                        {isLeaveRow ? '—' : (planStart && planEnd ? (
                                                                                            <>
                                                                                                <span className={plannedWindow?.hasCoverageAdjust ? 'text-indigo-700 font-bold' : undefined}>
                                                                                                    {`${fmt(planStart)}–${fmt(planEnd)}`}
                                                                                                </span>
                                                                                                {plannedWindow?.hasCoverageAdjust && start && end && (
                                                                                                    <span className="block text-[8px] text-slate-400 font-medium normal-case">
                                                                                                        Banda {fmt(start)}–{fmt(end)}
                                                                                                        {plannedWindow.isExtDisplay ? ' · extensión' : ''}
                                                                                                        {plannedWindow.isEarlyDisplay ? ' · adelanto' : ''}
                                                                                                    </span>
                                                                                                )}
                                                                                            </>
                                                                                        ) : '-')}
                                                                                    </td>
                                                                                    <td className="py-1.5 pr-3 text-[10px]">
                                                                                        {rStartRaw && rEndMarked
                                                                                            ? <span className={hasOvertime ? 'text-orange-600 font-bold' : 'text-slate-500'}>{fmt(rStartRaw)}–{fmt(rEndMarked)}</span>
                                                                                            : rStartRaw
                                                                                              ? <span className="text-emerald-700 font-bold" title="Presente / en curso (sin egreso aún)">{fmt(rStartRaw)}–…</span>
                                                                                              : <span className="text-slate-300">—</span>}
                                                                                    </td>
                                                                                    <td className="py-1.5 pr-3 text-right text-slate-400 text-[10px]">
                                                                                        {isLeaveRow && s._objectiveBillable === false ? '—' : (dur > 0 ? dur.toFixed(1) : '—')}
                                                                                    </td>
                                                                                    <td className={`py-1.5 pr-3 text-right font-bold text-[10px] ${isVacant ? 'text-amber-500' : hasOvertime ? 'text-orange-600' : enCurso ? 'text-emerald-700' : 'text-indigo-600'}`}>
                                                                                        {rDur != null ? rDur.toFixed(1) : '—'}
                                                                                        {enCurso && rDur != null && <span className="text-[9px] ml-1 text-emerald-500 font-bold">curso</span>}
                                                                                        {hasOvertime && <span className="text-[9px] ml-1 text-orange-400">+{(rDur!-dur).toFixed(1)}</span>}
                                                                                    </td>
                                                                                    <td className="py-1.5 text-right text-slate-500 text-[10px]">{dur > 0 ? night.toFixed(1) : '—'}</td>
                                                                                </tr>
                                                                            );
                                                                        })}
                                                                    </tbody>
                                                                </table>
                                                            </td>
                                                        </tr>
                                                    )}
                                                </React.Fragment>
                                            );
                                        })}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                        <tfoot className="bg-slate-900 text-white font-black text-xs uppercase print:bg-gray-200 print:text-black">
                            <tr>
                                <td className="p-4 text-right">TOTAL GENERAL</td>
                                <td className="p-4 text-center text-teal-400 print:text-black">{grandTotal.vendidas > 0 ? grandTotal.vendidas.toFixed(1) : '—'}</td>
                                <td className="p-4 text-center">{grandTotal.shifts}</td>
                                <td className="p-4 text-center text-emerald-400 print:text-black">{grandTotal.total.toFixed(1)}</td>
                                <td className="p-4 text-center">{grandTotal.diurnas.toFixed(1)}</td>
                                <td className="p-4 text-center text-violet-300 print:text-black">{grandTotal.nocturnas.toFixed(1)}</td>
                                <td className="p-4 text-center text-rose-400 print:text-black">{grandTotal.extra100.toFixed(1)}</td>
                                <td className="p-4 text-center text-emerald-400 print:text-black">{grandTotal.plusFeriado.toFixed(1)}</td>
                                <td className="p-4 text-center text-amber-400 print:text-black">{grandTotal.vacantHours.toFixed(1)}</td>
                                <td className="no-print"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>
        );
    };

    const renderEmployeeTable = () => {
        const rows = sortedEmployeeReport;
        const payRows = rows.map((row) => ({ row, pay: liquidacionPayColumns(row) }));
        const grandPay = payRows.reduce((acc, { pay }) => ({
            turnos: acc.turnos + pay.turnos,
            teoricas: acc.teoricas + pay.teoricas,
            normales: acc.normales + pay.normales,
            al50: acc.al50 + pay.al50,
            ft: acc.ft + pay.ft,
            plusFeriado: acc.plusFeriado + pay.plusFeriado,
            total: acc.total + pay.total,
            diurnas: acc.diurnas + pay.diurnas,
            nocturnas: acc.nocturnas + pay.nocturnas,
        }), { turnos: 0, teoricas: 0, normales: 0, al50: 0, ft: 0, plusFeriado: 0, total: 0, diurnas: 0, nocturnas: 0 });

        return (
            <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden print-container">
                <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-3 bg-gradient-to-r from-slate-50 to-indigo-50/40 dark:from-slate-800 dark:to-indigo-950/20 no-print">
                    <div>
                        <h3 className="font-black text-sm uppercase flex gap-2 text-slate-800 dark:text-white"><Users size={16}/> Liquidación de sueldos</h3>
                        <p className="text-[10px] text-slate-500 mt-1 max-w-xl">
                            Por legajo · toda la plantilla · sin desglose por cliente.
                            {' '}Período CCT: <span className="font-bold text-slate-700 dark:text-slate-200">{formatCctPeriodRangeDisplay(cctPeriodForSelectedRange)}</span>
                        </p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                            Cronograma: {publishFilter === 'published' ? 'solo publicados' : publishFilter === 'unpublished' ? 'solo borrador' : 'publicados + borrador'}
                            {usePlannedHours && <span className="ml-2 text-indigo-600 dark:text-indigo-400 font-bold">· Horas planificadas</span>}
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2 items-center w-full sm:w-auto">
                        <div className="relative flex-1 min-w-[200px] sm:min-w-[220px]">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" aria-hidden />
                            <input
                                type="search"
                                value={liqTableSearch}
                                onChange={(e) => setLiqTableSearch(e.target.value)}
                                placeholder="Buscar en la grilla (nombre o legajo)…"
                                className={`${RPT_SEARCH_INPUT} pl-9`}
                            />
                        </div>
                        <select
                            value={empSortBy}
                            onChange={e => setEmpSortBy(e.target.value as 'name' | 'legajo')}
                            className="px-2 py-1.5 border rounded-lg text-xs font-bold text-slate-600 bg-white"
                            title="Orden de la grilla"
                        >
                            <option value="name">Orden: Apellido</option>
                            <option value="legajo">Orden: Legajo</option>
                        </select>
                        <button onClick={() => downloadCSV(payRows.map(({ row, pay }) => ({
                            legajo: row.legajo || '',
                            empleado: row.name,
                            turnos: pay.turnos,
                            hs_teoricas: pay.teoricas.toFixed(1),
                            hs_normales: pay.normales.toFixed(1),
                            al_50: pay.al50.toFixed(1),
                            al_100_ft: pay.ft.toFixed(1),
                            plus_feriado: pay.plusFeriado.toFixed(1),
                            total_trabajado: pay.total.toFixed(1),
                            diurnas_del_total: pay.diurnas.toFixed(1),
                            nocturnas_del_total: pay.nocturnas.toFixed(1),
                        })), 'reporte_empleados')} aria-label="Descargar CSV de empleados" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500"><Download size={16} aria-hidden="true"/></button>
                        <button
                            type="button"
                            onClick={() => {
                                try {
                                    const sum = (key: string) =>
                                        rows.reduce((a, c) => a + (Number((c as any)[key]) || 0), 0);
                                    const planCob = sum('horasCobertura');
                                    const planFuera = sum('horasDespliegue');
                                    const realCob = sum('horasRealesCobertura');
                                    const realFuera = sum('horasRealesDespliegue');
                                    const planTotalFallback = sum('horasTeoricas') || sum('total');
                                    const realTotalFallback = sum('horasReales');
                                    exportLiquidacionReportPdf({
                                        rows: rows,
                                        empresaName: String((empresa as any)?.nombre || (empresa as any)?.name || 'COSP'),
                                        periodLabel: formatCctPeriodRangeDisplay(cctPeriodForSelectedRange),
                                        publishFilterLabel:
                                            publishFilter === 'published' ? 'solo publicados'
                                            : publishFilter === 'unpublished' ? 'solo borrador'
                                            : 'publicados + borrador',
                                        usePlannedHours,
                                        kpis: {
                                            legajos: rows.length,
                                            planCobertura: planCob > 0 || planFuera > 0 ? planCob : planTotalFallback,
                                            fueraCob: planFuera,
                                            realesCob: realCob > 0 || realFuera > 0 ? realCob : realTotalFallback,
                                            realesFuera: realFuera,
                                            al50: grandPay.al50,
                                            al100: grandPay.ft,
                                            plusFeriado: grandPay.plusFeriado,
                                            turnos: sum('shifts') || sum('shiftsTotal'),
                                        },
                                    });
                                    toast.success('PDF de liquidacion descargado');
                                } catch (e) {
                                    toast.error(e instanceof Error ? e.message : 'No se pudo generar el PDF');
                                }
                            }}
                            title="PDF formal: resumen + detalle con subtotales"
                            aria-label="Descargar PDF de liquidacion"
                            className="px-2.5 py-2 bg-slate-900 text-white rounded hover:bg-slate-800 flex items-center gap-1 text-[10px] font-black uppercase"
                        >
                            <FileText size={14} aria-hidden="true"/> PDF
                        </button>
                        <button type="button" onClick={downloadPayrollJson} title="Exportar JSON (integración payrollApi)" aria-label="Exportar JSON liquidación" className="px-2.5 py-2 bg-white border rounded hover:bg-indigo-50 text-indigo-600 flex items-center gap-1 text-[10px] font-black uppercase"><FileText size={14} aria-hidden="true"/> JSON</button>
                        <button onClick={() => window.print()} aria-label="Imprimir liquidación de horas" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500"><Printer size={16} aria-hidden="true"/></button>
                    </div>
                </div>
                <div className="px-4 pt-3 pb-1 flex flex-wrap gap-x-4 gap-y-1 no-print" aria-label="Referencias de columnas">
                    {[
                        { color: 'bg-indigo-500', label: 'Hs. normales (hasta 200, sin FT)' },
                        { color: 'bg-orange-400', label: 'Al 50% (excedente de la bolsa)' },
                        { color: 'bg-rose-500',   label: 'Al 100% (FT, se paga aparte)' },
                        { color: 'bg-emerald-500',label: 'Plus feriado' },
                        { color: 'bg-slate-400',  label: 'Diurnas y nocturnas: desglose del total, no se suman' },
                        { color: 'bg-amber-500',  label: 'Eventos: ya están en el total, no se suman de nuevo' },
                    ].map(({ color, label }) => (
                        <span key={label} className="flex items-center gap-1 text-[10px] text-slate-500 font-medium">
                            <span className={`w-2.5 h-2.5 rounded-sm ${color} flex-shrink-0`} aria-hidden="true"/>
                            {label}
                        </span>
                    ))}
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px]">
                            <tr>
                                <th className="p-4">Legajo</th>
                                <th className="p-4">Empleado</th>
                                <th className="p-4 text-center">Turnos</th>
                                <th className="p-4 text-center text-slate-400">Hs. Teóricas</th>
                                <th className="p-4 text-center text-indigo-600">Hs. normales</th>
                                <th className="p-4 text-center text-orange-500">Al 50%</th>
                                <th className="p-4 text-center text-rose-600">Al 100% (FT)</th>
                                <th className="p-4 text-center text-emerald-600">Plus feriado</th>
                                <th className="p-4 text-center text-slate-800">Total trabajado</th>
                                <th className="p-4 text-center text-amber-500" title="Desglose del total, no se suma">Diurnas</th>
                                <th className="p-4 text-center text-violet-600" title="Desglose del total, no se suma">Nocturnas</th>
                                <th className="p-4 text-center text-amber-700" title="Horas EV fichadas. Ya entran en normales, al 50%, feriado y nocturnas.">Eventos</th>
                                <th className="p-4 text-center no-print">Ver</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {payRows.map(({ row, pay }) => {
                                return (
                                <tr key={row.id} className="hover:bg-indigo-50/30 cursor-pointer group" onClick={() => { setDetailItem(row); setDetailFilterTimeFrom(''); setDetailFilterTimeTo(''); setDetailFilterEmployee(''); setDetailFilterObjective(''); setDetailFilterStatus(''); setDetailDaySearch(''); setDetailAdvancedOpen(false); }}>
                                    <td className="p-4 font-mono text-xs text-slate-500">{row.legajo || '—'}</td>
                                    <td className="p-4 font-bold text-slate-700">
                                        {row.name}
                                        {(row.ftCount > 0 || row.ffCount > 0) && (
                                            <div className="flex gap-1 mt-1 flex-wrap">
                                                {row.ftCount > 0 && <span className="text-[9px] bg-violet-100 text-violet-700 px-1 rounded border border-violet-200">FT: {row.ftCount}</span>}
                                                {row.ffCount > 0 && <span className="text-[9px] bg-cyan-100 text-cyan-700 px-1 rounded border border-cyan-200">FF: {row.ffCount}</span>}
                                                {(row.novedadesRRHH?.vacacionesDias || 0) > 0 && (
                                                    <span className="text-[9px] bg-rose-100 text-rose-700 px-1 rounded border border-rose-200">Vac: {row.novedadesRRHH.vacacionesDias}d</span>
                                                )}
                                            </div>
                                        )}
                                        {!(row.ftCount > 0 || row.ffCount > 0) && (row.novedadesRRHH?.vacacionesDias || 0) > 0 && (
                                            <div className="flex gap-1 mt-1 flex-wrap">
                                                <span className="text-[9px] bg-rose-100 text-rose-700 px-1 rounded border border-rose-200">Vac: {row.novedadesRRHH.vacacionesDias}d</span>
                                            </div>
                                        )}
                                    </td>
                                    <td className="p-4 text-center">{pay.turnos}</td>
                                    <td className="p-4 text-center text-slate-400">{pay.teoricas.toFixed(1)}</td>
                                    <td className="p-4 text-center font-bold text-indigo-600">{pay.normales.toFixed(1)}</td>
                                    <td className="p-4 text-center font-bold text-orange-500 bg-orange-50/30">{pay.al50 > 0 ? pay.al50.toFixed(1) : <span className="text-slate-300">—</span>}</td>
                                    <td className="p-4 text-center font-bold text-rose-600 bg-rose-50/30">{pay.ft > 0 ? pay.ft.toFixed(1) : <span className="text-slate-300">—</span>}</td>
                                    <td className="p-4 text-center font-bold text-emerald-600">{pay.plusFeriado > 0 ? pay.plusFeriado.toFixed(1) : <span className="text-slate-300">—</span>}</td>
                                    <td className="p-4 text-center font-black text-slate-800 text-lg">{pay.total.toFixed(1)}</td>
                                    <td className="p-4 text-center text-amber-600/80 text-xs" title="Desglose del total">{pay.diurnas.toFixed(1)}</td>
                                    <td className="p-4 text-center text-violet-600/80 text-xs" title="Desglose del total">{pay.nocturnas.toFixed(1)}</td>
                                    <td className="p-4 text-center text-amber-700/90 text-xs" title="Desglose Eventos, ya incluido en el total">{Number(row.desglose?.eventos) > 0 ? Number(row.desglose.eventos).toFixed(1) : <span className="text-slate-300">—</span>}</td>
                                    <td className="p-4 text-center text-slate-300 group-hover:text-indigo-600 no-print"><ChevronRight size={16}/></td>
                                </tr>
                                );
                            })}
                        </tbody>
                        <tfoot className="bg-slate-900 text-white font-black text-xs uppercase print:bg-gray-200 print:text-black">
                            <tr>
                                <td colSpan={2} className="p-4 text-right">TOTAL GENERAL</td>
                                <td className="p-4 text-center">{grandPay.turnos}</td>
                                <td className="p-4 text-center text-slate-400 print:text-black">{grandPay.teoricas.toFixed(1)}</td>
                                <td className="p-4 text-center">{grandPay.normales.toFixed(1)}</td>
                                <td className="p-4 text-center text-orange-400 print:text-black">{grandPay.al50.toFixed(1)}</td>
                                <td className="p-4 text-center text-rose-400 print:text-black">{grandPay.ft.toFixed(1)}</td>
                                <td className="p-4 text-center text-emerald-400 print:text-black">{grandPay.plusFeriado.toFixed(1)}</td>
                                <td className="p-4 text-center">{grandPay.total.toFixed(1)}</td>
                                <td className="p-4 text-center text-amber-400 print:text-black">{grandPay.diurnas.toFixed(1)}</td>
                                <td className="p-4 text-center text-violet-300 print:text-black">{grandPay.nocturnas.toFixed(1)}</td>
                                <td className="p-4 text-center text-amber-300 print:text-black">{payRows.reduce((a, x) => a + (Number(x.row.desglose?.eventos) || 0), 0).toFixed(1)}</td>
                                <td className="no-print"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>
        );
    };

    const renderShiftsDetailTable = () => {
        if (!employeeReport.length) {
            return (
                <div className="p-10 text-center bg-white rounded-xl border border-dashed border-slate-300 text-slate-400 animate-in fade-in">
                    <User size={48} className="mx-auto mb-2 opacity-20"/>
                    <p className="font-bold uppercase text-sm">Generá el reporte para ver los turnos</p>
                </div>
            );
        }

        // Aplicar filtros (objetivo → empleado → hora/estado)
        const objSearch = shiftsObjectiveSearch.trim().toLowerCase();
        const empSearch = shiftsEmployeeSearch.trim().toLowerCase();
        const filtered = shiftsDetailMeta.allShifts
            .sort((a, b) => (a.startTime?.seconds||0) - (b.startTime?.seconds||0))
            .filter(s => {
                const on = shiftObjectiveName(s);
                if (shiftsFilterObjective) {
                    if (on !== shiftsFilterObjective) return false;
                } else if (objSearch && !on.toLowerCase().includes(objSearch)) {
                    return false;
                }
                if (selectedDetailEmployee) {
                    if (s._empId !== selectedDetailEmployee) return false;
                } else if (empSearch) {
                    const hay = `${s._empName} ${s._empLegajo}`.toLowerCase();
                    if (!hay.includes(empSearch)) return false;
                }
                if (shiftsFilterTimeFrom || shiftsFilterTimeTo) {
                    const d = new Date((s.startTime?.seconds || 0) * 1000);
                    const hhmm = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
                    if (shiftsFilterTimeFrom && hhmm < shiftsFilterTimeFrom) return false;
                    if (shiftsFilterTimeTo && hhmm > shiftsFilterTimeTo) return false;
                }
                if (shiftsFilterStatus) {
                    const code = (s.code || '').trim().toUpperCase();
                    const PAID_LEAVE_F = new Set(['V','L','PG','E','A']);
                    const st = code === 'V' ? 'VACACIONES'
                        : code === 'L' ? 'LICENCIA'
                        : code === 'PG' ? 'PERM. GREMIAL'
                        : code === 'E' ? 'ENFERMEDAD'
                        : code === 'A' ? 'ART'
                        : code === 'AA' ? 'AUS. INJUST.'
                        : (code === 'F' || code === 'FF' || code === 'FP') ? 'FRANCO'
                        : (s.status === 'COMPLETED' || s.isCompleted) ? 'COMPLETADO'
                        : (s.status === 'PRESENT' || s.isPresent) ? 'PRESENTE'
                        : (!PAID_LEAVE_F.has(code) && (s.isAbsent || s.status === 'ABSENT')) ? 'AUSENTE'
                        : 'PENDIENTE';
                    if (st !== shiftsFilterStatus) return false;
                }
                return true;
            });

        const showEmpCol = !selectedDetailEmployee && !empSearch;
        const titleParts: string[] = [];
        if (shiftsFilterObjective) titleParts.push(shiftsFilterObjective);
        else if (objSearch) titleParts.push(`objetivo: "${shiftsObjectiveSearch.trim()}"`);
        if (selectedDetailEmployee) {
            titleParts.push(employeeReport.find(e => e.id === selectedDetailEmployee)?.name || 'Empleado');
        } else if (empSearch) {
            titleParts.push(`empleado: "${shiftsEmployeeSearch.trim()}"`);
        }
        const title = titleParts.length > 0 ? titleParts.join(' · ') : 'Todos los objetivos y empleados';

        return (
            <div className="bg-white rounded-xl shadow-sm border overflow-hidden print-container animate-in fade-in slide-in-from-bottom-4">
                <div className="p-4 border-b flex justify-between items-center bg-slate-50 no-print">
                    <h3 className="font-black text-sm uppercase flex gap-2 items-center">
                        <Calendar size={16} className="text-indigo-600"/>
                        Cronograma: <span className="text-slate-700">{title}</span>
                        <span className="text-[10px] font-normal text-slate-400">({filtered.length} turnos)</span>
                    </h3>
                    <button onClick={() => window.print()} aria-label="Imprimir cronograma" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500"><Printer size={16} aria-hidden="true"/></button>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px]">
                            <tr>
                                <th className="p-4">Fecha</th>
                                <th className="p-4">Día</th>
                                {showEmpCol && <th className="p-4">Empleado</th>}
                                <th className="p-4 text-center">Código</th>
                                <th className="p-4 text-center">Horario</th>
                                <th className="p-4">Objetivo</th>
                                <th className="p-4 text-center text-violet-600">Origen</th>
                                <th className="p-4 text-emerald-600">Cobertura</th>
                                <th className="p-4 text-center">Hs Calc.</th>
                                <th className="p-4 text-center">Estado</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {filtered.length === 0 ? (
                                <tr>
                                    <td colSpan={showEmpCol ? 10 : 9} className="p-10 text-center text-slate-400 text-sm">
                                        No hay turnos con los filtros actuales. Probá ampliar objetivo/empleado o limpiar filtros.
                                    </td>
                                </tr>
                            ) : filtered.map((s: any) => {
                                const dateObj = new Date((s.startTime?.seconds||0) * 1000);
                                const dayName = dateObj.toLocaleDateString('es-AR', { weekday: 'long' });
                                const rawCode = (s.code || '').trim().toUpperCase();
                                // Francos e injustificada = 0 hs. Licencias/vacaciones/enfermedad/ART = sí computan.
                                const PAID_LEAVE    = new Set(['V','L','PG','E','A']);
                                const isUnjustAbsent = !PAID_LEAVE.has(rawCode) && (s.isAbsent || s.status === 'ABSENT');
                                const duration = resolveShiftDurationHours(s, SHIFT_HOURS_LOOKUP, { unjustifiedAbsent: isUnjustAbsent });
                                const isLicencia = ['L','PG'].includes(rawCode);
                                const codeStyle = rawCode === 'PG' ? 'bg-blue-100 text-blue-700 border-blue-300'
                                    : rawCode === 'RET' ? 'bg-amber-100 text-amber-800 border-amber-300'
                                    : ['L','V','A','E','AA'].includes(rawCode) ? 'bg-rose-50 text-rose-600 border-rose-200'
                                    : rawCode === 'F' ? 'bg-slate-100 text-slate-400 border-slate-200'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-100';
                                return (
                                    <tr key={s.id} className={`hover:bg-slate-50 ${isLicencia ? 'bg-blue-50/40 border-l-4 border-l-blue-300' : ''}`}>
                                        <td className="p-4 font-bold text-slate-700">{formatDate(s.startTime)}</td>
                                        <td className="p-4 capitalize text-slate-500 text-xs">{dayName}</td>
                                        {showEmpCol && (
                                            <td className="p-4 text-xs font-bold text-indigo-700">
                                                {s._empName}
                                                {(s._isAbsentRow || s.isAbsent || String(s.status || '').toUpperCase() === 'ABSENT' || (rawCode === 'AA' && !s.isFrancoTrabajado)) ? (
                                                    <span className="block text-[9px] font-bold text-rose-600 normal-case mt-0.5">
                                                        Ausente{s._coveredBy ? ` · cubierto por ${String(s._coveredBy).replace(/\s*\([^)]*\)\s*$/, '').trim()}` : ''}
                                                    </span>
                                                ) : s._coveringFor ? (
                                                    <span className="block text-[9px] font-bold text-emerald-700 normal-case mt-0.5">
                                                        (Cubrió a {s._coveringFor})
                                                    </span>
                                                ) : null}
                                            </td>
                                        )}
                                        <td className="p-4 text-center">
                                            <span className={`px-2 py-1 rounded text-[10px] font-black uppercase border ${codeStyle}`}>{s.code}</span>
                                        </td>
                                        <td className="p-4 text-center font-mono text-xs text-slate-500">
                                            {isLeaveReportShift(s) ? '—' : `${formatTime(s.startTime)} - ${formatTime(s.endTime)}`}
                                        </td>
                                        <td className="p-4 text-xs font-bold text-slate-600 truncate max-w-[160px]">{s.objectiveName || objMap[s.objectiveId] || '-'}</td>
                                        <td className="p-4 text-center">
                                            {(() => {
                                                const orig = (s.origin || '').toUpperCase();
                                                if (s.isRetention) return <span className="text-[9px] px-1.5 py-0.5 rounded font-black bg-orange-100 text-orange-700 border border-orange-200">RETENCIÓN</span>;
                                                if (orig === 'RETEN' || s.isReten) return <span className="text-[9px] px-1.5 py-0.5 rounded font-black bg-indigo-100 text-indigo-700 border border-indigo-200">RETÉN</span>;
                                                if (s.isEarlyStart || orig === 'EARLY_START') return <span className="text-[9px] px-1.5 py-0.5 rounded font-black bg-emerald-100 text-emerald-700 border border-emerald-200">ADELANTO</span>;
                                                if (orig === 'OPERATIONS_COVERAGE') return <span className="text-[9px] px-1.5 py-0.5 rounded font-black bg-violet-100 text-violet-700 border border-violet-200">COBERTURA</span>;
                                                return <span className="text-slate-300 text-[9px]">—</span>;
                                            })()}
                                        </td>
                                        <td className="p-4 text-xs max-w-[160px]">
                                            {(() => {
                                                const codeHere = String(s.code || '').trim().toUpperCase();
                                                const isAbsentHere = s._isAbsentRow || s.isAbsent || String(s.status || '').toUpperCase() === 'ABSENT'
                                                    || (codeHere === 'AA' && !s.isFrancoTrabajado)
                                                    || (['A','E','L','V','PG'].includes(codeHere) && !s.isFrancoTrabajado);
                                                const isVacancyCover = s._coveringFor && s._coveringFor.startsWith('Vacante');
                                                const lines = [];
                                                if (!isAbsentHere && s._coveringFor) {
                                                    lines.push(
                                                        <p key="cf" className={`font-bold ${isVacancyCover ? 'text-violet-700' : 'text-emerald-700'}`}>
                                                            <span className="text-slate-400 font-normal">{isVacancyCover ? '→' : '→ Cubrió a:'}</span> {s._coveringFor}
                                                        </p>
                                                    );
                                                }
                                                if (s._coveredBy && (isAbsentHere || !s._coveringFor)) {
                                                    lines.push(
                                                        <p key="cb" className="text-slate-500">
                                                            <span className="text-slate-400">← Cubierto por:</span> {s._coveredBy}
                                                        </p>
                                                    );
                                                }
                                                if (s.retentionReason) {
                                                    const reason = String(s.retentionReason)
                                                        .replace('AUSENCIA_AA: ','')
                                                        .replace('SIN_RELEVO_24H: ','')
                                                        .replace('RELEVO_AUSENTE: ','')
                                                        .replace('RELEVO_NO_PRESENTADO: ','')
                                                        .replace('FIN_TURNO_SIN_RELEVO','Sin relevo');
                                                    lines.push(<p key="rr" className="text-orange-600"><span className="text-slate-400 font-normal">Motivo:</span> {reason}</p>);
                                                }
                                                return lines.length ? <>{lines}</> : <span className="text-slate-300">—</span>;
                                            })()}
                                        </td>
                                        <td className="p-4 text-center font-bold text-indigo-600">{duration > 0 ? duration.toFixed(1) : '-'}</td>
                                        <td className="p-4 text-center">
                                            {rawCode === 'V'  ? <span className="text-[9px] bg-emerald-50 text-emerald-700 px-2 py-1 rounded font-bold border border-emerald-200">VACACIONES</span>
                                            : rawCode === 'L'  ? <span className="text-[9px] bg-blue-50 text-blue-700 px-2 py-1 rounded font-bold border border-blue-200">LICENCIA</span>
                                            : rawCode === 'PG' ? <span className="text-[9px] bg-blue-50 text-blue-700 px-2 py-1 rounded font-bold border border-blue-200">PERM. GREMIAL</span>
                                            : rawCode === 'E'  ? <span className="text-[9px] bg-amber-50 text-amber-700 px-2 py-1 rounded font-bold border border-amber-200">ENFERMEDAD</span>
                                            : rawCode === 'A'  ? <span className="text-[9px] bg-amber-50 text-amber-700 px-2 py-1 rounded font-bold border border-amber-200">ART</span>
                                            : rawCode === 'AA' ? <span className="text-[9px] bg-rose-100 text-rose-700 px-2 py-1 rounded font-bold">AUS. INJUST.</span>
                                            : (rawCode === 'F' || rawCode === 'FF' || rawCode === 'FP') ? <span className="text-[9px] bg-slate-100 text-slate-500 px-2 py-1 rounded font-bold">FRANCO</span>
                                            : (s.status === 'COMPLETED' || s.isCompleted) ? <span className="text-[9px] bg-emerald-100 text-emerald-700 px-2 py-1 rounded font-bold">COMPLETADO</span>
                                            : (s.status === 'PRESENT' || s.isPresent) ? <span className="text-[9px] bg-blue-100 text-blue-700 px-2 py-1 rounded font-bold">PRESENTE</span>
                                            : (s.isAbsent || s.status === 'ABSENT') ? <span className="text-[9px] bg-rose-100 text-rose-700 px-2 py-1 rounded font-bold">AUSENTE</span>
                                            : <span className="text-[9px] bg-slate-100 text-slate-500 px-2 py-1 rounded font-bold">PENDIENTE</span>}
                                            {s.descansoReducido ? <span className="ml-1 text-[9px] bg-amber-100 text-amber-800 px-2 py-1 rounded font-bold border border-amber-200">DESCANSO {s.descansoHoras ?? '8–12'}h</span> : null}
                                            {s.topeExcedido ? <span className="ml-1 text-[9px] bg-rose-100 text-rose-800 px-2 py-1 rounded font-bold border border-rose-200">TOPE {s.horasMes ?? '+200'}h</span> : null}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        );
    };

    const renderDetailModal = () => {
        if (!detailItem) return null;

        const NON_WORK_CODES_DETAIL = new Set(['F','FF','V','L','PG','A','E','AA','FP']);

        // — Opciones para dropdowns —
        const baseShifts = collapseShiftsByEmployeeDayForLiquidation(
            dedupeShiftsByAbsencePriority(
                propagateFrancoTrabajadoFlags(detailItem.rawShifts || [], { usePlannedHours }),
                { usePlannedHours },
            ),
            SHIFT_HOURS_LOOKUP,
        );
        const francoDocSkipIds = buildFrancoDocLiquidationSkipIds(baseShifts, { usePlannedHours });
        const allObjectivesDetail = [...new Set(baseShifts.map((s:any) => s.objectiveName || objMap[s.objectiveId] || '').filter(Boolean))].sort();
        const objectivesForSelect = detailObjectiveSearch.trim()
            ? allObjectivesDetail.filter(o => o.toLowerCase().includes(detailObjectiveSearch.trim().toLowerCase()))
            : allObjectivesDetail;

        const shiftDetailStatusKey = (s: any): string => {
            const rawCode = String(s.code || '').trim().toUpperCase();
            if (rawCode === 'V') return 'VACACIONES';
            if (rawCode === 'L') return 'LICENCIA';
            if (rawCode === 'PG') return 'PERM_GREMIAL';
            if (rawCode === 'E') return 'ENFERMEDAD';
            if (rawCode === 'A') return 'ART';
            if (rawCode === 'AA') return 'AUS_INJUST';
            if (rawCode === 'F' || rawCode === 'FF' || rawCode === 'FP') return 'FRANCO';
            const st = String(s.status || '').toUpperCase();
            if (st === 'COMPLETED' || s.isCompleted) return 'COMPLETADO';
            if (st === 'PRESENT' || s.isPresent) return 'PRESENTE';
            if (s.isAbsent || st === 'ABSENT') return 'AUSENTE';
            return 'PENDIENTE';
        };

        const detailStatusOptions: { value: string; label: string }[] = [
            { value: 'PENDIENTE', label: 'Pendiente' },
            { value: 'COMPLETADO', label: 'Completado' },
            { value: 'PRESENTE', label: 'Presente' },
            { value: 'AUSENTE', label: 'Ausente' },
            { value: 'FRANCO', label: 'Franco' },
            { value: 'VACACIONES', label: 'Vacaciones' },
            { value: 'LICENCIA', label: 'Licencia' },
            { value: 'ENFERMEDAD', label: 'Enfermedad' },
            { value: 'ART', label: 'ART' },
            { value: 'PERM_GREMIAL', label: 'Permiso gremial' },
            { value: 'AUS_INJUST', label: 'Aus. injustificada' },
        ];

        const daySearchQ = detailDaySearch.trim().toLowerCase();

        // — Aplicar filtros a los turnos crudos —
        const filteredRawShifts = baseShifts.filter((s:any) => {
            const startSec = s.startTime?.seconds ?? s.startTime?._seconds ?? 0;
            const start = new Date(startSec * 1000);

            const hhmm = `${String(start.getHours()).padStart(2,'0')}:${String(start.getMinutes()).padStart(2,'0')}`;
            if (detailFilterTimeFrom && hhmm < detailFilterTimeFrom) return false;
            if (detailFilterTimeTo && hhmm > detailFilterTimeTo) return false;
            if (detailFilterStatus && shiftDetailStatusKey(s) !== detailFilterStatus) return false;
            if (detailFilterObjective) {
                const objName = s.objectiveName || objMap[s.objectiveId] || '';
                if (objName !== detailFilterObjective) return false;
            } else if (detailObjectiveSearch.trim()) {
                const objName = (s.objectiveName || objMap[s.objectiveId] || '').toLowerCase();
                if (!objName.includes(detailObjectiveSearch.trim().toLowerCase())) return false;
            }
            if (detailFilterEmployee && s.employeeName !== detailFilterEmployee) return false;
            if (daySearchQ) {
                const dateLbl = start.toLocaleDateString('es-AR').toLowerCase();
                const code = String(s.code || '').toLowerCase();
                const obj = String(s.objectiveName || objMap[s.objectiveId] || '').toLowerCase();
                if (!dateLbl.includes(daySearchQ) && !code.includes(daySearchQ) && !obj.includes(daySearchQ)) return false;
            }
            return true;
        });

        const rowsWithData = filteredRawShifts
            .sort((a:any,b:any) => (a.startTime?.seconds||0) - (b.startTime?.seconds||0))
            .map((s:any) => {
                const rawCode = (s.code||'').trim().toUpperCase();
                const isNonWork = NON_WORK_CODES_DETAIL.has(rawCode);

                const startSec = s.startTime?.seconds ?? (s.startTime?._seconds);
                const endSec   = s.endTime?.seconds   ?? (s.endTime?._seconds);
                const start = new Date((startSec || 0) * 1000);
                const end   = new Date((endSec   || 0) * 1000);

                const shiftStatus = (s.status || '').toUpperCase();
                const isCompleted = s.isCompleted || shiftStatus === 'COMPLETED';
                const isPresent   = s.isPresent   || shiftStatus === 'PRESENT';
                const isAbsent    = s.isAbsent    || shiftStatus === 'ABSENT';

                const PAID_LEAVE_DETAIL = new Set(['V','L','PG','E','A']);
                const isUnjustAbsentDetail = !PAID_LEAVE_DETAIL.has(rawCode) && isAbsent;
                const objectiveBillable = s._objectiveBillable !== false && shouldBillShiftToObjective(s);
                const isFT = isFrancoTrabajadoShift(s);
                const duration = (objectiveBillable || isFT)
                    ? resolveShiftDurationHours(s, SHIFT_HOURS_LOOKUP, { unjustifiedAbsent: isUnjustAbsentDetail })
                    : 0;
                const zeroHours = duration === 0 && !isFT;

                const isFF = s.isFrancoCompensatorio || rawCode === 'FF';

                // FICHADA (auditoría): hora real de marca. LIQ: misma regla que el agregado —
                // inicio planificado salvo adelanto formal; fin planificado salvo retención.
                const rStartRaw = usePlannedHours ? null : (s.realStartTime?.seconds ? new Date(s.realStartTime.seconds*1000) : s.checkInTime?.seconds ? new Date(s.checkInTime.seconds*1000) : s.checkInAt?.seconds ? new Date(s.checkInAt.seconds*1000) : null);
                const rEndRaw = usePlannedHours ? null : (s.realEndTime?.seconds  ? new Date(s.realEndTime.seconds*1000)   : s.checkOutTime?.seconds ? new Date(s.checkOutTime.seconds*1000) : null);
                const isEarlyStartShift = s.isEarlyStart === true;
                const isRetentionShift = s.isRetention === true || (s.retentionMinutes ?? 0) > 0;
                const rStart = rStartRaw;
                // Relevo anticipado: si salió antes del fin planificado → crédito hasta fin planificado
                const rEnd   = rEndRaw && endSec && rEndRaw < end ? end : rEndRaw;
                const payStart = rStartRaw
                    ? (isEarlyStartShift ? rStartRaw : start)
                    : null;
                const payEnd = rEndRaw
                    ? (endSec
                        ? (rEndRaw < end ? end : isRetentionShift ? rEndRaw : end)
                        : rEndRaw)
                    : null;
                let rDur: number | null = null;
                if (payStart && payEnd) {
                    const rd = (payEnd.getTime() - payStart.getTime() - solapeHuecosMs(huecosPlanificadosCortado(s), payStart.getTime(), payEnd.getTime())) / 3600000;
                    rDur = rd >= 0 && rd <= 36 ? rd : null;
                }
                const fichadaTramos = usePlannedHours ? null : fichadaPorTramo(s);
                const plannedWindow = resolveLiquidationPlannedWindow(s, start, end, SHIFT_HOURS_LOOKUP);
                const planStart = plannedWindow.start;
                const planEnd = plannedWindow.end;
                // Diurnas/nocturnas sobre la ventana que liquida (no sobre la marca temprana cruda).
                const activeStart = payStart ?? rStart ?? (usePlannedHours ? planStart : start);
                const activeEnd = payEnd ?? rEnd ?? (usePlannedHours ? planEnd : end);
                const effectiveDur = rDur ?? ((isFT || usePlannedHours) && duration > 0 ? duration : 0);
                // Sin fichada y sin modo planificado: no inventar diurnas con la teórica (ausente/pendiente).
                const billableForRow = isUnjustAbsentDetail
                    ? 0
                    : usePlannedHours
                        ? liquidationBillableHoursForShift(s, SHIFT_HOURS_LOOKUP)
                        : (effectiveDur > 0 ? effectiveDur : 0);
                const night = zeroHours || isUnjustAbsentDetail || (!rStart && !rEnd && !usePlannedHours)
                    ? 0
                    : getNightDuration(activeStart, activeEnd);
                const day = Math.max(0, billableForRow - night);

                const dateKey = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}-${String(start.getDate()).padStart(2,'0')}`;
                const hFeriado = holidaysData[dateKey] ? (rDur ?? ((isFT || usePlannedHours) && duration > 0 ? duration : 0)) : 0;
                const horasTrabajadas = (usePlannedHours && !isUnjustAbsentDetail && !francoDocSkipIds.has(s.id) && !isNonWork)
                    ? liquidationBillableHoursForShift(s, SHIFT_HOURS_LOOKUP)
                    : resolveLiquidationWorkedHours(s, {
                        rDur,
                        duration,
                        isAbsent: isUnjustAbsentDetail,
                        isFT,
                        skipFrancoDoc: francoDocSkipIds.has(s.id),
                    });

                return {
                    id: s.id,
                    date: start,
                    endDate: end,
                    planDisplayStart: planStart,
                    planDisplayEnd: planEnd,
                    bandStart: plannedWindow.bandStart,
                    bandEnd: plannedWindow.bandEnd,
                    tramosPlan: plannedWindow.tramos,
                    fichadaTramos,
                    hasCoverageAdjust: plannedWindow.hasCoverageAdjust,
                    isEarlyStartRow: plannedWindow.isEarlyDisplay,
                    isExtendedRow: plannedWindow.isExtDisplay,
                    code: isFT && rawCode !== 'FT' ? 'FT' : rawCode,
                    swapWith: s.swapWith,
                    isOp: !isNonWork,
                    total: duration,
                    day,
                    night,
                    h100: isFT ? (rDur ?? (duration > 0 ? duration : 0)) : 0,
                    hFeriado,
                    horasTrabajadas,
                    isFT,
                    isFF,
                    rStart,
                    rEnd,
                    rDur,
                    hasOvertime: isRetentionShift && rDur != null && rDur > duration + 0.1,
                    isCompleted,
                    isPresent,
                    isAbsent,
                    _absenceStatus: s._absenceStatus,
                    _absenceReason: s._absenceReason,
                    _absenceType: s._absenceType,
                    _coveredBy: s._coveredBy,
                    _coveringFor: s._coveringFor,
                    isLeaveDay: isLeaveReportShift(s) || s._objectiveBillable === false,
                    objectiveBillable,
                };
            });

        const totalSumBase = rowsWithData.reduce((acc:any, curr:any) => ({
            total: acc.total + curr.total,
            horasTrabajadas: acc.horasTrabajadas + curr.horasTrabajadas,
            day: acc.day + curr.day,
            night: acc.night + curr.night,
            h100: acc.h100 + curr.h100,
            hFeriado: acc.hFeriado + curr.hFeriado
        }), { total: 0, horasTrabajadas: 0, day: 0, night: 0, h100: 0, hFeriado: 0 });
        const adjHs = Number(detailItem.ajusteHoras) || 0;
        const ajustesDetalle = Array.isArray(detailItem.ajustesDetalle) ? detailItem.ajustesDetalle : [];
        const totalSum = {
            ...totalSumBase,
            total: totalSumBase.total + adjHs,
            horasTrabajadas: Math.max(0, totalSumBase.horasTrabajadas + adjHs),
            day: totalSumBase.day + Math.max(0, adjHs),
        };

        const { horasSimples, excedente50: excedente } = liquidacion200FromWorkedHours(totalSum.horasTrabajadas);
        const ausenciasCount      = rowsWithData.filter((r: any) => r.isAbsent).length;
        const vacacionesDias      = rowsWithData.filter((r: any) => r.code === 'V').length;
        const enfermedadDias      = rowsWithData.filter((r: any) => r.code === 'E').length;
        const artDias             = rowsWithData.filter((r: any) => r.code === 'A').length;
        const permisoGremialDias  = rowsWithData.filter((r: any) => r.code === 'PG').length;

        return (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/80 backdrop-blur-sm no-print" onClick={() => { setDetailItem(null); setLeavePopoverId(null); }}>
                <div className="bg-white dark:bg-slate-900 w-full max-w-6xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh] border border-slate-200 dark:border-slate-700 animate-in zoom-in-95" onClick={e => e.stopPropagation()}>
                    <div className="px-5 py-4 sm:px-6 sm:py-5 bg-gradient-to-br from-indigo-600 to-slate-900 text-white shrink-0">
                        <div className="flex justify-between items-start gap-4">
                            <div className="min-w-0">
                                <p className="text-[10px] font-black uppercase tracking-widest text-indigo-200 mb-1">Detalle de liquidación</p>
                                <h2 className="text-xl sm:text-2xl font-black uppercase leading-tight truncate">{detailItem.name}</h2>
                                <p className="text-xs text-indigo-100 mt-2 flex flex-wrap gap-x-2 gap-y-1">
                                    <span>Legajo <span className="font-mono font-bold text-white">{detailItem.legajo || '—'}</span></span>
                                    <span className="text-indigo-300 hidden sm:inline">·</span>
                                    <span>{formatCctPeriodRangeDisplay(cctPeriodForSelectedRange)}</span>
                                    <span className="text-indigo-300 hidden sm:inline">·</span>
                                    <span>{baseShifts.length} días en período</span>
                                </p>
                            </div>
                            <button type="button" onClick={() => { setDetailItem(null); setLeavePopoverId(null); }} className="p-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 shrink-0" aria-label="Cerrar detalle"><X size={20}/></button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                            {[
                                { label: 'Hs. liquidación', value: totalSum.horasTrabajadas.toFixed(1), accent: 'text-emerald-300' },
                                { label: 'Diurnas', value: totalSum.day.toFixed(1), accent: 'text-amber-200' },
                                { label: 'Nocturnas', value: totalSum.night.toFixed(1), accent: 'text-violet-200' },
                                { label: 'Al 50%', value: excedente > 0 ? excedente.toFixed(1) : '—', accent: 'text-orange-200' },
                            ].map((k) => (
                                <div key={k.label} className="rounded-2xl bg-white/10 border border-white/15 px-3 py-2 shadow-sm">
                                    <p className="text-[9px] font-black uppercase text-indigo-200">{k.label}</p>
                                    <p className={`text-lg font-black tabular-nums ${k.accent}`}>{k.value}</p>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 shrink-0 space-y-2">
                        <div className="flex flex-wrap gap-2 items-center">
                            <div className="relative flex-1 min-w-[200px]">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-indigo-500 pointer-events-none" aria-hidden />
                                <input
                                    type="search"
                                    value={detailDaySearch}
                                    onChange={(e) => setDetailDaySearch(e.target.value)}
                                    placeholder="Buscar fecha, código o puesto…"
                                    className={`${RPT_SEARCH_INPUT} pl-10 h-10 w-full`}
                                />
                            </div>
                            <select
                                value={detailFilterStatus}
                                onChange={e => setDetailFilterStatus(e.target.value)}
                                className="h-10 px-3 rounded-2xl border-2 border-slate-100 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 min-w-[140px]"
                            >
                                <option value="">Todos los estados</option>
                                {detailStatusOptions.map((o) => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                            <button
                                type="button"
                                onClick={() => setDetailAdvancedOpen((v) => !v)}
                                className="h-10 px-3 rounded-2xl border-2 border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-[10px] font-black uppercase text-slate-600 dark:text-slate-300 hover:border-indigo-300"
                            >
                                {detailAdvancedOpen ? 'Menos filtros' : 'Más filtros'}
                            </button>
                            <span className="text-[10px] font-bold text-slate-500 tabular-nums px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-700">
                                {rowsWithData.length} / {baseShifts.length} filas
                            </span>
                        </div>
                        {detailAdvancedOpen && (
                            <div className="flex flex-wrap gap-2 items-end pt-1 border-t border-slate-200/80 dark:border-slate-700">
                                {allObjectivesDetail.length > 1 && (
                                    <select
                                        value={detailFilterObjective}
                                        onChange={e => {
                                            const v = e.target.value;
                                            setDetailFilterObjective(v);
                                            if (v) setDetailObjectiveSearch(v);
                                        }}
                                        className="h-9 px-2 rounded-xl border border-slate-200 text-xs font-bold min-w-[180px]"
                                    >
                                        <option value="">Todos los puestos</option>
                                        {objectivesForSelect.map((o:string) => <option key={o} value={o}>{o}</option>)}
                                    </select>
                                )}
                                <div className="flex items-center gap-1">
                                    <span className="text-[10px] font-black text-slate-400 uppercase">Hora inicio</span>
                                    <input type="time" value={detailFilterTimeFrom} onChange={e => setDetailFilterTimeFrom(e.target.value)}
                                        className="text-xs border border-slate-200 rounded-xl px-2 py-1.5 bg-white"/>
                                    <span className="text-slate-400 text-xs">—</span>
                                    <input type="time" value={detailFilterTimeTo} onChange={e => setDetailFilterTimeTo(e.target.value)}
                                        className="text-xs border border-slate-200 rounded-xl px-2 py-1.5 bg-white"/>
                                </div>
                                {(detailFilterTimeFrom || detailFilterTimeTo || detailFilterObjective || detailFilterStatus || detailDaySearch) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDetailFilterTimeFrom('');
                                            setDetailFilterTimeTo('');
                                            setDetailFilterObjective('');
                                            setDetailObjectiveSearch('');
                                            setDetailFilterStatus('');
                                            setDetailDaySearch('');
                                        }}
                                        className="text-[10px] font-black uppercase text-rose-600 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100"
                                    >
                                        Limpiar
                                    </button>
                                )}
                            </div>
                        )}
                        {usePlannedHours && (
                            <p className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">Modo horas planificadas activo en el reporte.</p>
                        )}
                    </div>

                    <div className="flex-1 overflow-auto bg-slate-100/80 dark:bg-slate-950 min-h-0">
                        {rowsWithData.length === 0 ? (
                            <div className="m-3 sm:m-4 rounded-2xl border border-dashed border-slate-300 bg-white dark:bg-slate-900 p-10 text-center text-slate-500 text-sm font-medium">
                                No hay filas con los filtros actuales. Probá limpiar la búsqueda o ampliar el período del reporte.
                            </div>
                        ) : (
                        <table className="w-full min-w-[720px] text-xs text-left border-separate border-spacing-0 bg-white dark:bg-slate-900">
                            <thead className="text-[10px] font-black text-slate-500 uppercase">
                                <tr className="[&>th]:sticky [&>th]:top-0 [&>th]:z-20 [&>th]:bg-slate-50 dark:[&>th]:bg-slate-800 [&>th]:border-b [&>th]:border-slate-200 dark:[&>th]:border-slate-700">
                                    <th className="py-2.5 px-3">Fecha</th>
                                    <th className="py-2.5 px-3">Planificado</th>
                                    <th className="py-2.5 px-3">{usePlannedHours ? 'Horas (plan.)' : 'Fichada'}</th>
                                    <th className="py-2.5 px-2 text-center">Cód.</th>
                                    <th className="py-2.5 px-2 text-center border-l border-slate-200 text-slate-400">Teór.</th>
                                    <th className="py-2.5 px-2 text-center text-indigo-600">Liq.</th>
                                    <th className="py-2.5 px-2 text-center text-amber-600">Día</th>
                                    <th className="py-2.5 px-2 text-center text-violet-600">Noche</th>
                                    <th className="py-2.5 px-2 text-center text-rose-600">100%</th>
                                    <th className="py-2.5 px-2 text-center text-emerald-600">Feriado</th>
                                    <th className="py-2.5 px-3 text-center">Estado</th>
                                </tr>
                            </thead>
                            <tbody className="[&_td]:border-b [&_td]:border-slate-100 dark:[&_td]:border-slate-800">
                                {rowsWithData.map((row:any) => {
                                    const fmt = (d: Date) => d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',hour12:false});
                                    const isLicenciaRow = ['L','PG','E','A'].includes(row.code);
                                    const isLeaveClickable = ['E','L','PG','A'].includes(row.code);
                                const detailCodeStyle = row.code === 'PG' ? 'bg-blue-100 text-blue-700 border-blue-300'
                                    : row.code === 'RET' ? 'bg-amber-100 text-amber-800 border-amber-300'
                                    : row.isFT ? 'bg-violet-100 text-violet-700 border-violet-200'
                                    : row.isFF ? 'bg-cyan-100 text-cyan-700 border-cyan-200'
                                    : ['L','V','A','E','AA'].includes(row.code) ? 'bg-rose-50 text-rose-600 border-rose-200'
                                    : 'bg-slate-100 text-slate-600';
                                return (
                                    <tr key={row.id} className={`hover:bg-indigo-50/50 ${isLicenciaRow ? 'bg-blue-50/40 border-l-4 border-l-blue-300' : ''} ${row.hasOvertime ? 'bg-orange-50/30' : ''}`}>
                                        <td className="py-2 px-2 font-bold text-slate-700 whitespace-nowrap">{formatDate({seconds: row.date.getTime()/1000})}</td>
                                        <td className="py-2 px-2 text-slate-600 font-mono whitespace-nowrap">
                                            {row.isLeaveDay ? (
                                                <span className="text-slate-300">—</span>
                                            ) : (
                                                <div className="flex flex-col gap-0.5">
                                                    <span className={row.hasCoverageAdjust ? 'text-indigo-700 font-bold' : 'text-slate-600'}>
                                                        {Array.isArray(row.tramosPlan) && row.tramosPlan.length >= 2
                                                            ? row.tramosPlan.map((t: { start: Date; end: Date }) => `${fmt(t.start)}–${fmt(t.end)}`).join(' + ')
                                                            : `${fmt(row.planDisplayStart)}–${fmt(row.planDisplayEnd)}`}
                                                    </span>
                                                    {row.hasCoverageAdjust && (
                                                        <span className="text-[9px] text-slate-400 font-sans normal-case font-medium">
                                                            Banda {fmt(row.bandStart)}–{fmt(row.bandEnd)}
                                                            {row.isEarlyStartRow ? ' · adelanto' : ''}
                                                            {row.isExtendedRow ? ' · extensión' : ''}
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                        <td className="py-2 px-2 font-mono whitespace-nowrap">
                                            {usePlannedHours && !row.isLeaveDay
                                                ? <span className="text-indigo-600 font-bold">{row.horasTrabajadas > 0 ? `${row.horasTrabajadas.toFixed(1)} h` : (row.total > 0 ? `${row.total.toFixed(1)} h` : '—')}</span>
                                                : Array.isArray(row.fichadaTramos) && row.fichadaTramos.length >= 2
                                                ? <span className="text-slate-600">{row.fichadaTramos.map((t: { ini: Date; fin: Date | null }) => `${fmt(t.ini)}–${t.fin ? fmt(t.fin) : '…'}`).join(' + ')}</span>
                                                : row.rStart && row.rEnd
                                                ? <span className={row.hasOvertime ? 'text-orange-600 font-bold' : 'text-slate-600'}>{fmt(row.rStart)}–{fmt(row.rEnd)}</span>
                                                : <span className="text-slate-300">—</span>}
                                        </td>
                                        <td className="py-2 px-2 text-center relative">
                                            {isLeaveClickable ? (
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); setLeavePopoverId(leavePopoverId === row.id ? null : row.id); }}
                                                    className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase border cursor-pointer hover:ring-2 hover:ring-indigo-300 ${detailCodeStyle}`}
                                                    title="Ver detalle de licencia"
                                                >
                                                    {row.code}
                                                </button>
                                            ) : (
                                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase border ${detailCodeStyle}`}>
                                                    {row.code}
                                                    {row.isEarlyStartRow && (
                                                        <span className="ml-1 text-[8px] font-bold text-emerald-700 normal-case">adel.</span>
                                                    )}
                                                    {row.isExtendedRow && (
                                                        <span className="ml-1 text-[8px] font-bold text-violet-700 normal-case">ext.</span>
                                                    )}
                                                </span>
                                            )}
                                            {leavePopoverId === row.id && (
                                                <div className="absolute z-20 left-1/2 -translate-x-1/2 top-full mt-1 w-60 bg-white border border-slate-200 rounded-lg shadow-xl p-3 text-left text-[10px] normal-case font-normal" onClick={e => e.stopPropagation()}>
                                                    <p className="font-black text-slate-700 uppercase text-[9px] mb-2">Novedad RRHH</p>
                                                    <p className="text-slate-600"><span className="font-bold text-slate-500">Tipo:</span> {row._absenceType || (row.code === 'E' ? 'Enfermedad' : row.code === 'L' ? 'Licencia' : row.code === 'PG' ? 'Permiso gremial' : 'Ausencia')}</p>
                                                    {row._absenceReason && <p className="text-slate-600 mt-1"><span className="font-bold text-slate-500">Motivo:</span> {row._absenceReason}</p>}
                                                    <p className="text-slate-600 mt-1"><span className="font-bold text-slate-500">Cubierto por:</span> {row._coveredBy || 'Sin cobertura registrada'}</p>
                                                    {row._coveringFor && (
                                                        <p className="text-slate-600 mt-1"><span className="font-bold text-slate-500">Cubrió a:</span> {row._coveringFor}</p>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                        <td className="py-2 px-2 text-center text-slate-400 border-l border-slate-100">{row.total > 0 ? row.total.toFixed(1) : '-'}</td>
                                        <td className={`py-2 px-2 text-center font-black border-l border-slate-100 ${row.hasOvertime ? 'text-orange-600' : row.horasTrabajadas > 0 ? 'text-indigo-600' : 'text-slate-300'}`}>
                                            {row.rDur != null && row.rDur > 0 && row.horasTrabajadas === 0
                                              ? row.rDur.toFixed(1)
                                              : row.horasTrabajadas > 0 ? row.horasTrabajadas.toFixed(1) : '—'}
                                            {row.hasOvertime && row.rDur != null && row.horasTrabajadas > 0 && <span className="text-[9px] ml-1 text-orange-400">+{(row.rDur - row.total).toFixed(1)}</span>}
                                        </td>
                                        <td className="py-2 px-2 text-center font-mono text-amber-600"><div className="flex items-center justify-center gap-1">{row.day > 0 && <Sun size={10}/>} {row.day > 0 ? row.day.toFixed(1) : '-'}</div></td>
                                        <td className="py-2 px-2 text-center font-mono text-violet-600"><div className="flex items-center justify-center gap-1">{row.night > 0 && <Moon size={10}/>} {row.night > 0 ? row.night.toFixed(1) : '-'}</div></td>
                                        <td className="py-2 px-2 text-center font-black text-rose-600 bg-rose-50/20 border-l border-slate-100">{row.h100 > 0 ? row.h100.toFixed(1) : <span className="text-slate-300">—</span>}</td>
                                        <td className="py-2 px-2 text-center font-bold text-emerald-600">{row.hFeriado > 0 ? <span className="bg-emerald-50 px-1.5 py-0.5 rounded">{row.hFeriado.toFixed(1)}</span> : <span className="text-slate-300">—</span>}</td>
                                        <td className="py-2 px-2 text-center whitespace-nowrap">
                                            {row.swapWith && <span className="text-[9px] bg-amber-50 text-amber-600 px-1 rounded border border-amber-100 mr-1">🔁 {row.swapWith}</span>}
                                            {(() => {
                                                if (row.code === 'V') return <span className="text-[9px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-bold border border-emerald-200">Vacaciones</span>;
                                                if (['E','L','PG','A','AA'].includes(row.code)) {
                                                    const label = row.code === 'AA' ? 'Injustificada' : mapAbsenceStatusLabel(row._absenceStatus);
                                                    const cls = label === 'Justificada' ? 'bg-emerald-100 text-emerald-700'
                                                        : label === 'Injustificada' ? 'bg-rose-100 text-rose-700'
                                                        : 'bg-violet-100 text-violet-700';
                                                    return <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${cls}`}>{label}</span>;
                                                }
                                                const NON_WORK_LABELS: Record<string,string> = { F:'Franco', FF:'Franco Comp.', FP:'Franco Esp.', RET:'Retén', FT:'Franco Trab.' };
                                                const labelStyle = row.code === 'RET' ? 'text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-black border border-amber-300' : row.code === 'FT' ? 'text-[9px] bg-violet-100 text-violet-700 px-1.5 py-0.5 rounded font-black border border-violet-200' : 'text-[9px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-bold';
                                                if (NON_WORK_LABELS[row.code]) return <span className={labelStyle}>{NON_WORK_LABELS[row.code]}</span>;
                                                if (row.hasOvertime) return <span className="text-[9px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded font-bold">Retención +{(row.rDur - row.total).toFixed(1)}h</span>;
                                                if (row.isCompleted) return <span className="text-[9px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded font-bold">Completado</span>;
                                                if (row.isPresent) return <span className="text-[9px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-bold animate-pulse">En servicio</span>;
                                                if (row.rDur != null) return <span className="text-[9px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded font-bold">Completado</span>;
                                                if (row.isAbsent) return <span className="text-[9px] bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded font-bold">Ausente</span>;
                                                return <span className="text-[9px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-bold">Pendiente</span>;
                                            })()}
                                        </td>
                                    </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-slate-800 text-white font-bold text-xs">
                                {adjHs !== 0 && (
                                    <tr className="bg-indigo-950/80">
                                        <td colSpan={4} className="py-2 px-3 text-right text-indigo-200">
                                            Ajustes RRHH{ajustesDetalle.length ? ` (${ajustesDetalle.length})` : ''}
                                        </td>
                                        <td className="py-2 px-2 text-center text-indigo-200">{adjHs >= 0 ? '+' : ''}{adjHs.toFixed(1)}</td>
                                        <td className="py-2 px-2 text-center font-black text-indigo-100">{adjHs >= 0 ? '+' : ''}{adjHs.toFixed(1)}</td>
                                        <td colSpan={5} className="py-2 px-2 text-[10px] text-indigo-300/80 truncate">
                                            {ajustesDetalle.map((a: any) => `${a.tipo === 'RETENCION_FALTANTE' ? 'Retención' : 'Ajuste'} ${a.horas >= 0 ? '+' : ''}${Number(a.horas).toFixed(1)}h`).join(' · ')}
                                        </td>
                                    </tr>
                                )}
                                <tr>
                                    <td colSpan={4} className="py-2.5 px-3 text-right uppercase tracking-wide text-slate-300">Subtotal visible</td>
                                    <td className="py-2.5 px-2 text-center text-slate-400">{totalSum.total.toFixed(1)}</td>
                                    <td className="py-2.5 px-2 text-center font-black text-emerald-400">{totalSum.horasTrabajadas.toFixed(1)}</td>
                                    <td className="py-2.5 px-2 text-center text-amber-300">{totalSum.day.toFixed(1)}</td>
                                    <td className="py-2.5 px-2 text-center text-violet-300">{totalSum.night.toFixed(1)}</td>
                                    <td className="py-2.5 px-2 text-center text-rose-300">{totalSum.h100 > 0 ? totalSum.h100.toFixed(1) : '—'}</td>
                                    <td className="py-2.5 px-2 text-center text-emerald-300">{totalSum.hFeriado > 0 ? totalSum.hFeriado.toFixed(1) : '—'}</td>
                                    <td />
                                </tr>
                            </tfoot>
                        </table>
                        )}
                    </div>

                    <div className="shrink-0 border-t border-slate-200 dark:border-slate-700 bg-slate-900 text-white px-4 sm:px-5 py-4">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-3">Resumen liquidación (bolsa 200 h)</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-slate-400">Normales</p>
                                <p className="text-lg font-black tabular-nums">{horasSimples.toFixed(1)}</p>
                            </div>
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-orange-400">Al 50%</p>
                                <p className="text-lg font-black tabular-nums text-orange-300">{excedente > 0 ? excedente.toFixed(1) : '—'}</p>
                            </div>
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-rose-400">Ausencias</p>
                                <p className="text-lg font-black tabular-nums">{ausenciasCount > 0 ? ausenciasCount : '—'}</p>
                            </div>
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-emerald-400">Vacaciones</p>
                                <p className="text-lg font-black tabular-nums">{vacacionesDias > 0 ? `${vacacionesDias}d` : '—'}</p>
                            </div>
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-sky-400">Enfermedad</p>
                                <p className="text-lg font-black tabular-nums">{enfermedadDias > 0 ? `${enfermedadDias}d` : '—'}</p>
                            </div>
                            <div className="rounded-2xl bg-slate-800 border border-slate-700 px-3 py-2 text-center">
                                <p className="text-[9px] uppercase text-violet-400">ART / P. gremial</p>
                                <p className="text-lg font-black tabular-nums text-sm leading-tight mt-1">
                                    {artDias > 0 ? `ART ${artDias}d` : '—'}
                                    {permisoGremialDias > 0 ? ` · PG ${permisoGremialDias}d` : ''}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const renderPlanificadoTable = () => {
        if (!objectiveReport.length && !employeeReport.length) {
            return (
                <div className="p-10 text-center bg-white rounded-xl border border-dashed border-slate-300 text-slate-400 animate-in fade-in">
                    <CalendarDays size={48} className="mx-auto mb-2 opacity-20"/>
                    <p className="font-bold uppercase text-sm">Elegí el rango de fechas y Generar</p>
                    <p className="text-xs mt-2 max-w-md mx-auto">Sin cliente = <strong>todos los clientes</strong> de la empresa. También podés acotar por un cliente, un objetivo o un legajo.</p>
                </div>
            );
        }

        // Solo turnos planificados asignados (meta precalculada)
        const assignedShifts = planDetailMeta.assignedShifts;
        const objSearch = planObjectiveSearch.trim().toLowerCase();
        const empSearch = planEmployeeSearch.trim().toLowerCase();

        const filtered = assignedShifts
            .sort((a, b) => (a.startTime?.seconds || 0) - (b.startTime?.seconds || 0))
            .filter(s => {
                if (isOpsCoverageHoursOnSourceDoc(s as Record<string, unknown>)) return false;
                if (planFilterObjective) {
                    if (s._objName !== planFilterObjective) return false;
                } else if (objSearch && !String(s._objName || '').toLowerCase().includes(objSearch)) {
                    return false;
                }
                if (planFilterEmployee) {
                    if (s.employeeName !== planFilterEmployee) return false;
                } else if (empSearch && !String(s.employeeName || '').toLowerCase().includes(empSearch)) {
                    return false;
                }
                if (planFilterDate) {
                    const d = new Date((s.startTime?.seconds || 0) * 1000);
                    const dateStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
                    if (dateStr !== planFilterDate) return false;
                }
                return true;
            });

        const totalTeorico = filtered.reduce((acc, s) => {
            return acc + resolveShiftDurationHours(s, SHIFT_HOURS_LOOKUP, { forObjectiveBilling: true });
        }, 0);
        const vacantCount = 0;
        const staffedCount = filtered.length;

        // ── Planificado vs Real summary ──
        const totalPlan = employeeReport.reduce((a: number, e: any) => a + (e.horasTeoricas ?? e.total ?? 0), 0);
        const totalReal = employeeReport.reduce((a: number, e: any) => a + (e.horasReales ?? 0), 0);
        const globalDelta = totalReal - totalPlan;
        const globalPct = totalPlan > 0 ? (totalReal / totalPlan) * 100 : 0;

        return (
            <>
            {/* ── Resumen Planificado vs Real ── */}
            {employeeReport.length > 0 && (
                <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden animate-in fade-in">
                    <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-700/50 flex items-center gap-2 cursor-pointer select-none" onClick={() => setPlanVsRealCollapsed(v => !v)}>
                        <TrendingUp size={16} className="text-violet-500 shrink-0"/>
                        <h3 className="font-black text-sm uppercase text-slate-800 dark:text-white flex-1">
                            Planificado vs Real
                            <span className="ml-2 text-[10px] font-normal text-slate-400 normal-case">({employeeReport.length} empleados)</span>
                        </h3>
                        <ChevronDown size={16} className={`text-slate-400 transition-transform ${planVsRealCollapsed ? '-rotate-90' : ''}`}/>
                        <button onClick={(e) => { e.stopPropagation(); downloadCSV(employeeReport.map((e: any) => {
                            const p = e.horasTeoricas ?? e.total ?? 0;
                            const r = e.horasReales ?? 0;
                            return {
                                legajo: e.legajo || '',
                                empleado: e.name,
                                turnos: e.shiftsTotal ?? e.shifts ?? 0,
                                hs_plan: p.toFixed(1),
                                hs_real: r.toFixed(1),
                                delta: (r - p).toFixed(1),
                                pct: p > 0 ? ((r / p) * 100).toFixed(0) + '%' : '0%',
                            };
                        }), 'plan_vs_real'); }} aria-label="Descargar CSV Plan vs Real"
                            className="p-2 bg-white dark:bg-slate-700 border dark:border-slate-600 rounded hover:bg-slate-100 dark:hover:bg-slate-600 text-slate-500">
                            <Download size={16}/>
                        </button>
                    </div>

                    {!planVsRealCollapsed && (
                    <>
                    {/* KPIs globales */}
                    <div className="grid grid-cols-4 divide-x divide-slate-200 dark:divide-slate-700 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50">
                        <div className="p-4 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Hs. Planificadas</p>
                            <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400">{totalPlan.toFixed(1)}</p>
                        </div>
                        <div className="p-4 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Hs. Reales</p>
                            <p className="text-2xl font-black text-emerald-500 dark:text-emerald-400">{totalReal.toFixed(1)}</p>
                        </div>
                        <div className="p-4 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Δ Delta</p>
                            <p className={`text-2xl font-black ${globalDelta > 0.5 ? 'text-amber-500' : globalDelta < -0.5 ? 'text-rose-500' : 'text-slate-400'}`}>
                                {globalDelta > 0 ? '+' : ''}{globalDelta.toFixed(1)}
                            </p>
                        </div>
                        <div className="p-4 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">% Ejecutado</p>
                            <p className={`text-2xl font-black ${globalPct >= 90 ? 'text-emerald-600' : globalPct >= 50 ? 'text-amber-500' : 'text-rose-500'}`}>
                                {globalPct.toFixed(0)}%
                            </p>
                        </div>
                    </div>

                    {/* Tabla por empleado */}
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px] border-b border-slate-200 dark:border-slate-700">
                                <tr>
                                    <th className="p-3 pl-4">Legajo</th>
                                    <th className="p-3">Empleado</th>
                                    <th className="p-3 text-center">Turnos</th>
                                    <th className="p-3 text-center text-indigo-500">Hs Plan</th>
                                    <th className="p-3 text-center text-emerald-500">Hs Real</th>
                                    <th className="p-3 text-center">Δ Delta</th>
                                    <th className="p-3 pr-4 text-center">% Ejec.</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                {employeeReport.map((emp: any) => {
                                    const plan = emp.horasTeoricas ?? emp.total ?? 0;
                                    const real = emp.horasReales ?? 0;
                                    const empDelta = real - plan;
                                    const empPct = plan > 0 ? (real / plan) * 100 : 0;
                                    return (
                                        <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                                            <td className="p-3 pl-4 text-xs text-slate-400 font-mono">{emp.legajo || '—'}</td>
                                            <td className="p-3 font-bold text-slate-700 dark:text-slate-200">{emp.name}</td>
                                            <td className="p-3 text-center text-slate-500 text-xs">{emp.shiftsTotal ?? emp.shifts ?? 0}</td>
                                            <td className="p-3 text-center font-black text-indigo-600 dark:text-indigo-400">{plan.toFixed(1)}</td>
                                            <td className="p-3 text-center font-black text-emerald-600 dark:text-emerald-400">{real > 0 ? real.toFixed(1) : <span className="text-slate-400">0.0</span>}</td>
                                            <td className={`p-3 text-center font-black ${empDelta > 0.5 ? 'text-amber-500' : empDelta < -0.5 ? 'text-rose-500' : 'text-slate-400'}`}>
                                                {empDelta > 0 ? '+' : ''}{empDelta.toFixed(1)}
                                            </td>
                                            <td className="p-3 pr-4 text-center">
                                                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${empPct >= 90 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : empPct >= 50 ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' : 'bg-rose-100 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400'}`}>
                                                    {empPct.toFixed(0)}%
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-slate-900 dark:bg-slate-700 text-white font-black text-xs uppercase">
                                <tr>
                                    <td colSpan={3} className="p-3 pl-4 text-right">{employeeReport.length} empleados</td>
                                    <td className="p-3 text-center text-indigo-300">{totalPlan.toFixed(1)}</td>
                                    <td className="p-3 text-center text-emerald-300">{totalReal.toFixed(1)}</td>
                                    <td className={`p-3 text-center ${globalDelta > 0.5 ? 'text-amber-300' : globalDelta < -0.5 ? 'text-rose-300' : 'text-slate-300'}`}>
                                        {globalDelta > 0 ? '+' : ''}{globalDelta.toFixed(1)}
                                    </td>
                                    <td className="p-3 pr-4 text-center text-slate-300">{globalPct.toFixed(0)}%</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    </>
                    )}
                </div>
            )}

            {/* ── Detalle de turnos planificados ── */}
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden animate-in fade-in">
                <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-700/50 flex flex-wrap gap-3 items-center no-print cursor-pointer select-none" onClick={() => setPlanDetailCollapsed(v => !v)}>
                    <h3 className="font-black text-sm uppercase flex gap-2 items-center text-slate-800 dark:text-white flex-1 min-w-[150px]">
                        <CalendarDays size={16} className="text-indigo-600"/> Detalle de Turnos Planificados
                        <span className="text-[10px] font-normal text-slate-400 normal-case">({filtered.length} turnos · {totalTeorico.toFixed(1)} hs)</span>
                    </h3>
                        <ChevronDown size={16} className={`text-slate-400 transition-transform ${planDetailCollapsed ? '-rotate-90' : ''}`}/>
                    <button onClick={(e) => { e.stopPropagation(); downloadCSV(filtered.map(s => ({
                        fecha: formatDate(s.startTime),
                        empleado: s.employeeName || 'VACANTE',
                        objetivo: s._objName || '-',
                        cliente: s._clientName || '-',
                        codigo: s.code || '-',
                        inicio: formatTime(s.startTime),
                        fin: formatTime(s.endTime),
                    })), 'planificado'); }} aria-label="Descargar CSV de planificación" className="p-2 bg-white border rounded hover:bg-slate-100 text-slate-500">
                        <Download size={16} aria-hidden="true"/>
                    </button>
                </div>

                {!planDetailCollapsed && (
                <>
                {/* KPIs rápidos */}
                <div className="grid grid-cols-3 divide-x border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 no-print">
                    <div className="p-4 text-center">
                        <p className="text-[10px] font-black text-slate-400 uppercase">Turnos cubiertos</p>
                        <p className="text-2xl font-black text-emerald-600">{staffedCount}</p>
                    </div>
                    <div className="p-4 text-center">
                        <p className="text-[10px] font-black text-slate-400 uppercase">Hs. Teóricas</p>
                        <p className="text-2xl font-black text-indigo-600">{totalTeorico.toFixed(1)}</p>
                    </div>
                    <div className="p-4 text-center">
                        <p className="text-[10px] font-black text-slate-400 uppercase">Total turnos</p>
                        <p className="text-2xl font-black text-slate-700 dark:text-slate-200">{filtered.length}</p>
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px] border-b border-slate-200 dark:border-slate-700">
                            <tr>
                                <th className="p-4">Fecha</th>
                                <th className="p-4">Día</th>
                                <th className="p-4">Empleado</th>
                                <th className="p-4">Objetivo</th>
                                <th className="p-4">Cliente</th>
                                <th className="p-4 text-center">Código</th>
                                <th className="p-4 text-center">Horario</th>
                                <th className="p-4 text-center text-indigo-600">Hs. Teóricas</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                            {filtered.map((s: any) => {
                                const startD = s.startTime?.seconds ? new Date(s.startTime.seconds * 1000) : null;
                                const endD = s.endTime?.seconds ? new Date(s.endTime.seconds * 1000) : null;
                                const code = (s.code || '').trim().toUpperCase();
                                const dur = resolveShiftDurationHours(s, SHIFT_HOURS_LOOKUP, { forObjectiveBilling: true });
                                const isZero = dur === 0;
                                const fmt = (d: Date) => d.toLocaleTimeString('es-AR', {hour:'2-digit', minute:'2-digit'});
                                const dayName = startD ? startD.toLocaleDateString('es-AR', {weekday:'short'}) : '-';
                                const isVacant = !s.employeeName;
                                return (
                                    <tr key={s.id} className={`hover:bg-indigo-50/30 dark:hover:bg-slate-700/30 ${isVacant ? 'bg-amber-50/30' : ''}`}>
                                        <td className="p-4 font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">{startD ? formatDate(s.startTime) : '-'}</td>
                                        <td className="p-4 text-xs text-slate-500 capitalize">{dayName}</td>
                                        <td className={`p-4 font-bold text-sm ${isVacant ? 'text-amber-600 italic' : (s._isAbsentRow || s.isAbsent || String(s.status || '').toUpperCase() === 'ABSENT' || (code === 'AA' && !s.isFrancoTrabajado)) ? 'text-rose-700' : 'text-slate-700 dark:text-slate-200'}`}>
                                            {s.employeeName || 'VACANTE'}
                                            {(s._isAbsentRow || s.isAbsent || String(s.status || '').toUpperCase() === 'ABSENT' || (code === 'AA' && !s.isFrancoTrabajado)) ? (
                                                <span className="block text-[9px] font-bold text-rose-600 normal-case mt-0.5">
                                                    Ausente{s._coveredBy ? ` · cubierto por ${String(s._coveredBy).replace(/\s*\([^)]*\)\s*$/, '').trim()}` : ''}
                                                </span>
                                            ) : s._coveringFor ? (
                                                <span className="block text-[9px] font-bold text-emerald-700 normal-case mt-0.5">
                                                    (Cubrió a {s._coveringFor})
                                                </span>
                                            ) : null}
                                        </td>
                                        <td className="p-4 text-xs text-slate-600 dark:text-slate-400 font-bold truncate max-w-[160px]">{s._objName || '-'}</td>
                                        <td className="p-4 text-xs text-slate-400 truncate max-w-[120px]">{s._clientName || '-'}</td>
                                        <td className="p-4 text-center">
                                            <span className={`px-2 py-1 rounded text-[10px] font-black uppercase border ${isZero ? 'bg-slate-100 text-slate-400' : 'bg-indigo-50 text-indigo-700 border-indigo-100 dark:bg-indigo-900/20 dark:text-indigo-400 dark:border-indigo-800'}`}>{code || '-'}</span>
                                        </td>
                                        <td className="p-4 text-center font-mono text-xs text-slate-500">
                                            {isLeaveReportShift(s) ? '—' : (startD && endD ? `${fmt(startD)} – ${fmt(endD)}` : '-')}
                                        </td>
                                        <td className={`p-4 text-center font-black ${isZero ? 'text-slate-300' : 'text-indigo-600 dark:text-indigo-400'}`}>
                                            {isZero ? '—' : dur > 0 ? dur.toFixed(1) : '-'}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                        <tfoot className="bg-slate-900 dark:bg-slate-700 text-white font-black text-xs uppercase">
                            <tr>
                                <td colSpan={5} className="p-4 text-right">TOTAL</td>
                                <td className="p-4 text-center">{filtered.length} turnos</td>
                                <td className="p-4 text-center">{filtered.length} turnos planificados</td>
                                <td className="p-4 text-center text-emerald-400">{totalTeorico.toFixed(1)} hs</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
                </>
                )}
            </div>
            </>
        );
    };

    const reportProgressTitle = useMemo(() => {
        switch (activeTab) {
            case 'EMPLOYEE':
                return 'Generando liquidación';
            case 'SHIFTS':
                return 'Generando detalle de turnos';
            case 'OBJECTIVE':
                return 'Generando reporte por objetivo';
            case 'PLANIFICADO':
                return 'Generando planificado vs real';
            case 'SERVICIOS':
                return 'Generando reporte de servicios';
            case 'AUDIT':
                return 'Cargando auditoría';
            default:
                return 'Generando reporte';
        }
    }, [activeTab]);

    return (
        <DashboardLayout>
            <Head><title>Reportes | COSP V1.0</title></Head>
            {(loading || (activeTab === 'SERVICIOS' && svcReportLoading)) && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm no-print">
                    <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg px-6 py-5">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 rounded-xl bg-indigo-100 dark:bg-indigo-900/40">
                                <Loader2 size={20} className="text-indigo-600 dark:text-indigo-400 animate-spin" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-sm font-black uppercase tracking-wide text-slate-800 dark:text-white">
                                    {reportProgressTitle}
                                </p>
                                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                                    {loading
                                        ? (loadingProgress?.label || 'Procesando…')
                                        : 'Cargando contratos de servicio…'}
                                </p>
                            </div>
                            <span className="ml-auto text-2xl font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                                {loading ? `${loadingProgress?.pct ?? 0}%` : '…'}
                            </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-indigo-600 transition-[width] duration-300 ease-out"
                                style={{
                                    width: loading
                                        ? `${loadingProgress?.pct ?? 0}%`
                                        : '40%',
                                }}
                            />
                        </div>
                        <p className="mt-3 text-[10px] font-bold text-slate-400 text-center">
                            No cierres esta pestaña hasta que termine
                        </p>
                    </div>
                </div>
            )}
            <PrintStyles />
            <PageShell>
                <div className="max-w-7xl mx-auto space-y-6">
                <div className="no-print">
                    <PageHeader
                        title="Centro de Reportes"
                        subtitle="Liquidación CCT 507/07 · período 26 al 25"
                        icon={BarChart3}
                        actions={(
                            <Link
                                href="/admin/reportes/marcaciones"
                                prefetch={false}
                                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-black uppercase tracking-wide hover:bg-indigo-700 shadow-lg active:scale-95"
                            >
                                <Clock size={14} />
                                Marcaciones CC
                            </Link>
                        )}
                    />
                    <TabBar
                        tabs={[
                            { id: 'EMPLOYEE',    label: 'Liquidación', icon: Users },
                            { id: 'SHIFTS',      label: 'Detalle Turnos', icon: Calendar },
                            { id: 'OBJECTIVE',   label: 'Por Objetivo', icon: Building },
                            { id: 'PLANIFICADO', label: 'Planificado', icon: CalendarDays },
                            { id: 'SERVICIOS',   label: 'Servicios', icon: Shield },
                            { id: 'AUDIT',       label: 'Auditoría', icon: FileText },
                        ]}
                        active={activeTab}
                        onChange={id => setActiveTab(id as typeof activeTab)}
                    />
                    <Link
                        href="/admin/reportes/marcaciones"
                        prefetch={false}
                        className="mt-4 flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 shadow-sm hover:bg-indigo-100 transition-colors"
                    >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                            <Clock size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block text-sm font-black uppercase tracking-wide text-indigo-950">Marcaciones CC</span>
                            <span className="block text-xs font-medium text-indigo-800">Mapear centros de costo e importar fichadas desde Excel</span>
                        </span>
                        <ChevronRight size={18} className="shrink-0 text-indigo-500" />
                    </Link>
                </div>

                <ContentCard padding={false} className="p-5 flex flex-col gap-4 no-print shadow-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="rpt-date-desde" className={RPT_FIELD_LABEL}>Desde</label>
                            <input id="rpt-date-desde" type="date" value={dateRange.start} onChange={e => setDateRange({...dateRange, start: e.target.value})} className={`${RPT_INPUT} mt-1.5`}/>
                        </div>
                        <div>
                            <label htmlFor="rpt-date-hasta" className={RPT_FIELD_LABEL}>Hasta</label>
                            <input id="rpt-date-hasta" type="date" value={dateRange.end} onChange={e => setDateRange({...dateRange, end: e.target.value})} className={`${RPT_INPUT} mt-1.5`}/>
                        </div>
                    </div>

                    {/* ── Chips de mes rápido ── */}
                    <div className="w-full flex flex-wrap gap-2 items-center border-t border-slate-100 dark:border-slate-700 pt-3 mt-1">
                        <span className="text-[10px] font-black text-slate-400 uppercase shrink-0">Período:</span>
                        {[0, 1, 2, 3].map(offset => {
                            const period = getCctPayrollPeriodByOffset(offset);
                            const lbl = formatCctPeriodLabel(period);
                            const isActive = isSameCctPeriod(dateRange, period);
                            return (
                                <button
                                    key={offset}
                                    type="button"
                                    title={`${formatCctPeriodRangeDisplay(period)} (26 al 25)`}
                                    onClick={() => setDateRange({ start: period.start, end: period.end })}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${isActive ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-400 dark:hover:bg-slate-600'}`}>
                                    {lbl}
                                </button>
                            );
                        })}
                        <span className="text-[9px] text-slate-400 font-medium hidden sm:inline">CCT 26→25</span>
                        {(['Q1','Q2','Q3','Q4'] as const).map(q => {
                            const year = new Date().getFullYear();
                            const qm: Record<string,[number,number]> = { Q1:[1,3], Q2:[4,6], Q3:[7,9], Q4:[10,12] };
                            const [m1, m2] = qm[q];
                            const qs = `${year}-${String(m1).padStart(2,'0')}-01`;
                            const qe = new Date(year, m2, 0);
                            const qes = `${year}-${String(m2).padStart(2,'0')}-${String(qe.getDate()).padStart(2,'0')}`;
                            const isActive = dateRange.start === qs && dateRange.end === qes;
                            return (
                                <button key={q}
                                    onClick={() => setDateRange({ start: qs, end: qes })}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${isActive ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-500 hover:bg-indigo-100 dark:bg-indigo-900/20 dark:text-indigo-400 dark:hover:bg-indigo-900/40'}`}>
                                    {q} {year}
                                </button>
                            );
                        })}
                    </div>

                    {activeTab === 'EMPLOYEE' && (
                        <ReportFilterSection
                            title="Empleado"
                            subtitle="Opcional: un legajo acota la consulta en Firebase antes de generar."
                        >
                            <ReportEmployeeLookup
                                label="Buscar empleado"
                                hint={`Plantilla activa: ${liqCatalogEmployees.length} legajos. Sin selección = todos.`}
                                employees={liqCatalogEmployees}
                                selectedId={liqQueryEmployeeId}
                                onSelectedIdChange={setLiqQueryEmployeeId}
                                searchText={liqQueryEmployeeSearch}
                                onSearchTextChange={setLiqQueryEmployeeSearch}
                                placeholder="Escribí nombre o legajo…"
                            />
                        </ReportFilterSection>
                    )}

                    {activeTab === 'SHIFTS' && (
                        <ReportFilterSection title="Filtros del detalle" subtitle="Refinan el reporte ya generado">
                            <ReportSearchSelect
                                step="1"
                                label="Objetivo"
                                searchValue={shiftsObjectiveSearch}
                                onSearchChange={setShiftsObjectiveSearch}
                                searchPlaceholder="Buscar objetivo…"
                                selectValue={shiftsFilterObjective}
                                onSelectChange={(v) => {
                                    setShiftsFilterObjective(v);
                                    if (v) setShiftsObjectiveSearch(v);
                                    setSelectedDetailEmployee('');
                                    setShiftsEmployeeSearch('');
                                }}
                                emptyLabel={`Todos los objetivos (${shiftsDetailMeta.objectiveOptions.length})`}
                                accentSelect
                            >
                                {filteredObjectiveOptions.map((o) => (
                                    <option key={o} value={o}>{o}</option>
                                ))}
                            </ReportSearchSelect>
                            <ReportSearchSelect
                                step="2"
                                label="Empleado"
                                hint={shiftsFilterObjective ? `En ${shiftsFilterObjective}` : undefined}
                                searchValue={shiftsEmployeeSearch}
                                onSearchChange={setShiftsEmployeeSearch}
                                searchPlaceholder="Nombre o legajo…"
                                selectValue={selectedDetailEmployee}
                                onSelectChange={(v) => {
                                    setSelectedDetailEmployee(v);
                                    if (v) {
                                        const emp = shiftsDetailMeta.employeeOptions.find((x) => x.id === v);
                                        if (emp) setShiftsEmployeeSearch(emp.legajo ? `${emp.legajo} ${emp.name}` : emp.name);
                                    }
                                }}
                                emptyLabel={`Todos (${shiftsDetailMeta.employeeOptions.length})`}
                            >
                                {filteredEmployeeOptions.map((emp) => (
                                    <option key={emp.id} value={emp.id}>
                                        {emp.legajo ? `[${emp.legajo}] ` : ''}{emp.name}
                                    </option>
                                ))}
                            </ReportSearchSelect>
                            <div className="flex flex-col gap-1.5">
                                <span className={RPT_FIELD_LABEL}>Hora inicio</span>
                                <div className="flex items-center gap-2">
                                    <input type="time" value={shiftsFilterTimeFrom} onChange={e => setShiftsFilterTimeFrom(e.target.value)} className={`${RPT_INPUT} flex-1`}/>
                                    <span className="text-slate-400 text-xs font-bold">—</span>
                                    <input type="time" value={shiftsFilterTimeTo} onChange={e => setShiftsFilterTimeTo(e.target.value)} className={`${RPT_INPUT} flex-1`}/>
                                </div>
                            </div>
                            <ReportSelectField
                                label="Estado del turno"
                                value={shiftsFilterStatus}
                                onChange={setShiftsFilterStatus}
                                emptyLabel="Todos los estados"
                            >
                                <option value="COMPLETADO">Completado</option>
                                <option value="PRESENTE">Presente</option>
                                <option value="AUSENTE">Ausente injustificada</option>
                                <option value="AUS. INJUST.">Aus. injustificada (AA)</option>
                                <option value="VACACIONES">Vacaciones</option>
                                <option value="LICENCIA">Licencia</option>
                                <option value="ENFERMEDAD">Enfermedad</option>
                                <option value="ART">ART</option>
                                <option value="PERM. GREMIAL">Perm. Gremial</option>
                                <option value="FRANCO">Franco</option>
                                <option value="PENDIENTE">Pendiente</option>
                            </ReportSelectField>
                            {(shiftsFilterObjective || shiftsObjectiveSearch || selectedDetailEmployee || shiftsEmployeeSearch || shiftsFilterTimeFrom || shiftsFilterTimeTo || shiftsFilterStatus) && (
                                <div className="flex items-end md:col-span-2 xl:col-span-3">
                                    <ReportClearButton onClick={clearShiftsFilters} />
                                </div>
                            )}
                        </ReportFilterSection>
                    )}

                    {activeTab === 'PLANIFICADO' && (
                        <>
                            <ReportFilterSection
                                title="Alcance del reporte"
                                subtitle="Todos los clientes, o uno. Objetivo y empleado son opcionales · luego Generar"
                            >
                                <ReportSearchSelect
                                    step="1"
                                    label="Cliente"
                                    searchValue={planClientSearch}
                                    onSearchChange={(v) => {
                                        setPlanClientSearch(v);
                                        if (!v.trim()) {
                                            setPlanQueryClientId('');
                                            setPlanQueryObjectiveId('');
                                            setPlanQueryEmployeeId('');
                                        }
                                    }}
                                    searchPlaceholder="Buscar cliente…"
                                    selectValue={planQueryClientId}
                                    onSelectChange={(v) => {
                                        setPlanQueryClientId(v);
                                        setPlanQueryObjectiveId('');
                                        setPlanQueryEmployeeId('');
                                        setPlanObjectiveSearch('');
                                        setPlanQueryEmployeeSearch('');
                                        const name = planCatalogClients.find((c) => c.id === v)?.name || '';
                                        setPlanClientSearch(name);
                                    }}
                                    disabled={!!planQueryEmployeeId}
                                    searchDisabled={!!planQueryEmployeeId}
                                    emptyLabel={`Todos los clientes (${planCatalogClients.length})`}
                                    hint={planQueryEmployeeId ? undefined : 'Vacío = toda la empresa en el rango de fechas.'}
                                >
                                    {filteredPlanCatalogClients.map((c) => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                </ReportSearchSelect>
                                <ReportSearchSelect
                                    step="2"
                                    label="Objetivo"
                                    searchValue={planObjectiveSearch}
                                    onSearchChange={setPlanObjectiveSearch}
                                    searchPlaceholder="Buscar objetivo…"
                                    selectValue={planQueryObjectiveId}
                                    onSelectChange={(v) => {
                                        setPlanQueryObjectiveId(v);
                                        setPlanQueryEmployeeId('');
                                        setPlanQueryEmployeeSearch('');
                                        const obj = planCatalogObjectives.find((o) => o.id === v);
                                        if (obj) setPlanObjectiveSearch(obj.name);
                                    }}
                                    disabled={!!planQueryEmployeeId}
                                    searchDisabled={!!planQueryEmployeeId}
                                    emptyLabel={
                                        planQueryClientId
                                            ? `Todos los objetivos del cliente (${planCatalogObjectives.length})`
                                            : `Todos los objetivos (${planCatalogObjectives.length})`
                                    }
                                    accentSelect
                                    hint={
                                        planQueryEmployeeId
                                            ? undefined
                                            : planQueryClientId
                                                ? 'Vacío = todos los objetivos de este cliente.'
                                                : 'Vacío = todos. Podés elegir un cliente para acotar.'
                                    }
                                >
                                    {filteredPlanCatalogObjectives.map((o) => (
                                        <option key={o.id} value={o.id}>
                                            {planQueryClientId ? o.name : `${o.clientName} · ${o.name}`}
                                        </option>
                                    ))}
                                </ReportSearchSelect>
                                <ReportSearchSelect
                                    step="3"
                                    label="Empleado"
                                    hint={
                                        planQueryEmployeeId
                                            ? 'Modo legajo: ignora cliente y objetivo en la consulta.'
                                            : planQueryObjectiveId
                                                ? 'Solo guardias vinculados a este objetivo (puesto / experiencia).'
                                                : planQueryClientId
                                                    ? 'Guardias de los objetivos del cliente. Elegí un objetivo para acotar más.'
                                                    : 'Vacío = toda la empresa. Elegí un cliente o un objetivo, o buscá un legajo.'
                                    }
                                    searchValue={planQueryEmployeeSearch}
                                    onSearchChange={setPlanQueryEmployeeSearch}
                                    searchPlaceholder="Nombre o legajo…"
                                    selectValue={planQueryEmployeeId}
                                    onSelectChange={(v) => {
                                        setPlanQueryEmployeeId(v);
                                        if (v) {
                                            setPlanQueryClientId('');
                                            setPlanQueryObjectiveId('');
                                            setPlanClientSearch('');
                                            setPlanObjectiveSearch('');
                                        }
                                    }}
                                    emptyLabel={
                                        planQueryObjectiveId
                                            ? `Todos del objetivo (${filteredPlanCatalogEmployees.length})`
                                            : planQueryClientId
                                                ? `Todos del cliente (${filteredPlanCatalogEmployees.length})`
                                                : 'Todos los guardias (o buscá un legajo)'
                                    }
                                >
                                    {filteredPlanCatalogEmployees.map((e) => (
                                        <option key={e.id} value={e.id}>
                                            {e.legajo ? `${e.legajo} · ` : ''}{e.name}
                                        </option>
                                    ))}
                                </ReportSearchSelect>
                            </ReportFilterSection>
                            {objectiveReport.length > 0 && (
                                <ReportFilterSection title="Refinar resultados" subtitle="Solo en pantalla · sin nueva consulta">
                                    <ReportSelectField
                                        label="Objetivo"
                                        value={planFilterObjective}
                                        onChange={setPlanFilterObjective}
                                        emptyLabel={`Todos (${planDetailMeta.objectiveOptions.length})`}
                                    >
                                        {filteredPlanObjectiveOptions.map((o) => (
                                            <option key={o} value={o}>{o}</option>
                                        ))}
                                    </ReportSelectField>
                                    <ReportSelectField
                                        label="Empleado"
                                        value={planFilterEmployee}
                                        onChange={setPlanFilterEmployee}
                                        emptyLabel={`Todos (${planDetailMeta.employeeOptions.length})`}
                                    >
                                        {filteredPlanEmployeeOptions.map((e) => (
                                            <option key={e} value={e}>{e}</option>
                                        ))}
                                    </ReportSelectField>
                                    <div className="flex flex-col gap-1.5">
                                        <span className={RPT_FIELD_LABEL}>Día puntual</span>
                                        <input type="date" value={planFilterDate} onChange={e => setPlanFilterDate(e.target.value)} className={RPT_INPUT}/>
                                    </div>
                                </ReportFilterSection>
                            )}
                            {(planQueryClientId || planQueryObjectiveId || planQueryEmployeeId || planFilterObjective || planFilterEmployee || planFilterDate) && (
                                <div className="flex justify-end">
                                    <ReportClearButton onClick={clearPlanQuery} label="Limpiar selección" />
                                </div>
                            )}
                        </>
                    )}

                    {activeTab === 'OBJECTIVE' && (
                        <ReportFilterSection
                            title="Filtros por objetivo"
                            subtitle="Acotan la consulta al generar (recomendado: un cliente u objetivo). Sin filtro = planta por mes."
                        >
                            <ReportSearchSelect
                                step="1"
                                label="Cliente"
                                searchValue={objFilterClientSearch}
                                onSearchChange={(v) => {
                                    setObjFilterClientSearch(v);
                                    if (objFilterClient && !String(objFilterClient).toLowerCase().includes(v.trim().toLowerCase())) {
                                        setObjFilterClient('');
                                    }
                                }}
                                searchPlaceholder="Buscar cliente…"
                                selectValue={objFilterClient}
                                onSelectChange={(v) => {
                                    setObjFilterClient(v);
                                    if (v) setObjFilterClientSearch(v);
                                    setObjFilterName('');
                                    setObjFilterNameSearch('');
                                }}
                                emptyLabel={`Todos los clientes (${filteredObjCatalogClientNames.length})`}
                                hint={
                                    objectiveReport.length === 0
                                        ? 'Catálogo CRM (sin duplicar razón social). Generá el reporte para acotar al período.'
                                        : undefined
                                }
                            >
                                {filteredObjCatalogClientNames.map((c) => (
                                    <option key={normClientName(c)} value={c}>{c}</option>
                                ))}
                            </ReportSearchSelect>
                            <ReportSearchSelect
                                step="2"
                                label="Objetivo"
                                searchValue={objFilterNameSearch}
                                onSearchChange={setObjFilterNameSearch}
                                searchPlaceholder={
                                    objFilterClient || objFilterClientSearch.trim()
                                        ? 'Buscar objetivo de este cliente…'
                                        : 'Buscar objetivo…'
                                }
                                selectValue={objFilterName}
                                onSelectChange={(v) => {
                                    setObjFilterName(v);
                                    if (v) setObjFilterNameSearch(v);
                                }}
                                emptyLabel={
                                    objFilterClient
                                        ? `Todos los de ${objFilterClient} (${filteredObjNamesForClient.length})`
                                        : `Todos los objetivos (${filteredObjNamesForClient.length})`
                                }
                                hint={
                                    (objFilterClient || objFilterClientSearch.trim()) && filteredObjNamesForClient.length === 0
                                        ? 'Sin objetivos para este cliente'
                                        : undefined
                                }
                            >
                                {filteredObjNamesForClient.map((n) => (
                                    <option key={n} value={n}>{n}</option>
                                ))}
                            </ReportSearchSelect>
                            {(objFilterClient || objFilterClientSearch || objFilterName || objFilterNameSearch) && (
                                <div className="flex items-end">
                                    <ReportClearButton onClick={() => {
                                        setObjFilterClient('');
                                        setObjFilterClientSearch('');
                                        setObjFilterName('');
                                        setObjFilterNameSearch('');
                                    }} />
                                </div>
                            )}
                        </ReportFilterSection>
                    )}

                    {activeTab === 'AUDIT' && auditLogs.length > 0 && (
                        <ReportFilterSection title="Auditoría" subtitle="Filtrar por actor">
                            <ReportSearchSelect
                                label="Actor"
                                searchValue={auditActorSearch}
                                onSearchChange={setAuditActorSearch}
                                searchPlaceholder="Buscar actor…"
                                selectValue={auditFilterActor}
                                onSelectChange={(v) => {
                                    setAuditFilterActor(v);
                                    if (v) setAuditActorSearch(v);
                                }}
                                emptyLabel="Todos los actores"
                            >
                                {[...new Set(auditLogs.map((l: any) => l.actorName || 'Sistema').filter(Boolean))].sort()
                                    .filter((a) => !auditActorSearch.trim() || a.toLowerCase().includes(auditActorSearch.trim().toLowerCase()))
                                    .map((a) => (
                                        <option key={a} value={a}>{a}</option>
                                    ))}
                            </ReportSearchSelect>
                        </ReportFilterSection>
                    )}

                    <div className="w-full flex flex-col lg:flex-row gap-4 items-stretch lg:items-end border-t border-slate-100 dark:border-slate-700 pt-4">
                    <div className="flex-1 min-w-[220px]">
                        <label htmlFor="rpt-publish-filter" className={RPT_FIELD_LABEL}>Cronograma</label>
                        <select
                            id="rpt-publish-filter"
                            value={publishFilter}
                            onChange={e => setPublishFilter(e.target.value as ReportPublishFilter)}
                            className={`${RPT_SELECT} mt-1.5`}
                        >
                            <option value="all">Todos (publicados + borrador draft)</option>
                            <option value="published">Solo publicados (liquidación oficial)</option>
                            <option value="unpublished">Solo borrador / no publicados</option>
                        </select>
                        <label className="flex items-center gap-2 cursor-pointer mt-1.5 select-none group">
                            <div
                                onClick={() => setUsePlannedHours(v => !v)}
                                className={`w-8 h-4 rounded-full transition-colors flex-shrink-0 flex items-center px-0.5 ${usePlannedHours ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'}`}
                            >
                                <div className={`w-3 h-3 rounded-full bg-white shadow transition-transform ${usePlannedHours ? 'translate-x-4' : 'translate-x-0'}`}/>
                            </div>
                            <span className={`text-[10px] font-bold transition-colors ${usePlannedHours ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'}`}>Usar horas planificadas (sin fichada real)</span>
                        </label>
                    </div>
                    <button
                        type="button"
                        onClick={handleGenerateReport}
                        disabled={loading}
                        className="h-11 px-8 rounded-2xl bg-slate-900 dark:bg-indigo-600 text-white font-black text-xs uppercase tracking-wide hover:bg-slate-800 dark:hover:bg-indigo-500 transition-colors shadow-lg shrink-0 disabled:opacity-70 disabled:cursor-wait"
                    >
                        {loading
                            ? `Procesando… ${loadingProgress?.pct ?? 0}%`
                            : 'Generar reporte'}
                    </button>
                    </div>
                </ContentCard>

                {/* ── KPI Resumen Ejecutivo ── */}
                {(employeeReport.length > 0 || objectiveReport.length > 0) && (() => {
                    const sumEmp = (key: string) =>
                        employeeReport.reduce((a, c) => a + (Number((c as any)[key]) || 0), 0);
                    const sumObj = (key: string) =>
                        objectiveReport.reduce((a, c) => a + (Number((c as any)[key]) || 0), 0);
                    // En Objetivos los KPI miran objectiveReport (sin RET de otros lados).
                    // En Empleado/Liquidación siguen el libro por legajo.
                    const fromObj = activeTab === 'OBJECTIVE';
                    const planCob = fromObj ? sumObj('horasCobertura') : sumEmp('horasCobertura');
                    const planFuera = fromObj ? sumObj('horasDespliegue') : sumEmp('horasDespliegue');
                    const realCob = fromObj ? sumObj('horasRealesCobertura') : sumEmp('horasRealesCobertura');
                    const realFuera = fromObj ? sumObj('horasRealesDespliegue') : sumEmp('horasRealesDespliegue');
                    // Fallback si el reporte se generó antes del split
                    const planTotalFallback = fromObj
                        ? (sumObj('horasTeoricas') || sumObj('total'))
                        : (sumEmp('horasTeoricas') || sumEmp('total'));
                    const realTotalFallback = fromObj ? sumObj('horasReales') : sumEmp('horasReales');
                    const planCobShow = planCob > 0 || planFuera > 0 ? planCob : planTotalFallback;
                    const realCobShow = realCob > 0 || realFuera > 0 ? realCob : realTotalFallback;

                    const kpis =
                        activeTab === 'EMPLOYEE'
                            ? [
                                  {
                                      label: 'Legajos',
                                      value: employeeReport.length,
                                      sub: liqQueryEmployeeId ? 'consulta individual' : 'en el período',
                                      icon: '👤',
                                      color: 'from-indigo-500 to-indigo-600',
                                  },
                                  {
                                      label: 'Plan cobertura',
                                      value: planCobShow.toFixed(1),
                                      sub: 'hs teóricas (sin RET/REF/ESC)',
                                      icon: '🕐',
                                      color: 'from-sky-500 to-sky-600',
                                  },
                                  {
                                      label: 'Fuera cob.',
                                      value: planFuera.toFixed(1),
                                      sub: 'REF/ESC + ref. RET (libro)',
                                      icon: '📦',
                                      color: 'from-amber-500 to-amber-600',
                                  },
                                  {
                                      label: 'Reales cob.',
                                      value: realCobShow.toFixed(1),
                                      sub: 'trabajadas cobertura',
                                      icon: '✅',
                                      color: 'from-emerald-500 to-emerald-600',
                                  },
                                  {
                                      label: 'Reales fuera',
                                      value: realFuera.toFixed(1),
                                      sub: 'REF/ESC fichadas (RET stand-by=0)',
                                      icon: '📤',
                                      color: 'from-teal-500 to-teal-600',
                                  },
                                  {
                                      label: 'Al 50%',
                                      value: sumEmp('extra50').toFixed(1),
                                      sub: 'excedente CCT',
                                      icon: '⚡',
                                      color: 'from-orange-500 to-orange-600',
                                  },
                              ]
                            : [
                                  {
                                      label: 'Empleados',
                                      value: employeeReport.length,
                                      sub: `${employeeReport.reduce((a, c) => a + (c.shiftsTotal ?? c.shifts ?? 0), 0)} turnos`,
                                      icon: '👤',
                                      color: 'from-indigo-500 to-indigo-600',
                                  },
                                  {
                                      label: 'Plan cobertura',
                                      value: planCobShow.toFixed(1),
                                      sub: 'hs teóricas (sin RET/REF/ESC)',
                                      icon: '🕐',
                                      color: 'from-sky-500 to-sky-600',
                                  },
                                  {
                                      label: 'Fuera cob.',
                                      value: planFuera.toFixed(1),
                                      sub: fromObj ? 'Ext+Adel+FT+RET→turno (caja)' : 'RET + REF + ESC teóricas',
                                      icon: '📦',
                                      color: 'from-amber-500 to-amber-600',
                                  },
                                  {
                                      label: 'Reales cob.',
                                      value: realCobShow.toFixed(1),
                                      sub: 'horas fichadas cobertura (en vivo)',
                                      icon: '✅',
                                      color: 'from-emerald-500 to-emerald-600',
                                  },
                                  {
                                      label: 'Reales fuera',
                                      value: realFuera.toFixed(1),
                                      sub: fromObj ? 'caja usada fichada (Ext/Adel/FT/RET→turno)' : 'REF/ESC fichadas (RET stand-by=0)',
                                      icon: '📤',
                                      color: 'from-teal-500 to-teal-600',
                                  },
                                  {
                                      label: 'Objetivos',
                                      value: objectiveReport.length,
                                      sub: 'en el período',
                                      icon: '🏢',
                                      color: 'from-violet-500 to-violet-600',
                                  },
                              ];

                    return (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-2">
                            {kpis.map((kpi) => (
                                <div
                                    key={kpi.label}
                                    className="relative overflow-hidden bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 p-4 shadow-sm"
                                >
                                    <div className={`absolute inset-0 bg-gradient-to-br ${kpi.color} opacity-5 dark:opacity-10`} />
                                    <div className="relative flex items-start gap-3">
                                        <div className="text-2xl leading-none mt-0.5">{kpi.icon}</div>
                                        <div>
                                            <p className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                                                {kpi.label}
                                            </p>
                                            <p className="text-2xl font-black text-slate-800 dark:text-white leading-tight">
                                                {kpi.value}
                                            </p>
                                            <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">{kpi.sub}</p>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    );
                })()}

                {activeTab === 'EMPLOYEE' && renderEmployeeTable()}
                {activeTab === 'SHIFTS' && renderShiftsDetailTable()}
                {activeTab === 'OBJECTIVE' && renderObjectiveTable()}
                {activeTab === 'PLANIFICADO' && renderPlanificadoTable()}

                {activeTab === 'SERVICIOS' && (() => {
                    // Normaliza con toYyyyMmDd para manejar strings, Timestamps y objetos {seconds}
                    const isVigenteEnPeriodo = (s: any): boolean => {
                        const sd = toYyyyMmDd(s.startDate);
                        const ed = toYyyyMmDd(s.endDate);
                        if (!sd && !ed) return false;
                        const start = sd || '1970-01-01';
                        const end   = ed || '2099-12-31';
                        return start <= dateRange.end && end >= dateRange.start;
                    };
                    const q = svcSearch.toLowerCase().trim();
                    // Base: contratos vigentes en el período seleccionado, deduplicados por objectiveId
                    // (Firestore puede tener varios docs por objetivo; se queda con el de startDate más reciente)
                    const enPeriodoRaw = svcReportData.filter(isVigenteEnPeriodo);
                    const dedupeMap = new Map<string, any>();
                    enPeriodoRaw.forEach((s: any) => {
                        // Datos ya filtrados por empresa → clientName+objectiveName une duplicados del mismo objetivo
                        const key = `${(s.clientName || '').toLowerCase().trim()}_${(s.objectiveName || '').toLowerCase().trim()}`;
                        const prev = dedupeMap.get(key);
                        const sDate = toYyyyMmDd(s.startDate) || '';
                        const pDate = prev ? (toYyyyMmDd(prev.startDate) || '') : '';
                        const sPosCount = (s.positions || []).length;
                        const pPosCount = prev ? (prev.positions || []).length : 0;
                        if (!prev || sDate > pDate || (sDate === pDate && sPosCount > pPosCount)) {
                            dedupeMap.set(key, s);
                        }
                    });
                    const enPeriodo = Array.from(dedupeMap.values());
                    const filtered = enPeriodo
                        .filter((s: any) => {
                            if (q && !(s.clientName||'').toLowerCase().includes(q) && !(s.objectiveName||'').toLowerCase().includes(q)) return false;
                            if (svcStatusFilter === 'active' && !isSlaContractActive(s.status)) return false;
                            if (svcStatusFilter === 'inactive' && isSlaContractActive(s.status)) return false;
                            return true;
                        })
                        .sort((a: any, b: any) => {
                            const cn = (a.clientName || '').localeCompare(b.clientName || '', 'es');
                            if (cn !== 0) return cn;
                            return (a.objectiveName || '').localeCompare(b.objectiveName || '', 'es');
                        });
                    const kpiScope = filtered;
                    const totalActivos = kpiScope.filter((s: any) => isSlaContractActive(s.status)).length;
                    const totalInactivos = kpiScope.filter((s: any) => !isSlaContractActive(s.status)).length;
                    const totalConRot = kpiScope.filter((s: any) => (s.serviceRotations?.length ?? 0) > 0).length;
                    const totalConCond = kpiScope.filter((s: any) => (s.serviceRules?.length ?? 0) > 0).length;
                    const filterActive = !!q || svcStatusFilter !== 'all';
                    return (
                        <div className="space-y-4">
                            {/* KPIs — siguen búsqueda / estado (misma base que la grilla y el PDF) */}
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                                {[
                                    { label: 'Total servicios', value: kpiScope.length, color: '#4f46e5' },
                                    { label: 'Activos', value: totalActivos, color: '#059669' },
                                    { label: 'Inactivos', value: totalInactivos, color: '#64748b' },
                                    { label: 'Con rotaciones', value: totalConRot, color: '#d97706' },
                                    { label: 'Con condiciones', value: totalConCond, color: '#7c3aed' },
                                ].map(({ label, value, color }) => (
                                    <ContentCard key={label} className="!p-4">
                                        <p className="text-[9px] font-black uppercase text-slate-400 tracking-wide mb-1">{label}</p>
                                        <p className="text-2xl font-black" style={{ color }}>{value}</p>
                                        {filterActive && (
                                            <p className="text-[9px] font-bold text-slate-400 mt-0.5">
                                                del filtro · {enPeriodo.length} en período
                                            </p>
                                        )}
                                    </ContentCard>
                                ))}
                            </div>
                            {/* Filtros */}
                            <ContentCard className="!p-3 flex flex-wrap gap-3 items-center">
                                <div className="relative flex-1 min-w-[180px]">
                                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
                                    <input type="text" placeholder="Buscar cliente u objetivo..." value={svcSearch} onChange={e => setSvcSearch(e.target.value)}
                                        className="w-full pl-8 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-white placeholder-slate-400 outline-none focus:border-indigo-400"/>
                                </div>
                                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
                                    {(['all', 'active', 'inactive'] as const).map(v => (
                                        <button key={v} onClick={() => setSvcStatusFilter(v)}
                                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase transition-all ${svcStatusFilter === v ? 'bg-white dark:bg-slate-700 text-indigo-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}>
                                            {v === 'all' ? 'Todos' : v === 'active' ? '● Activos' : '○ Inactivos'}
                                        </button>
                                    ))}
                                </div>
                                <span className="text-[10px] font-black text-slate-400 uppercase">{filtered.length} resultado{filtered.length !== 1 ? 's' : ''}</span>
                                <button
                                    type="button"
                                    disabled={filtered.length === 0 || svcReportLoading}
                                    onClick={() => {
                                        try {
                                            const filterParts: string[] = [];
                                            if (svcStatusFilter === 'active') filterParts.push('solo activos');
                                            if (svcStatusFilter === 'inactive') filterParts.push('solo inactivos');
                                            if (svcSearch.trim()) filterParts.push(`búsqueda "${svcSearch.trim()}"`);
                                            exportServiciosReportPdf({
                                                rows: filtered,
                                                empresaName: (empresa as any)?.name || 'COSP',
                                                periodLabel: `${dateRange.start} a ${dateRange.end}`,
                                                filterLabel: filterParts.length ? filterParts.join(' · ') : 'sin filtros adicionales',
                                            });
                                            toast.success('PDF de servicios descargado');
                                        } catch (e) {
                                            toast.error(e instanceof Error ? e.message : 'No se pudo generar el PDF');
                                        }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wide hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                                    title="Descargar PDF membretado (totales por cliente)"
                                >
                                    <Download size={13}/> PDF
                                </button>
                            </ContentCard>
                            {/* Tabla */}
                            <ContentCard padding={false} className="overflow-hidden">
                                {svcReportLoading ? (
                                    <div className="flex items-center justify-center py-16 text-slate-400">
                                        <RotateCw size={18} className="animate-spin mr-2"/> Cargando contratos…
                                    </div>
                                ) : filtered.length === 0 ? (
                                    <div className="flex items-center justify-center py-16 text-slate-400 text-sm font-bold">Sin resultados</div>
                                ) : (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs text-left">
                                            <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 font-black uppercase text-[10px]">
                                                <tr>
                                                    <th className="p-3 pl-4">Estado</th>
                                                    <th className="p-3">Cliente</th>
                                                    <th className="p-3">Objetivo</th>
                                                    <th className="p-3">Desde</th>
                                                    <th className="p-3">Hasta</th>
                                                    <th className="p-3">Puestos</th>
                                                    <th className="p-3">Cobertura</th>
                                                    <th className="p-3">Hs/mes</th>
                                                    <th className="p-3 text-center">Rotaciones</th>
                                                    <th className="p-3 text-center">Condiciones</th>
                                                    <th className="p-3 text-center">Cond. auto</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                                {filtered.map((s: any) => {
                                                    const active = isSlaContractActive(s.status);
                                                    const posCount = (s.positions || []).length;
                                                    const hasRot = (s.serviceRotations?.length ?? 0) > 0;
                                                    const hasCond = (s.serviceRules?.length ?? 0) > 0;
                                                    const hasCumplir = (s.serviceRotations || []).some((r: any) => r.cumplirCondicion);
                                                    const coverageTypes = [...new Set<string>((s.positions || []).map((p: any) => String(p.coverageType || '24hs')))];
                                                    const coverageLabel = coverageTypes.length === 1 ? coverageTypes[0] : 'Mixto';
                                                    return (
                                                        <tr key={s.id} onClick={() => setSvcDetailItem(s)} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 cursor-pointer">
                                                            <td className="p-3 pl-4">
                                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-slate-100 text-slate-400 dark:bg-slate-700 dark:text-slate-500'}`}>
                                                                    {active ? 'Activo' : 'Inactivo'}
                                                                </span>
                                                            </td>
                                                            <td className="p-3 font-bold text-slate-700 dark:text-slate-200 max-w-[150px] truncate">{s.clientName || '—'}</td>
                                                            <td className="p-3 text-slate-600 dark:text-slate-300 max-w-[150px] truncate">{s.objectiveName || '—'}</td>
                                                            <td className="p-3 font-mono text-slate-500">{s.startDate || '—'}</td>
                                                            <td className="p-3 font-mono text-slate-500">{s.endDate || '—'}</td>
                                                            <td className="p-3 font-bold text-slate-700 dark:text-slate-200">{posCount}</td>
                                                            <td className="p-3">
                                                                <span className="px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded text-[9px] font-black uppercase">{coverageLabel}</span>
                                                            </td>
                                                            <td className="p-3 font-bold text-slate-700 dark:text-slate-200 tabular-nums">{s.totalMonthlyHours ?? '—'}</td>
                                                            <td className="p-3 text-center">
                                                                {hasRot
                                                                    ? <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-black text-[10px]"><Zap size={11}/>{s.serviceRotations.length}</span>
                                                                    : <Minus size={12} className="text-slate-300 mx-auto"/>}
                                                            </td>
                                                            <td className="p-3 text-center">
                                                                {hasCond
                                                                    ? <span className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 font-black text-[10px]"><CheckCircle2 size={11}/>{s.serviceRules.length}</span>
                                                                    : <Minus size={12} className="text-slate-300 mx-auto"/>}
                                                            </td>
                                                            <td className="p-3 text-center">
                                                                {hasCumplir
                                                                    ? <span className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-400 font-black text-[10px]"><CheckCircle2 size={11}/>sí</span>
                                                                    : <Minus size={12} className="text-slate-300 mx-auto"/>}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </ContentCard>
                            {/* Modal detalle de servicio */}
                            {svcDetailItem && (() => {
                            const d = svcDetailItem;
                            const active = isSlaContractActive(d.status);
                            const positions: any[] = d.positions || [];
                            const rotations: any[] = d.serviceRotations || [];
                            const rules: any[] = d.serviceRules || [];
                            const shiftBadge = (code: string) => (
                                <span key={code} className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded text-[9px] font-black uppercase">{code}</span>
                            );
                            return (
                                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setSvcDetailItem(null)}>
                                    <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
                                        {/* Header */}
                                        <div className="flex items-start justify-between p-5 border-b border-slate-100 dark:border-slate-800">
                                            <div>
                                                <div className="flex items-center gap-2 mb-1">
                                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' : 'bg-slate-100 text-slate-400 dark:bg-slate-700 dark:text-slate-500'}`}>
                                                        {active ? 'Activo' : 'Inactivo'}
                                                    </span>
                                                    <span className="text-[10px] font-black uppercase text-slate-400 tracking-wide">{d.startDate} → {d.endDate}</span>
                                                </div>
                                                <h2 className="text-base font-black text-slate-800 dark:text-white">{d.clientName || '—'}</h2>
                                                <p className="text-sm text-slate-500 dark:text-slate-400 font-bold">{d.objectiveName || '—'}</p>
                                            </div>
                                            <button onClick={() => setSvcDetailItem(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 font-black text-xl leading-none mt-1">✕</button>
                                        </div>
                                        <div className="p-5 space-y-5">
                                            {/* Puestos */}
                                            <section>
                                                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-2">Puestos ({positions.length})</h3>
                                                {positions.length === 0
                                                    ? <p className="text-xs text-slate-400 italic">Sin puestos definidos</p>
                                                    : (
                                                        <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
                                                            <table className="w-full text-xs text-left">
                                                                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 font-black uppercase text-[9px]">
                                                                    <tr>
                                                                        <th className="p-2 pl-3">Nombre</th>
                                                                        <th className="p-2 text-center">Cant.</th>
                                                                        <th className="p-2">Cobertura</th>
                                                                        <th className="p-2">Días activos</th>
                                                                        <th className="p-2">Turnos permitidos</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                                                    {positions.map((p: any, i: number) => (
                                                                        <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                                            <td className="p-2 pl-3 font-bold text-slate-700 dark:text-slate-200">{p.name || `Puesto ${i+1}`}</td>
                                                                            <td className="p-2 text-center font-black text-slate-600 dark:text-slate-300">{p.quantity ?? p.qty ?? 1}</td>
                                                                            <td className="p-2">
                                                                                <span className="px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded text-[9px] font-black uppercase">{p.coverageType || '24hs'}</span>
                                                                            </td>
                                                                            <td className="p-2 text-slate-500 dark:text-slate-400">{Array.isArray(p.activeDays) ? p.activeDays.join(', ') : (p.activeDays || 'Todos')}</td>
                                                                            <td className="p-2">
                                                                                <div className="flex flex-wrap gap-1">
                                                                                    {Array.isArray(p.allowedShiftTypes) && p.allowedShiftTypes.length > 0
                                                                                        ? p.allowedShiftTypes.map((c: any) => shiftBadge(typeof c === 'string' ? c : (c.code || c.name || '?')))
                                                                                        : <span className="text-slate-300 text-[9px]">—</span>}
                                                                                </div>
                                                                            </td>
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    )}
                                            </section>
                                            {/* Rotaciones */}
                                            <section>
                                                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-2">Rotaciones ({rotations.length})</h3>
                                                {rotations.length === 0
                                                    ? <p className="text-xs text-slate-400 italic">Sin rotaciones configuradas</p>
                                                    : (
                                                        <div className="space-y-2">
                                                            {rotations.map((r: any, ri: number) => {
                                                                const entries: any[] = r.entries || r.rotationEntries || [];
                                                                return (
                                                                    <div key={ri} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
                                                                        <div className="flex items-center gap-2 mb-2">
                                                                            <span className="text-[10px] font-black text-amber-600 dark:text-amber-400 uppercase">{r.name || `Rotación ${ri+1}`}</span>
                                                                            {r.mode && <span className="px-1.5 py-0.5 bg-amber-50 dark:bg-amber-900/20 text-amber-600 rounded text-[9px] font-black uppercase">{r.mode}</span>}
                                                                            {r.cumplirCondicion && <span className="px-1.5 py-0.5 bg-teal-50 dark:bg-teal-900/20 text-teal-600 dark:text-teal-400 rounded text-[9px] font-black uppercase">Aplica condición</span>}
                                                                            {r.active === false && <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-400 rounded text-[9px] font-black uppercase">Inactiva</span>}
                                                                        </div>
                                                                        {entries.length > 0 && (
                                                                            <div className="flex flex-wrap gap-1.5">
                                                                                {entries.map((e: any, ei: number) => (
                                                                                    <div key={ei} className="flex items-center gap-1 bg-slate-50 dark:bg-slate-800 rounded-lg px-2 py-1">
                                                                                        <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">{e.employeeName || e.name || e.employeeId || `Emp.${ei+1}`}</span>
                                                                                        {e.shiftCode && shiftBadge(typeof e.shiftCode === 'string' ? e.shiftCode : (e.shiftCode.code || e.shiftCode.name || '?'))}
                                                                                    </div>
                                                                                ))}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                            </section>
                                            {/* Condiciones / Reglas */}
                                            <section>
                                                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-2">Condiciones ({rules.length})</h3>
                                                {rules.length === 0
                                                    ? <p className="text-xs text-slate-400 italic">Sin condiciones configuradas</p>
                                                    : (
                                                        <div className="space-y-2">
                                                            {rules.map((rule: any, rui: number) => (
                                                                <div key={rui} className="rounded-xl border border-violet-100 dark:border-violet-900/30 bg-violet-50/50 dark:bg-violet-900/10 p-3">
                                                                    <div className="flex items-start gap-2">
                                                                        <CheckCircle2 size={13} className="text-violet-500 mt-0.5 shrink-0"/>
                                                                        <div className="text-[11px] leading-relaxed">
                                                                            {rule.description && <p className="font-bold text-slate-700 dark:text-slate-200 mb-1">{rule.description}</p>}
                                                                            {rule.trigger && <p className="text-slate-500 dark:text-slate-400"><span className="font-black text-violet-600 dark:text-violet-400">SI</span> {rule.trigger}</p>}
                                                                            {rule.action && <p className="text-slate-500 dark:text-slate-400"><span className="font-black text-teal-600 dark:text-teal-400">ENTONCES</span> {rule.action}</p>}
                                                                            {!rule.description && !rule.trigger && !rule.action && (
                                                                                <pre className="text-[10px] text-slate-400 font-mono whitespace-pre-wrap">{JSON.stringify(rule, null, 2)}</pre>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                            </section>
                                        </div>
                                    </div>
                                </div>
                            );
                            })()}
                        </div>
                    );
                })()}

                {activeTab === 'AUDIT' && (
                    <ContentCard padding={false} className="overflow-hidden">
                        {auditLogs.length > 0 && auditFilterActor && (
                            <div className="px-4 py-2 border-b bg-indigo-50 dark:bg-indigo-900/20 flex items-center gap-2 text-xs">
                                <span className="font-black text-slate-500 uppercase">Filtrando por:</span>
                                <span className="font-bold text-indigo-700 bg-white border border-indigo-200 px-2 py-0.5 rounded">{auditFilterActor}</span>
                                <button onClick={() => setAuditFilterActor('')} className="ml-auto text-rose-500 hover:text-rose-700 font-black">&#x2715; Limpiar</button>
                            </div>
                        )}
                        <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px]">
                                <tr><th className="p-4">Fecha</th><th className="p-4">Actor</th><th className="p-4">Acci&#xf3;n</th><th className="p-4">Detalle</th></tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                {auditLogs
                                    .filter((log: any) => {
                                        const actor = log.actorName || 'Sistema';
                                        if (auditFilterActor && actor !== auditFilterActor) return false;
                                        if (!auditFilterActor && auditActorSearch.trim() && !actor.toLowerCase().includes(auditActorSearch.trim().toLowerCase())) return false;
                                        return true;
                                    })
                                    .map((log: any) => (
                                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                                        <td className="p-4"><p className="font-bold">{formatDate(log.timestamp)}</p><p className="text-xs text-slate-400">{formatTime(log.timestamp)}</p></td>
                                        <td className="p-4 font-bold text-indigo-600">{log.actorName || 'Sistema'}</td>
                                        <td className="p-4"><span className="px-2 py-1 bg-slate-100 dark:bg-slate-700 rounded text-[10px] font-black uppercase text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600">{DICTIONARY[log.action] || log.action}</span></td>
                                        <td className="p-4 text-xs text-slate-500 truncate max-w-xs">{typeof log.details === 'string' ? log.details : JSON.stringify(log.details)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </ContentCard>
                )}

                {renderDetailModal()}
                </div>
            </PageShell>
        </DashboardLayout>
    );
}
