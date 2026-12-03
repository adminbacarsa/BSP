import './bootstrap-env';
import * as functions from 'firebase-functions/v1';
import { onCall as onCallV2, HttpsError as HttpsErrorV2 } from 'firebase-functions/v2/https';
import { onSchedule as onScheduleV2 } from 'firebase-functions/v2/scheduler';
import { onDocumentWritten as onDocumentWrittenV2, onDocumentUpdated as onDocumentUpdatedV2 } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { bindGuardDevice, rethrowBindGuardDeviceError } from './auth/bindGuardDevice';
import { activateAndSetPasswordHandler } from './eventuales/activarAccesoEventual';
import { runBackup, resolveDriveBackupFolderId, syncDriveBackups, deleteDriveBackup, getBackupDb } from './backup/backup.service';
import { shouldScopeQueriesToEmpresa } from './assistant/assistantEmpresaScope';
import { runRestore, runRestoreFromStorage, RestoreMode } from './backup/restore.service';
import { assertRestoreRequestAllowed, executeRestoreJob, RestoreRequestPayload } from './backup/restore-job.runner';
import {
  assertMigrateEmpresaRequestAllowed,
  executeEmpresaMigrateJob,
  MigrateEmpresaRequestPayload,
} from './backup/migrate-job.runner';
import { runEmpresaMigrate, serializeIdMaps, deserializeIdMaps } from './backup/empresa-migrate.service';
import {
  assertBackupCallableAllowed,
  normalizeBackupRole,
  resolveBackupCaller,
  isSuperAdminBackupRole,
  isAdminBackupRole,
} from './backup/backup-auth.util';
import { createNestApp } from './main';
import { iniciarCascadaCobertura, simularRespuestasConvocatorias } from './coverage/convocatoriasCobertura';
import { retainOutgoingForGap, releaseInvalidRetentionsRun, syncRetentionVinculoOnTurnoWrite } from './coverage/coverageRetention';
import { skipAbsencePipelineForShift } from './coverage/coverageTraceShift';
import { turnoCortadoConPresencia } from './common/turnoCortado';
import { isEventoShift } from './eventos/eventoCoverage';
import { ObjectiveOperationCache, simulableShiftSkipReasonResolved } from './common/simulableShift';
import { loadObjectiveIdsExcluidos, turnoFueraDeCentroDeControl } from './common/excluirDeOperacion';
import { isExtraNonReliefShift, isReliefEligibleShift } from './common/reliefEligibility';
import { arPlanificacionEstadoKey } from './common/arClock';
import { guardFirstName } from './common/pushGreeting';
import { MailNotConfiguredError, replyToFromEmpresa, resolveSmtpAuth, sendSystemMail, verifySmtp } from './common/mailer';
import { releaseTraceAbsencesRun } from './coverage/releaseTraceAbsences';
import { markShiftAbsent } from './attendance/markShiftAbsent';
import { clampLateEtaMinutes, isProvisionalLateAbsence, lateAbsenceDeadlineMs } from './attendance/lateAbsenceWindow';
import { isAutoAbsenceSpanPlausible } from './attendance/autoAbsenceEligibility';
import { isRetShift, isZeroDurationShift } from './common/retShift';
import { openLateAbsenceVacancy } from './attendance/openLateAbsenceVacancy';
import { cancelLlegadaTardeConvocatorias } from './attendance/cancelLlegadaTardeConvocatorias';
import { applyLateReliefNoticeToOutgoing } from './fichajes/relevoNotifications';
import { runConvocadoAbsentPass } from './attendance/convocadoAbsentPass';
import { runConvocadoFollowUp } from './attendance/convocadoFollowUp';
import { revertConvocadoFalseAbsencesRun } from './attendance/revertConvocadoFalseAbsences';
import { revertirAusenciaShift } from './attendance/revertirAusencia';
import { loadPositionHasContinuity, positionHasContinuityFromSlaDoc } from './coverage/positionHasContinuity';
import { shouldSuppressCcAutoAlerts } from './ops/opsManualMode';
import { sesionOperadorCallable } from './ops/sesionOperadorHandler';
import { resolvePanelPermissionsCallable, resolveStaffProfileCallable } from './ops/resolveStaffProfileHandler';
import { runAutoCompletarTurnosPass } from './scheduling/autoCompletarTurnosCore';
import { processEarlyWithdrawal } from './coverage/earlyWithdrawalCore';
import { runSlaUnplannedGapPass } from './coverage/slaUnplannedGapPass';
import { runDetectPublishedSlaGaps } from './coverage/detectPublishedSlaGaps';
import { INestApplicationContext } from '@nestjs/common';

// Servicios expuestos por NestJS
import { SchedulingService } from './scheduling/scheduling.service';
import { AuthService } from './auth/auth.service';
import { DataManagementService } from './data-management/data-management.service';
import { AuditService } from './scheduling/audit.service';
import { ClientService } from './data-management/client.service';
import { EmployeeService } from './data-management/employee.service';
import { SystemUserService } from './data-management/system-user.service';
import { AbsenceService } from './data-management/absence.service';
import { loadCentroControlState } from './ops/centroControlGuard';
import { PatternService } from './scheduling/pattern.service';
import { LaborAgreementService } from './data-management/labor-agreement.service';

// Interfaces
import { EmployeeRole } from './common/interfaces/employee.interface';
import { runPlatformAssistant, type AssistantChatPayload } from './assistant/runPlatformAssistant';
import {
  ejecutarExtenderJornada,
  ejecutarCubrirAusencia,
  ejecutarCrearTurnoRefuerzo,
  ejecutarConfirmarPresencia,
  ejecutarRegistrarAusencia,
  ejecutarCerrarTurno,
  ejecutarPlanificarObjetivoMes,
  type AgentActionPayload,
} from './assistant/assistantWriteActions';
import {
  classifyAssistantOutcome,
  extractLastUserQuestion,
  writeAssistantInteractionLog,
} from './assistant/assistantInteractionLog';
import { runPlanningGeminiOptimize, type GeminiRespuesta } from './assistant/planningGeminiServer';
import { runAutoScheduleHandler } from './scheduling/runAutoSchedule';
import { runAjustarCronoHandler } from './scheduling/runAjustarCrono';
import { runEquilibrarCronoHandler } from './scheduling/runEquilibrarCrono';
import { ymCordobaParts, planificacionEstadoLookupDocIds } from './assistant/planificacionEstadoKeys';
import { CcObjectiveMonthGate } from './ops/ccTurnoEligibility';
import { runModoDemoForEmpresa } from './ops/modoDemoRun';
import { lookupClientByCuitHandler } from './afip/lookupClientByCuitHandler';
import {
  getEmpresaAfipConfigHandler,
  saveEmpresaAfipCredentialsHandler,
} from './afip/empresaAfipCredentialsHandler';
import {
  getMobileAppConfigHandler,
  saveMobileAppConfigHandler,
  syncMobileAppEasEnvHandler,
  triggerMobileAppPreviewBuildHandler,
  refreshMobileAppBuildStatusHandler,
} from './mobileApp/mobileAppHandlers';

// Inicialización de Firebase Admin
if (!admin.apps.length) {
  admin.initializeApp();
}
admin.firestore().settings({ ignoreUndefinedProperties: true });

let nestApp: INestApplicationContext;

async function getService<T>(service: new (...args: any[]) => T): Promise<T> {
  if (!nestApp) {
    nestApp = await createNestApp();
  }
  return nestApp.get<T>(service); 
}

// Roles Administrativos
const ADMIN_ROLES = ['admin', 'superadmin', 'SuperAdmin', 'Scheduler', 'HR_Manager', 'Manager', 'Operator', 'Supervisor'];

/** Alineado con web2 `ALL_EMPRESAS_VALUE` en systemUser.ts */
const ALL_EMPRESAS_SENTINEL = '__ALL__';
const ALLOWED_ROLES: EmployeeRole[] = ['admin', 'employee'];


// =========================================================
// 1. GESTIÓN DE USUARIOS (AUTH)
// =========================================================
export const createUser = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const caller = await resolveBackupCaller(context.auth.uid, context.auth.token?.role);
  if (!caller.isPanelUser || !isAdminBackupRole(caller.sysRole || context.auth.token?.role)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado. Solo administradores pueden crear usuarios.');
  }

  try {
    const authService = await getService(AuthService);
    const { email, password, name, role: receivedRole, clientId, dni, fileNumber, address, empresaId: rawEmpresaId } = data;
    const targetEmpresaId = String(rawEmpresaId ?? caller.profileEmpresa ?? 'bacarsa').trim();
    if (!caller.isSuper && caller.profileEmpresa && targetEmpresaId !== caller.profileEmpresa) {
      throw new functions.https.HttpsError('permission-denied', 'No podés crear usuarios para otra empresa.');
    }
    
    if (!ALLOWED_ROLES.includes(receivedRole as EmployeeRole)) {
       throw new functions.https.HttpsError('invalid-argument', 'Rol inválido.');
    }

    const validRole = receivedRole as EmployeeRole;

    const newEmployee = await authService.createEmployeeProfile(
        email, 
        password, 
        validRole, 
        name,
        { clientId: clientId || '', dni, fileNumber, address, empresaId: targetEmpresaId }
    );
    return { success: true, uid: newEmployee.uid };
  } catch (error: any) {
    const err = error as Error;
    if (error instanceof functions.https.HttpsError) throw error;
    console.error('[CREATE_USER_FATAL]', err.message);
    throw new functions.https.HttpsError('internal', 'Error al crear usuario.');
  }
});

// =========================================================
// 2. MOTOR DE AGENDAMIENTO (CREAR TURNOS INDIVIDUALES)
// =========================================================
export const scheduleShift = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado. Rol insuficiente.');
  }

  try {
    const schedulingService = await getService(SchedulingService);
    const result = await schedulingService.assignShift(data, callerAuth.token);
    return { success: true, shiftId: result.id };
  } catch (error: any) {
    const err = error as Error;
    if (error instanceof functions.https.HttpsError) throw error;
    
    console.error('[SCHEDULE_SHIFT_FATAL]', err.message);
    throw new functions.https.HttpsError('internal', `Error: ${err.message}`);
  }
});

// =========================================================
// 3. GESTIÓN DE TURNOS (EDITAR / ELIMINAR / REPLICAR)
// =========================================================
export const manageShifts = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  const ALLOWED_PLANNING_ROLES = ['admin', 'SuperAdmin', 'Manager', 'Scheduler'];

  if (!callerAuth || !ALLOWED_PLANNING_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const { action, payload } = data as { action: string, payload: any };

  try {
    const schedulingService = await getService(SchedulingService);

    switch (action) {
      case 'UPDATE_SHIFT':
        await schedulingService.updateShift(payload.id, payload.data);
        return { success: true, message: 'Turno actualizado.' };
      
      case 'DELETE_SHIFT':
        await schedulingService.deleteShift(payload.id);
        return { success: true, message: 'Turno eliminado.' };
      
      case 'REPLICATE_STRUCTURE':
        if (!payload.objectiveId || !payload.sourceDate || !payload.targetStartDate || !payload.targetEndDate) {
            throw new functions.https.HttpsError('invalid-argument', 'Faltan fechas para replicar.');
        }
        const result = await schedulingService.replicateDailyStructure(
            payload.objectiveId,
            payload.sourceDate,
            payload.targetStartDate,
            payload.targetEndDate,
            callerAuth.uid
        );
        return { 
            success: true, 
            data: result, 
            message: `Replicado: ${result.created} turnos. (Omitidos: ${result.skipped} días)` 
        };
      default:
        throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    console.error(`[SHIFT_ERROR] Action ${action} failed:`, err.message);
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 4. AUDITORÍA (GEOFENCING & MANUAL OVERRIDE)
// =========================================================
export const auditShift = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Requiere autenticación.');

  const { shiftId, action, coords, isManualOverride } = data;

  try {
    const auditService = await getService(AuditService);
    
    const result = await auditService.auditShiftAction(
        shiftId, 
        action, 
        coords || null, 
        context.auth.uid,
        context.auth.token.role as string, 
        isManualOverride || false          
    );
    
    return { success: true, newStatus: result.status };
  } catch (error: any) {
    const err = error as Error;
    if (error instanceof functions.https.HttpsError) throw error;
    console.error('[AUDIT_SHIFT_FATAL]', err.message);
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 5. GESTIÓN DE DATOS BÁSICOS
// =========================================================
export const manageData = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const { action, payload } = data;
  try {
    const dmService = await getService(DataManagementService);
    switch (action) {
      case 'CREATE_OBJECTIVE': return { success: true, data: await dmService.createObjective(payload) };
      case 'GET_ALL_OBJECTIVES': return { success: true, data: await dmService.findAllObjectives(payload?.clientId) };
      case 'GET_CLIENT_BY_ID': return { success: true, data: await dmService.getClientById(payload.clientId) };
      default: throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    if (error instanceof functions.https.HttpsError) throw error;
    console.error('[DATA_MANAGEMENT_FATAL]', err.message);
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 6. GESTIÓN DE JERARQUÍA COMERCIAL
// =========================================================
export const manageHierarchy = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }
  
  const { action, payload } = data as { action: string, payload: any };

  try {
    const clientService = await getService(ClientService);

    switch (action) {
      case 'CREATE_CLIENT': return { success: true, data: await clientService.createClient(payload) };
      case 'GET_CLIENT': return { success: true, data: await clientService.getClient(payload.id) };
      case 'GET_ALL_CLIENTS': return { success: true, data: await clientService.findAllClients() };
      case 'UPDATE_CLIENT': await clientService.updateClient(payload.id, payload.data); return { success: true, message: 'Cliente actualizado' };
      case 'DELETE_CLIENT': await clientService.deleteClient(payload.id); return { success: true, message: 'Cliente eliminado' };

      case 'CREATE_OBJECTIVE': return { success: true, data: await clientService.createObjective(payload) };
      case 'UPDATE_OBJECTIVE': await clientService.updateObjective(payload.id, payload.data); return { success: true, message: 'Objetivo actualizado correctamente' };
      
      case 'CREATE_CONTRACT': return { success: true, data: await clientService.createServiceContract(payload) };
      case 'UPDATE_CONTRACT': await clientService.updateServiceContract(payload.id, payload.data); return { success: true, message: 'Servicio actualizado' };
      case 'DELETE_CONTRACT': await clientService.deleteServiceContract(payload.id); return { success: true, message: 'Servicio eliminado' };

      case 'CREATE_SHIFT_TYPE': return { success: true, data: await clientService.createShiftType(payload) };
      case 'GET_SHIFT_TYPES': return { success: true, data: await clientService.getShiftTypesByContract(payload.contractId) };
      case 'UPDATE_SHIFT_TYPE': await clientService.updateShiftType(payload.id, payload.data); return { success: true, message: 'Modalidad actualizada' };
      case 'DELETE_SHIFT_TYPE': await clientService.deleteShiftType(payload.id); return { success: true, message: 'Modalidad eliminada' };
      
      default: throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    console.error(`[HIERARCHY_ERROR] Action ${action} failed:`, err.message);
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', `Error: ${err.message}`);
  }
});

// =========================================================
// 7. GESTIÓN DE EMPLEADOS (RRHH) - (INCLUYE REPORTE DE CARGA Y IMPORTACIÓN)
// =========================================================
export const manageEmployees = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }
  
  const { action, payload } = data as { action: string, payload: any };
  try {
    const employeeService = await getService(EmployeeService);
    switch (action) {
      case 'GET_ALL_EMPLOYEES':
        const employees = await employeeService.findAllEmployees(payload?.clientId);
        return { success: true, data: employees };
        
      case 'GET_WORKLOAD_REPORT':
        if (!payload.uid || !payload.month || !payload.year) {
            throw new functions.https.HttpsError('invalid-argument', 'Faltan parámetros (uid, month, year) para el reporte.');
        }
        const report = await employeeService.getEmployeeWorkload(payload.uid, payload.month, payload.year);
        return { success: true, data: report };
        
      case 'UPDATE_EMPLOYEE':
        await employeeService.updateEmployee(payload.uid, payload.data);
        return { success: true, message: 'Datos actualizados.' };
        
      case 'DELETE_EMPLOYEE':
        await employeeService.deleteEmployee(payload.uid);
        return { success: true, message: 'Empleado eliminado.' };

      // ðŸ›' NUEVO: IMPORTACIÓN MASIVA
      case 'IMPORT_EMPLOYEES':
        if (!payload.rows || !Array.isArray(payload.rows)) {
             throw new functions.https.HttpsError('invalid-argument', 'Formato de archivo inválido. Se espera un array "rows".');
        }
        const importResult = await employeeService.importEmployees(payload.rows, callerAuth.uid);
        return { success: true, data: importResult };
        
      default: throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    console.error(`[EMPLOYEE_ERROR] Action ${action} failed:`, err.message);
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 8. GESTIÓN DE USUARIOS DEL SISTEMA (ADMINS)
// =========================================================
export const manageSystemUsers = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }
  
  const { action, payload } = data as { action: string, payload: any };

  try {
    const sysUserService = await getService(SystemUserService);

    switch (action) {
      case 'CREATE_USER':
         await sysUserService.createSystemUser(payload);
        return { success: true, message: 'Administrador creado exitosamente.' };
      case 'GET_ALL_USERS':
        const users = await sysUserService.findAll();
        return { success: true, data: users };
      case 'UPDATE_USER':
        await sysUserService.updateSystemUser(payload.uid, payload.data);
        return { success: true, message: 'Administrador actualizado.' };
      case 'DELETE_USER':
        await sysUserService.deleteSystemUser(payload.uid);
        return { success: true, message: 'Administrador eliminado.' };
      default:
        throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    console.error(`[SYS_USER_ERROR] ${action} failed:`, err.message);
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 9. GESTIÓN DE NOVEDADES (AUSENCIAS)
// =========================================================
export const manageAbsences = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth) {
    throw new functions.https.HttpsError('unauthenticated', 'Requiere autenticación.');
  }

  const { action, payload } = data as { action: string, payload: any };

  const isAdmin = ADMIN_ROLES.includes(callerAuth.token.role as string);
  const isSelf = payload.employeeId === callerAuth.uid;

  if (!isAdmin && !(isSelf && action === 'CREATE_ABSENCE')) {
      throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  try {
    const absenceService = await getService(AbsenceService);

    switch (action) {
      case 'CREATE_ABSENCE':
        return { success: true, data: await absenceService.createAbsence(payload) };
      default:
        throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
    }
  } catch (error: any) {
    const err = error as Error;
    console.error(`[ABSENCE_ERROR] Action ${action} failed:`, err.message);
    if (error instanceof functions.https.HttpsError) throw error;
    if (err.message.includes('Conflict')) {
        throw new functions.https.HttpsError('failed-precondition', err.message);
    }
    throw new functions.https.HttpsError('internal', err.message);
  }
});

// =========================================================
// 10. GESTIÓN DE PATRONES DE SERVICIO (AUTOMATIZACIÓN)
// =========================================================
export const managePatterns = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
      throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const { action, payload } = data as { action: string, payload: any };

  try {
    const patternService = await getService(PatternService);

    switch(action) {
        case 'CREATE_PATTERN': 
            return patternService.createPattern(payload, callerAuth.uid);
        
        case 'GET_PATTERNS': 
            return patternService.getPatternsByContract(payload.contractId);
        
        case 'DELETE_PATTERN': 
            await patternService.deletePattern(payload.id); 
            return { success: true };
        case 'GENERATE_VACANCIES': 
            return patternService.generateVacancies(
                payload.contractId, 
                payload.month, 
                payload.year, 
                payload.objectiveId 
            );
        case 'CLEAR_VACANCIES':
            return patternService.clearVacancies(
                payload.objectiveId,
                payload.month,
                payload.year
            );
        default: throw new functions.https.HttpsError('invalid-argument', 'Acción inválida');
    }
  } catch (error: any) {
      console.error(`[PATTERN_ERROR] Action ${action} failed:`, error.message);
      throw new functions.https.HttpsError('internal', error.message);
  }
});

// =========================================================
// 11. GESTIÓN DE CONVENIOS (NUEVO)
// =========================================================
export const manageAgreements = functions.https.onCall(async (data, context) => {
    const callerAuth = context.auth;
    if (!callerAuth || !ADMIN_ROLES.includes(callerAuth.token.role as string)) {
        throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
    }
    
    const { action, payload } = data as { action: string, payload: any };
  
    try {
        const agreementService = await getService(LaborAgreementService);
  
        switch (action) {
            case 'CREATE': return { success: true, data: await agreementService.create(payload) };
            case 'GET_ALL': return { success: true, data: await agreementService.findAll() };
            case 'UPDATE': await agreementService.update(payload.id, payload.data); return { success: true };
            case 'DELETE': await agreementService.delete(payload.id); return { success: true };
            // CARGA DE DATOS POR DEFECTO
            case 'INITIALIZE_DEFAULTS': 
                const msg = await agreementService.initializeDefaults();
                return { success: true, message: msg };
                
            default: throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
        }
    } catch (error: any) {
        console.error(`[AGREEMENT_ERROR] Action ${action} failed:`, error.message);
        throw new functions.https.HttpsError('internal', error.message);
    }
});

// =========================================================
// 12. DIAGNÓSTICO DE SISTEMA (HEALTH CHECK)
// =========================================================

// Con el .env publicado, GEMINI_API_KEY solo llega como secreto: el chequeo de salud tiene que montarlo.
export const platformHealthCheck = (process.env.FUNCTIONS_EMULATOR === 'true'
  ? functions
  : functions.runWith({ secrets: ['GEMINI_API_KEY'] })
).https.onCall(async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Requiere autenticación.');
  }

  const db = admin.firestore();
  const results: Record<string, { ok: boolean; latencyMs?: number; detail?: string }> = {};

  // ── Firestore ────────────────────────────────────────────
  const t0 = Date.now();
  try {
    const snap = await db.collection('empresas').limit(1).get();
    results.firestore = { ok: true, latencyMs: Date.now() - t0, detail: `${snap.size} empresa(s) leída(s)` };
  } catch (e: any) {
    results.firestore = { ok: false, latencyMs: Date.now() - t0, detail: e.message };
  }

  // ── Gemini API ───────────────────────────────────────────
  const geminiKey = process.env.GEMINI_API_KEY || '';
  if (!geminiKey) {
    results.gemini = { ok: false, detail: 'GEMINI_API_KEY no configurada' };
  } else {
    const tg = Date.now();
    try {
      const { GoogleGenerativeAI } = await import('@google/generative-ai');
      const genAI = new GoogleGenerativeAI(geminiKey);
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
      await model.generateContent({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] });
      results.gemini = { ok: true, latencyMs: Date.now() - tg, detail: 'Respuesta OK' };
    } catch (e: any) {
      results.gemini = { ok: false, latencyMs: Date.now() - tg, detail: e.message?.slice(0, 120) };
    }
  }

  // — SMTP (mailer único) —
  const tm = Date.now();
  const smtp = await verifySmtp();
  results.gmail = { ok: smtp.ok, latencyMs: Date.now() - tm, detail: smtp.detail };

  // ── Google Drive ─────────────────────────────────────────
  const driveFolderId = process.env.DRIVE_BACKUP_FOLDER_ID || '';
  if (!driveFolderId) {
    results.drive = { ok: false, detail: 'DRIVE_BACKUP_FOLDER_ID no configurado' };
  } else {
    try {
      const snap = await db.collection('system_backups').orderBy('createdAt', 'desc').limit(1).get();
      if (!snap.empty) {
        const last = snap.docs[0].data();
        const ts = last.createdAt?.toDate?.()?.toISOString?.() ?? 'desconocido';
        results.drive = { ok: true, detail: `Último backup: ${ts}` };
      } else {
        results.drive = { ok: true, detail: 'Sin backups registrados aún' };
      }
    } catch (e: any) {
      results.drive = { ok: false, detail: e.message?.slice(0, 120) };
    }
  }

  // ── FCM (Push Notifications) ─────────────────────────────
  try {
    const tokSnap = await db.collection('device_tokens').limit(1).get();
    results.fcm = { ok: true, detail: `Tokens registrados: ${tokSnap.size > 0 ? '≥1' : '0'}` };
  } catch (e: any) {
    results.fcm = { ok: false, detail: e.message };
  }

  // ── Scheduled jobs — última ejecución ───────────────────
  const scheduledJobs = ['autoCompletarTurnos', 'detectarAusencias', 'gestionarVacantes', 'scheduledBackup'];
  const jobStatus: Record<string, string> = {};
  for (const job of scheduledJobs) {
    try {
      const snap = await db.collection('scheduled_job_logs').doc(job).get();
      if (snap.exists) {
        const d = snap.data()!;
        const ts = d.lastRunAt?.toDate?.()?.toISOString?.() ?? null;
        jobStatus[job] = ts ?? 'sin registro';
      } else {
        jobStatus[job] = 'sin registro';
      }
    } catch {
      jobStatus[job] = 'error';
    }
  }
  results.scheduledJobs = { ok: true, detail: JSON.stringify(jobStatus) };

  // ── Conteos de datos ─────────────────────────────────────
  try {
    const [empSnap, sysSnap, empActivos] = await Promise.all([
      db.collection('empresas').get(),
      db.collection('system_users').get(),
      db.collection('empleados').where('active', '==', true).get(),
    ]);
    results.data = {
      ok: true,
      detail: `Empresas: ${empSnap.size} · Admins: ${sysSnap.size} · Empleados activos: ${empActivos.size}`,
    };
  } catch (e: any) {
    results.data = { ok: false, detail: e.message };
  }

  // ── Entorno ──────────────────────────────────────────────
  const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
  results.env = { ok: true, detail: isEmulator ? 'Emulador local' : 'Producción (Firebase)' };

  return { ok: Object.values(results).every(r => r.ok), results, nodeVersion: process.version, checkedAt: new Date().toISOString() };
});
export const checkSystemHealth = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Requiere autenticación.');
  }

  const start = Date.now();
  try {
    await admin.firestore().listCollections();
    const end = Date.now();

    return {
      status: 'ok',
      nodeVersion: process.version,
      database: {
        status: 'connected',
        latencyMs: end - start
      }
    };
  } catch (error: any) {
    console.error('[HEALTH_CHECK_ERROR]', error);
    return {
      status: 'error',
      nodeVersion: process.version,
      database: {
        status: 'disconnected',
        latencyMs: -1,
        error: error.message
      }
    };
  }
});

// =========================================================
// 12b. ASISTENTE VIRTUAL (Gemini vía Functions)
// Producción: Secret Manager — `GEMINI_API_KEY`. Emulador: NO usar secrets (no se montan):
// misma llamable sin runWith para que cargue GEMINI desde apps/functions/.env (bootstrap-env.ts).
// =========================================================
async function chatPlatformAssistantHandler(
  data: AssistantChatPayload,
  context: functions.https.CallableContext,
): Promise<{ reply: string }> {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Debés estar logueado.');
  }

  const t0 = Date.now();
  const uid = context.auth.uid;
  const question = extractLastUserQuestion(data.messages ?? []);
  const empresaId = String(data.empresaId ?? '').trim();
  const moduleKey = typeof data.moduleKey === 'string' ? data.moduleKey.trim() : null;
  const pathname = String(data.pathname ?? '').slice(0, 400);
  const userEmail =
    (context.auth.token?.email as string | undefined) ||
    (context.auth.token?.email_verified != null ? String(context.auth.token?.email ?? '') : null) ||
    null;

  let reply: string | undefined;
  let hadError = false;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  try {
    const tokenRole = String(context.auth.token?.role ?? '').trim() || undefined;
    const result = await runPlatformAssistant(uid, data, { tokenRole });
    reply = result.reply;
    return result;
  } catch (e: any) {
    hadError = true;
    if (e instanceof functions.https.HttpsError) {
      errorCode = String(e.code ?? 'https-error');
      errorMessage = truncateMsg(String(e.message ?? ''), 480);
      throw e;
    }
    console.error('[chatPlatformAssistant]', e?.message, e?.stack);
    const hint = truncateMsg(e?.message ?? 'Error asistente', 480);
    errorCode = 'internal';
    errorMessage = hint;
    throw new functions.https.HttpsError('failed-precondition', hint);
  } finally {
    const outcome = classifyAssistantOutcome(reply, hadError);
    void writeAssistantInteractionLog({
      empresaId,
      uid,
      userEmail,
      question,
      reply: reply ?? null,
      moduleKey,
      pathname,
      outcome,
      errorCode: hadError ? errorCode : null,
      errorMessage: hadError ? errorMessage : null,
      durationMs: Date.now() - t0,
    });
  }
}

function truncateMsg(s: string, max: number): string {
  const t = String(s).trim();
  return t.length <= max ? t : `${t.slice(0, max - 3)}…`;
}

export const chatPlatformAssistant =
  process.env.FUNCTIONS_EMULATOR === 'true'
    ? functions.https.onCall(chatPlatformAssistantHandler)
    : functions
        .runWith({ secrets: ['GEMINI_API_KEY'], timeoutSeconds: 180, memory: '512MB' })
        .https.onCall(chatPlatformAssistantHandler);

// =========================================================
// AGENTE: ejecutar acción propuesta (con confirmación humana)
// =========================================================
const AGENT_WRITE_ALLOWED_ROLES = ['admin', 'SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'Manager', 'Scheduler', 'ADMIN_EMPRESA', 'Operador', 'operador'];
const AGENT_WRITE_ACTIONS = ['extender_jornada', 'cubrir_ausencia', 'crear_turno_refuerzo', 'confirmar_presencia', 'registrar_ausencia', 'cerrar_turno', 'planificar_objetivo_mes'] as const;
type AgentWriteAction = (typeof AGENT_WRITE_ACTIONS)[number];

async function executeAgentActionHandler(
  data: { action: string; payload: AgentActionPayload; empresaId: string },
  context: functions.https.CallableContext,
): Promise<{ ok: boolean; message: string }> {
  if (!context.auth?.uid) throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  const role = String(context.auth.token.role ?? '');
  const isSuperAdmin = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP'].includes(role);
  if (!isSuperAdmin && !AGENT_WRITE_ALLOWED_ROLES.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'No tenés permiso para ejecutar acciones del agente.');
  }

  const { action, payload, empresaId } = data;
  if (!AGENT_WRITE_ACTIONS.includes(action as AgentWriteAction)) {
    throw new functions.https.HttpsError('invalid-argument', `Acción desconocida: ${action}`);
  }
  if (!empresaId) throw new functions.https.HttpsError('invalid-argument', 'empresaId requerido.');

  console.info('[executeAgentAction]', { uid: context.auth.uid, role, action, empresaId });

  try {
    if (action === 'extender_jornada') return await ejecutarExtenderJornada(empresaId, payload);
    if (action === 'cubrir_ausencia') return await ejecutarCubrirAusencia(empresaId, payload);
    if (action === 'crear_turno_refuerzo') return await ejecutarCrearTurnoRefuerzo(empresaId, payload);
    if (action === 'confirmar_presencia') return await ejecutarConfirmarPresencia(empresaId, payload);
    if (action === 'registrar_ausencia') return await ejecutarRegistrarAusencia(empresaId, payload);
    if (action === 'cerrar_turno') return await ejecutarCerrarTurno(empresaId, payload);
    if (action === 'planificar_objetivo_mes') return await ejecutarPlanificarObjetivoMes(empresaId, payload);
  } catch (e: any) {
    console.error('[executeAgentAction] error', e?.message);
    throw new functions.https.HttpsError('internal', e?.message ?? 'Error al ejecutar la acción.');
  }
  throw new functions.https.HttpsError('internal', 'Acción no implementada.');
}

export const executeAgentAction = functions.https.onCall(executeAgentActionHandler);

export const modoDemoCron = functions
  .runWith({ timeoutSeconds: 120, memory: '512MB' as const })
  .pubsub.schedule('every 5 minutes')
  .onRun(async () => {
    const db = admin.firestore();
    const empSnap = await db.collection('empresas').where('modoDemoEnabled', '==', true).get();
    if (empSnap.empty) return;
    for (const empDoc of empSnap.docs) {
      try {
        const res = await runModoDemoForEmpresa(db, empDoc.id);
        if (res.presencias + res.ausenciasDemo + res.convRespuestas > 0) {
          console.log(`[modoDemoCron] ${empDoc.id}: pres=${res.presencias} absDemo=${res.ausenciasDemo} conv=${res.convRespuestas} (solo generador)`);
        }
      } catch (e) {
        console.warn(`[modoDemoCron] Error empresa ${empDoc.id}:`, (e as Error)?.message);
      }
    }
  });

// =========================================================
// TRIGGER: iniciar cascada de cobertura cuando un turno queda ausente
// Dispara para CUALQUIER empresa con centroControlEnabled (demo o real).
// En MODO DEMO el cron marca isAbsent=true → esto dispara la cascada.
// En MODO AUTO los guardias/operadores lo hacen → mismo trigger.
export const onTurnoAbsenciaDetectada = onDocumentUpdatedV2(
  { document: 'turnos/{shiftId}', region: 'us-central1', timeoutSeconds: 60 },
  async (event) => {
    const before = event.data.before.data() as any;
    const after  = event.data.after.data()  as any;

    // Solo cuando isAbsent cambia de false/undefined a true
    if (before.isAbsent === after.isAbsent || !after.isAbsent) return;
    if (after.absenceCascadeSkip === true || String(after.absenceDetectedBy || '').toUpperCase() === 'FIX_SIN_REGISTRO') {
      return;
    }
    // Ignorar borradores y turnos virtuales
    if (after.draft || after.isVirtual) return;
    if (skipAbsencePipelineForShift(after as Record<string, unknown>)) return;

    // Fallback 'bacarsa' para turnos legacy sin empresaId (mismo patrón que centroControlGuard)
    const empresaId: string = String(after.empresaId || '').trim() || 'bacarsa';

    const db = admin.firestore();
    const ccGate = new CcObjectiveMonthGate();
    if (!(await ccGate.isTurnoInCcScope(db, after as Record<string, unknown>))) {
      console.log(
        `[onTurnoAbsenciaDetectada] Skip cascada: objetivo fuera de CC (SLA/crono) shift=${event.params.shiftId}`,
      );
      return;
    }

    const empresaDoc = await db.doc(`empresas/${empresaId}`).get();
    if (!empresaDoc.exists) return;
    const centroControlEnabled = empresaDoc.data()?.centroControlEnabled !== false;
    if (!centroControlEnabled) return;

    const cascadeCreatedBy =
      String(after.absenceDetectedBy || '').toUpperCase() === 'MODO_DEMO' ? 'MODO_DEMO' : 'AUTO';

    if (cascadeCreatedBy === 'MODO_DEMO') {
      const inOp = await new ObjectiveOperationCache().isShiftInOperation(db, after as Record<string, unknown>);
      if (!inOp) {
        console.log(
          `[onTurnoAbsenciaDetectada] Skip Demo: objetivo fuera de operación shift=${event.params.shiftId}`,
        );
        return;
      }
    }

    const titularRecord = { id: event.params.shiftId, ...after };
    try {
      await retainOutgoingForGap(db, titularRecord, {
        sendPush: true,
        reportedBy: cascadeCreatedBy === 'MODO_DEMO' ? 'MODO_DEMO' : 'AUTO',
      });
    } catch (e) {
      console.warn('[onTurnoAbsenciaDetectada] retención:', (e as Error)?.message);
    }

    // ESC/REF/RET ausente no abre hueco de SLA: no hay franja que cubrir.
    if (isExtraNonReliefShift(after as Record<string, unknown>)) {
      console.log(
        `[onTurnoAbsenciaDetectada] Turno extra sin franja vendida: sin cascada shift=${event.params.shiftId}`,
      );
      return;
    }

    const manual = cascadeCreatedBy !== 'MODO_DEMO' && (await shouldSuppressCcAutoAlerts(db, empresaId));
    if (manual) {
      console.log(
        `[onTurnoAbsenciaDetectada] Manual/MR-default: solo retención, sin cascada empresa=${empresaId} shift=${event.params.shiftId}`,
      );
      return;
    }

    if (isProvisionalLateAbsence(after as Record<string, unknown>, Date.now())) {
      console.log(
        `[onTurnoAbsenciaDetectada] AA provisoria: retención sin vacante shift=${event.params.shiftId}`,
      );
      return;
    }

    await iniciarCascadaCobertura(db, {
      id: event.params.shiftId,
      objectiveId:    String(after.objectiveId   || ''),
      objectiveName:  String(after.objectiveName  || ''),
      positionName:   String(after.positionName   || ''),
      clientId:       String(after.clientId       || ''),
      clientName:     String(after.clientName     || ''),
      code:           String(after.code           || ''),
      startTime: after.startTime,
      endTime:   after.endTime,
      empresaId,
    }, cascadeCreatedBy);
    await event.data.after.ref.update({
      absenceVacancyOpenedAt: admin.firestore.FieldValue.serverTimestamp(),
    }).catch((e) => {
      console.warn('[onTurnoAbsenciaDetectada] absenceVacancyOpenedAt:', (e as Error)?.message);
    });
  }
);

// Borrado del titular ausente, o un turno nuevo que cubre la franja: suelta
// la retención (real o programada) vinculada. También limpia el vínculo huérfano.
export const onTurnoRetencionVinculo = onDocumentWrittenV2(
  { document: 'turnos/{shiftId}', region: 'us-central1', timeoutSeconds: 30 },
  async (event) => {
    const before = event.data?.before?.exists ? (event.data.before.data() as Record<string, unknown>) : undefined;
    const after = event.data?.after?.exists ? (event.data.after.data() as Record<string, unknown>) : undefined;
    try {
      await syncRetentionVinculoOnTurnoWrite(admin.firestore(), String(event.params.shiftId), before, after);
    } catch (e) {
      console.warn('[onTurnoRetencionVinculo]', (e as Error)?.message);
    }
  },
);

// =========================================================
// AUTO PRESENCIA Y CIERRE — callable SuperAdmin (modo prueba)
// Marca presencia en turnos planificados que ya iniciaron
// y cierra los que ya terminaron y siguen presentes.
// =========================================================
const SUPER_ADMIN_ROLES_AP = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP'];

export const autoPresenciaYCierre = functions
  .runWith({ timeoutSeconds: 120, memory: '512MB' as const })
  .https.onCall(async (data: { empresaId?: string; dryRun?: boolean }, context) => {
    if (!context.auth?.uid) throw new functions.https.HttpsError('unauthenticated', 'Debe iniciar sesión.');
    const role = String((context.auth.token as any)?.role ?? '');
    if (!SUPER_ADMIN_ROLES_AP.includes(role)) {
      throw new functions.https.HttpsError('permission-denied', 'Solo SuperAdmin puede ejecutar este comando.');
    }

    const empresaId = data?.empresaId || String((context.auth.token as any)?.empresaId ?? '');
    if (!empresaId) throw new functions.https.HttpsError('invalid-argument', 'empresaId requerido.');
    const dryRun = data?.dryRun !== false;

    const db = admin.firestore();
    const now = new Date();
    const nowTs = admin.firestore.Timestamp.fromDate(now);

    const windowStart = admin.firestore.Timestamp.fromDate(new Date(now.getTime() - 16 * 3600000));
    const windowEnd   = admin.firestore.Timestamp.fromDate(new Date(now.getTime() +  2 * 3600000));

    const snap = await db.collection('turnos')
      .where('empresaId', '==', empresaId)
      .where('startTime', '>=', windowStart)
      .where('startTime', '<=', windowEnd)
      .where('draft', '==', false)
      .where('isFranco', '==', false)
      .limit(500)
      .get();

    // Índice: set de objetivoId con turno activo entrante (relevo aun no fichado)
    // Relevo = turno que empieza cerca del endTime del saliente y NO tiene presencia aún
    // Construimos mapa objectiveId → turnos de la ventana para el chequeo de relevo
    const byObjective = new Map<string, Array<{ startMs: number; endMs: number; isPresent: boolean; isCompleted: boolean; isAbsent: boolean; reliefEligible: boolean }>>();
    for (const doc of snap.docs) {
      const t = doc.data() as any;
      const oid = String(t.objectiveId || '');
      if (!oid) continue;
      if (!byObjective.has(oid)) byObjective.set(oid, []);
      byObjective.get(oid)!.push({
        startMs: (t.startTime?.seconds ?? 0) * 1000,
        endMs:   (t.endTime?.seconds   ?? 0) * 1000,
        isPresent: !!t.isPresent,
        isCompleted: !!t.isCompleted,
        isAbsent: !!t.isAbsent,
        reliefEligible: isReliefEligibleShift(t as Record<string, unknown>),
      });
    }

    // ¿Tiene relevo pendiente? = turno elegible (no ESC/REF/RET) cuyo startTime está
    // dentro de ±90 min del endTime del saliente y aún no fichó ni es ausente.
    function hayRelevoPendiente(objectiveId: string, shiftEndMs: number): boolean {
      const turnos = byObjective.get(objectiveId) ?? [];
      return turnos.some(r =>
        r.reliefEligible &&
        !r.isPresent && !r.isAbsent && !r.isCompleted &&
        Math.abs(r.startMs - shiftEndMs) <= 90 * 60 * 1000,
      );
    }

    const presenciaMarcada: string[] = [];
    const turnosCerrados: string[] = [];
    const turnosEnRetencion: string[] = [];
    const turnosLicencia: string[] = [];
    const batch = db.batch();
    let ops = 0;
    const opCache = new ObjectiveOperationCache();

    for (const doc of snap.docs) {
      const t = doc.data() as any;
      if (t.isAbsent) continue;
      const skipSim = await simulableShiftSkipReasonResolved(db, t as Record<string, unknown>, opCache);
      if (skipSim) {
        if (skipSim === 'LICENCIA') turnosLicencia.push(`${t.empleadoNombre ?? t.employeeId} (${t.code})`);
        continue;
      }
      const startMs = (t.startTime?.seconds ?? 0) * 1000;
      const endMs   = (t.endTime?.seconds   ?? 0) * 1000;
      const objectiveId = String(t.objectiveId || '');
      const label = `${t.empleadoNombre ?? t.employeeId} (${t.code}) en ${t.objetivoNombre ?? objectiveId}`;

      // Marcar presencia: turno ya inició, no tiene presencia ni ausencia
      if (startMs <= now.getTime() && !t.isPresent && !t.isAbsent && !t.isCompleted) {
        presenciaMarcada.push(label);
        if (!dryRun) {
          batch.update(doc.ref, { isPresent: true, status: 'PRESENT', presentAt: nowTs, autoPresencia: true });
          ops++;
        }
      }

      // Cerrar: turno terminó, sigue presente — pero solo si no hay relevo esperando
      if (endMs && endMs <= now.getTime() && t.isPresent && !t.isCompleted) {
        if (objectiveId && hayRelevoPendiente(objectiveId, endMs)) {
          // Relevo no llegó → retención, no cerramos
          turnosEnRetencion.push(label);
        } else {
          turnosCerrados.push(label);
          if (!dryRun) {
            batch.update(doc.ref, {
              status: 'COMPLETED', isCompleted: true, isPresent: false,
              realEndTime: nowTs, autoCierre: true,
            });
            ops++;
            db.collection('novedades')
              .where('shiftId', '==', doc.id).where('status', '==', 'pending').limit(10).get()
              .then(ns => {
                if (ns.empty) return;
                const b2 = db.batch();
                ns.docs.filter(d => ['RETENCION_LARGA','RECARGO_12H','RETENCION_DETECTADA'].includes(d.data().type))
                  .forEach(d => b2.update(d.ref, { status: 'ATENDIDA', atendidaAt: nowTs, atendidaPor: 'AUTO_CIERRE_ADMIN' }));
                return b2.commit();
              }).catch(() => {});
          }
        }
      }
    }

    if (!dryRun && ops > 0) await batch.commit();

    return {
      dryRun,
      empresaId,
      turnosEvaluados: snap.size,
      presenciaMarcada: presenciaMarcada.length,
      turnosCerrados: turnosCerrados.length,
      turnosEnRetencion: turnosEnRetencion.length,
      turnosLicencia: turnosLicencia.length,
      detalle: { presenciaMarcada, turnosCerrados, turnosEnRetencion, turnosLicencia },
      mensaje: dryRun
        ? `[DRY RUN] Se marcarían ${presenciaMarcada.length} presencias, cerrarían ${turnosCerrados.length} turnos (${turnosEnRetencion.length} en retención por relevo pendiente, ${turnosLicencia.length} en licencia sin tocar).`
        : `✓ ${presenciaMarcada.length} presencias marcadas · ${turnosCerrados.length} turnos cerrados · ${turnosEnRetencion.length} en retención (relevo esperado) · ${turnosLicencia.length} en licencia sin tocar.`,
    };
  });

const ALLOWED_PLANNING_AI_ROLES = ['admin', 'SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'Manager', 'Scheduler', 'ADMIN_EMPRESA', 'ADMIN_PRUEBA'];

async function optimizePlanningGeminiHandler(
  data: { context?: Record<string, unknown>; empresaId?: string },
  context: functions.https.CallableContext,
): Promise<GeminiRespuesta> {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Debés estar logueado.');
  }
  const role = String(context.auth.token.role || '').trim();
  const { isSuperAdminRole } = await import('./common/role.util');
  if (!isSuperAdminRole(role) && !ALLOWED_PLANNING_AI_ROLES.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'Rol sin acceso a IA de planificación.');
  }
  const { resolveAssistantUser, empresaAllowed } = await import('./assistant/resolveAssistantUser');
  const tokenRole = String(context.auth.token?.role ?? '').trim() || undefined;
  const profile = await resolveAssistantUser(context.auth.uid, { tokenRole });
  if (!profile) {
    throw new functions.https.HttpsError('permission-denied', 'Usuario no reconocido.');
  }
  const claimedEmp = String(data?.empresaId ?? (data?.context as any)?.empresaId ?? '').trim();
  if (!empresaAllowed(claimedEmp || undefined, profile)) {
    throw new functions.https.HttpsError('permission-denied', 'Empresa no permitida para este usuario.');
  }
  const ctx = data?.context;
  if (!ctx || typeof ctx !== 'object') {
    throw new functions.https.HttpsError('invalid-argument', 'Falta payload "context".');
  }
  try {
    return await runPlanningGeminiOptimize(ctx as any);
  } catch (e: any) {
    if (e instanceof functions.https.HttpsError) throw e;
    console.error('[optimizePlanningGemini]', e?.message, e?.stack);
    const detail = e?.message || e?.toString?.() || 'Error Gemini planificación';
    throw new functions.https.HttpsError('internal', detail);
  }
}

const optimizePlanningGeminiRuntime = {
  timeoutSeconds: 180,
  memory: '512MB' as const,
};

export const optimizePlanningGemini =
  process.env.FUNCTIONS_EMULATOR === 'true'
    ? functions.runWith(optimizePlanningGeminiRuntime).https.onCall(optimizePlanningGeminiHandler)
    : functions
        .runWith({ ...optimizePlanningGeminiRuntime, secrets: ['GEMINI_API_KEY'] })
        .https.onCall(optimizePlanningGeminiHandler);

// --- VPLAN (experimental, paralelo — ver docs/VPLAN.md; handler bloquea fuera de emulador) ---
export { vplanRun } from './vplan';

// --- MOTOR DE PLANIFICACIÓN AUTOMÁTICA ---

export const runAutoSchedule = functions
    .runWith({ timeoutSeconds: 120, memory: '512MB' as const })
    .https.onCall(runAutoScheduleHandler);

export const runAjustarCrono = functions
    .runWith({ timeoutSeconds: 120, memory: '512MB' as const })
    .https.onCall(runAjustarCronoHandler);

export const runEquilibrarCrono = functions
    .runWith({ timeoutSeconds: 180, memory: '512MB' as const })
    .https.onCall(runEquilibrarCronoHandler);

// --- FUNCIONES DE SISTEMA INYECTADAS POR SCRIPT ---

// 1. Crear Usuario de SISTEMA (Admin, RRHH, etc)
export const crearUsuarioSistema = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new functions.https.HttpsError("unauthenticated", "Sin permisos.");

  const caller = await resolveBackupCaller(context.auth.uid, context.auth.token?.role);
  if (!caller.isPanelUser || !isAdminBackupRole(caller.sysRole || context.auth.token?.role)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo administradores pueden crear usuarios de sistema.');
  }
  
  const {
    email, password, firstName, lastName, role,
    empresaId: rawEmpresaId,
    allEmpresas: rawAllEmpresas,
    empresaIds: rawEmpresaIds,
    rolesByEmpresa: rawRolesByEmpresa,
    requiresTraining,
  } = data;
  const roleNorm = normalizeBackupRole(role);
  const roleIsSuper = isSuperAdminBackupRole(roleNorm);
  const multiEmpresa =
    !roleIsSuper &&
    (rawAllEmpresas === true || String(rawEmpresaId ?? '').trim() === ALL_EMPRESAS_SENTINEL);

  let targetEmpresaId = '';
  let allEmpresas = false;
  let targetEmpresaIds: string[] | null = null;
  let targetRolesByEmpresa: Record<string, string> | null = null;

  const isMultiEmpresaRequest = !roleIsSuper && !rawAllEmpresas && Array.isArray(rawEmpresaIds) && rawEmpresaIds.length > 1;
  if ((roleIsSuper || multiEmpresa || isMultiEmpresaRequest) && !caller.isSuper) {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Solo superadmin puede crear usuarios SuperAdmin, multi-empresa o con múltiples empresas.',
    );
  }

  if (roleIsSuper) {
    targetEmpresaId = '';
  } else if (multiEmpresa) {
    targetEmpresaId = '';
    allEmpresas = true;
  } else if (isMultiEmpresaRequest) {
    const ids = (rawEmpresaIds as string[]).map(s => String(s).trim()).filter(Boolean);
    targetEmpresaId = ids[0]; // primera como primaria
    targetEmpresaIds = ids;
  } else {
    targetEmpresaId = String(rawEmpresaId ?? caller.profileEmpresa ?? 'bacarsa').trim() || 'bacarsa';
    if (!caller.isSuper && caller.profileEmpresa && targetEmpresaId !== caller.profileEmpresa) {
      throw new functions.https.HttpsError('permission-denied', 'No podés crear usuarios para otra empresa.');
    }
  }

  if (!roleIsSuper && !allEmpresas && rawRolesByEmpresa && typeof rawRolesByEmpresa === 'object' && !Array.isArray(rawRolesByEmpresa)) {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRolesByEmpresa as Record<string, unknown>)) {
      const emp = String(k || '').trim();
      const r = normalizeBackupRole(v);
      if (emp && r) map[emp] = r;
    }
    if (Object.keys(map).length > 0) targetRolesByEmpresa = map;
  }

  try {
    const userRecord = await admin.auth().createUser({
      email,
      password,
      displayName: `${firstName} ${lastName}`
    });

    const claims = buildSystemUserClaims({
      role: roleNorm,
      empresaId: targetEmpresaId,
      allEmpresas,
      empresaIds: targetEmpresaIds,
    });
    await admin.auth().setCustomUserClaims(userRecord.uid, claims);

    await admin.firestore().collection("system_users").doc(userRecord.uid).set({
      uid: userRecord.uid,
      firstName,
      lastName,
      email,
      role: roleNorm,
      empresaId: targetEmpresaId,
      ...(allEmpresas ? { allEmpresas: true } : {}),
      ...(targetEmpresaIds !== null ? { empresaIds: targetEmpresaIds } : {}),
      ...(targetRolesByEmpresa ? { rolesByEmpresa: targetRolesByEmpresa } : {}),
      ...(requiresTraining ? { requiresTraining: true } : {}),
      status: 'ACTIVE',
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return { success: true };
  } catch (error: any) {
    throw new functions.https.HttpsError("internal", error.message);
  }
});

/** Claims de panel: rol + tenant (empresaIds) para que las reglas validen list queries. */
function buildSystemUserClaims(opts: {
  role: string;
  empresaId?: unknown;
  allEmpresas?: unknown;
  empresaIds?: unknown;
  rolesByEmpresa?: unknown;
}): Record<string, unknown> {
  const role = normalizeBackupRole(opts.role);
  const isSuper = isSuperAdminBackupRole(role);
  const allEmpresas = isSuper || opts.allEmpresas === true;
  const fromArr = Array.isArray(opts.empresaIds)
    ? (opts.empresaIds as unknown[]).map((x) => String(x ?? '').trim()).filter(Boolean)
    : [];
  const fromMap =
    opts.rolesByEmpresa && typeof opts.rolesByEmpresa === 'object' && !Array.isArray(opts.rolesByEmpresa)
      ? Object.keys(opts.rolesByEmpresa as Record<string, unknown>).map((k) => String(k || '').trim()).filter(Boolean)
      : [];
  const ids = [...new Set(fromArr.length > 0 ? fromArr : fromMap)];
  const primary = String(opts.empresaId ?? '').trim() || ids[0] || '';
  const claims: Record<string, unknown> = {
    role,
    type: 'SYSTEM',
    allEmpresas,
  };
  if (!allEmpresas) {
    if (primary) claims.empresaId = primary;
    if (ids.length > 0) claims.empresaIds = ids;
    else if (primary) claims.empresaIds = [primary];
  }
  return claims;
}

/** Sincroniza custom claims de Auth con el rol en system_users (p. ej. tras editar rol en UI). */
export const syncSystemUserClaims = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida');
  }
  const targetUid = String((data as { uid?: string })?.uid ?? context.auth.uid).trim();
  const db = admin.firestore();

  if (targetUid !== context.auth.uid) {
    const callerSnap = await db.collection('system_users').doc(context.auth.uid).get();
    const callerRole = normalizeBackupRole(callerSnap.data()?.role);
    const tokenRole = normalizeBackupRole(context.auth.token?.role);
    const callerSuper =
      isSuperAdminBackupRole(callerRole) || isSuperAdminBackupRole(tokenRole);
    if (!callerSuper) {
      throw new functions.https.HttpsError('permission-denied', 'Solo superadmin puede sincronizar otros usuarios.');
    }
  }

  const snap = await db.collection('system_users').doc(targetUid).get();
  if (!snap.exists) {
    throw new functions.https.HttpsError('not-found', 'Usuario de sistema no encontrado.');
  }
  const row = snap.data() || {};
  const role = normalizeBackupRole(row.role);
  if (!role) {
    throw new functions.https.HttpsError('failed-precondition', 'El usuario no tiene rol asignado.');
  }
  const claims = buildSystemUserClaims({
    role,
    empresaId: row.empresaId,
    allEmpresas: row.allEmpresas,
    empresaIds: row.empresaIds,
    rolesByEmpresa: row.rolesByEmpresa,
  });
  await admin.auth().setCustomUserClaims(targetUid, claims);
  return { ok: true, uid: targetUid, role, empresaId: claims.empresaId || null, empresaIds: claims.empresaIds || [] };
});

/** Sella empresaId en el token del guardia para que el libro no se lea cruzando empresas. */
export const syncEmpleadoEmpresaClaim = functions.https.onCall(async (_data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida');
  }
  const uid = context.auth.uid;
  const db = admin.firestore();
  const sys = await db.collection('system_users').doc(uid).get();
  if (sys.exists) return { ok: true, skipped: 'system_user' };

  const emps = await db.collection('empleados').where('uid', '==', uid).limit(1).get();
  if (emps.empty) {
    throw new functions.https.HttpsError('not-found', 'Legajo no vinculado a este usuario.');
  }
  const empresaId = String(emps.docs[0].data().empresaId || '').trim();
  if (!empresaId) {
    throw new functions.https.HttpsError('failed-precondition', 'El legajo no tiene empresa.');
  }
  const user = await admin.auth().getUser(uid);
  const prev = user.customClaims || {};
  await admin.auth().setCustomUserClaims(uid, {
    ...prev,
    role: prev.role || 'employee',
    type: prev.type || 'EMPLOYEE',
    empresaId,
  });
  return { ok: true, empresaId };
});

/** Roles que pueden ejecutar limpieza masiva (coincide con ids en `roles` / `system_users.role`). */
function normalizeSystemRole(role: unknown): string {
  return String(role ?? "").trim().toUpperCase().replace(/\s+/g, "_");
}

async function assertCanRunDangerousMaintenance(uid: string): Promise<void> {
  const snap = await admin.firestore().collection("system_users").doc(uid).get();
  if (!snap.exists) {
    throw new functions.https.HttpsError("permission-denied", "Usuario de sistema no encontrado.");
  }
  const r = normalizeSystemRole(snap.data()?.role);
  const allowed = new Set(["SUPERADMIN", "SUPER_ADMIN", "ADMIN"]);
  if (!allowed.has(r)) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Solo cuentas ADMIN o SUPERADMIN pueden ejecutar la limpieza masiva."
    );
  }
}

// 2. Limpieza Masiva (Zona de Peligro)
export const limpiarBaseDeDatos = functions.runWith({ timeoutSeconds: 540 }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Rechazado.");

    await assertCanRunDangerousMaintenance(context.auth.uid);

    const { target } = data;
    const db = admin.firestore();
    let path = "";

    if (target === 'AUDIT') path = 'historial_operaciones';
    else if (target === 'SHIFTS') path = 'turnos';
    else throw new functions.https.HttpsError("invalid-argument", "Target inválido");

    await db.recursiveDelete(db.collection(path));
    return { success: true };
});


// --- OPERATIVA: FICHADAS MANUALES Y RRHH ---

// 0. Check-in desde el portal del empleado (GPS ya validado en cliente)
export const requestCheckIn = functions.https.onCall(async (data, context) => {
    if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sin permisos.');
    const { shiftId, coords, recordedAt, idempotencyKey } = data;
    const db = admin.firestore();

    const shiftRef = db.collection('turnos').doc(shiftId);
    const shiftDoc = await shiftRef.get();
    if (!shiftDoc.exists) throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');

    const shiftData = shiftDoc.data()!;

    const callerRole = String(context.auth.token?.role ?? context.auth.token?.['custom:role'] ?? '');
    const callerType = (context.auth.token as { type?: unknown } | undefined)?.type;
    const { isEventualPreviewSuperAdmin, resolvePreviewCheckIn } = await import('./eventuales/eventualPreviewAuth');
    const callerIsSuperAdmin = isSuperAdminBackupRole(callerRole) || isEventualPreviewSuperAdmin(callerRole, callerType);

    const { resolvePortalEmployeeDocId } = await import('./fichajes/resolvePortalEmployee');
    let empId: string | null = await resolvePortalEmployeeDocId(db, {
      uid: context.auth.uid,
      email: context.auth.token.email,
    });
    const shiftEmp = String(shiftData.employeeId ?? '');
    const previewCheckIn = resolvePreviewCheckIn({
      isSuperAdmin: callerIsSuperAdmin,
      asEmployeeId: String(data?.asEmployeeId || ''),
      shiftEmployeeId: shiftEmp,
    });
    if ('deny' in previewCheckIn) {
      throw new functions.https.HttpsError('permission-denied', 'Turno no pertenece al legajo de preview.');
    }
    if (previewCheckIn.scoped) {
      empId = previewCheckIn.empId;
    } else if (!empId) {
        if (callerIsSuperAdmin) {
            if (!shiftEmp) throw new functions.https.HttpsError('not-found', 'Turno sin empleado asignado.');
            empId = shiftEmp;
        } else {
            throw new functions.https.HttpsError(
                'not-found',
                'Empleado no encontrado. Cerrá sesión en la app, volvé a entrar con guardia@bacarsa.com.ar y probá de nuevo (si corriste npm run seed, el usuario de Auth se recrea).',
            );
        }
    }

    const ownsShift =
      (callerIsSuperAdmin && !previewCheckIn.scoped) ||
      shiftEmp === empId ||
      shiftEmp === context.auth.uid;
    if (!ownsShift) {
        throw new functions.https.HttpsError(
          'permission-denied',
          'Turno no pertenece al empleado. Cerrá sesión y volvé a entrar tras npm run seed.',
        );
    }

    const { processPortalCheckIn } = await import('./fichajes/applyPortalCheckIn');

    try {
        const result = await processPortalCheckIn(db, {
            shiftId,
            empId,
            coords: coords || null,
            recordedAt: recordedAt || null,
            idempotencyKey: idempotencyKey || null,
            source: 'PORTAL_GPS',
        });
        return { success: true, fichajeId: result.fichajeId, alreadyApplied: result.alreadyApplied === true };
    } catch (e) {
        const msg = (e as Error)?.message || '';
        if (msg === 'SHIFT_ABSENT') {
            throw new functions.https.HttpsError(
                'failed-precondition',
                'Tu turno fue registrado como ausencia. Contactá al operador para gestionar tu ingreso.',
            );
        }
        if (msg === 'TRACE_REGISTRATION_SHIFT') {
            throw new functions.https.HttpsError(
                'failed-precondition',
                'Este turno es de registro de cobertura; fichá tu turno principal.',
            );
        }
        if (msg === 'TOO_EARLY' || msg === 'TOO_LATE' || msg === 'CHECKIN_WINDOW') {
            throw new functions.https.HttpsError('failed-precondition', 'Fuera de la ventana de fichada permitida.');
        }
        if (msg === 'TURNO_NOT_FOUND') {
            throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
        }
        throw new functions.https.HttpsError('internal', msg || 'Error al registrar fichaje.');
    }
});

/** Cierre del turno de revisión Play. Solo el legajo con `fichadaRemota`. Sin novedad ni retención. */
export const cerrarTurnoPortal = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sin permisos.');
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  const db = admin.firestore();
  const { resolvePortalEmployeeDocId } = await import('./fichajes/resolvePortalEmployee');
  const empId = await resolvePortalEmployeeDocId(db, {
    uid: context.auth.uid,
    email: context.auth.token.email,
  });
  if (!empId) throw new functions.https.HttpsError('not-found', 'Empleado no encontrado.');
  const { cerrarTurnoRevision } = await import('./fichajes/cerrarTurnoRevision');
  try {
    return await cerrarTurnoRevision(db, { shiftId, empId });
  } catch (e) {
    const msg = (e as Error)?.message || '';
    if (msg === 'NOT_REVIEW') {
      throw new functions.https.HttpsError('failed-precondition', 'Este cierre es solo para el legajo de revisión.');
    }
    if (msg === 'NOT_PRESENT') {
      throw new functions.https.HttpsError('failed-precondition', 'Primero tenés que fichar el ingreso.');
    }
    if (msg === 'NOT_OWNER') {
      throw new functions.https.HttpsError('permission-denied', 'El turno no es de tu legajo.');
    }
    if (msg === 'TURNO_NOT_FOUND') {
      throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
    }
    throw new functions.https.HttpsError('internal', msg || 'No se pudo cerrar el turno.');
  }
});

/**
 * Salida marcada por el guardia desde la app (turno ya finalizado, GPS validado en el cliente).
 * Cierra el turno si no hay relevo programado o el relevo ya está presente; si lo espera, solo registra el aviso.
 */
export const marcarSalidaPortal = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sin permisos.');
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  const rawCoords = data?.coords as { lat?: unknown; lng?: unknown; latitude?: unknown; longitude?: unknown } | null | undefined;
  const coords = rawCoords
    ? {
        lat: Number(rawCoords.lat ?? rawCoords.latitude),
        lng: Number(rawCoords.lng ?? rawCoords.longitude),
      }
    : null;
  const db = admin.firestore();
  const { resolvePortalEmployeeDocId } = await import('./fichajes/resolvePortalEmployee');
  const empId = await resolvePortalEmployeeDocId(db, {
    uid: context.auth.uid,
    email: context.auth.token.email,
  });
  if (!empId) throw new functions.https.HttpsError('not-found', 'Empleado no encontrado.');
  const { processPortalCheckOut } = await import('./fichajes/applyPortalCheckOut');
  try {
    const result = await processPortalCheckOut(db, { shiftId, empId, coords });
    return { success: true, ...result };
  } catch (e) {
    const msg = (e as Error)?.message || '';
    if (msg === 'NOT_OWNER') {
      throw new functions.https.HttpsError('permission-denied', 'El turno no es de tu legajo.');
    }
    if (msg === 'NOT_PRESENT') {
      throw new functions.https.HttpsError('failed-precondition', 'Primero tenés que fichar el ingreso.');
    }
    if (msg === 'TOO_EARLY') {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Podés marcar tu salida cuando termine tu turno.',
      );
    }
    if (msg === 'TURNO_CORTADO') {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'Tu turno es cortado: pedile al operador que registre tu salida.',
      );
    }
    if (msg === 'SIN_HORARIO') {
      throw new functions.https.HttpsError('failed-precondition', 'El turno no tiene horario de fin.');
    }
    if (msg === 'TURNO_NOT_FOUND') {
      throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
    }
    throw new functions.https.HttpsError('internal', msg || 'No se pudo registrar la salida.');
  }
});

export const sesionOperador = sesionOperadorCallable;
export const resolveStaffProfile = resolveStaffProfileCallable;
export const resolvePanelPermissions = resolvePanelPermissionsCallable;
export { scheduledCerrarContratosVencidos, reabrirContratoSla, cerrarContratoSla } from './servicios/contratoCierre';
export { onPlanificacionPublicadaRenovarSla } from './servicios/renovarSlaMes';

export const marcarAusenciaOperaciones = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  // Modo Rápido (u otro cliente que cubre a mano): no cascada RET directo.
  const skipCascade = data?.skipCascade === true;
  const db = admin.firestore();
  const ref = db.collection('turnos').doc(shiftId);
  const before = await ref.get();
  const cur = before.data() as Record<string, unknown> | undefined;
  if (cur?.isAbsent === true) {
    await ref.update({
      absenceDetectedBy: 'MANUAL_OPS',
      absenceType: 'MANUAL_OPS',
      absenceConfirmedBy: context.auth.uid,
      absenceConfirmedAt: admin.firestore.FieldValue.serverTimestamp(),
      ...(skipCascade ? { absenceCascadeSkip: true } : {}),
    });
  }
  const r = await markShiftAbsent(db, shiftId, {
    reason: 'MANUAL_OPS',
    by: context.auth.uid,
    ...(skipCascade ? { skipCascadeSideEffects: true } : {}),
  });
  const vacancyOpened = await openLateAbsenceVacancy(db, shiftId, { skipCascade });
  return { success: r.applied || r.alreadyAbsent === true || cur?.isAbsent === true, vacancyOpened, ...r };
});

/**
 * Aviso manual por la app desde el CC: ENTRANTE (¿venís? — convocatoria LLEGADA_TARDE) o
 * RETENIDO (seguís retenido, tu relevo llega ~HH:MM / no llegó). 1 aviso por guardia cada 5 min.
 */
export const avisarGuardiaOperaciones = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const shiftId = String(data?.shiftId || '').trim();
  const kind = String(data?.kind || '').toUpperCase();
  if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  if (kind !== 'ENTRANTE' && kind !== 'RETENIDO') {
    throw new functions.https.HttpsError('invalid-argument', 'kind debe ser ENTRANTE o RETENIDO.');
  }
  const turnoSnap = await admin.firestore().collection('turnos').doc(shiftId).get();
  if (!turnoSnap.exists) throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
  const { assertOperationsUpdatePermission } = await import('./ops/staffPermissions');
  await assertOperationsUpdatePermission(
    admin.firestore(),
    context.auth.uid,
    String(turnoSnap.get('empresaId') || ''),
    context.auth.token.role,
    context.auth.token.name || context.auth.token.email,
  );
  const { avisarGuardiaOperaciones: run } = await import('./ops/avisarGuardiaOperaciones');
  const r = await run(admin.firestore(), {
    shiftId,
    kind: kind as 'ENTRANTE' | 'RETENIDO',
    relatedShiftId: data?.relatedShiftId ? String(data.relatedShiftId) : null,
    operatorUid: context.auth.uid,
    actorName: context.auth.token.name || context.auth.token.email || 'Operador',
    device: data?.device ? String(data.device) : undefined,
  });
  if (r.ok === false) {
    if (r.reason === 'TURNO_NOT_FOUND') throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
    if (r.reason === 'AVISO_RECIENTE') {
      throw new functions.https.HttpsError('resource-exhausted', `Ya se le avisó hace menos de 5 min. Reintentá en ${r.retryInSec ?? 60} s.`);
    }
    if (r.reason === 'SIN_EMPLEADO') throw new functions.https.HttpsError('failed-precondition', 'El turno no tiene guardia asignado.');
    throw new functions.https.HttpsError('failed-precondition', 'El estado del turno no admite este aviso.');
  }
  return r;
});

/** El guardia acusa que vio la retención. No se rechaza: es obligatoria. */
export const acusarRetencion = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const { acusarRetencion: run } = await import('./ops/acusarRetencion');
  const r = await run(admin.firestore(), {
    shiftId: String(data?.shiftId || ''),
    authUid: context.auth.uid,
    actorName: String(context.auth.token.name || context.auth.token.email || 'Vigilador'),
    role: context.auth.token.role,
    type: context.auth.token.type,
    asEmployeeId: data?.asEmployeeId ? String(data.asEmployeeId) : null,
  });
  if (r.ok === false) {
    if (r.reason === 'NOT_FOUND') throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
    if (r.reason === 'NO_ES_TUYO') throw new functions.https.HttpsError('permission-denied', 'Ese turno no es tuyo.');
    throw new functions.https.HttpsError('failed-precondition', 'La retención ya terminó.');
  }
  return r;
});

export const revertirAusencia = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  const db = admin.firestore();
  const r = await revertirAusenciaShift(db, {
    shiftId,
    cancelCoverage: data?.cancelCoverage === true,
    operatorUid: context.auth.uid,
  });
  if (!r.success) {
    const code = r.reason === 'PAST_T60' ? 'deadline-exceeded'
      : r.reason === 'COVERAGE_IN_PROGRESS' ? 'failed-precondition'
      : 'not-found';
    throw new functions.https.HttpsError(code, r.reason || 'REVERT_FAILED');
  }
  return { success: true };
});

/**
 * Motor único de presencia + auto-relevo FIFO 1:1.
 * Canales: OPERATIONS | VIGI (vía executeAgentAction) | PORTAL (vía requestCheckIn).
 */
export const registrarPresencia = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) {
    throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
  }

  const role = String(context.auth.token.role ?? '');
  const allowedOps = [
    'admin', 'SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP',
    'Manager', 'Scheduler', 'ADMIN_EMPRESA', 'Operador', 'operador', 'ADMIN',
  ];
  const isOps = allowedOps.includes(role) || ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP'].includes(role);
  if (!isOps) {
    throw new functions.https.HttpsError('permission-denied', 'Solo operadores pueden registrar presencia por este canal.');
  }

  const sourceRaw = String(data?.source || 'OPERATIONS').toUpperCase();
  const source =
    sourceRaw === 'VIGI' || sourceRaw === 'DEMO' || sourceRaw === 'MANUAL_RADIO' || sourceRaw === 'MANUAL_PHONE'
      ? (sourceRaw as 'VIGI' | 'DEMO' | 'MANUAL_RADIO' | 'MANUAL_PHONE')
      : 'OPERATIONS';

  let overrideRelieveShiftId: string | null | undefined = undefined;
  if (data?.skipAutoRelevo === true) {
    overrideRelieveShiftId = null;
  } else if (typeof data?.overrideRelieveShiftId === 'string' && data.overrideRelieveShiftId.trim()) {
    overrideRelieveShiftId = data.overrideRelieveShiftId.trim();
  } else if (data?.overrideRelieveShiftId === null) {
    overrideRelieveShiftId = null;
  }

  const db = admin.firestore();
  const { registrarPresencia: run } = await import('./fichajes/registrarPresencia');

  try {
    const result = await run(db, {
      shiftId,
      source,
      operatorUid: context.auth.uid,
      actorName: context.auth.token.name || context.auth.token.email || 'Operador',
      overrideRelieveShiftId,
      skipAutoRelevo: data?.skipAutoRelevo === true,
      coords: data?.coords || null,
      recordedAt: data?.recordedAt || null,
    });
    return {
      success: true,
      alreadyPresent: result.alreadyPresent === true,
      relieved: result.relieved,
    };
  } catch (e) {
    const msg = (e as Error)?.message || '';
    if (msg === 'TURNO_NOT_FOUND') {
      throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
    }
    if (msg === 'SHIFT_ABSENT') {
      throw new functions.https.HttpsError(
        'failed-precondition',
        'El turno está marcado como ausencia. Revertí la ausencia antes de dar presente.',
      );
    }
    throw new functions.https.HttpsError('internal', msg || 'Error al registrar presencia.');
  }
});

// 1. Fichada Manual (Operador de Radio / Supervisor)
export const registrarFichadaManual = functions.https.onCall(async (data, context) => {
    if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Sin permisos.");
    
    const { shiftId, notes, method } = data;
    if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');
    const db = admin.firestore();
    const source =
      String(method || '').toUpperCase() === 'PHONE' ? 'MANUAL_PHONE' as const : 'MANUAL_RADIO' as const;

    try {
        const { registrarPresencia: run } = await import('./fichajes/registrarPresencia');
        const result = await run(db, {
          shiftId,
          source,
          operatorUid: context.auth.uid,
          actorName: context.auth.token.name || context.auth.token.email || 'Operador',
        });
        if (notes) {
          await db.collection('turnos').doc(shiftId).update({ operatorNotes: notes }).catch(() => {});
        }
        return { success: true, alreadyPresent: result.alreadyPresent === true, relieved: result.relieved };
    } catch (error: any) {
        const msg = error?.message || '';
        if (msg === 'TURNO_NOT_FOUND') throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');
        if (msg === 'SHIFT_ABSENT') throw new functions.https.HttpsError('failed-precondition', msg);
        throw new functions.https.HttpsError("internal", error.message);
    }
});

// 2. Reporte de Ausencia (RRHH / Operador)
export const reportarAusencia = functions.https.onCall(async (data, context) => {
    if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Sin permisos.");

    // data: { shiftId, reason, type: 'SICK' | 'NO_SHOW' | 'LATE' }
    const { shiftId, reason, type } = data;
    const db = admin.firestore();

    try {
        const shiftRef = db.collection('turnos').doc(shiftId);
        
        await shiftRef.update({
            status: 'ABSENT',
            absenceType: type || 'NO_SHOW', // Enfermedad, Faltazo, etc.
            absenceReason: reason || '',
            absenceReportedBy: context.auth.uid,
            absenceReportedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return { success: true };
    } catch (error: any) {
        throw new functions.https.HttpsError("internal", error.message);
    }
});


// =========================================================
// 12b. NOTIFICAR LLEGADA TARDE DESDE PORTAL
// =========================================================
export const notificarLlegadaTarde = functions.https.onCall(async (data, context) => {
    if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Sin permisos.');

    const { shiftId, etaMinutes: etaRaw } = data;
    if (!shiftId) throw new functions.https.HttpsError('invalid-argument', 'shiftId requerido.');

    const db = admin.firestore();
    const now = admin.firestore.FieldValue.serverTimestamp();
    const nowTs = admin.firestore.Timestamp.now();

    try {
        const shiftRef = db.collection('turnos').doc(shiftId);
        const shiftSnap = await shiftRef.get();
        if (!shiftSnap.exists) throw new functions.https.HttpsError('not-found', 'Turno no encontrado.');

        const shiftData = shiftSnap.data() as Record<string, unknown>;

        const cc = await loadCentroControlState(db);
        if (!cc.isEnabled(String(shiftData.empresaId || ''))) {
            return { success: true, skipped: 'centro_control_off' };
        }

        if (skipAbsencePipelineForShift(shiftData)) {
            return { success: true, skipped: 'trace_registration' };
        }

        const startMs = (shiftData.startTime as admin.firestore.Timestamp | undefined)?.toMillis?.() ?? 0;
        const diffMin = startMs ? (nowTs.toMillis() - startMs) / 60000 : 999;
        if (diffMin < -60 || diffMin > 5) {
            throw new functions.https.HttpsError(
              'failed-precondition',
              'Aviso de llegada tarde solo entre T−60 y T+5 minutos.',
            );
        }

        const etaMinutes = clampLateEtaMinutes(etaRaw);

        const etaAt = startMs > 0
          ? admin.firestore.Timestamp.fromMillis(startMs + etaMinutes * 60 * 1000)
          : nowTs;

        await shiftRef.update({
            lateArrivalAt: now,
            lateArrivalEtaMinutes: etaMinutes,
            lateArrivalEtaAt: etaAt,
            checkInStatus: 'LATE_PENDING',
        });
        await cancelLlegadaTardeConvocatorias(db, shiftId, 'LATE_NOTICE').catch(() => {});

        await applyLateReliefNoticeToOutgoing(db, shiftId, shiftData, etaAt).catch(() => {});

        // Crear novedad para notificar al operador en CC
        try {
            const extraLate = isExtraNonReliefShift(shiftData);
            const lateCode = String(shiftData.code || shiftData.type || '').trim().toUpperCase();
            const lateWho = String(shiftData.employeeName || 'El guardia');
            const lateWhere = String(shiftData.objectiveName || 'su puesto');
            await db.collection('novedades').add({
                type: 'LLEGADA_TARDE_AVISO',
                shiftId,
                employeeId: shiftData.employeeId || context.auth.uid,
                employeeName: shiftData.employeeName || '',
                objectiveId: shiftData.objectiveId || '',
                objectiveName: shiftData.objectiveName || '',
                clientName: shiftData.clientName || '',
                empresaId: shiftData.empresaId || null,
                shiftCode: lateCode || null,
                description: extraLate
                  ? `${lateWho} avisó llegada tarde a su turno ${lateCode || 'extra'} en ${lateWhere}. Sobreturno: la franja del puesto no cambia.`
                  : `${lateWho} avisó que llegará tarde a ${lateWhere}`,
                createdAt: now,
                status: 'unread',
                viewed: false,
            });
        } catch (e) {
            console.warn('[notificarLlegadaTarde] No se pudo crear novedad:', (e as Error)?.message);
        }

        return { success: true };
    } catch (error: any) {
        if (error instanceof functions.https.HttpsError) throw error;
        throw new functions.https.HttpsError('internal', error.message);
    }
});

export {
  getSwapPeople,
  getSwapCandidates,
  createSwapRequest,
  respondSwapRequest,
  confirmSwapRequest,
  cancelSwapRequest,
  approveSwapRequest,
  rejectSwapRequestSupervisor,
} from './swap/swapPortal';

export {
  crearConvocatoriaCobertura,
  responderConvocatoriaCobertura,
  responderRecordatorioConvocado,
  cancelarConvocatoriaCobertura,
  checkConvocatoriaTimeouts,
} from './coverage/convocatoriasCobertura';

export { respondEventoConvocatoria, noPuedoAsistirEventual } from './eventos/eventoPortalCallables';
export { asignarGuardiaEvento } from './eventos/eventoAssignAdmin';

// =========================================================
// 13. ENVÍO DE ACCESO AL PORTAL DE EMPLEADOS
// =========================================================

function buildPortalEmailHtml(
  activationLinkWeb: string,
  activationLinkApp: string,
  empresaNombre: string,
): string {
  const nombre = empresaNombre || 'Bacar sa. Seguridad Privada';
  const nombreUpper = nombre.toUpperCase();
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr>
          <td style="background:#1e3a5f;padding:32px 40px;text-align:center;">
            <p style="color:#fff;font-size:20px;font-weight:bold;margin:0;letter-spacing:1px;">${nombreUpper}</p>
            <p style="color:#93c5fd;font-size:12px;margin:6px 0 0;letter-spacing:2px;text-transform:uppercase;">Portal de Empleados · COSP</p>
          </td>
        </tr>
        <tr>
          <td style="padding:40px 40px 32px;">
            <p style="color:#1e293b;font-size:16px;line-height:1.7;margin:0 0 16px;">${nombre} te ha otorgado acceso al <strong>Portal de Empleados de COSP</strong>.</p>
            <p style="color:#475569;font-size:15px;line-height:1.7;margin:0 0 28px;">Abrí este email <strong>desde tu celular Android</strong>. Si tenés la app <strong>COSP Guardia</strong>, usá el botón índigo (abre la web y te ofrece pasar a la app). Si no, el botón verde activa en el navegador.</p>
            <table cellpadding="0" cellspacing="0" style="margin:0 auto 16px;">
              <tr>
                <td style="background:#312e81;border-radius:8px;">
                  <a href="${activationLinkApp}" target="_blank" style="display:inline-block;padding:16px 32px;color:#fff;font-size:16px;font-weight:bold;text-decoration:none;letter-spacing:0.5px;">ABRIR EN COSP GUARDIA</a>
                </td>
              </tr>
            </table>
            <table cellpadding="0" cellspacing="0" style="margin:0 auto 24px;">
              <tr>
                <td style="background:#0f766e;border-radius:8px;">
                  <a href="${activationLinkWeb}" target="_blank" style="display:inline-block;padding:14px 32px;color:#fff;font-size:15px;font-weight:bold;text-decoration:none;letter-spacing:0.5px;">ACTIVAR EN EL NAVEGADOR</a>
                </td>
              </tr>
            </table>
            <p style="color:#475569;font-size:14px;line-height:1.7;margin:0 0 8px;">Con este paso podrás ver tus turnos, marcar presencia y gestionar novedades.</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:28px 0;">
            <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:0;">Este enlace expira en 48 horas y es de un solo uso. Si no esperabas este email, podés ignorarlo.</p>
            <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:10px 0 0;">Enlace web (copiar si hace falta):<br>
              <a href="${activationLinkWeb}" style="color:#3b82f6;word-break:break-all;">${activationLinkWeb}</a>
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#f8fafc;padding:20px 40px;border-top:1px solid #e2e8f0;text-align:center;">
            <p style="color:#64748b;font-size:13px;margin:0;">Saludos,<br><strong>Equipo Operativo · ${nombre}</strong></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildPortalEmailText(
  activationLinkWeb: string,
  activationLinkApp: string,
  empresaNombre: string,
): string {
  const nombre = empresaNombre || 'Bacar sa. Seguridad Privada';
  return `${nombre} te ha otorgado acceso al Portal de Empleados de COSP.

Abrí este email desde tu celular Android.

App COSP Guardia (recomendado si ya la instalaste):
${activationLinkApp}

Portal web (solo navegador):
${activationLinkWeb}

Este enlace expira en 48 horas y es de un solo uso.

Saludos,
Equipo Operativo - ${nombre}`;
}

export const createPortalAccess = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  // Check 1: token claim (rápido, sin Firestore)
  const tokenRole = (callerAuth.token.role as string) || '';
  let hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === tokenRole.toLowerCase());

  // Check 2 (fallback): verificar en system_users por si el claim no fue configurado
  if (!hasAccess) {
    try {
      const sysDoc = await admin.firestore().collection('system_users').doc(callerAuth.uid).get();
      if (sysDoc.exists) {
        const fsRole = (sysDoc.data()?.role as string) || '';
        hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === fsRole.toLowerCase());
      }
    } catch (_) { /* ignorer, hasAccess stays false */ }
  }

  if (!hasAccess) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const { employeeIds } = data as { employeeIds: string[] };
  if (!employeeIds?.length) {
    throw new functions.https.HttpsError('invalid-argument', 'Se requiere al menos un empleado.');
  }

  if (!resolveSmtpAuth()) {
    throw new functions.https.HttpsError('failed-precondition', new MailNotConfiguredError().message);
  }

  const db = admin.firestore();
  const results: { empId: string; email: string; success: boolean; error?: string; alreadyExisted: boolean }[] = [];
  const empresaCache: Record<string, { nombre: string; replyTo: string | null }> = {};

  for (const empId of employeeIds) {
    try {
      const empDoc = await db.collection('empleados').doc(empId).get();
      if (!empDoc.exists) {
        results.push({ empId, email: '', success: false, error: 'Empleado no encontrado', alreadyExisted: false });
        continue;
      }

      const emp = empDoc.data()!;
      const email = (emp.email || emp.correo || '').toString().trim().toLowerCase();

      // Resolver nombre de empresa (con cache para no repetir lecturas)
      const empresaId = (emp.empresaId || '').toString();
      let empresaNombre = 'Bacar sa. Seguridad Privada';
      let replyTo: string | null = null;
      if (empresaId) {
        if (empresaCache[empresaId]) {
          empresaNombre = empresaCache[empresaId].nombre;
          replyTo = empresaCache[empresaId].replyTo;
        } else {
          try {
            const empDoc2 = await db.collection('empresas').doc(empresaId).get();
            if (empDoc2.exists) {
              const data = empDoc2.data()!;
              empresaNombre = data.nombre || data.name || empresaNombre;
              replyTo = replyToFromEmpresa(data);
            }
          } catch (_) {}
          empresaCache[empresaId] = { nombre: empresaNombre, replyTo };
        }
      }
      if (!email) {
        results.push({ empId, email: '', success: false, error: 'Sin email registrado', alreadyExisted: false });
        continue;
      }

      const name = (emp.name || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Empleado');

      // Crear usuario Auth si no existe
      let uid: string;
      let alreadyExisted = false;
      try {
        const existing = await admin.auth().getUserByEmail(email);
        uid = existing.uid;
        alreadyExisted = true;
        await admin.auth().setCustomUserClaims(uid, {
          role: 'employee',
          type: 'employee',
          ...(empresaId ? { empresaId } : {}),
        });
      } catch (e: any) {
        if (e.code === 'auth/user-not-found') {
          const tempPass = Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 6).toUpperCase();
          const newUser = await admin.auth().createUser({ email, password: tempPass, displayName: name });
          await admin.auth().setCustomUserClaims(newUser.uid, {
            role: 'employee',
            type: 'employee',
            ...(empresaId ? { empresaId } : {}),
          });
          uid = newUser.uid;
        } else {
          throw e;
        }
      }

      // Generar token de activación (UUID, expira 48h) — único link para crear contraseña + activar dispositivo
      const crypto = await import('crypto');
      const activationToken = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
      await db.collection('device_activations').doc(activationToken).set({
        employeeId: empId,
        uid,
        email,
        expiresAt: admin.firestore.Timestamp.fromDate(expiresAt),
        used: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      const activationLinkWeb = `https://comtroldata.web.app/app/activar?t=${activationToken}`;
      // Gmail bloquea esquemas custom (cosp-guardia://). Usamos HTTPS + open=app;
      // la página web intenta abrir la app y deja activar en navegador.
      const activationLinkApp = `https://comtroldata.web.app/app/activar?t=${activationToken}&open=app`;

      await sendSystemMail({
        to: email,
        subject: `Acceso al Portal de Empleados - ${empresaNombre}`,
        html: buildPortalEmailHtml(activationLinkWeb, activationLinkApp, empresaNombre),
        text: buildPortalEmailText(activationLinkWeb, activationLinkApp, empresaNombre),
        replyTo,
      });

      // Limpiar uid de cualquier otro documento que ya lo tenga (evita duplicados)
      const staleSnap = await db.collection('empleados')
        .where('uid', '==', uid)
        .get();
      const cleanupBatch = db.batch();
      let needsCleanup = false;
      staleSnap.docs.forEach(d => {
        if (d.id !== empId) {
          cleanupBatch.update(d.ref, { uid: admin.firestore.FieldValue.delete() });
          needsCleanup = true;
        }
      });
      if (needsCleanup) await cleanupBatch.commit();

      // Marcar invitación SOLO después del envío exitoso
      await db.collection('empleados').doc(empId).update({
        uid,
        portalInvite: {
          sent: true,
          sentAt: admin.firestore.FieldValue.serverTimestamp(),
          email,
          sentBy: callerAuth.uid,
        }
      });

      results.push({ empId, email, success: true, alreadyExisted });
    } catch (err: any) {
      results.push({ empId, email: '', success: false, error: err.message, alreadyExisted: false });
    }
  }

  return { success: true, results };
});

// =========================================================
// 14. ACTIVACIÓN DE DISPOSITIVO (device binding vía email)
// =========================================================

export const activateDevice = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Debe iniciar sesión primero.');
  }
  const { token, deviceInfo, deviceId } = data as { token: string; deviceInfo?: Record<string, string>; deviceId?: string };
  if (!token) {
    throw new functions.https.HttpsError('invalid-argument', 'Token requerido.');
  }
  const trimmedDeviceId = String(deviceId ?? '').trim();
  if (trimmedDeviceId.length < 8) {
    throw new functions.https.HttpsError('invalid-argument', 'deviceId inválido.');
  }

  const db = admin.firestore();
  const tokenRef = db.collection('device_activations').doc(token);
  const tokenDoc = await tokenRef.get();

  if (!tokenDoc.exists) {
    throw new functions.https.HttpsError('not-found', 'Token de activación inválido.');
  }

  const td = tokenDoc.data()!;

  if (td.used) {
    throw new functions.https.HttpsError('already-exists', 'Este enlace ya fue utilizado.');
  }

  if (td.expiresAt.toDate() < new Date()) {
    throw new functions.https.HttpsError('deadline-exceeded', 'El enlace de activación expiró. Pedí uno nuevo al administrador.');
  }

  if (td.uid !== context.auth.uid) {
    throw new functions.https.HttpsError('permission-denied', 'Este enlace no corresponde a tu cuenta.');
  }

  const empSnap = await db.collection('empleados').doc(td.employeeId).get();
  const empresaId = (empSnap.data()?.empresaId as string) || null;

  try {
    await bindGuardDevice(db, {
      uid: context.auth.uid,
      employeeId: td.employeeId,
      empresaId,
      deviceId: trimmedDeviceId,
      source: 'email_link',
      deviceInfo: deviceInfo || {},
      tokenExtras: {
        activatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
    });
  } catch (err) {
    rethrowBindGuardDeviceError(err);
  }

  await tokenRef.update({ used: true, usedAt: admin.firestore.FieldValue.serverTimestamp() });

  return { success: true, employeeId: td.employeeId };
});

// =========================================================
// 15. ACTIVACIÓN COMPLETA: contraseña + dispositivo en un paso (sin auth previa)
// =========================================================

export const activateAndSetPassword = functions.https.onCall(activateAndSetPasswordHandler);

export {
  requestGuardDeviceRegistration,
  approveGuardDeviceRegistration,
  rejectGuardDeviceRegistration,
  unbindGuardDevice,
  getGuardDeviceRegistrationStatus,
  listPendingGuardDeviceRegistrations,
} from './auth/guardDeviceRegistration';

// =========================================================
// 16. ACCESO AL PORTAL DE CLIENTES
// =========================================================

function buildClientPortalEmailHtml(resetLink: string, clientName: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr>
          <td style="background:#1e3a5f;padding:32px 40px;text-align:center;">
            <p style="color:#fff;font-size:20px;font-weight:bold;margin:0;letter-spacing:1px;">BACAR SA. SEGURIDAD PRIVADA</p>
            <p style="color:#93c5fd;font-size:12px;margin:6px 0 0;letter-spacing:2px;text-transform:uppercase;">Portal de Clientes · COSP</p>
          </td>
        </tr>
        <tr>
          <td style="padding:40px 40px 32px;">
            <p style="color:#1e293b;font-size:16px;line-height:1.7;margin:0 0 16px;">Bacar sa. Seguridad Privada te ha otorgado acceso al <strong>Portal de Clientes de COSP</strong> para gestionar el personal autorizado de <strong>${clientName}</strong>.</p>
            <p style="color:#475569;font-size:15px;line-height:1.7;margin:0 0 28px;">Hacé clic en el botón de abajo para crear tu contraseña y acceder al portal:</p>
            <table cellpadding="0" cellspacing="0" style="margin:0 auto 32px;">
              <tr>
                <td style="background:#4f46e5;border-radius:8px;">
                  <a href="${resetLink}" target="_blank" style="display:inline-block;padding:14px 36px;color:#fff;font-size:15px;font-weight:bold;text-decoration:none;letter-spacing:0.5px;">CREAR CONTRASEÑA</a>
                </td>
              </tr>
            </table>
            <p style="color:#475569;font-size:14px;line-height:1.7;margin:0 0 8px;">Una vez que crees tu contraseña, podrás consultar los accesos del día y gestionar el personal autorizado de tus objetivos.</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:28px 0;">
            <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:0;">Si no esperabas este email, podés ignorarlo. El enlace caduca en 24 horas.</p>
            <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:10px 0 0;">Si el botón no funciona, copiá este enlace en tu navegador:<br>
              <a href="${resetLink}" style="color:#3b82f6;word-break:break-all;">${resetLink}</a>
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#f8fafc;padding:20px 40px;border-top:1px solid #e2e8f0;text-align:center;">
            <p style="color:#64748b;font-size:13px;margin:0;">Saludos,<br><strong>Equipo Operativo · Bacar sa. Seguridad Privada</strong></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildClientPortalEmailText(resetLink: string, clientName: string): string {
  return `Bacar sa. Seguridad Privada te ha otorgado acceso al Portal de Clientes de COSP para gestionar el personal autorizado de ${clientName}.

Hacé clic en el siguiente enlace para crear tu contraseña y acceder al portal:

${resetLink}

Una vez que crees tu contraseña, podrás consultar los accesos del día y gestionar el personal autorizado de tus objetivos.

Si no esperabas este email, podés ignorarlo. El enlace caduca en 24 horas.

Saludos,
Equipo Operativo - Bacar sa. Seguridad Privada`;
}

export const createClientPortalAccess = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const tokenRole = (callerAuth.token.role as string) || '';
  let hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === tokenRole.toLowerCase());

  if (!hasAccess) {
    try {
      const sysDoc = await admin.firestore().collection('system_users').doc(callerAuth.uid).get();
      if (sysDoc.exists) {
        const fsRole = (sysDoc.data()?.role as string) || '';
        hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === fsRole.toLowerCase());
      }
    } catch (_) { /* ignore */ }
  }

  if (!hasAccess) {
    throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');
  }

  const { clientId, clientName, nombre, email, objectiveIds, empresaId } = data as {
    clientId: string;
    clientName: string;
    nombre: string;
    email: string;
    objectiveIds?: string[];
    empresaId?: string;
  };

  if (!clientId || !clientName || !nombre || !email) {
    throw new functions.https.HttpsError('invalid-argument', 'Se requieren clientId, clientName, nombre y email.');
  }

  if (!resolveSmtpAuth()) {
    throw new functions.https.HttpsError('failed-precondition', new MailNotConfiguredError().message);
  }

  const db = admin.firestore();
  const normalizedEmail = email.trim().toLowerCase();

  // Crear o reutilizar usuario Auth
  let uid: string;
  let alreadyExisted = false;
  try {
    const existing = await admin.auth().getUserByEmail(normalizedEmail);
    uid = existing.uid;
    alreadyExisted = true;
  } catch (e: any) {
    if (e.code === 'auth/user-not-found') {
      const tempPass = Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 6).toUpperCase();
      const newUser = await admin.auth().createUser({ email: normalizedEmail, password: tempPass, displayName: nombre });
      await admin.auth().setCustomUserClaims(newUser.uid, { role: 'client', type: 'client_user' });
      uid = newUser.uid;
    } else {
      throw e;
    }
  }

  // Anti-secuestro de cliente: un usuario de portal (1 Auth uid) pertenece a UN solo cliente.
  // Si el email ya está vinculado a otro clientId, bloquear (no reasignar) antes de enviar email.
  try {
    const existingClientUserSnap = await db.collection('client_users').where('uid', '==', uid).get();
    const conflict = existingClientUserSnap.docs
      .map(d => d.data())
      .find(cu => {
        const cuClientId = String(cu?.clientId || '').trim();
        return cuClientId && cuClientId !== clientId;
      });
    if (conflict) {
      throw new functions.https.HttpsError(
        'already-exists',
        `El email ${normalizedEmail} ya está vinculado al cliente "${conflict.clientName || conflict.clientId}". ` +
        'Un usuario de portal sólo puede pertenecer a un cliente. Usá otro email o eliminá el acceso anterior desde la ficha de ese cliente.',
      );
    }
  } catch (e: any) {
    if (e instanceof functions.https.HttpsError) throw e;
    // Error de lectura → continuar (no bloquear por fallo transitorio de Firestore).
  }

  // Generar enlace de reset
  const resetLink = await admin.auth().generatePasswordResetLink(normalizedEmail, {
    url: 'https://comtroldata.web.app/cliente/dashboard',
  });

  let clientReplyTo: string | null = null;
  if (empresaId) {
    try {
      const empresaDoc = await db.collection('empresas').doc(empresaId).get();
      if (empresaDoc.exists) clientReplyTo = replyToFromEmpresa(empresaDoc.data());
    } catch { /* el mail sale igual, sin reply-to */ }
  }
  await sendSystemMail({
    to: normalizedEmail,
    subject: 'Acceso al Portal de Clientes - COSP',
    html: buildClientPortalEmailHtml(resetLink, clientName),
    text: buildClientPortalEmailText(resetLink, clientName),
    replyTo: clientReplyTo,
  });

  // Intentar obtener empresaId del doc clients si no vino en el payload
  let resolvedEmpresaId = empresaId || '';
  if (!resolvedEmpresaId) {
    try {
      const clientDoc = await db.collection('clients').doc(clientId).get();
      if (clientDoc.exists) resolvedEmpresaId = clientDoc.data()?.empresaId || '';
    } catch { /* ignore */ }
  }

  const clientUserData: Record<string, any> = {
    uid,
    clientId,
    clientName,
    nombre: nombre.trim(),
    email: normalizedEmail,
    activo: true,
    objectiveIds: objectiveIds || [],
    ...(resolvedEmpresaId ? { empresaId: resolvedEmpresaId } : {}),
    portalInvite: {
      sent: true,
      sentAt: admin.firestore.FieldValue.serverTimestamp(),
      email: normalizedEmail,
      sentBy: callerAuth.uid,
    },
  };

  // El doc canónico de client_users usa el UID como ID (el portal lee con
  // getDoc(doc('client_users', uid)) y las reglas asumen docId == uid).
  const canonicalRef = db.collection('client_users').doc(uid);
  const canonicalSnap = await canonicalRef.get();
  await canonicalRef.set(
    {
      ...clientUserData,
      ...(canonicalSnap.exists ? {} : { creadoEn: admin.firestore.FieldValue.serverTimestamp() }),
    },
    { merge: true },
  );

  // Migrar/limpiar docs legacy con ID autogenerado para el mismo uid (evita duplicados en el CRM).
  try {
    const legacySnap = await db.collection('client_users').where('uid', '==', uid).get();
    const batch = db.batch();
    let hasLegacy = false;
    legacySnap.docs.forEach((d) => {
      if (d.id !== uid) {
        batch.delete(d.ref);
        hasLegacy = true;
      }
    });
    if (hasLegacy) await batch.commit();
  } catch { /* ignore */ }

  return { success: true, alreadyExisted, email: normalizedEmail };
});

// =========================================================
// Notifications
// =========================================================
export { onNovedadCreated } from './notifications/onNovedadCreated';
export { onTurnoWrite } from './notifications/onTurnoWrite';
export { syncTurnoClientOwner } from './integrity/syncTurnoClientOwner';
export { scheduledIntegrityScan } from './integrity/integrityScan';
export { scheduledExperienciaObjetivos } from './rrhh/experienciaObjetivosJob';
export { onCronogramaPublished } from './notifications/onCronogramaPublished';
export { onEmployeeNotificationCreated } from './notifications/onEmployeeNotificationCreated';
export { onVacanteCorrectionCreated } from './notifications/onVacanteCorrectionCreated';
export { onGuardAbsenceDetected } from './notifications/onGuardAbsenceDetected';
export { onSolicitudEventoCreated } from './notifications/onSolicitudEventoCreated';
export { flushShiftNotifDigests } from './notifications/shiftNotifDigest';

// =========================================================
// Payroll API (HTTP) — para sistemas de liquidación externos
// =========================================================
export { payrollApi } from './payroll-api/handler';

// =========================================================
// Payroll API Keys — gestión de claves desde el panel admin
// =========================================================

export const createPayrollApiKey = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 30, memory: '256MB' })
    .https.onCall(async (data: any, context) => {
        if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Login requerido.');
        const crypto = await import('crypto');
        const { name, scopes, empresaId } = data || {};
        if (!name || !empresaId) {
            throw new functions.https.HttpsError('invalid-argument', 'name y empresaId son requeridos.');
        }
        const validScopes = ['payroll.read', 'payroll.close'];
        const cleanScopes: string[] = Array.isArray(scopes)
            ? scopes.filter((s: string) => validScopes.includes(s))
            : ['payroll.read'];
        if (cleanScopes.length === 0) cleanScopes.push('payroll.read');

        const rawKey = 'csp_' + crypto.randomBytes(21).toString('base64url');
        const prefix = rawKey.slice(0, 8);
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = crypto.createHash('sha256').update(salt + rawKey).digest('hex');

        const db = admin.firestore();
        const ref = db.collection('integraciones_api').doc();
        await ref.set({
            name: String(name).slice(0, 80),
            empresaId: String(empresaId),
            scopes: cleanScopes,
            status: 'active',
            apiKeyPrefix: prefix,
            apiKeyHash: hash,
            salt,
            createdAt: admin.firestore.Timestamp.now(),
            createdBy: context.auth.uid,
        });
        return { id: ref.id, apiKey: rawKey, prefix };
    });

export const revokePayrollApiKey = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 15, memory: '128MB' })
    .https.onCall(async (data: any, context) => {
        if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Login requerido.');
        const { keyId } = data || {};
        if (!keyId) throw new functions.https.HttpsError('invalid-argument', 'keyId requerido.');
        const db = admin.firestore();
        const ref = db.collection('integraciones_api').doc(String(keyId));
        const snap = await ref.get();
        if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Clave no encontrada.');
        await ref.update({
            status: 'revoked',
            revokedAt: admin.firestore.Timestamp.now(),
            revokedBy: context.auth.uid,
        });
        return { success: true };
    });

// Callable interna — usada por el panel admin (/admin/liquidaciones).
// No requiere API Key; valida Firebase Auth.
export const getPayrollSnapshotInternal = functions
    .region('us-central1')
    .runWith({ timeoutSeconds: 120, memory: '512MB' })
    .https.onCall(async (data: any, context) => {
        if (!context.auth) {
            throw new functions.https.HttpsError('unauthenticated', 'Login requerido.');
        }
        const { parseCycleId } = await import('./payroll-api/cycle');
        const { buildLiquidacionSnapshot } = await import('./payroll-api/calc');
        const cycleId = String(data?.cycleId || '');
        const empresaId = String(data?.empresaId || '');
        const cycle = parseCycleId(cycleId);
        if (!cycle) {
            throw new functions.https.HttpsError('invalid-argument', 'cycleId debe tener formato YYYY-MM.');
        }
        if (!empresaId) {
            throw new functions.https.HttpsError('invalid-argument', 'empresaId requerido.');
        }
        const hoursMode: 'planned' | 'real' = data?.hoursMode === 'planned' ? 'planned' : 'real';
        return buildLiquidacionSnapshot({
            cycle,
            empresaId,
            clientIdFilter: data?.clientIdFilter ? String(data.clientIdFilter) : undefined,
            page: data?.page ? Number(data.page) : 1,
            pageSize: data?.pageSize ? Number(data.pageSize) : 500,
            hoursMode,
        });
    });

export const sendTestNotification = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Login required');
  const db = admin.firestore();
  const uid = context.auth.uid;
  const role = String(context.auth.token?.role || '').toUpperCase();
  const isSuper = isSuperAdminBackupRole(role) || role === 'SUPERADMIN' || role === 'SUPER_ADMIN' || role === 'SP';
  const asEmployeeId = typeof data?.employeeId === 'string' ? data.employeeId.trim() : '';

  let tokens: string[] = [];
  if (asEmployeeId) {
    if (!isSuper) {
      throw new functions.https.HttpsError(
        'permission-denied',
        'Solo SuperAdmin puede enviar push de prueba a otro legajo.',
      );
    }
    const empDoc = await db.collection('empleados').doc(asEmployeeId).get();
    const empUid = empDoc.exists ? (empDoc.data()?.uid as string | undefined) : undefined;
    const [byEmp, byUid] = await Promise.all([
      db.collection('device_tokens').where('employeeId', '==', asEmployeeId).get(),
      empUid
        ? db.collection('device_tokens').where('uid', '==', empUid).get()
        : Promise.resolve({ docs: [] as admin.firestore.QueryDocumentSnapshot[] }),
    ]);
    const set = new Set<string>();
    [...byEmp.docs, ...byUid.docs].forEach((d) => {
      const t = d.data()?.token;
      if (typeof t === 'string' && t.length > 10) set.add(t);
    });
    tokens = Array.from(set);
    if (!tokens.length) {
      throw new functions.https.HttpsError(
        'not-found',
        'No hay tokens FCM para ese legajo. El vigilador debe abrir la app, aceptar notificaciones y (si es preview) reentrar al preview.',
      );
    }
  } else {
    const tokensSnap = await db.collection('device_tokens').where('uid', '==', uid).get();
    tokens = tokensSnap.docs
      .map((d) => d.data()?.token)
      .filter((t): t is string => typeof t === 'string' && t.length > 10);
    if (!tokens.length) {
      throw new functions.https.HttpsError(
        'not-found',
        'No hay tokens FCM para esta cuenta. Abrí la app en el teléfono, aceptá notificaciones y reintentá.',
      );
    }
  }

  const title: string = data?.title || 'CronoApp';
  const body: string = data?.body || 'Notificación de prueba';
  const notifType = String(data?.type || 'SYSTEM_TEST').trim() || 'SYSTEM_TEST';
  const message: admin.messaging.MulticastMessage = {
    notification: { title, body },
    data: {
      type: notifType,
      link: '/app/',
    },
    android: {
      priority: 'high',
      notification: {
        channelId: 'default',
      },
    },
    webpush: {
      notification: { title, body, icon: '/icons/icon-192x192.png', requireInteraction: false },
      fcmOptions: { link: '/app/' },
    },
    tokens,
  };
  const result = await admin.messaging().sendEachForMulticast(message);
  return { successCount: result.successCount, failureCount: result.failureCount };
});

// =========================================================
// 15. AUTO-COMPLETAR TURNOS (SCHEDULED - cada 5 minutos)
// =========================================================
// Lógica:
//   A) Turno tiene relevo ya PRESENTE → cerrar (el handover no lo cerró, safety net)
//   B) Turno tiene relevo pero NO llegó → NO cerrar, crear novedad de AUSENCIA_RELEVO
//   C) Turno sin relevo programado → cerrar directamente al vencimiento
export const autoCompletarTurnos = functions
  .region('us-central1')
  .pubsub.schedule('every 5 minutes')
  .onRun(async () => {
    const db = admin.firestore();
    // Corre aunque el CC esté apagado: el tope de jornada cierra igual, en modo silencioso.
    const cc = await loadCentroControlState(db);
    const now = admin.firestore.Timestamp.now();
    const pass = await runAutoCompletarTurnosPass(db, {
      isEnabled: (eid) => cc.isEnabled(String(eid ?? '')),
      isDemo: (eid) => cc.isDemo(eid == null ? undefined : String(eid)),
      shiftEmpresaId,
      sameTenantShift,
      getEmployeeTokens,
    }, now);
    console.log(`[autoCompletarTurnos] Completados: ${pass.completed} | Alertas sin relevo: ${pass.alertedNoRelief}`);
    return null;
  });

// =========================================================
// 16. DETECTAR AUSENCIAS (SCHEDULED - cada 5 minutos)
// =========================================================
// Fases:
//   ALERTA  (startTime + 15min): push al empleado "¿Estás en tu puesto?"
//   AUSENTE (startTime + 60min): marcar ABSENT + novedad operaciones
const SKIP_STATUSES = new Set(['PRESENT', 'ABSENT', 'COMPLETED', 'INTERRUPTED', 'CANCELLED']);
const SKIP_CODES    = new Set(['F', 'FF', 'V', 'L', 'A', 'E', 'AA', 'FP']);

function shiftEmpresaId(shift: FirebaseFirestore.DocumentData): string {
  return String(shift.empresaId ?? '').trim();
}

function sameTenantShift(
  a: FirebaseFirestore.DocumentData,
  b: FirebaseFirestore.DocumentData,
): boolean {
  const ae = shiftEmpresaId(a);
  const be = shiftEmpresaId(b);
  if (ae && be) return ae === be;
  if (ae && !be) return false;
  return true;
}

async function getEmployeeTokens(db: admin.firestore.Firestore, employeeId: string): Promise<string[]> {
  if (!employeeId || employeeId === 'VACANTE') return [];
  const empDoc = await db.collection('empleados').doc(employeeId).get();
  const authUid: string | undefined = empDoc.data()?.uid;
  const tokens = new Set<string>();
  const collect = (snap: FirebaseFirestore.QuerySnapshot) => {
    for (const d of snap.docs) {
      const t = d.data()?.token;
      if (typeof t === 'string' && t.length > 10) tokens.add(t);
    }
  };
  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [
    db.collection('device_tokens').where('employeeId', '==', employeeId).get(),
  ];
  if (authUid) {
    queries.push(db.collection('device_tokens').where('uid', '==', authUid).get());
  }
  const snaps = await Promise.all(queries);
  snaps.forEach(collect);
  return [...tokens];
}

export const detectarAusencias = functions
  .region('us-central1')
  .pubsub.schedule('every 5 minutes')
  .onRun(async () => {
    const db = admin.firestore();
    const cc = await loadCentroControlState(db);
    if (!cc.anyEnabled) {
      console.log('[detectarAusencias] Centro de Control desactivado en todas las empresas');
      return null;
    }
    const now = admin.firestore.Timestamp.now();
    const nowMs = now.toMillis();

    // Aviso T−5 y ¿Venís? a T: scheduledArrivalNotices (cada 1 min). Este cron queda en T+30.

    // ── BLOQUE 2: ausencia automática AA a T+30 ──────────────────────────────
    // Ventana: turnos que empezaron entre hace 8h y hace 30min
    const windowFrom = admin.firestore.Timestamp.fromMillis(nowMs - 8 * 60 * 60 * 1000);
    const windowTo   = admin.firestore.Timestamp.fromMillis(nowMs - 30 * 60 * 1000);

    const snap = await db.collection('turnos')
      .where('startTime', '>=', windowFrom)
      .where('startTime', '<=', windowTo)
      .get();

    if (snap.empty) return null;

    let alerts = 0;
    let absents = 0;
    const excludedObjectives = await loadObjectiveIdsExcluidos(db);

    for (const docSnap of snap.docs) {
      const shift = docSnap.data();

      if (String(shift.absenceDetectedBy || '') === 'AVISO_PORTAL') continue;
      if (turnoFueraDeCentroDeControl(shift, excludedObjectives)) continue;
      if (!cc.isEnabled(shift.empresaId)) continue;
      if (cc.isDemo(shift.empresaId)) continue; // Demo genera presentes/ausentes/tardes
      // Saltar si ya está resuelto o si es una vacante (vacantes tienen su propio flujo)
      if (shift.draft === true) continue;              // borrador no publicado
      if (skipAbsencePipelineForShift(shift as Record<string, unknown>)) continue;
      if (SKIP_STATUSES.has(shift.status || '')) continue;
      // Quien ya fichó (también llegada tarde sin aviso, T+5…T+30) queda isPresent: no AUTO_T30.
      if (shift.isPresent === true || shift.isCompleted === true) continue;
      // Turno cortado: quien fichó un tramo y quedó PENDING en el corte no está ausente.
      if (turnoCortadoConPresencia(shift)) continue;
      if (shift.isUnassigned === true) continue;         // vacante → no es ausencia
      if (shift.isReportedToPlanning === true) continue; // ya gestionado
      if (SKIP_CODES.has((shift.code || '').toUpperCase())) continue;
      if (!shift.employeeId || shift.employeeId === 'VACANTE') continue;
      if (isRetShift(shift as Record<string, unknown>) || isZeroDurationShift(shift as Record<string, unknown>)) continue;
      // Cobertura urgente: sin AA automática. La anticipada sí (T+30, como un turno planificado).
      if (shift.coberturaUrgente === true) continue;

      const startMs: number = shift.startTime?.toMillis?.() ?? 0;
      if (!startMs) continue;

      // Turnos de planificación (SLA_VIRTUAL, PLANIFICADOR o sin origin) solo se procesan
      // si el cronograma del objetivo/mes está publicado; RETEN y OPERATIONS_COVERAGE son
      // operativos explícitos y siempre se procesan.
      const planningOrigins = new Set(['', 'PLANIFICADOR', 'SLA_VIRTUAL', undefined]);
      if (planningOrigins.has(shift.origin) && shift.objectiveId) {
        const { year: chkYear, month: chkMonth } = ymCordobaParts(new Date(startMs));
        const empId = shiftEmpresaId(shift);
        const docIds = planificacionEstadoLookupDocIds(empId, shift.objectiveId, chkYear, chkMonth);
        const planDocs = await Promise.all(docIds.map(id => db.doc(`planificacion_estados/${id}`).get()));
        if (!planDocs.some(s => s.exists)) continue; // cronograma no publicado → no generar ausencia
      }

      const elapsedMin = (nowMs - startMs) / 60000;

      const tryMarkAbsent = async (reason: Parameters<typeof markShiftAbsent>[2]['reason']) => {
        const r = await markShiftAbsent(db, docSnap.id, { reason, by: 'SYSTEM_SCHEDULER' });
        if (!r.applied) return false;
        absents++;
        const tokens = await getEmployeeTokens(db, shift.employeeId);
        if (tokens.length > 0) {
          const startStr = shift.startTime?.toDate
            ? shift.startTime.toDate().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Cordoba' })
            : '';
          const absName = guardFirstName({ employeeName: shift.employeeName });
          const absWhere = shift.objectiveName ? ` en ${shift.objectiveName}` : '';
          const absBody = `${absName ? `${absName}, ` : ''}no registramos tu ingreso de las ${startStr}${absWhere}. Si fue un error, avisale a Operaciones.`;
          try {
            await admin.messaging().sendEachForMulticast({
              tokens,
              notification: {
                title: 'Ausencia registrada',
                body: absBody,
              },
              webpush: {
                notification: {
                  title: 'Ausencia registrada',
                  body: absBody,
                  icon: '/icons/icon-192x192.png',
                  requireInteraction: true,
                },
                fcmOptions: { link: '/app/' },
              },
            });
          } catch (e) {
            console.warn(`[detectarAusencias] Push error para ${shift.employeeId}:`, e);
          }
        }
        await db.collection('audit_logs').add({
          action: 'AUTO_MARK_ABSENT',
          actorName: 'Sistema (Scheduler)',
          actorUid: 'SYSTEM',
          module: 'OPERACIONES',
          shiftId: docSnap.id,
          details: `Ausencia automática (${reason}): ${shift.employeeName || ''} — ${shift.objectiveName || ''} (${Math.round(elapsedMin)} min)`,
          timestamp: now,
        });
        return true;
      };

      if (shift.lateArrivalAt || shift.lateArrivalConfirmed || shift.lateETA || String(shift.checkInStatus || '').toUpperCase() === 'LATE_PENDING') {
        const etaMs = shift.lateArrivalEtaAt?.toMillis?.() ?? 0;
        const deadlineMs = lateAbsenceDeadlineMs(startMs, etaMs);
        if (nowMs >= deadlineMs && !shift.absenceDetectedAt) {
          if (shift.notifiedAbsent === true) continue;
          if (shift.isReten === true || shift.origin === 'RETEN') continue;
          const endMsCheck = shift.endTime?.toMillis?.() ?? 0;
          if (!isAutoAbsenceSpanPlausible(startMs, endMsCheck)) continue;
          await tryMarkAbsent('ETA_VENCIDA');
        }
        continue;
      }

      // ── AUSENTE: T+30 sin marcar presente → ausencia automática AA ──
      if (elapsedMin >= 30) {
        // Evitar procesar dos veces — pero antes corregir fecha si hay ausencia con fecha incorrecta
        if (shift.absenceDetectedAt) {
          // Corrección retroactiva: turnos nocturnos cuya ausencia fue guardada con fecha UTC en vez de UTC-3
          try {
            const fixArDate = new Date(startMs - 3 * 60 * 60 * 1000);
            const fixDateStr = `${fixArDate.getUTCFullYear()}-${String(fixArDate.getUTCMonth() + 1).padStart(2, '0')}-${String(fixArDate.getUTCDate()).padStart(2, '0')}`;
            const fixSnap = await db.collection('ausencias').where('shiftId', '==', docSnap.id).limit(1).get();
            if (!fixSnap.empty) {
              const fixData = fixSnap.docs[0].data();
              if (fixData.startDate !== fixDateStr || fixData.endDate !== fixDateStr) {
                const st = shift.startTime?.toDate ? shift.startTime.toDate() : new Date(startMs);
                const et = shift.endTime?.toMillis ? new Date(shift.endTime.toMillis()) : null;
                const fmtT = (d: Date) => d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Cordoba' });
                const horario = et ? `${fmtT(st)} - ${fmtT(et)}` : fmtT(st);
                await fixSnap.docs[0].ref.update({
                  startDate: fixDateStr,
                  endDate: fixDateStr,
                  reason: `No presentacion al turno ${horario} - ${shift.objectiveName || ''} (${shift.positionName || ''})`,
                });
                console.log(`[detectarAusencias] Corrección fecha retro: ${fixData.startDate} → ${fixDateStr} turno ${docSnap.id}`);
              }
            }
          } catch (fixErr) {
            console.warn('[detectarAusencias] Error corrección fecha retro:', fixErr);
          }
          try {
            await openLateAbsenceVacancy(db, docSnap.id);
          } catch (vacErr) {
            console.warn('[detectarAusencias] vacante T+60:', (vacErr as Error)?.message);
          }
          continue;
        }
        if (shift.notifiedAbsent === true) continue;
        if (shift.isReten === true || shift.origin === 'RETEN') continue;
        const endMs = shift.endTime?.toMillis?.() ?? 0;
        // Solo se descarta el doc de 24 h (franco/licencia/registro); un turno de 8 h a T+30 sí es AA.
        if (!isAutoAbsenceSpanPlausible(startMs, endMs)) continue;

        await tryMarkAbsent('AUTO_T30');
      }
    }

    try {
      const convocados = await runConvocadoAbsentPass(db, now, cc);
      if (convocados > 0) {
        console.log(`[detectarAusencias] Convocados sin llegada: ${convocados}`);
      }
    } catch (e) {
      console.error('[detectarAusencias] runConvocadoAbsentPass:', (e as Error)?.message);
    }

    try {
      const follow = await runConvocadoFollowUp(db, now);
      if (follow > 0) {
        console.log(`[detectarAusencias] Convocado seguimiento: ${follow}`);
      }
    } catch (e) {
      console.error('[detectarAusencias] runConvocadoFollowUp:', (e as Error)?.message);
    }

    console.log(`[detectarAusencias] Alertas: ${alerts} | Marcados ausentes: ${absents}`);
    return null;
  });

// =========================================================
export const gestionarVacantes = functions
  .region('us-central1')
  .pubsub.schedule('every 5 minutes')
  .onRun(async () => {
    const db = admin.firestore();
    const cc = await loadCentroControlState(db);
    if (!cc.anyEnabled) {
      console.log('[gestionarVacantes] Centro de Control desactivado en todas las empresas');
      return null;
    }
    const now = admin.firestore.Timestamp.now();
    const nowMs = now.toMillis();

    // Buscar vacantes: próximas 4h + últimas 12h (captura vacantes ya iniciadas sin cobertura)
    const windowStart = admin.firestore.Timestamp.fromMillis(nowMs - 12 * 60 * 60 * 1000);
    const windowEnd   = admin.firestore.Timestamp.fromMillis(nowMs + 4 * 60 * 60 * 1000);

    // Filtrar isUnassigned en memoria para evitar índice compuesto
    const snap = await db.collection('turnos')
      .where('startTime', '>=', windowStart)
      .where('startTime', '<=', windowEnd)
      .get();

    if (snap.empty) return null;

    const excludedObjectives = await loadObjectiveIdsExcluidos(db);

    // Pre-fetch planificacion_estados para todos los objetivos con vacantes de planning
    // Los turnos operativos (RETEN/OPERATIONS_COVERAGE/SLA_VIRTUAL) siempre se procesan.
    const planKeySet = new Set<string>();
    for (const docSnap of snap.docs) {
      const sh = docSnap.data();
      if (sh.draft === true) continue;
      if (sh.isUnassigned !== true && sh.employeeId !== 'VACANTE') continue;
      const shOrigin = String(sh.origin || '');
      const isOps = ['RETEN','OPERATIONS_COVERAGE','SLA_VIRTUAL'].includes(shOrigin) || !!sh.isReten || sh.resolvedBy === 'OPERACIONES';
      if (!isOps && sh.objectiveId) {
        const startMs = sh.startTime?.toMillis?.() ?? 0;
        if (startMs) {
          planKeySet.add(arPlanificacionEstadoKey(String(sh.objectiveId), startMs));
        }
      }
    }
    const publishedPlanKeys = new Set<string>();
    const planKeyArr = Array.from(planKeySet);
    for (let i = 0; i < planKeyArr.length; i += 30) {
      const chunk = planKeyArr.slice(i, i + 30);
      if (chunk.length === 0) continue;
      const pubSnap = await db.collection('planificacion_estados')
        .where(admin.firestore.FieldPath.documentId(), 'in', chunk)
        .get();
      for (const d of pubSnap.docs) {
        const pub = d.data()?.publishedAt;
        if (pub != null && pub !== '') publishedPlanKeys.add(d.id);
      }
    }

    let sentToPlanning = 0;
    let sentToProtocol = 0;
    const vacantesOpCache = new ObjectiveOperationCache();

    for (const docSnap of snap.docs) {
      const shift = docSnap.data();

      if (turnoFueraDeCentroDeControl(shift, excludedObjectives)) continue;
      if (!cc.isEnabled(shift.empresaId)) continue;
      // Ignorar borradores de planificación (draft flag)
      if (shift.draft === true) continue;
      if (isRetShift(shift as Record<string, unknown>)) continue;
      if (skipAbsencePipelineForShift(shift as Record<string, unknown>)) continue;
      if (isEventoShift(shift as Record<string, unknown>)) continue;
      // Solo vacantes sin asignación
      if (shift.isUnassigned !== true && shift.employeeId !== 'VACANTE') continue;
      // Turnos de planning: solo procesar si la planificación está publicada (BORRADOR → skip)
      {
        const shOrigin = String(shift.origin || '');
        const isOps = ['RETEN','OPERATIONS_COVERAGE','SLA_VIRTUAL'].includes(shOrigin) || !!shift.isReten || shift.resolvedBy === 'OPERACIONES';
        if (!isOps && shift.objectiveId) {
          const startMs2 = shift.startTime?.toMillis?.() ?? 0;
          if (startMs2) {
            const planKey = arPlanificacionEstadoKey(String(shift.objectiveId), startMs2);
            if (!publishedPlanKeys.has(planKey)) continue;
          }
        }
      }
      if ((await vacantesOpCache.operationVerdict(db, shift as Record<string, unknown>)) === 'OUT') continue;

      // Ignorar si ya fue cancelada o resuelta
      const st = (shift.status || '').toUpperCase();
      if (['CANCELLED', 'COMPLETED', 'PRESENT'].includes(st)) continue;
      if (shift.isResolvedByOps === true) continue;
      if (SKIP_CODES.has((shift.code || '').toUpperCase())) continue;

      const startMs: number = shift.startTime?.toMillis?.() ?? 0;
      if (!startMs) continue;
      const minutesUntil = (startMs - nowMs) / 60000;

      // ── Ya iniciada (minutesUntil < 0): escalar directo a Protocolo ──
      if (minutesUntil < 0 && !shift.vacanteProtocoloAt) {
        await docSnap.ref.update({ vacanteProtocoloAt: now, vacanteEscalada: true });

        const vacEmpresa = shiftEmpresaId(shift) || 'bacarsa';
        const vacManual = await shouldSuppressCcAutoAlerts(db, vacEmpresa);
        // Manual / MR por defecto: marca el puesto, sin alerta CC ni cascada.
        if (!vacManual) {
          {
            const safeId = docSnap.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
            const protRef = db.collection('novedades').doc(`autodev_prot_${safeId}`);
            const existDoc = await protRef.get();
            if (!existDoc.exists) {
              await protRef.set({
                type: 'VACANTE_PROTOCOLO_COBERTURA',
                status: 'PENDIENTE',
                shiftId: docSnap.id,
                objectiveId: shift.objectiveId || null,
                objectiveName: shift.objectiveName || '',
                clientId: shift.clientId || null,
                empresaId: vacEmpresa || null,
                positionName: shift.positionName || '',
                description: `⚠️ PROTOCOLO: Vacante ACTIVA en ${shift.objectiveName || ''} (${shift.positionName || ''}) sin cobertura. Turno ya iniciado hace ${Math.round(Math.abs(minutesUntil))} min.`,
                minutesUntilStart: Math.round(minutesUntil),
                createdAt: now,
                source: 'SYSTEM_SCHEDULER',
              });
            }
          }

          await db.collection('audit_logs').add({
            action: 'VACANTE_PROTOCOLO_AUTO',
            actorName: 'Sistema (Scheduler)',
            actorUid: 'SYSTEM',
            module: 'OPERACIONES',
            shiftId: docSnap.id,
            details: `Protocolo activado (turno ya iniciado): vacante sin cubrir en ${shift.objectiveName || ''} — ${Math.round(Math.abs(minutesUntil))} min activo`,
            timestamp: now,
          });

          sentToProtocol++;
          await iniciarCascadaCobertura(db, {
            id: docSnap.id,
            empresaId: vacEmpresa,
            objectiveId: String(shift.objectiveId || ''),
            objectiveName: String(shift.objectiveName || ''),
            positionName: String(shift.positionName || ''),
            clientId: String(shift.clientId || ''),
            clientName: String(shift.clientName || ''),
            code: String(shift.code || ''),
            startTime: shift.startTime,
            endTime: shift.endTime,
          }, 'AUTO');
        }
        continue;
      }

      // ── T-1h: Protocolo de Cobertura ──────────────────────────────
      if (minutesUntil <= 60 && !shift.vacanteProtocoloAt) {
        await docSnap.ref.update({
          vacanteProtocoloAt: now,
          vacanteEscalada: true,
        });

        const vacEmpresa = shiftEmpresaId(shift) || 'bacarsa';
        const vacManual = await shouldSuppressCcAutoAlerts(db, vacEmpresa);
        if (!vacManual) {
          // ID determinístico = mismo que usa el front (autodev_prot_) para evitar duplicar
          {
            const safeId = docSnap.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
            const protRef = db.collection('novedades').doc(`autodev_prot_${safeId}`);
            const existDoc = await protRef.get();
            if (!existDoc.exists) {
              await protRef.set({
                type: 'VACANTE_PROTOCOLO_COBERTURA',
                status: 'PENDIENTE',
                shiftId: docSnap.id,
                objectiveId: shift.objectiveId || null,
                objectiveName: shift.objectiveName || '',
                clientId: shift.clientId || null,
                empresaId: vacEmpresa || null,
                positionName: shift.positionName || '',
                description: `⚠️ PROTOCOLO: Vacante en ${shift.objectiveName || ''} (${shift.positionName || ''}) sin cubrir a ${Math.round(minutesUntil)} min del inicio. Requiere acción inmediata de Operaciones.`,
                minutesUntilStart: Math.round(minutesUntil),
                createdAt: now,
                source: 'SYSTEM_SCHEDULER',
              });
            }
          }

          await db.collection('audit_logs').add({
            action: 'VACANTE_PROTOCOLO_AUTO',
            actorName: 'Sistema (Scheduler)',
            actorUid: 'SYSTEM',
            module: 'OPERACIONES',
            shiftId: docSnap.id,
            details: `Protocolo activado: vacante sin cubrir en ${shift.objectiveName || ''} — ${Math.round(minutesUntil)} min para el inicio`,
            timestamp: now,
          });

          sentToProtocol++;
          await iniciarCascadaCobertura(db, {
            id: docSnap.id,
            empresaId: vacEmpresa,
            objectiveId: String(shift.objectiveId || ''),
            objectiveName: String(shift.objectiveName || ''),
            positionName: String(shift.positionName || ''),
            clientId: String(shift.clientId || ''),
            clientName: String(shift.clientName || ''),
            code: String(shift.code || ''),
            startTime: shift.startTime,
            endTime: shift.endTime,
          }, 'AUTO');
        }

      // ── T-3h: Devolver a Planificación ────────────────────────────
      } else if (minutesUntil <= 180 && !shift.vacanteReportadaAt && !shift.isReportedToPlanning) {
        await docSnap.ref.update({
          isReportedToPlanning: true,
          vacanteReportadaAt: now,
          reportedBy: 'SYSTEM_SCHEDULER',
        });

        const existsPlan = await db.collection('novedades')
          .where('shiftId', '==', docSnap.id)
          .where('type', '==', 'VACANTE_A_PLANIFICACION')
          .limit(1).get();

        if (existsPlan.empty) {
          await db.collection('novedades').add({
            type: 'VACANTE_A_PLANIFICACION',
            status: 'PENDIENTE',
            shiftId: docSnap.id,
            objectiveId: shift.objectiveId || null,
            objectiveName: shift.objectiveName || '',
            clientId: shift.clientId || null,
            empresaId: shiftEmpresaId(shift) || null,
            positionName: shift.positionName || '',
            description: `Vacante devuelta a Planificación: ${shift.objectiveName || ''} (${shift.positionName || ''}) inicia en ${Math.round(minutesUntil)} min. Asignar empleado urgente.`,
            minutesUntilStart: Math.round(minutesUntil),
            createdAt: now,
            source: 'SYSTEM_SCHEDULER',
          });
        }

        await db.collection('audit_logs').add({
          action: 'VACANTE_DEVUELTA_PLANIFICACION_AUTO',
          actorName: 'Sistema (Scheduler)',
          actorUid: 'SYSTEM',
          module: 'PLANIFICACION',
          shiftId: docSnap.id,
          details: `Vacante auto-devuelta: ${shift.objectiveName || ''} — ${Math.round(minutesUntil)} min para el inicio`,
          timestamp: now,
        });

        sentToPlanning++;
      }
    }

    console.log(`[gestionarVacantes] A planificación: ${sentToPlanning} | Protocolos: ${sentToProtocol}`);

    try {
      const detected = await runDetectPublishedSlaGaps(db, {
        isEnabled: (id) => cc.isEnabled(id),
        isDemo: (id) => cc.isDemo(id),
      });
      if (detected) console.log(`[gestionarVacantes] Huecos SLA detectados: ${detected}`);
      const slaGaps = await runSlaUnplannedGapPass(db, { limit: 30 });
      if (slaGaps) console.log(`[gestionarVacantes] Huecos SLA sin plan: ${slaGaps} procesados`);
    } catch (e) {
      console.warn('[gestionarVacantes] slaUnplannedGapPass:', e);
    }

    // ── AUTO-CIERRE: protocolos de cobertura vencidos (60 min de gracia) ─────
    // Si pasaron más de 60 minutos desde el inicio del turno sin que se resuelva,
    // se cierra automáticamente como "sin cobertura confirmada".
    const GRACE_MINUTES = 60;
    const graceCutoff = admin.firestore.Timestamp.fromMillis(nowMs - GRACE_MINUTES * 60 * 1000);

    const staleProtos = await db.collection('novedades')
      .where('type', '==', 'VACANTE_PROTOCOLO_COBERTURA')
      .where('status', '==', 'PENDIENTE')
      .where('createdAt', '<=', graceCutoff)
      .limit(50)
      .get();

    let autoClosed = 0;
    for (const nDoc of staleProtos.docs) {
      const n = nDoc.data();
      if (!cc.isEnabled(n.empresaId)) continue;

      // Verificar que el turno original no fue cubierto
      if (n.shiftId) {
        const turnoSnap = await db.collection('turnos').doc(n.shiftId).get();
        if (turnoSnap.exists) {
          const t = turnoSnap.data()!;
          // Fix 2: verificar también cobertura vía turno nuevo (RETEN/FRANCO/EARLY_START)
          const directlyCovered = t.isPresent || t.status === 'PRESENT' || t.status === 'COMPLETED'
            || t.isResolvedByOps || t.resolvedBy === 'OPERACIONES' || t.status === 'COVERED';

          // Buscar si se creó un turno de retén/operativo para el mismo slot
          let coveredByNewShift = false;
          if (!directlyCovered && t.objectiveId && t.positionName) {
            const slotStartMs = t.startTime?.toMillis?.() ?? 0;
            const slotEndMs   = t.endTime?.toMillis?.()   ?? 0;
            if (slotStartMs > 0) {
              const coverSnap = await db.collection('turnos')
                .where('objectiveId', '==', t.objectiveId)
                .where('isPresent', '==', true)
                .limit(10).get();
              coveredByNewShift = coverSnap.docs.some(d => {
                const r = d.data();
                const rStart = r.startTime?.toMillis?.() ?? 0;
                const rEnd   = r.endTime?.toMillis?.()   ?? slotEndMs;
                const samePos = (r.positionName || '').toLowerCase() === (t.positionName || '').toLowerCase();
                const overlaps = rStart <= slotEndMs && rEnd >= slotStartMs;
                const isOps = ['RETEN','OPERATIONS_COVERAGE','EARLY_START'].includes(r.origin || '');
                return samePos && overlaps && (isOps || r.absenceShiftId === n.shiftId);
              });
            }
          }

          if (directlyCovered || coveredByNewShift) {
            await nDoc.ref.update({ status: 'ATENDIDA', atendidaAt: now, atendidaPor: 'SISTEMA_AUTO', autoResolved: true });
            autoClosed++;
            continue;
          }
        }
      }

      // Turno no cubierto y venció el tiempo de gracia → confirmar sin cobertura
      await nDoc.ref.update({
        status: 'ATENDIDA',
        atendidaAt: now,
        atendidaPor: 'SISTEMA_AUTO',
        autoResolved: true,
        sinCobertura: true,
      });

      // Registro en audit_logs
      await db.collection('audit_logs').add({
        action: 'COBERTURA_VENCIDA_AUTO',
        actorName: 'Sistema (Auto)',
        actorUid: 'SYSTEM',
        module: 'OPERACIONES',
        shiftId: n.shiftId || null,
        details: `Protocolo de cobertura cerrado automáticamente (${GRACE_MINUTES} min sin gestión): ${n.objectiveName || ''} — ${n.positionName || ''}`,
        objectiveId: n.objectiveId || null,
        timestamp: now,
      });

      autoClosed++;
    }

    if (autoClosed > 0) {
      console.log(`[gestionarVacantes] Protocolos auto-cerrados: ${autoClosed}`);
    }

    return null;
  });

// =========================================================
// BACKUP — Firestore → Google Drive
// =========================================================
export const triggerBackup = onCallV2(
  { timeoutSeconds: 3600, memory: '4GiB', region: 'us-central1', serviceAccount: 'comtroldata@appspot.gserviceaccount.com' },
  async (request) => {
    // Wrap completo: errores fuera del try interno (auth, jobRef.set) también dan HttpsError legible
    let db: FirebaseFirestore.Firestore | null = null;
    let jobRef: FirebaseFirestore.DocumentReference | null = null;
    let empresaId = '';
    let scopeEmpresa = false;
    try {
      await assertBackupCallableAllowed(request.auth);

      const folderId = await resolveDriveBackupFolderId();
      if (!folderId) throw new HttpsErrorV2('failed-precondition', 'Variable DRIVE_BACKUP_FOLDER_ID no configurada.');

      db = getBackupDb();
      const claimedEmpresa = String((request.data as { empresaId?: string; jobId?: string })?.empresaId ?? '').trim();
      const clientJobId = String((request.data as { jobId?: string })?.jobId ?? '').trim();
      empresaId = claimedEmpresa;
      const caller = await resolveBackupCaller(request.auth!.uid, request.auth!.token?.role);
      if (!caller.isSuper) {
        empresaId = caller.profileEmpresa || 'bacarsa';
      } else if (!empresaId) {
        empresaId = caller.profileEmpresa;
      }

      scopeEmpresa = !!empresaId;
      const jobId = clientJobId || `backup_${Date.now()}`;
      jobRef = db.collection('backup_jobs').doc(jobId);

      await jobRef.set({
        status: 'running',
        startedAt: admin.firestore.FieldValue.serverTimestamp(),
        empresaId: empresaId || '',
        source: 'triggerBackup',
        totalCollections: 0,
        collectionsProcessed: 0,
        docsExported: 0,
        currentCollection: '',
        phase: 'collecting',
      });

      const startMs = Date.now();
      const result = await runBackup(folderId, { empresaId, scopeEmpresa, source: 'triggerBackup', jobRef });
      const durationMs = Date.now() - startMs;
      await jobRef.update({
        status: 'done',
        durationMs,
        fileName: result.fileName,
        sizeBytes: result.sizeBytes,
        totalDocs: result.totalDocs,
        driveLink: result.driveLink,
        phase: 'done',
        currentCollection: '',
      }).catch(() => {});
      return { jobId, ...result };
    } catch (e: any) {
      if (e instanceof HttpsErrorV2) throw e;
      const msg = e?.message || 'Error desconocido en triggerBackup';
      if (jobRef && db) {
        await jobRef.update({ status: 'error', error: msg.slice(0, 500), phase: 'error' }).catch(() => {});
        await db.collection('system_backups').add({
          status: 'error',
          error: msg,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          ...(empresaId ? { empresaId } : {}),
          ...(scopeEmpresa ? { scopeEmpresa: true } : {}),
        }).catch(() => {});
      }
      throw new HttpsErrorV2('internal', msg.slice(0, 500));
    }
  },
);

/** Reconcilia el historial con Google Drive: borra de system_backups los registros cuyo archivo ya no existe. */
export const syncBackups = onCallV2(
  { timeoutSeconds: 300, memory: '512MiB', region: 'us-central1', serviceAccount: 'comtroldata@appspot.gserviceaccount.com' },
  async (request) => {
    await assertBackupCallableAllowed(request.auth);
    const caller = await resolveBackupCaller(request.auth!.uid, request.auth!.token?.role);
    const claimedEmpresa = String((request.data as { empresaId?: string })?.empresaId ?? '').trim();
    const empresaId = caller.isSuper ? claimedEmpresa : (caller.profileEmpresa || 'bacarsa');
    const scopeEmpresa = !caller.isSuper;
    try {
      const result = await syncDriveBackups({ empresaId, scopeEmpresa });
      return result;
    } catch (e: any) {
      throw new HttpsErrorV2('internal', e?.message || 'Error al sincronizar backups con Drive');
    }
  },
);

/** Borra un backup puntual (archivo en Drive + registro en Firestore). */
export const deleteBackup = onCallV2(
  { timeoutSeconds: 120, memory: '256MiB', region: 'us-central1', serviceAccount: 'comtroldata@appspot.gserviceaccount.com' },
  async (request) => {
    await assertBackupCallableAllowed(request.auth);
    const caller = await resolveBackupCaller(request.auth!.uid, request.auth!.token?.role);
    const docId = String((request.data as { docId?: string })?.docId ?? '').trim();
    if (!docId) throw new HttpsErrorV2('invalid-argument', 'docId requerido');
    const empresaId = caller.isSuper
      ? String((request.data as { empresaId?: string })?.empresaId ?? '').trim()
      : (caller.profileEmpresa || 'bacarsa');
    try {
      const result = await deleteDriveBackup(docId, { empresaId, scopeEmpresa: !caller.isSuper, isSuper: caller.isSuper });
      if (!result.deleted) throw new HttpsErrorV2('not-found', 'El backup ya no existe.');
      return result;
    } catch (e: any) {
      if (e instanceof HttpsErrorV2) throw e;
      if (/pertenece a otra empresa/i.test(e?.message || '')) {
        throw new HttpsErrorV2('permission-denied', e.message);
      }
      throw new HttpsErrorV2('internal', e?.message || 'Error al borrar backup');
    }
  },
);

/** Encola restauración (rápido). El trabajo pesado corre en processRestoreJob (hasta 1 h). */
export const restoreBackup = onCallV2(
  { timeoutSeconds: 120, memory: '512MiB', region: 'us-central1', serviceAccount: 'comtroldata@appspot.gserviceaccount.com' },
  async (request) => {
    await assertBackupCallableAllowed(request.auth);
    const payload = (request.data ?? {}) as RestoreRequestPayload;
    try {
      const { jobId, restoreOpts, fileName } = await assertRestoreRequestAllowed(
        request.auth!.uid,
        request.auth!.token?.role,
        payload,
      );
      const db = admin.firestore();
      const storagePath = String(payload.storagePath ?? '').trim();
      const driveFileId = String(payload.driveFileId ?? '').trim();

      await db.collection('restore_jobs').doc(jobId).set({
        status: 'queued',
        phase: 'En cola…',
        mode: payload.mode,
        fileName,
        empresaId: restoreOpts.empresaId ?? '',
        scopeEmpresa: restoreOpts.scopeEmpresa === true,
        migracionCompleta: restoreOpts.migracionCompleta === true,
        tenantImport: restoreOpts.tenantImport === true,
        sourceEmpresaId: restoreOpts.sourceEmpresaId ?? '',
        storagePath: storagePath || null,
        driveFileId: driveFileId || null,
        requestedBy: request.auth!.uid,
        docsRestored: 0,
        docsDeleted: 0,
        total: 0,
        resumeColIndex: 0,
        idMaps: null,
        error: null,
        queuedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      return { jobId, queued: true };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error al encolar restauración';
      if (/pertenece a otra empresa|plataforma completa|Solo superadmin|panel de administración/i.test(msg)) {
        throw new HttpsErrorV2('permission-denied', msg);
      }
      if (/storagePath inválido|merge o full|storagePath requerido|driveFileId/i.test(msg)) {
        throw new HttpsErrorV2('invalid-argument', msg);
      }
      throw new HttpsErrorV2('internal', msg);
    }
  },
);

/** Ejecuta restore_jobs en background (hasta 60 min por invocación). */
export const processRestoreJob = onDocumentWrittenV2(
  { document: 'restore_jobs/{jobId}', region: 'us-central1', timeoutSeconds: 540, memory: '4GiB', serviceAccount: 'comtroldata@appspot.gserviceaccount.com' },
  async (event) => {
    const change = event.data;
    if (!change) return;
    const after = change.after;
    if (!after.exists) return;
    const data = after.data() ?? {};
    const status = String(data.status ?? '');
    const beforeStatus = change.before.exists
      ? String(change.before.data()?.status ?? '')
      : '';

    const jobId = after.id;
    const shouldRunQueued = status === 'queued' && beforeStatus !== 'queued';

    const STUCK_RUNNING_MS = 3 * 60 * 1000;
    let shouldRecoverStuck = false;
    if (status === 'running' && beforeStatus === 'running') {
      const startedAt = data.startedAt?.toDate?.() as Date | undefined;
      if (startedAt && Date.now() - startedAt.getTime() > STUCK_RUNNING_MS) {
        shouldRecoverStuck = true;
      }
    }

    if (!shouldRunQueued && !shouldRecoverStuck) return;

    if (shouldRecoverStuck) {
      const db = admin.firestore();
      const reclaimed = await db.runTransaction(async (tx) => {
        const snap = await tx.get(after.ref);
        const cur = String(snap.data()?.status ?? '');
        if (cur !== 'running') return false;
        const started = snap.data()?.startedAt?.toDate?.() as Date | undefined;
        if (!started || Date.now() - started.getTime() <= STUCK_RUNNING_MS) return false;
        tx.update(after.ref, {
          status: 'queued',
          phase: 'Reintentando tras timeout del worker anterior…',
          error: null,
        });
        return true;
      });
      if (!reclaimed) return;
    }

    try {
      await executeRestoreJob(jobId);
    } catch (e) {
      console.error('[processRestoreJob] failed', jobId, e);
    }
  },
);

/** Copia todos los datos de una empresa a otra (superadmin). IDs nuevos + empresaId destino. */
export const migrateEmpresaData = onCallV2(
  { timeoutSeconds: 120, memory: '1GiB', region: 'us-central1' },
  async (request) => {
    await assertBackupCallableAllowed(request.auth);
    const payload = (request.data ?? {}) as MigrateEmpresaRequestPayload & {
      startColIndex?: number;
      idMaps?: Record<string, Record<string, string>> | null;
      docsCopied?: number;
      docsDeleted?: number;
    };
    try {
      const { jobId, sourceEmpresaId, targetEmpresaId } = await assertMigrateEmpresaRequestAllowed(
        request.auth!.uid,
        request.auth!.token?.role,
        payload,
      );
      const db = admin.firestore();
      const startColIndex = Number(payload.startColIndex ?? 0);
      const idMaps = deserializeIdMaps(payload.idMaps ?? null);
      const docsCopied = Number(payload.docsCopied ?? 0);
      const docsDeleted = Number(payload.docsDeleted ?? 0);

      if (startColIndex === 0) {
        await db.collection('empresa_migrate_jobs').doc(jobId).set({
          status: 'running',
          phase: 'Iniciando migración…',
          sourceEmpresaId,
          targetEmpresaId,
          requestedBy: request.auth!.uid,
          docsCopied: 0,
          docsDeleted: 0,
          startedAt: FieldValue.serverTimestamp(),
        });
      }

      const result = await runEmpresaMigrate(sourceEmpresaId, targetEmpresaId, jobId, {
        startColIndex,
        collectionsPerRun: 1,
        idMaps,
        docsCopied,
        docsDeleted,
      });

      const idMapsSerialized = serializeIdMaps(result.idMaps ?? {});

      if (result.isComplete) {
        await db.collection('empresa_migrate_jobs').doc(jobId).set({
          status: 'done',
          phase: 'Completado',
          docsCopied: result.docsCopied,
          docsDeleted: result.docsDeleted,
          completedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }

      return {
        jobId,
        isComplete: result.isComplete,
        nextColIndex: result.nextColIndex ?? 0,
        idMaps: idMapsSerialized,
        docsCopied: result.docsCopied,
        docsDeleted: result.docsDeleted,
        totalCollections: result.totalCollections ?? 0,
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error en migración';
      if (/Solo superadmin|Solo usuarios del panel|no existe|obligatorias|misma empresa/i.test(msg)) {
        throw new HttpsErrorV2('permission-denied', msg);
      }
      throw new HttpsErrorV2('internal', msg);
    }
  },
);

/** Ejecuta empresa_migrate_jobs en background. */
export const processEmpresaMigrateJob = onDocumentWrittenV2(
  { document: 'empresa_migrate_jobs/{jobId}', region: 'us-central1', timeoutSeconds: 540, memory: '4GiB' },
  async (event) => {
    const change = event.data;
    if (!change) return;
    const after = change.after;
    if (!after.exists) return;
    const status = String(after.data()?.status ?? '');
    if (status !== 'queued') return;
    const beforeStatus = change.before.exists
      ? String(change.before.data()?.status ?? '')
      : '';
    if (beforeStatus === 'queued') return;

    const jobId = after.id;
    try {
      await executeEmpresaMigrateJob(jobId);
    } catch (e) {
      console.error('[processEmpresaMigrateJob] failed', jobId, e);
    }
  },
);

// =========================================================
// 18. TRIGGER: AUSENCIA DESDE PORTAL EMPLEADO
// =========================================================
// Cuando un empleado envía solicitud de ausencia para hoy desde el portal,
// el sistema ya clasificó el caso (absenceCase) y ahora crea la novedad
// urgente correspondiente para que Operaciones pueda actuar.
export const onAusenciaCreatedFromPortal = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 30, memory: '128MB' })
  .firestore.document('ausencias/{id}')
  .onCreate(async (snap) => {
    const data = snap.data();
    if (!data || data.source !== 'EMPLEADO') return null;

    try {
      const { aplicarAvisoPortal } = await import('./attendance/avisoPortal');
      await aplicarAvisoPortal(admin.firestore(), snap.id, data);
    } catch (e) {
      console.error('[onAusenciaCreatedFromPortal] aviso', snap.id, e);
    }

    const absenceCase: string = data.absenceCase || 'PROGRAMADA';
    if (absenceCase === 'PROGRAMADA') return null; // sin urgencia, no genera novedad operativa

    const db = admin.firestore();
    const now = admin.firestore.Timestamp.now();

    // Buscar empresaId del empleado si no viene en el documento
    let empresaId: string | null = data.empresaId || null;
    if (!empresaId && data.employeeId) {
      const empDoc = await db.collection('empleados').doc(data.employeeId).get();
      empresaId = empDoc.data()?.empresaId || null;
    }

    const novedadType = absenceCase === 'CORTO_PLAZO' ? 'AUSENCIA_CORTO_PLAZO' : 'AVISO_AUSENCIA_ANTICIPADA';
    const title = absenceCase === 'CORTO_PLAZO'
      ? 'Ausencia urgente — menos de 4hs'
      : 'Aviso de ausencia anticipada';
    const desc = absenceCase === 'CORTO_PLAZO'
      ? `${data.employeeName || 'Empleado'} reportó ausencia urgente (menos de 4hs) desde el portal`
      : `${data.employeeName || 'Empleado'} reportó ausencia anticipada desde el portal`;

    await db.collection('novedades').add({
      type: novedadType,
      title,
      status: 'pending',
      employeeId: data.employeeId || '',
      employeeName: data.employeeName || '',
      objectiveId: data.objectiveId || null,
      objectiveName: data.objectiveName || '',
      positionName: data.positionName || '',
      clientId: data.clientId || null,
      shiftId: data.shiftId || null,
      absenceCase,
      handledBy: data.handledBy || 'OPERATIONS',
      urgency: absenceCase === 'CORTO_PLAZO' ? 'HIGH' : 'MEDIUM',
      minutesBeforeShift: data.minutesBeforeShift ?? null,
      description: desc,
      createdAt: now,
      source: 'PORTAL_EMPLEADO',
      reportedBy: 'SISTEMA',
      empresaId,
    });

    return null;
  });

/**
 * Retención: etiqueta archiveTier en turnos fuera de hot (diario 04:15 AR).
 * No borra docs — fase 1. Callable manual: tagTurnosArchiveTier.
 */
/** T−5 «¿estás llegando?» y ¿Venís? en el minuto de T. Idempotente. CC ON + objetivo en operación. */
/** 18:00 AR: SLA vigente mañana y cronograma de ese mes sin publicar. */
export const scheduledCronogramaSinPublicar = onScheduleV2(
  {
    schedule: '0 18 * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 300,
    memory: '512MiB',
    region: 'us-central1',
  },
  async () => {
    const db = admin.firestore();
    const { runAvisoCronogramaSinPublicar } = await import('./coverage/avisoCronogramaSinPublicar');
    const r = await runAvisoCronogramaSinPublicar(db, new Date());
    if (r.created > 0 || r.updated > 0) console.log(`[scheduledCronogramaSinPublicar] creadas=${r.created} actualizadas=${r.updated}`);
  },
);

export const scheduledArrivalNotices = onScheduleV2(
  {
    schedule: 'every 1 minutes',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 120,
    memory: '512MiB',
    region: 'us-central1',
  },
  async () => {
    const db = admin.firestore();
    const cc = await loadCentroControlState(db);
    const now = admin.firestore.Timestamp.now();
    if (cc.anyEnabled) {
      const { runShiftArrivalNotices } = await import('./attendance/arrivalNotices');
      const sent = await runShiftArrivalNotices(db, now, cc);
      if (sent > 0) console.log(`[scheduledArrivalNotices] avisos=${sent}`);
    }
    const cierre = await runAutoCompletarTurnosPass(db, {
      isEnabled: (eid) => cc.isEnabled(String(eid ?? '')),
      isDemo: (eid) => cc.isDemo(eid == null ? undefined : String(eid)),
      shiftEmpresaId,
      sameTenantShift,
      getEmployeeTokens,
    }, now, { recentEndMs: 2 * 60 * 1000 });
    if (cierre.completed > 0) console.log(`[scheduledArrivalNotices] cierres puntuales=${cierre.completed}`);
  },
);

export const scheduledTagTurnosArchiveTier = onScheduleV2(
  {
    schedule: '15 4 * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 540,
    memory: '1GiB',
    region: 'us-central1',
  },
  async () => {
    const { tagTurnosArchiveTier } = await import('./ops/tagTurnosArchiveTier');
    await tagTurnosArchiveTier({ maxDocs: 8000, dryRun: false });
  },
);

export const processEarlyWithdrawalCallable = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const db = admin.firestore();
  const shiftId = String(data?.shiftId || '').trim();
  if (!shiftId) {
    throw new functions.https.HttpsError('invalid-argument', 'Falta shiftId.');
  }
  const reason = String(data?.reason || 'OPERATIVO').toUpperCase() as import('./coverage/earlyWithdrawPolicy').EarlyWithdrawReason;
  const allowedReasons = new Set(['ENFERMEDAD', 'ABANDONO', 'FAMILIAR', 'OPERATIVO', 'AUTORIZADO']);
  if (!allowedReasons.has(reason)) {
    throw new functions.https.HttpsError('invalid-argument', 'Motivo inválido.');
  }
  const operatorReplaceChoice =
    typeof data?.operatorReplaceChoice === 'boolean' ? data.operatorReplaceChoice : null;
  const resolvedBy = data?.resolvedBy === 'AUTO' ? 'AUTO' : 'OPERACIONES';
  const actorUid = context.auth.uid;
  const actorName =
    String(context.auth.token.name || context.auth.token.email || 'Operador').split('@')[0];

  const bloqueRaw = data?.bloque;
  const bloque =
    typeof bloqueRaw === 'number' && Number.isFinite(bloqueRaw)
      ? Math.max(1, Math.floor(bloqueRaw))
      : typeof bloqueRaw === 'string' && /^\d+$/.test(bloqueRaw.trim())
        ? Math.max(1, parseInt(bloqueRaw.trim(), 10))
        : null;

  const result = await processEarlyWithdrawal(db, {
    shiftId: shiftId.replace(/#b\d+$/i, ''),
    reason,
    bloque,
    operatorReplaceChoice,
    resolvedBy,
    actorUid,
    actorName,
  });
  if (result.error === 'OPERATOR_CHOICE_REQUIRED') {
    return { ...result, needsOperatorChoice: true };
  }
  if (!result.ok) {
    throw new functions.https.HttpsError('failed-precondition', result.error || 'ERROR');
  }
  return result;
});

export const revertConvocadoFalseAbsences = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const role = String(context.auth.token.role ?? '');
  const allowed = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'admin', 'ADMIN', 'ADMIN_EMPRESA'];
  if (!allowed.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo admin.');
  }
  const empresaId = String(data?.empresaId || '').trim();
  if (!empresaId) {
    throw new functions.https.HttpsError('invalid-argument', 'Falta empresaId.');
  }
  const db = admin.firestore();
  const dryRun = data?.dryRun !== false;
  const result = await revertConvocadoFalseAbsencesRun(db, { empresaId, dryRun });
  return result;
});

export const releaseInvalidRetentions = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const role = String(context.auth.token.role ?? '');
  const allowed = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'admin', 'ADMIN', 'ADMIN_EMPRESA'];
  if (!allowed.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo admin.');
  }
  const db = admin.firestore();
  const dryRun = data?.dryRun !== false;
  const result = await releaseInvalidRetentionsRun(db, {
    empresaId: data?.empresaId ? String(data.empresaId) : undefined,
    dryRun,
  });
  return { dryRun, count: result.rows.length, rows: result.rows };
});

export const releaseTraceAbsences = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const role = String(context.auth.token.role ?? '');
  const allowed = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'admin', 'ADMIN', 'ADMIN_EMPRESA'];
  if (!allowed.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo admin.');
  }
  const db = admin.firestore();
  const dryRun = data?.dryRun !== false;
  const result = await releaseTraceAbsencesRun(db, {
    empresaId: data?.empresaId ? String(data.empresaId) : undefined,
    dryRun,
  });
  return { dryRun, count: result.rows.length, rows: result.rows };
});

export const tagTurnosArchiveTier = functions.https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const role = String(context.auth.token.role ?? '');
  const allowed = ['SuperAdmin', 'SUPERADMIN', 'SUPER_ADMIN', 'SP', 'admin', 'ADMIN', 'ADMIN_EMPRESA'];
  if (!allowed.includes(role)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo admin puede etiquetar archivo.');
  }
  const { tagTurnosArchiveTier: run } = await import('./ops/tagTurnosArchiveTier');
  return run({
    empresaId: data?.empresaId ? String(data.empresaId) : undefined,
    dryRun: data?.dryRun === true,
    maxDocs: typeof data?.maxDocs === 'number' ? data.maxDocs : 5000,
  });
});

// Backup automático horario — el cron dispara cada hora; la hora real se configura en system_config/backup_schedule
export const scheduledBackup = onScheduleV2(
  {
    schedule: '0 * * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 1800,
    memory: '4GiB',
    region: 'us-central1',
    serviceAccount: 'comtroldata@appspot.gserviceaccount.com',
  },
  async () => {
    const db = admin.firestore();

    // Leer configuración de horario y habilitación
    let configHour = 3; // default 03:00 AR
    let enabled = true;
    try {
      const cfgSnap = await db.collection('system_config').doc('backup_schedule').get();
      if (cfgSnap.exists) {
        const cfg = cfgSnap.data() as { hour?: number; enabled?: boolean };
        if (typeof cfg.hour === 'number' && cfg.hour >= 0 && cfg.hour <= 23) configHour = cfg.hour;
        if (cfg.enabled === false) enabled = false;
      }
    } catch (e) {
      console.warn('[scheduledBackup] No se pudo leer system_config/backup_schedule, usando 03:00 AR.', e);
    }

    if (!enabled) {
      console.log('[scheduledBackup] Backup automático deshabilitado en configuración, saltando.');
      return;
    }

    const hourArg = parseInt(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        hour: 'numeric',
        hour12: false,
      }).format(new Date()),
      10,
    ) % 24;

    if (hourArg !== configHour) {
      console.log(`[scheduledBackup] Hora AR: ${hourArg}, configurada: ${configHour}. Saltando.`);
      return;
    }

    const folderId = await resolveDriveBackupFolderId();
    if (!folderId) {
      const msg = 'DRIVE_BACKUP_FOLDER_ID no configurado (ni fallback en system_backups)';
      console.error('[scheduledBackup]', msg);
      await db.collection('system_backups').add({
        status: 'error',
        error: msg,
        source: 'scheduledBackup',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return;
    }
    const jobLogRef = db.collection('scheduled_job_logs').doc('scheduledBackup');
    try {
      const result = await runBackup(folderId, { source: 'scheduledBackup' });
      console.log(`[scheduledBackup] OK: ${result.fileName} — ${result.totalDocs} docs`);
      await jobLogRef.set({
        lastRunAt: admin.firestore.FieldValue.serverTimestamp(),
        lastStatus: 'ok',
        lastFileName: result.fileName,
        totalDocs: result.totalDocs,
        configuredHour: configHour,
        error: null,
      }, { merge: true });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[scheduledBackup] Error:', e);
      await db.collection('system_backups').add({
        status: 'error',
        error: msg.slice(0, 500),
        source: 'scheduledBackup',
        backupScope: 'platform',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      await jobLogRef.set({
        lastRunAt: admin.firestore.FieldValue.serverTimestamp(),
        lastStatus: 'error',
        error: msg.slice(0, 500),
      }, { merge: true });
    }
  },
);

/** Actualiza el horario del backup automático en system_config/backup_schedule (solo SuperAdmin). */
export const updateBackupSchedule = onCallV2(
  { timeoutSeconds: 30, memory: '256MiB', region: 'us-central1' },
  async (request) => {
    if (!request.auth) throw new HttpsErrorV2('unauthenticated', 'Autenticación requerida.');
    const role = String(request.auth.token?.role ?? '').toUpperCase().replace(/_/g, '');
    const isSuper = role === 'SUPERADMIN' || role === 'SP';
    if (!isSuper) throw new HttpsErrorV2('permission-denied', 'Solo superadmin puede modificar el horario de backup.');

    const d = request.data as { hour?: number; enabled?: boolean };
    const hour = typeof d.hour === 'number' ? Math.round(d.hour) : undefined;
    const enabled = typeof d.enabled === 'boolean' ? d.enabled : undefined;

    if (hour !== undefined && (hour < 0 || hour > 23)) {
      throw new HttpsErrorV2('invalid-argument', 'hour debe ser un entero entre 0 y 23.');
    }

    const db = admin.firestore();
    const update: Record<string, unknown> = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (hour !== undefined) update.hour = hour;
    if (enabled !== undefined) update.enabled = enabled;

    await db.collection('system_config').doc('backup_schedule').set(update, { merge: true });
    const snap = await db.collection('system_config').doc('backup_schedule').get();
    return snap.data() ?? {};
  },
);

// Consulta padrón AFIP (Constancia de Inscripción) — certificado en Secret Manager / .env emulador
const afipLookupSecrets = ['AFIP_CUIT', 'AFIP_CERT', 'AFIP_PRIVATE_KEY', 'AFIP_PRODUCTION'] as const;
const functionsEmulator =
  process.env.FUNCTIONS_EMULATOR === 'true' ||
  Boolean(process.env.FIREBASE_EMULATOR_HUB) ||
  Boolean(process.env.FIRESTORE_EMULATOR_HOST);
// Secrets en SM: montar siempre en Cloud (un deploy sin DEPLOY_AFIP_WITH_SECRETS los dejaba vacíos).
const lookupClientByCuitRuntime: { timeoutSeconds: number; memory: '256MB'; secrets?: string[] } = {
  timeoutSeconds: 60,
  memory: '256MB',
};
if (!functionsEmulator) lookupClientByCuitRuntime.secrets = [...afipLookupSecrets];

export const lookupClientByCuit = functionsEmulator
  ? functions.https.onCall(lookupClientByCuitHandler)
  : functions.runWith(lookupClientByCuitRuntime).https.onCall(lookupClientByCuitHandler);

export const saveEmpresaAfipCredentials = functions.https.onCall(saveEmpresaAfipCredentialsHandler);
export const getEmpresaAfipConfig = functions.https.onCall(getEmpresaAfipConfigHandler);

// Endpoint del n8n local y del link manual. Requiere el secreto ARCA_ROBOT_KEY: no desplegar antes de crearlo.
export { arcaEnviosApi } from './arca/arcaEnviosApi';
export { gestionarClaveFiscalArca } from './arca/arcaClaveFiscalCallable';
export { gestionarEventual, crearAccesoEventual, listarTurnosEventual } from './eventuales/gestionarEventual';
export { gestionarMarcoEventual, pedirCodigoAnexoEventual, confirmarAnexoEventual } from './eventuales/marcoAnexoCall';
export { subirMarcosLote } from './marcosLote/subirMarcosLote';
export { acusarReciboContrato } from './eventuales/acusarReciboContrato';
export { extraerEscalaCct422 } from './escalas/extraerEscalaCct422';
export { interpretarPlanillaIa } from './planificacion/interpretarPlanillaIa';
// Escala salarial del anexo (Eventuales → Escala salarial): editar con motivo, aprobar (escribe escalas_salariales), rechazar, importar.
export { gestionarEscalaCct } from './escalas/gestionarEscalaCct';
/**
 * 09:30 AR, diario: busca una disposición/escala nueva del CCT 422/05 en las fuentes (SUVICO, argentina.gob.ar),
 * la lee con Gemini y la deja como PROPUESTA + novedad/push a Eventuales. Sin red o sin clave no rompe: anota y sigue.
 */
export const scheduledEscalaCct422 = (functionsEmulator
  ? functions.runWith({ timeoutSeconds: 300, memory: '512MB' })
  : functions.runWith({ secrets: ['GEMINI_API_KEY'], timeoutSeconds: 300, memory: '512MB' }))
  .pubsub.schedule('30 9 * * *')
  .timeZone('America/Argentina/Cordoba')
  .onRun(async () => {
    const { runEscalaCct422Job, firestoreEscalaJobStore, lectorGemini } = await import('./escalas/escalaCct422Job');
    const leerPdf = await lectorGemini(process.env.GEMINI_API_KEY);
    const r = await runEscalaCct422Job({ store: firestoreEscalaJobStore(admin.firestore()), leerPdf });
    if (r.propuestas.length || r.errores.length) console.log(`[scheduledEscalaCct422] propuestas=${r.propuestas.length} errores=${r.errores.map((e) => `${e.fuenteId}:${e.error}`).join(' | ')}`);
    return null;
  });
// Eventuales en Planificación/Eventos: candidatos de la bolsa, asignación, sustitución y contrato por turnos.
// `convocarEventualEvento`: desde el evento se convoca (acepta en la app → turno EV + contrato + AT + anexo).
export {
  listarCandidatosEventuales,
  asignarEventualPlanificacion,
  sustituirEventualPlanificacion,
  convocarEventualEvento,
  onTurnoEventualWrite,
} from './eventuales/planificacionEventuales';
export { crearConsultaDisponibilidad, responderConsultaDisponibilidad, cancelarConsultaDisponibilidad } from './eventuales/consultaDisponibilidad';

export { onArcaEnvioUrgente } from './arca/notificarUrgenteN8n';

export const getMobileAppConfig = functions.https.onCall(getMobileAppConfigHandler);
export const saveMobileAppConfig = functions.https.onCall(saveMobileAppConfigHandler);
export const syncMobileAppEasEnv = functions.https.onCall(syncMobileAppEasEnvHandler);
export const triggerMobileAppPreviewBuild = functionsEmulator
  ? functions.https.onCall(triggerMobileAppPreviewBuildHandler)
  : functions
      .runWith({ secrets: ['GITHUB_DISPATCH_TOKEN'], timeoutSeconds: 60, memory: '256MB' })
      .https.onCall(triggerMobileAppPreviewBuildHandler);
export const refreshMobileAppBuildStatus = functions.https.onCall(refreshMobileAppBuildStatusHandler);

// =========================================================
// 19. SCHEDULER: AUTO-INJUSTIFICADA a las 23:45 ARG
// =========================================================
// Marca como Injustificada toda ausencia AA del día que no tenga
// certificado cargado y que RRHH no haya clasificado antes de medianoche.
export const scheduledAutoInjustificada = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 300, memory: '256MB' })
  .pubsub.schedule('45 23 * * *')
  .timeZone('America/Argentina/Buenos_Aires')
  .onRun(async () => {
    const db = admin.firestore();
    const now = admin.firestore.Timestamp.now();

    // Fecha de hoy en ARG (YYYY-MM-DD)
    const todayArg = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const todayStr = `${todayArg.getUTCFullYear()}-${String(todayArg.getUTCMonth() + 1).padStart(2, '0')}-${String(todayArg.getUTCDate()).padStart(2, '0')}`;

    console.log(`[autoInjustificada] Procesando ausencias del día ${todayStr}`);

    // Buscar ausencias AA del día sin certificado y sin clasificar
    const snap = await db.collection('ausencias')
      .where('startDate', '==', todayStr)
      .where('status', '==', 'Confirmada')
      .get();

    if (snap.empty) {
      console.log('[autoInjustificada] Sin ausencias pendientes.');
      return null;
    }

    const batch = db.batch();
    let count = 0;

    snap.docs.forEach((doc) => {
      const data = doc.data();
      // Solo AA sin certificado
      const absType = String(data.absenceType || data.type || '').toUpperCase();
      const isAA = absType === 'AA' || data.type === 'No Presentacion' || data.type === 'No Presentación';
      if (!isAA) return;
      if (data.certificateUrl) return; // tiene certificado → no tocar
      batch.update(doc.ref, {
        status: 'Injustificada',
        autoInjustificadaAt: now,
        reason: `${data.reason || 'No presentación'} — Auto-injustificada por sistema (sin certificado al 23:45)`,
      });
      count++;
    });

    if (count > 0) {
      await batch.commit();
      console.log(`[autoInjustificada] ${count} ausencias marcadas Injustificada.`);
    }
    return null;
  });

// =========================================================
// 20. TRIGGER: CERTIFICADO PRESENTADO → DRIVE + NOVEDAD RRHH
// =========================================================
// Sube certificado a Google Drive (híbrido), libera Storage y avisa a RRHH.
const certificadoIaBuilder = process.env.FUNCTIONS_EMULATOR === 'true'
  ? functions.region('us-central1').runWith({ timeoutSeconds: 180, memory: '512MB' })
  : functions.region('us-central1').runWith({ timeoutSeconds: 180, memory: '512MB', secrets: ['GEMINI_API_KEY'] });

export const onAusenciaCertificado = certificadoIaBuilder
  .firestore.document('ausencias/{ausenciaId}')
  .onUpdate(async (change) => {
    const before = change.before.data();
    const after = change.after.data();

    const certSignalNew =
      (!!after.certificateUrl && !before.certificateUrl) ||
      (!!after.certificateStoragePath && !before.certificateStoragePath);

    let viewLink = String(after.certificateDriveLink || after.certificateUrl || '').trim();

    const shouldMigrate =
      !after.certificateDriveFileId &&
      (!!after.certificateUrl || !!after.certificateStoragePath);

    if (certSignalNew) {
      const statusCambio = String(before.status || '') !== String(after.status || '')
        || String(before.type || '') !== String(after.type || '');
      const yaJustificada = String(after.revisionEstado || '') === 'JUSTIFICADA' || after.status === 'Justificada';
      if (!statusCambio && !yaJustificada) {
        try {
          const { aplicarCertificadoSubido } = await import('./attendance/avisoPortal');
          await aplicarCertificadoSubido(admin.firestore(), change.after.id, before, after);
        } catch (e) {
          console.error('[onAusenciaCertificado] revision', change.after.id, e);
        }
      }
      const db = admin.firestore();
      const now = admin.firestore.Timestamp.now();

      await db.collection('novedades').add({
        type: 'CERTIFICADO_PRESENTADO',
        title: 'Certificado presentado',
        description: `${after.employeeName || 'Empleado'} presentó certificado médico para su ausencia del ${after.startDate || ''}`,
        status: 'pending',
        employeeId: after.employeeId || '',
        employeeName: after.employeeName || '',
        objectiveId: after.objectiveId || null,
        objectiveName: after.objectiveName || '',
        positionName: after.positionName || '',
        clientId: after.clientId || null,
        shiftId: after.shiftId || null,
        ausenciaId: change.after.id,
        certificateUrl: viewLink || after.certificateUrl || null,
        certificateDriveLink: viewLink.includes('drive.google.com') ? viewLink : null,
        absenceDate: after.startDate || '',
        urgency: 'HIGH',
        handledBy: 'RRHH',
        empresaId: after.empresaId || null,
        createdAt: now,
        source: 'PORTAL_EMPLEADO',
        reportedBy: 'SISTEMA',
      });

      console.log(`[onAusenciaCertificado] Novedad creada para ausencia ${change.after.id}`);
    }

    const hayArchivo = !!after.certificateUrl || !!after.certificateStoragePath;
    const faltaArchivar = shouldMigrate && after.certificateDrivePendiente !== true && hayArchivo;
    if (certSignalNew || faltaArchivar) {
      try {
        const { procesarCertificadoSubido } = await import('./rrhh/certificadoLegajo');
        let bytes: Buffer | null = null;
        const storagePath = String(after.certificateStoragePath || '').trim();
        if (storagePath) {
          const file = admin.storage().bucket().file(storagePath);
          const [exists] = await file.exists().catch(() => [false]);
          if (exists) {
            const [buf] = await file.download();
            bytes = buf;
          }
        }
        await procesarCertificadoSubido(admin.firestore(), change.after.id, after, {
          bytes,
          mime: String(after.certificateName || '').toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
        });
      } catch (e) {
        console.error('[onAusenciaCertificado] archivo/IA', change.after.id, e);
      }
    }
    return null;
  });

export const decidirCertificadoIa = functions
  .region('us-central1')
  .https.onCall(async (data, context) => {
    if (!context.auth?.uid) throw new functions.https.HttpsError('unauthenticated', 'Tenés que entrar.');
    const role = String(context.auth.token.role || '').toUpperCase();
    const permitido = ['SUPERADMIN', 'SUPER_ADMIN', 'RRHH', 'HR_MANAGER', 'ADMIN', 'ADMIN_EMPRESA'].includes(role);
    if (!permitido) throw new functions.https.HttpsError('permission-denied', 'Solo RRHH.');
    const ausenciaId = String(data?.ausenciaId || '').trim();
    const decision = String(data?.decision || '').trim();
    if (!ausenciaId || !['aprobar', 'rechazar', 'revertir'].includes(decision)) {
      throw new functions.https.HttpsError('invalid-argument', 'Falta la ausencia o la decisión.');
    }
    const { aplicarDecisionCertificado } = await import('./rrhh/certificadoLegajo');
    const actor = String(context.auth.token.name || context.auth.token.email || 'RRHH');
    return aplicarDecisionCertificado(admin.firestore(), {
      ausenciaId,
      decision: decision as 'aprobar' | 'rechazar' | 'revertir',
      actor,
    });
  });

/** Cuando se carga la carpeta raíz, archiva los certificados que habían quedado en Storage. */
export const onLegajosDriveConfigurado = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 300, memory: '512MB' })
  .firestore.document('empresas/{empresaId}')
  .onUpdate(async (change) => {
    const antes = String(change.before.data()?.legajosDriveFolderId || '').trim();
    const despues = String(change.after.data()?.legajosDriveFolderId || '').trim();
    if (!despues || antes === despues) return null;
    try {
      const { reintentarCertificadosPendientes } = await import('./rrhh/certificadoLegajo');
      const n = await reintentarCertificadosPendientes(admin.firestore(), change.after.id);
      console.log(`[onLegajosDriveConfigurado] ${change.after.id} reintento ${n}`);
    } catch (e) {
      console.error('[onLegajosDriveConfigurado]', change.after.id, e);
    }
    return null;
  });

// checkLlegadaTardeReiterada → ver src/ausencias/llegadaTardeUtils.ts

// =========================================================
// UTILIDAD: LIMPIAR DEVUELTAS SLA FALSAS (una sola ejecución)
// POST /cleanupSlaDevueltas?secret=<CLEANUP_SECRET>&empresaId=<ID>
// Elimina turnos origin='SLA_VIRTUAL' + status='REPORTED_TO_PLANNING'
// y las novedades type='DEVUELTA_PLANNING' origin='SLA_VIRTUAL'.
// =========================================================
export const cleanupSlaDevueltas = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 120, memory: '256MB' })
  .https.onRequest(async (req, res) => {
    const secret = req.query.secret as string | undefined;
    const expectedSecret = process.env.CLEANUP_SECRET || 'crono-cleanup-2024';
    if (secret !== expectedSecret) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const empresaId = (req.query.empresaId as string | undefined) || null;
    const db = admin.firestore();
    const BATCH_LIMIT = 400;

    let deletedTurnos = 0;
    let deletedNovedades = 0;
    const deletedTurnoIds: string[] = [];

    // ── 1. Borrar turnos SLA_VIRTUAL + REPORTED_TO_PLANNING ──────────────
    let turnosQ = db.collection('turnos')
      .where('origin', '==', 'SLA_VIRTUAL')
      .where('status', '==', 'REPORTED_TO_PLANNING');
    if (empresaId) turnosQ = turnosQ.where('empresaId', '==', empresaId) as any;

    const turnosSnap = await turnosQ.get();
    console.log(`[cleanupSlaDevueltas] Turnos a borrar: ${turnosSnap.size}`);

    const turnoBatches: admin.firestore.WriteBatch[] = [];
    let currentBatch = db.batch();
    let batchCount = 0;
    turnosSnap.docs.forEach(doc => {
      currentBatch.delete(doc.ref);
      deletedTurnoIds.push(doc.id);
      batchCount++;
      if (batchCount >= BATCH_LIMIT) {
        turnoBatches.push(currentBatch);
        currentBatch = db.batch();
        batchCount = 0;
      }
    });
    if (batchCount > 0) turnoBatches.push(currentBatch);
    for (const batch of turnoBatches) await batch.commit();
    deletedTurnos = turnosSnap.size;

    // ── 2. Borrar novedades DEVUELTA_PLANNING / SLA_VIRTUAL ──────────────
    let novedadesQ = db.collection('novedades')
      .where('origin', '==', 'SLA_VIRTUAL');
    if (empresaId) novedadesQ = novedadesQ.where('empresaId', '==', empresaId) as any;

    const novedadesSnap = await novedadesQ.get();
    console.log(`[cleanupSlaDevueltas] Novedades a borrar: ${novedadesSnap.size}`);

    let novBatch = db.batch();
    let novCount = 0;
    let novBatches: admin.firestore.WriteBatch[] = [];
    novedadesSnap.docs.forEach(doc => {
      novBatch.delete(doc.ref);
      novCount++;
      if (novCount >= BATCH_LIMIT) {
        novBatches.push(novBatch);
        novBatch = db.batch();
        novCount = 0;
      }
    });
    if (novCount > 0) novBatches.push(novBatch);
    for (const b of novBatches) await b.commit();
    deletedNovedades = novedadesSnap.size;

    res.json({ ok: true, deletedTurnos, deletedNovedades, deletedTurnoIds });
  });

// =========================================================
// setEmployeePortalPassword
// Permite al admin establecer una contraseña específica para el
// portal del empleado (crea el usuario Auth si no existe).
// Callable: { employeeId, password, actorName? }
// =========================================================
export const setEmployeePortalPassword = functions.https.onCall(async (data, context) => {
  const callerAuth = context.auth;
  if (!callerAuth) throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');

  const tokenRole = (callerAuth.token.role as string) || '';
  let hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === tokenRole.toLowerCase());
  if (!hasAccess) {
    try {
      const sysDoc = await admin.firestore().collection('system_users').doc(callerAuth.uid).get();
      if (sysDoc.exists) {
        const fsRole = (sysDoc.data()?.role as string) || '';
        hasAccess = ADMIN_ROLES.some(r => r.toLowerCase() === fsRole.toLowerCase());
      }
    } catch (_) {}
  }
  if (!hasAccess) throw new functions.https.HttpsError('permission-denied', 'Acceso denegado.');

  const { employeeId, password, actorName } = data as { employeeId: string; password: string; actorName?: string };
  if (!employeeId) throw new functions.https.HttpsError('invalid-argument', 'employeeId requerido.');
  if (!password || password.length < 6) throw new functions.https.HttpsError('invalid-argument', 'La contraseña debe tener al menos 6 caracteres.');

  const db = admin.firestore();

  const empDoc = await db.collection('empleados').doc(employeeId).get();
  if (!empDoc.exists) throw new functions.https.HttpsError('not-found', 'Empleado no encontrado.');
  const emp = empDoc.data()!;
  const email = (emp.email || emp.correo || '').toString().trim().toLowerCase();
  if (!email) throw new functions.https.HttpsError('failed-precondition', 'El empleado no tiene email registrado.');

  const empName: string = (emp.name || ((emp.firstName || '') + ' ' + (emp.lastName || '')).trim() || email);
  const empresaId: string = (emp.empresaId || '').toString();

  let uid: string;
  let alreadyExisted = false;
  try {
    const existing = await admin.auth().getUserByEmail(email);
    uid = existing.uid;
    alreadyExisted = true;
    await admin.auth().updateUser(uid, { password });
  } catch (e: any) {
    if (e.code === 'auth/user-not-found') {
      const newUser = await admin.auth().createUser({ email, password, displayName: empName });
      await admin.auth().setCustomUserClaims(newUser.uid, {
        role: 'employee',
        type: 'employee',
        ...(empresaId ? { empresaId } : {}),
      });
      uid = newUser.uid;
    } else {
      throw e;
    }
  }

  if (alreadyExisted) {
    await admin.auth().setCustomUserClaims(uid, {
      role: 'employee',
      type: 'employee',
      ...(empresaId ? { empresaId } : {}),
    });
  }

  await db.collection('empleados').doc(employeeId).update({
    'portalInvite.sent': true,
    'portalInvite.passwordSetAt': admin.firestore.FieldValue.serverTimestamp(),
    'portalInvite.passwordSetBy': actorName || (callerAuth.token.email as string) || callerAuth.uid,
  });

  const actor: string = actorName || (callerAuth.token.name as string) || (callerAuth.token.email as string) || 'Admin';
  await db.collection('audit_logs').add({
    action: 'PORTAL_PASSWORD_SET',
    module: 'RRHH',
    actorName: actor,
    actorUid: callerAuth.uid,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
    employeeId,
    employeeName: empName,
    empresaId,
    details: 'Contraseña de portal establecida para ' + empName + ' (' + email + '). Usuario ' + (alreadyExisted ? 'existente actualizado' : 'nuevo creado') + '.',
  });

  return { success: true, email, alreadyExisted, uid };
});

export const geocodeAddressProxy = functions.https.onCall(async (data, _context) => {
  const { address } = data as { address: string };
  if (!address?.trim()) throw new functions.https.HttpsError('invalid-argument', 'address requerido.');

  const headers: Record<string, string> = {
    'Accept-Language': 'es',
    'User-Agent': 'COSP-v1/comtroldata.web.app',
  };

  const nom = async (params: string, retry = true): Promise<{ lat: string; lon: string; display_name: string } | null> => {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ar&${params}`,
      { headers, signal: AbortSignal.timeout(10000) },
    );
    if (r.status === 429) {
      if (retry) {
        await new Promise(res => setTimeout(res, 2500));
        return nom(params, false);
      }
      throw new functions.https.HttpsError('resource-exhausted', 'Nominatim: rate limit (429)');
    }
    if (!r.ok) throw new functions.https.HttpsError('unavailable', `Nominatim HTTP ${r.status}`);
    const d = await r.json() as Array<{ lat: string; lon: string; display_name: string }>;
    return d?.length > 0 ? d[0] : null;
  };

  try {
    const parts = address.split(',').map((p: string) => p.trim()).filter(Boolean);
    const tc = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    const street = parts[0] || '';
    const city = parts[1] ? tc(parts[1]) : 'Córdoba';
    const state = parts[2] ? tc(parts[2]) : city;
    const stateClean = state.toLowerCase() === city.toLowerCase() ? city : state;

    let res = await nom(`street=${encodeURIComponent(street)}&city=${encodeURIComponent(city)}&state=${encodeURIComponent(stateClean)}&country=Argentina`);
    if (!res) res = await nom(`q=${encodeURIComponent(`${street}, ${city}, Argentina`)}`);
    if (!res) res = await nom(`q=${encodeURIComponent(address.replace(/,/g, ', '))}`);
    if (!res) {
      const noNum = street.replace(/\s+\d+.*$/, '').trim();
      if (noNum && noNum !== street) res = await nom(`q=${encodeURIComponent(`${noNum}, ${city}, Argentina`)}`);
    }

    return res ?? null;
  } catch (e: any) {
    if (e instanceof functions.https.HttpsError) throw e;
    throw new functions.https.HttpsError('unavailable', e.message || 'Nominatim no disponible');
  }
});

/**
 * Libro de horas (H2f). No escribe hours_balances.
 * Cada cambio marca hours_ledger_dirty/{empresa}_{objetivo}_{yyyy-mm} (dueAt +2 min).
 * El cron de 5 min encola solo esos objetivos en el job H2c. El nocturno 03:40 sigue.
 * Con hoursCoreEnabled en false no se marca ni se recalcula.
 */
async function touchLedger(
  kind: 'turno' | 'planif' | 'ausencia' | 'objetivos',
  event: { data?: { after?: { exists: boolean; data: () => Record<string, unknown> }; before?: { exists: boolean; data: () => Record<string, unknown> } }; params: { id: string } },
) {
  const before = event.data?.before?.exists ? event.data.before.data() : undefined;
  const after = event.data?.after?.exists ? event.data.after.data() : undefined;
  const { markLedgerDirty } = await import('./hoursLedger/rebuildHoursLedger');
  const plan = await import('./hoursLedger/ledgerDirtyPlan');
  const marks = kind === 'turno'
    ? plan.dirtyMarksForTurno(before, after)
    : kind === 'planif'
      ? [...plan.dirtyMarksForPlanif(event.params.id, before), ...plan.dirtyMarksForPlanif(event.params.id, after)]
      : kind === 'ausencia'
        ? [...plan.dirtyMarksForAbsence(before), ...plan.dirtyMarksForAbsence(after)]
        : plan.dirtyMarksForObjectives(before, after, plan.hotPeriodKeys());
  const seen = new Set<string>();
  for (const m of marks) {
    const key = `${m.empresaId}|${m.objectiveId}|${m.periodKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await markLedgerDirty({ ...m, reason: kind });
  }
}

const ledgerTriggerOpts = {
  region: 'us-central1' as const,
  timeoutSeconds: 60,
  memory: '256MiB' as const,
};

export const onTurnoWriteHoursLedger = onDocumentWrittenV2(
  { document: 'turnos/{id}', ...ledgerTriggerOpts },
  async (event) => { await touchLedger('turno', event); },
);
export const onSlaWriteHoursLedger = onDocumentWrittenV2(
  { document: 'servicios_sla/{id}', ...ledgerTriggerOpts },
  async (event) => { await touchLedger('objetivos', event); },
);
export const onPlanifWriteHoursLedger = onDocumentWrittenV2(
  { document: 'planificacion_estados/{id}', ...ledgerTriggerOpts },
  async (event) => { await touchLedger('planif', event); },
);
export const onAusenciaWriteHoursLedger = onDocumentWrittenV2(
  { document: 'ausencias/{id}', ...ledgerTriggerOpts },
  async (event) => { await touchLedger('ausencia', event); },
);
export const onClientWriteHoursLedger = onDocumentWrittenV2(
  { document: 'clients/{id}', ...ledgerTriggerOpts },
  async (event) => { await touchLedger('objetivos', event); },
);

export const scheduledHoursLedgerDirty = onScheduleV2(
  {
    schedule: '*/5 * * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 540,
    memory: '1GiB',
    region: 'us-central1',
  },
  async () => {
    const { runDueLedgerDirty, enqueueStaleEngineMonths } = await import('./hoursLedger/rebuildHoursLedger');
    await runDueLedgerDirty(12);
    await enqueueStaleEngineMonths(6);
  },
);

const puntajeOpts = {
  region: 'us-central1' as const,
  timeoutSeconds: 60,
  memory: '256MiB' as const,
};

export const onTurnoWritePuntaje = onDocumentWrittenV2(
  { document: 'turnos/{id}', ...puntajeOpts },
  async (event) => {
    const { handlePuntajeDirtyEvent } = await import('./desempeno/puntajeGuardiaJob');
    await handlePuntajeDirtyEvent(event, ['employeeId']);
  },
);
export const onAusenciaWritePuntaje = onDocumentWrittenV2(
  { document: 'ausencias/{id}', ...puntajeOpts },
  async (event) => {
    const { handlePuntajeDirtyEvent } = await import('./desempeno/puntajeGuardiaJob');
    await handlePuntajeDirtyEvent(event, ['employeeId']);
  },
);
export const onConvocatoriaWritePuntaje = onDocumentWrittenV2(
  { document: 'convocatorias_cobertura/{id}', ...puntajeOpts },
  async (event) => {
    const { handlePuntajeDirtyEvent } = await import('./desempeno/puntajeGuardiaJob');
    await handlePuntajeDirtyEvent(event, ['candidateEmployeeId']);
  },
);
export const onSolicitudEventoWritePuntaje = onDocumentWrittenV2(
  { document: 'solicitudes_evento/{id}', ...puntajeOpts },
  async (event) => {
    const { handlePuntajeDirtyEvent } = await import('./desempeno/puntajeGuardiaJob');
    await handlePuntajeDirtyEvent(event, ['empleadoId']);
  },
);
export const onDesempenoEventoWritePuntaje = onDocumentWrittenV2(
  { document: 'guardia_desempeno_eventos/{id}', ...puntajeOpts },
  async (event) => {
    const { handlePuntajeDirtyEvent } = await import('./desempeno/puntajeGuardiaJob');
    await handlePuntajeDirtyEvent(event, ['empleadoId']);
  },
);

export const scheduledPuntajeDirty = onScheduleV2(
  {
    schedule: '*/10 * * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 180,
    memory: '256MiB',
    region: 'us-central1',
  },
  async () => {
    const { procesarPuntajeDirty } = await import('./desempeno/puntajeGuardiaJob');
    const n = await procesarPuntajeDirty(admin.firestore());
    if (n > 0) console.log(`[puntaje] recalculados=${n}`);
  },
);

export const scheduledPuntajeDiario = onScheduleV2(
  {
    schedule: '50 4 * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 540,
    memory: '512MiB',
    region: 'us-central1',
  },
  async () => {
    const { runPuntajeDiario } = await import('./desempeno/puntajeGuardiaJob');
    const r = await runPuntajeDiario(admin.firestore());
    console.log(`[puntaje] diario empresas=${r.empresas} personas=${r.personas}`);
  },
);

export const scheduledHoursLedgerNightly = onScheduleV2(
  {
    schedule: '40 3 * * *',
    timeZone: 'America/Argentina/Buenos_Aires',
    timeoutSeconds: 540,
    memory: '1GiB',
    region: 'us-central1',
  },
  async () => {
    const { rebuildOpenMonthAllEmpresas } = await import('./hoursLedger/rebuildHoursLedger');
    await rebuildOpenMonthAllEmpresas();
  },
);

// Un mes completo de una empresa tarda más que el default de 60 s.
export const rebuildHoursLedger = functions
  .runWith({ timeoutSeconds: 540, memory: '1GB' as const })
  .https.onCall(async (data, context) => {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida.');
  }
  const empresaId = String(data?.empresaId || '').trim();
  const period = String(data?.period || '').trim();
  const dryRun = data?.dryRun !== false;
  const { resolvePanelUserForUid } = await import('./ops/staffPermissions');
  const panel = await resolvePanelUserForUid(db(), context.auth.uid, context.auth.token?.role);
  if (!panel) throw new functions.https.HttpsError('permission-denied', 'Usuario no autorizado.');
  const hoursBank = panel.permissions.HOURS_BANK || [];
  const canRead = panel.isSuperAdmin || hoursBank.includes('read');
  if (!canRead) throw new functions.https.HttpsError('permission-denied', 'Se requiere el módulo Banco de Horas (ver).');
  // Guardar el libro es solo SuperAdmin. El botón Recalcular de la pantalla también.
  if (!dryRun && !panel.isSuperAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Solo SuperAdmin puede guardar el libro.');
  }
  if (!panel.isSuperAdmin && !panel.allEmpresas && panel.empresaId && panel.empresaId !== empresaId) {
    throw new functions.https.HttpsError('permission-denied', 'Empresa no permitida.');
  }
  if (data?.retry && data?.jobId) {
    const { retryHoursLedgerJob } = await import('./hoursLedger/hoursLedgerJob');
    return retryHoursLedgerJob(String(data.jobId));
  }
  if (data?.sync === true) {
    const { rebuildHoursLedger: run } = await import('./hoursLedger/rebuildHoursLedger');
    return run({ empresaId, period, dryRun });
  }
  const { enqueueHoursLedgerJob } = await import('./hoursLedger/hoursLedgerJob');
  const who = String(context.auth.token?.name || context.auth.token?.email || context.auth.uid);
  return enqueueHoursLedgerJob({
    empresaId,
    period,
    dryRun,
    createdBy: who,
    uid: context.auth.uid,
    force: data?.force === true,
  });
});

export const processHoursLedgerJob = onDocumentWrittenV2(
  { document: 'hours_ledger_jobs/{jobId}', region: 'us-central1', timeoutSeconds: 300, memory: '1GiB' },
  async (event) => {
    if (!event.data?.after?.exists) return;
    const status = String(event.data.after.data()?.status || '');
    if (status === 'DONE' || status === 'ERROR') return;
    const { stepHoursLedgerJob } = await import('./hoursLedger/hoursLedgerJob');
    await stepHoursLedgerJob(event.params.jobId);
  },
);

function db() {
  return admin.firestore();
}

export { generateDashboardToken, revokeDashboardToken, getDashboardTokenStatus } from './dashboard/generateDashboardToken';
export { computeDashboardSnapshot } from './dashboard/computeDashboardSnapshot';
export { getDashboardSnapshot } from './dashboard/getDashboardSnapshot';
export {
  setWhatsAppCloudToken,
  getWhatsAppCloudTokenStatus,
  clearWhatsAppCloudToken,
  testWhatsAppCloudSend,
  sendWhatsAppCloudText,
  simulateWhatsAppCloudInbound,
  syncWhatsAppCloudPhoneIndex,
} from './whatsapp/waCloudCredentials';
export { whatsappCloudWebhook } from './whatsapp/waCloudWebhook';
export {
  rondaSesionStart,
  rondaSesionGpsTick,
  rondaSesionQr,
  rondaSesionEnd,
} from './rondas/rondaSesionCallables';
export { onWaCloudInboxRonda } from './rondas/onWaCloudInboxRonda';
export { waBridgeRonda } from './rondas/waBridgeRondaHttp';
export { rondaQrMarca } from './rondas/rondaQrMarcaHttp';
export { scheduledRondaDemoras } from './rondas/scheduledRondaDemoras';
