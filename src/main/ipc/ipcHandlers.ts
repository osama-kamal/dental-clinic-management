import { app, BrowserWindow, dialog, IpcMain } from 'electron';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { PatientService, mapImportColumns } from '../services/PatientService';
import { FollowUpService } from '../services/FollowUpService';
import { PurchaseService } from '../services/PurchaseService';
import { AppointmentService } from '../services/AppointmentService';
import { TreatmentService } from '../services/TreatmentService';
import { DiagnosisService } from '../services/DiagnosisService';
import { ClinicSettingsService } from '../services/ClinicSettingsService';
import { BillingService } from '../services/BillingService';
import { createGuardedIpc, effectiveTaxRate, IpcGuard } from '../security/ipcPolicy';
import { InventoryService } from '../services/InventoryService';
import { ReportService } from '../services/ReportService';
import { ClinicalNotesService } from '../services/ClinicalNotesService';
import { DentalChartService } from '../services/DentalChartService';
import { VisitService } from '../services/VisitService';
import { BackupService } from '../services/BackupService';
import { InvoicePrintService } from '../services/InvoicePrintService';
import { GatewayHost } from '../lan/GatewayHost';
import { GatewayClient } from '../lan/GatewayClient';
import { logger } from '../utils/logger';

/**
 * Set up all IPC handlers for communication between renderer and main process
 * Requirements: 9.1, 9.5
 */
// The patient form sends dateOfBirth as a yyyy-mm-dd string; the service expects a Date.
function normalizePatientDates(data: any): any {
  if (data && typeof data.dateOfBirth === 'string' && data.dateOfBirth !== '') {
    data = { ...data, dateOfBirth: new Date(data.dateOfBirth) };
  }
  // The form edits allergies as one comma separated string; the service stores a list.
  if (data && typeof data.allergies === 'string') {
    data = {
      ...data,
      allergies: data.allergies.split(',').map((a: string) => a.trim()).filter(Boolean),
    };
  }
  return data;
}

export interface SecondComputer {
  /** This machine as the main computer: serves the gateway to the other one. */
  host: GatewayHost;
  /** This machine as the second computer: talks to the main one over the gateway. */
  client: GatewayClient;
}

export function setupIpcHandlers(
  rawIpcMain: IpcMain,
  dbManager: DatabaseManager,
  backupService?: BackupService,
  secondComputer?: SecondComputer
): void {
  logger.info('Setting up IPC handlers');

  // Initialize services
  const authService = new AuthService(dbManager);
  // Every handler below is registered through the guard: session, role and actor are checked here.
  const ipcMain = createGuardedIpc(rawIpcMain, new IpcGuard(authService));
  const patientService = new PatientService(dbManager);
  const appointmentService = new AppointmentService(dbManager);
  const treatmentService = new TreatmentService(dbManager);
  const diagnosisService = new DiagnosisService(dbManager);
  const clinicSettingsService = new ClinicSettingsService(dbManager);
  const billingService = new BillingService(dbManager);
  const inventoryService = new InventoryService(dbManager);
  const reportService = new ReportService(dbManager);
  const clinicalNotesService = new ClinicalNotesService(dbManager);
  const dentalChartService = new DentalChartService(dbManager);
  const visitService = new VisitService(dbManager, appointmentService);

  // Health check handlers
  ipcMain.handle('app:health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() };
  });

  ipcMain.handle('db:health', async () => {
    try {
      const result = dbManager.executeQueryOne('SELECT 1 as test');
      return { status: 'ok', connected: true };
    } catch (error) {
      logger.error('Database health check failed', { error });
      return { status: 'error', connected: false, error: String(error) };
    }
  });

  // ==================== Authentication Handlers ====================
  ipcMain.handle('auth:login', async (event, username: string, password: string) => {
    try {
      const result = await authService.authenticate(username, password);
      return { success: true, data: result };
    } catch (error) {
      logger.error('Login failed', { error, username });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:needsSetup', async () => {
    return { success: true, data: authService.needsSetup() };
  });

  ipcMain.handle('auth:setupAdmin', async (event, input: any) => {
    try {
      const result = await authService.setupFirstAdmin(input || {});
      return result.success ? { success: true, data: result.data } : { success: false, error: result.error };
    } catch (error) {
      logger.error('First-run setup failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:logout', async (event, sessionId: string) => {
    try {
      authService.logout(sessionId);
      return { success: true };
    } catch (error) {
      logger.error('Logout failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:validateSession', async (event, sessionId: string) => {
    try {
      const user = authService.validateSession(sessionId);
      return { success: true, data: user };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:createUser', async (event, userData: any, creatorId: string) => {
    try {
      // createUser answers with its own success/error, and it is async: awaiting it is what
      // turns "username already exists" into a message instead of a resolved promise.
      const result = await authService.createUser(userData);
      if (!result.success) {
        return { success: false, error: result.error };
      }
      return { success: true, data: result.data };
    } catch (error) {
      logger.error('Create user failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:listUsers', async () => {
    try {
      return { success: true, data: authService.listUsers() };
    } catch (error) {
      logger.error('List users failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:changePassword', async (event, userId: string, oldPassword: string, newPassword: string) => {
    try {
      const result = await authService.changePassword(userId, oldPassword, newPassword);
      if (!result.success) {
        return { success: false, error: result.error };
      }
      return { success: true, data: result.data };
    } catch (error) {
      logger.error('Change password failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:resetPassword', async (event, userId: string, newPassword: string, actorId: string) => {
    try {
      return await authService.resetPassword(userId, newPassword, actorId);
    } catch (error) {
      logger.error('Reset password failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('auth:setUserActive', async (event, userId: string, isActive: boolean, actorId: string) => {
    try {
      return authService.setUserActive(userId, isActive, actorId);
    } catch (error) {
      logger.error('Set user active failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Stock purchases ====================
  const purchaseService = new PurchaseService(dbManager);
  const purchaseHandler = (channel: string, run: (...args: any[]) => any) =>
    ipcMain.handle(channel, async (event, ...args: any[]) => {
      try {
        return { success: true, data: run(...args) };
      } catch (error) {
        logger.error(`${channel} failed`, { error });
        return { success: false, error: error instanceof Error ? error.message : String(error) };
      }
    });
  purchaseHandler('purchases:record', (input: any) => purchaseService.recordPurchase(input));
  purchaseHandler('purchases:list', () => purchaseService.listPurchases());
  purchaseHandler('purchases:suppliers', () => purchaseService.listSuppliers());
  purchaseHandler('purchases:summary', () => purchaseService.getSummary());

  // ==================== Follow-ups ====================
  const followUpService = new FollowUpService(dbManager);

  ipcMain.handle('followUps:listDueRecalls', async (event, withinDays?: number) => {
    try {
      return { success: true, data: followUpService.listDueRecalls(withinDays ?? 30) };
    } catch (error) {
      logger.error('List recalls failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('followUps:createRecall', async (event, input: any) => {
    try {
      return { success: true, data: followUpService.createRecall(input) };
    } catch (error) {
      logger.error('Create recall failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('followUps:setRecallStatus', async (event, id: string, status: string) => {
    try {
      return { success: true, data: followUpService.setRecallStatus(id, status as any) };
    } catch (error) {
      logger.error('Close recall failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('followUps:listWaiting', async () => {
    try {
      return { success: true, data: followUpService.listWaiting() };
    } catch (error) {
      logger.error('List waiting list failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('followUps:addWaiting', async (event, input: any) => {
    try {
      return { success: true, data: followUpService.addToWaitingList(input) };
    } catch (error) {
      logger.error('Add to waiting list failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('followUps:setWaitingStatus', async (event, id: string, status: string) => {
    try {
      return { success: true, data: followUpService.setWaitingStatus(id, status as any) };
    } catch (error) {
      logger.error('Update waiting list failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // ==================== Patient import ====================

  ipcMain.handle('patients:importPreview', async (event, headers: string[], rows: string[][]) => {
    try {
      return {
        success: true,
        data: { rows: patientService.previewImport(headers, rows), columns: mapImportColumns(headers) },
      };
    } catch (error) {
      logger.error('Patient import preview failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('patients:importCommit', async (event, headers: string[], rows: string[][], createdBy: string) => {
    try {
      return { success: true, data: patientService.importPatients(headers, rows, createdBy) };
    } catch (error) {
      logger.error('Patient import failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Patient Handlers ====================
  ipcMain.handle('patients:create', async (event, patientData: any) => {
    try {
      const patient = patientService.createPatient(normalizePatientDates(patientData));
      return { success: true, data: patient };
    } catch (error) {
      logger.error('Create patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('patients:get', async (event, patientId: string) => {
    try {
      const patient = patientService.getPatient(patientId);
      return { success: true, data: patient };
    } catch (error) {
      logger.error('Get patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('patients:update', async (event, patientId: string, patientData: any) => {
    try {
      const patient = patientService.updatePatient(patientId, normalizePatientDates(patientData));
      return { success: true, data: patient };
    } catch (error) {
      logger.error('Update patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('patients:delete', async (event, patientId: string) => {
    try {
      const result = patientService.deletePatient(patientId);
      return { success: true, data: result };
    } catch (error) {
      logger.error('Delete patient failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('patients:merge', async (event, keepId: string, duplicateId: string, mergedBy?: string) => {
    try {
      return { success: true, data: patientService.mergePatients(keepId, duplicateId, mergedBy) };
    } catch (error) {
      logger.error('Merge patients failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('patients:search', async (event, searchQuery: any) => {
    try {
      const patients = patientService.searchPatients(searchQuery);
      return { success: true, data: patients };
    } catch (error) {
      logger.error('Search patients failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Appointment Handlers ====================
  ipcMain.handle('appointments:create', async (event, appointmentData: any, createdBy: string) => {
    try {
      const appointment = appointmentService.createAppointment({ ...appointmentData, startTime: new Date(appointmentData.startTime) }, createdBy);
      return { success: true, data: appointment };
    } catch (error) {
      logger.error('Create appointment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:get', async (event, appointmentId: string) => {
    try {
      const appointment = appointmentService.getAppointment(appointmentId);
      return { success: true, data: appointment };
    } catch (error) {
      logger.error('Get appointment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:update', async (event, appointmentId: string, appointmentData: any) => {
    try {
      const appointment = appointmentService.updateAppointment(
        appointmentId,
        appointmentData.startTime !== undefined
          ? { ...appointmentData, startTime: new Date(appointmentData.startTime) }
          : appointmentData
      );
      return { success: true, data: appointment };
    } catch (error) {
      logger.error('Update appointment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:setStatus', async (event, appointmentId: string, status: string) => {
    try {
      const appointment = appointmentService.setStatus(appointmentId, status as any);
      return { success: true, data: appointment };
    } catch (error) {
      logger.error('Set appointment status failed', { error, appointmentId, status });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('appointments:cancel', async (event, appointmentId: string, reason: string) => {
    try {
      const appointment = appointmentService.cancelAppointment(appointmentId, reason);
      return { success: true, data: appointment };
    } catch (error) {
      logger.error('Cancel appointment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:search', async (event, searchQuery: any) => {
    try {
      const appointments = appointmentService.searchAppointments(
        searchQuery && searchQuery.dateRange
          ? {
              ...searchQuery,
              dateRange: {
                start: new Date(searchQuery.dateRange.start),
                end: new Date(searchQuery.dateRange.end),
              },
            }
          : searchQuery || {}
      );
      return { success: true, data: appointments };
    } catch (error) {
      logger.error('Search appointments failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:getByDateRange', async (event, start: string, end: string) => {
    try {
      const appointments = appointmentService.getAppointmentsByDateRange(new Date(start), new Date(end));
      return { success: true, data: appointments };
    } catch (error) {
      logger.error('Get appointments by date range failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('appointments:getCallList', async () => {
    try {
      return { success: true, data: appointmentService.getCallList() };
    } catch (error) {
      logger.error('Get call list failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(
    'appointments:recordCall',
    async (event, appointmentId: string, outcome: string, note: string | undefined, createdBy: string | undefined) => {
      try {
        return {
          success: true,
          data: appointmentService.recordCall(appointmentId, outcome as any, note, createdBy),
        };
      } catch (error) {
        logger.error('Record call failed', { error });
        return { success: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
  );

  ipcMain.handle('appointments:generateReminders', async () => {
    try {
      const reminders = appointmentService.generateReminders();
      return { success: true, data: reminders };
    } catch (error) {
      logger.error('Generate reminders failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Treatment Handlers ====================
  ipcMain.handle('treatments:createPlan', async (event, patientId: string, treatments: any[], createdBy: string) => {
    try {
      const plan = treatmentService.createTreatmentPlan(patientId, treatments, createdBy);
      return { success: true, data: plan };
    } catch (error) {
      logger.error('Create treatment plan failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('treatments:getPlan', async (event, planId: string) => {
    try {
      const plan = treatmentService.getTreatmentPlan(planId);
      return { success: true, data: plan };
    } catch (error) {
      logger.error('Get treatment plan failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('treatments:updateStatus', async (event, treatmentId: string, status: string, userId: string) => {
    try {
      const treatment = treatmentService.updateTreatmentStatus(treatmentId, status as any);
      return { success: true, data: treatment };
    } catch (error) {
      logger.error('Update treatment status failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('treatments:complete', async (event, treatmentId: string, materialsUsed: any[], userId: string) => {
    try {
      const completionData = {
        completedBy: userId,
        materialsUsed: materialsUsed || []
      };
      const treatment = treatmentService.completeTreatment(treatmentId, completionData);
      return { success: true, data: treatment };
    } catch (error) {
      logger.error('Complete treatment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('treatments:getByPatient', async (event, patientId: string) => {
    try {
      const plans = treatmentService.getTreatmentsByPatient(patientId);
      // flag treatments that are already on an invoice so the invoice form doesn't bill them twice
      const invoicedIds = new Set(
        dbManager
          .executeQuery<any>('SELECT treatment_id FROM invoice_items WHERE treatment_id IS NOT NULL AND detached_at IS NULL')
          .map((r) => r.treatment_id)
      );
      const data = plans.map((plan: any) => ({
        ...plan,
        treatments: (plan.treatments || []).map((t: any) => ({ ...t, invoiced: invoicedIds.has(t.id) })),
      }));
      return { success: true, data };
    } catch (error) {
      logger.error('Get treatments by patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('settings:get', async () => {
    try {
      return { success: true, data: clinicSettingsService.getSettings() };
    } catch (error) {
      logger.error('Get clinic settings failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('settings:update', async (event, input: any) => {
    try {
      return { success: true, data: clinicSettingsService.updateSettings(input) };
    } catch (error) {
      logger.error('Update clinic settings failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('diagnoses:create', async (event, patientId: string, input: any, diagnosedBy: string) => {
    try {
      const diagnosis = diagnosisService.createDiagnosis(patientId, input, diagnosedBy);
      return { success: true, data: diagnosis };
    } catch (error) {
      logger.error('Create diagnosis failed', { error, patientId });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('diagnoses:getByPatient', async (event, patientId: string) => {
    try {
      return { success: true, data: diagnosisService.getByPatient(patientId) };
    } catch (error) {
      logger.error('Get diagnoses failed', { error, patientId });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('diagnoses:getByVisit', async (event, visitId: string) => {
    try {
      return { success: true, data: diagnosisService.getByVisit(visitId) };
    } catch (error) {
      logger.error('Get visit diagnoses failed', { error, visitId });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('diagnoses:getByTooth', async (event, patientId: string, toothNumber: number) => {
    try {
      return { success: true, data: diagnosisService.getByTooth(patientId, toothNumber) };
    } catch (error) {
      logger.error('Get tooth diagnoses failed', { error, patientId, toothNumber });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('diagnoses:delete', async (event, id: string) => {
    try {
      return { success: diagnosisService.deleteDiagnosis(id) };
    } catch (error) {
      logger.error('Delete diagnosis failed', { error, id });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('treatments:addToVisit', async (event, visitId: string, treatments: any[], createdBy: string) => {
    try {
      const plan = treatmentService.addTreatmentsToVisit(visitId, treatments, createdBy);
      return { success: true, data: plan };
    } catch (error) {
      logger.error('Record treatments in visit failed', { error, visitId });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('treatments:getByVisit', async (event, visitId: string) => {
    try {
      const treatments = treatmentService.getTreatmentsByVisit(visitId);
      const invoicedIds = new Set(
        dbManager
          .executeQuery<any>('SELECT treatment_id FROM invoice_items WHERE treatment_id IS NOT NULL AND detached_at IS NULL')
          .map((r) => r.treatment_id)
      );
      return {
        success: true,
        data: treatments.map((t: any) => ({ ...t, invoiced: invoicedIds.has(t.id) })),
      };
    } catch (error) {
      logger.error('Get treatments by visit failed', { error, visitId });
      return { success: false, error: String(error) };
    }
  });

  // Treatment Template Handlers
  ipcMain.handle('templates:create', async (event, templateData: any) => {
    try {
      const template = treatmentService.createTreatmentTemplate(templateData);
      return { success: true, data: template };
    } catch (error) {
      logger.error('Create template failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('templates:getAll', async () => {
    try {
      const templates = treatmentService.getAllTreatmentTemplates();
      return { success: true, data: templates };
    } catch (error) {
      logger.error('Get all templates failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('templates:update', async (event, templateId: string, templateData: any) => {
    try {
      const template = treatmentService.updateTreatmentTemplate(templateId, templateData);
      return { success: true, data: template };
    } catch (error) {
      logger.error('Update template failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('templates:delete', async (event, templateId: string) => {
    try {
      treatmentService.deleteTreatmentTemplate(templateId);
      return { success: true, data: { deleted: true } };
    } catch (error) {
      logger.error('Delete template failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Billing Handlers ====================
  ipcMain.handle('billing:createInvoice', async (event, invoiceData: any, createdBy: string) => {
    try {
      // Reception collects what the clinic charges; the clinic's own rate wins over the request.
      const payload = {
        ...invoiceData,
        taxRate: effectiveTaxRate((event as any)?.actingRole, invoiceData?.taxRate, clinicSettingsService.getSettings().taxRate),
      };
      const invoice = billingService.createInvoice(payload, createdBy);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Create invoice failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:getInvoice', async (event, invoiceId: string) => {
    try {
      const invoice = billingService.getInvoice(invoiceId);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Get invoice failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:recordPayment', async (event, invoiceId: string, paymentData: any, recordedBy: string, requestId?: string) => {
    try {
      // requestId makes a retry after a lost connection a replay, not a second payment.
      const invoice = billingService.recordPayment(invoiceId, paymentData, recordedBy, requestId);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Record payment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:paymentByRequest', async (event, requestId: string) => {
    try {
      return { success: true, data: billingService.findPaymentByRequest(requestId) };
    } catch (error) {
      logger.error('Look up payment by request failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:updateInvoice', async (event, invoiceId: string, input: any, userId: string) => {
    try {
      const invoice = billingService.updateInvoice(invoiceId, input, userId);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Update invoice failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('billing:cancelInvoice', async (event, invoiceId: string, reason: string, userId: string) => {
    try {
      const invoice = billingService.cancelInvoice(invoiceId, reason, userId);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Cancel invoice failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('billing:reversePayment', async (event, invoiceId: string, paymentId: string, reason: string, userId: string) => {
    try {
      const invoice = billingService.reversePayment(invoiceId, paymentId, reason, userId);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Reverse payment failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('billing:auditTrail', async (event, entityType: string, entityId: string) => {
    try {
      return { success: true, data: billingService.getAuditTrail(entityType, entityId) };
    } catch (error) {
      logger.error('Read audit trail failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:applyDiscount', async (event, invoiceId: string, discountData: any, userId: string) => {
    try {
      const user = authService.getUserById(userId);
      if (!user) {
        throw new Error('User not found');
      }
      const invoice = billingService.applyDiscount(invoiceId, discountData, userId, user.role);
      return { success: true, data: invoice };
    } catch (error) {
      logger.error('Apply discount failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:generatePDF', async (event, invoiceId: string) => {
    // Chromium draws the receipt, so the Arabic is shaped and the labels are the clinic's own.
    // PDFKit stays behind it: a receipt the clinic can hand out beats a failed export.
    try {
      const pdfBuffer = await new InvoicePrintService(dbManager, billingService).renderPdf(invoiceId);
      return { success: true, data: pdfBuffer };
    } catch (error) {
      logger.warn('Chromium receipt failed, falling back to PDFKit', { error });
    }
    try {
      const pdfBuffer = await billingService.generateInvoicePDF(invoiceId);
      return { success: true, data: pdfBuffer };
    } catch (error) {
      logger.error('Generate invoice PDF failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('billing:searchInvoices', async (event, searchQuery: any) => {
    try {
      const invoices = billingService.searchInvoices(
        searchQuery && searchQuery.dateRange
          ? {
              ...searchQuery,
              dateRange: {
                start: new Date(searchQuery.dateRange.start),
                end: new Date(searchQuery.dateRange.end),
              },
            }
          : searchQuery || {}
      );
      return { success: true, data: invoices };
    } catch (error) {
      logger.error('Search invoices failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // What the front desk needs in order to bill a visit, and nothing more: no complaint, no
  // visit notes, no diagnosis, no clinical note. The clinical record stays behind
  // visits:*/treatments:* and is not reachable from the receptionist role.
  ipcMain.handle('billing:visitsForPatient', async (event, patientId: string) => {
    try {
      const visits = visitService.getVisitsByPatient(patientId);
      return {
        success: true,
        data: visits.map((visit: any) => ({
          id: visit.id,
          startedAt: visit.startedAt,
          closedAt: visit.closedAt ?? null,
          status: visit.status,
          dentistName: visit.dentistName ?? null,
        })),
      };
    } catch (error) {
      logger.error('List visits for billing failed', { error, patientId });
      return { success: false, error: String(error) };
    }
  });

  // The treatments recorded in a visit, cut down to what an invoice line needs. Cancelled
  // treatments are left out; `invoiced` says whether one already sits on an invoice, so the
  // front desk does not bill the same work twice.
  ipcMain.handle('billing:treatmentsForVisit', async (event, visitId: string) => {
    try {
      const treatments = treatmentService.getTreatmentsByVisit(visitId);
      const invoicedIds = new Set(
        dbManager
          .executeQuery<any>('SELECT treatment_id FROM invoice_items WHERE treatment_id IS NOT NULL AND detached_at IS NULL')
          .map((row) => row.treatment_id)
      );
      return {
        success: true,
        data: treatments
          .filter((treatment: any) => treatment.status !== 'Cancelled')
          .map((treatment: any) => ({
            id: treatment.id,
            code: treatment.code,
            description: treatment.description,
            toothNumber: treatment.toothNumber ?? null,
            cost: treatment.estimatedCost,
            status: treatment.status,
            invoiced: invoicedIds.has(treatment.id),
          })),
      };
    } catch (error) {
      logger.error('List treatments for billing failed', { error, visitId });
      return { success: false, error: String(error) };
    }
  });

  // On a database that already had two invoices billing one treatment, the one-per-treatment index
  // is skipped so startup keeps working. Nothing is rewritten; this lists them for the administrator
  // to look at and settle.
  ipcMain.handle('billing:duplicateTreatmentLinks', async () => {
    try {
      const rows = dbManager.executeQuery<any>(
        `SELECT ii.treatment_id, ii.invoice_id, i.invoice_number, i.status, ii.total_price, ii.description,
                t.code, t.tooth_number, i.created_at
           FROM invoice_items ii
           JOIN invoices i ON i.id = ii.invoice_id
           LEFT JOIN treatments t ON t.id = ii.treatment_id
          WHERE ii.treatment_id IN (
            SELECT treatment_id FROM invoice_items GROUP BY treatment_id HAVING COUNT(*) > 1
          )
          ORDER BY ii.treatment_id, i.created_at`
      );
      return {
        success: true,
        data: rows.map((row) => ({
          treatmentId: row.treatment_id,
          code: row.code ?? null,
          description: row.description,
          toothNumber: row.tooth_number ?? null,
          invoiceId: row.invoice_id,
          invoiceNumber: row.invoice_number,
          invoiceStatus: row.status,
          totalPrice: row.total_price,
          createdAt: row.created_at,
        })),
      };
    } catch (error) {
      logger.error('List duplicate treatment links failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Inventory Handlers ====================
  // What a treatment type normally uses. Administrator-only: this is configuration, not a
  // reception task, and it is what makes a recorded treatment move stock without a stock screen.
  ipcMain.handle('inventory:listTreatmentDefaults', async () => {
    try {
      return { success: true, data: inventoryService.listTreatmentDefaults() };
    } catch (error) {
      logger.error('List treatment material defaults failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('inventory:setTreatmentDefault', async (event, input: any) => {
    try {
      inventoryService.setTreatmentDefault(input || {});
      return { success: true, data: inventoryService.listTreatmentDefaults() };
    } catch (error) {
      logger.error('Set treatment material default failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('inventory:deleteTreatmentDefault', async (event, code: string, itemId: string) => {
    try {
      inventoryService.deleteTreatmentDefault(String(code || ''), String(itemId || ''));
      return { success: true, data: inventoryService.listTreatmentDefaults() };
    } catch (error) {
      logger.error('Delete treatment material default failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('inventory:createItem', async (event, itemData: any, createdBy: string) => {
    try {
      const item = inventoryService.createItem(itemData);
      return { success: true, data: item };
    } catch (error) {
      logger.error('Create inventory item failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:getItem', async (event, itemId: string) => {
    try {
      const item = inventoryService.getItem(itemId);
      return { success: true, data: item };
    } catch (error) {
      logger.error('Get inventory item failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:updateItem', async (event, itemId: string, itemData: any) => {
    try {
      const item = inventoryService.updateItem(itemId, itemData);
      return { success: true, data: item };
    } catch (error) {
      logger.error('Update inventory item failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:adjustQuantity', async (event, itemId: string, quantity: number, reason: string, userId: string) => {
    try {
      const item = inventoryService.updateQuantity(itemId, quantity, reason, userId);
      return { success: true, data: item };
    } catch (error) {
      logger.error('Adjust inventory quantity failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:getLowStock', async (event, threshold?: number) => {
    try {
      const items = inventoryService.getLowStockItems(threshold);
      return { success: true, data: items };
    } catch (error) {
      logger.error('Get low stock items failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:getTransactionHistory', async (event, itemId: string) => {
    try {
      const transactions = inventoryService.getTransactionHistory(itemId);
      return { success: true, data: transactions };
    } catch (error) {
      logger.error('Get transaction history failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('inventory:search', async (event, searchQuery: any) => {
    try {
      const items = inventoryService.searchItems(searchQuery || {});
      return { success: true, data: items };
    } catch (error) {
      logger.error('Search inventory failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Report Handlers ====================
  ipcMain.handle('reports:dailyAppointments', async (event, date: string) => {
    try {
      const report = reportService.generateDailyAppointmentReport(new Date(date));
      return { success: true, data: report };
    } catch (error) {
      logger.error('Generate daily appointment report failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:revenue', async (event, dateRange: any, groupBy: string) => {
    try {
      const report = reportService.generateRevenueReport(
        { start: new Date(dateRange.start), end: new Date(dateRange.end) },
        groupBy as any
      );
      return { success: true, data: report };
    } catch (error) {
      logger.error('Generate revenue report failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:visitHistory', async (event, patientId: string) => {
    try {
      const report = reportService.generatePatientVisitHistory(patientId);
      return { success: true, data: report };
    } catch (error) {
      logger.error('Generate visit history report failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:inventory', async () => {
    try {
      const report = reportService.generateInventoryReport();
      return { success: true, data: report };
    } catch (error) {
      logger.error('Generate inventory report failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:exportPDF', async (event, report: any, reportType: string) => {
    try {
      const pdfBuffer = await reportService.exportToPDF(report, reportType);
      return { success: true, data: pdfBuffer };
    } catch (error) {
      logger.error('Export report to PDF failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:exportCSV', async (event, report: any, reportType: string) => {
    try {
      const csv = reportService.exportToCSV(report, reportType);
      return { success: true, data: csv };
    } catch (error) {
      logger.error('Export report to CSV failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:dashboard', async (event, date?: string) => {
    try {
      const analytics = reportService.getDashboardAnalytics(date ? new Date(date) : undefined);
      return { success: true, data: analytics };
    } catch (error) {
      logger.error('Get dashboard analytics failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reports:kpis', async (event, dateRange: any) => {
    try {
      const kpis = reportService.calculateKPIs({
        start: new Date(dateRange.start),
        end: new Date(dateRange.end),
      });
      return { success: true, data: kpis };
    } catch (error) {
      logger.error('Calculate KPIs failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Dental Chart Handlers ====================
  ipcMain.handle('dentalChart:get', async (event, patientId: string) => {
    try {
      return { success: true, data: dentalChartService.getChart(patientId) };
    } catch (error) {
      logger.error('Get dental chart failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('dentalChart:save', async (event, patientId: string, chart: any, expectedRevision: number, userId: string) => {
    try {
      return { success: true, data: dentalChartService.saveChart(patientId, chart, expectedRevision, userId) };
    } catch (error) {
      logger.error('Save dental chart failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Clinical Notes Handlers ====================
  ipcMain.handle('clinicalNotes:create', async (event, noteData: any, createdBy: string) => {
    try {
      const note = clinicalNotesService.createClinicalNote(noteData, createdBy);
      return { success: true, data: note };
    } catch (error) {
      logger.error('Create clinical note failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('clinicalNotes:get', async (event, noteId: string) => {
    try {
      const note = clinicalNotesService.getClinicalNote(noteId);
      return { success: true, data: note };
    } catch (error) {
      logger.error('Get clinical note failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('clinicalNotes:update', async (event, noteId: string, noteText: string, userId: string) => {
    try {
      const note = clinicalNotesService.updateClinicalNote(noteId, noteText, userId);
      return { success: true, data: note };
    } catch (error) {
      logger.error('Update clinical note failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('clinicalNotes:getByPatient', async (event, patientId: string) => {
    try {
      const notes = clinicalNotesService.getClinicalNotesByPatient(patientId);
      return { success: true, data: notes };
    } catch (error) {
      logger.error('Get clinical notes by patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('clinicalNotes:delete', async (event, noteId: string) => {
    try {
      const result = clinicalNotesService.deleteClinicalNote(noteId);
      return { success: true, data: result };
    } catch (error) {
      logger.error('Delete clinical note failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Attachment Handlers ====================
  ipcMain.handle('attachments:upload', async (event, attachmentData: any, uploadedBy: string) => {
    try {
      const attachment = clinicalNotesService.uploadAttachment(attachmentData, uploadedBy);
      return { success: true, data: attachment };
    } catch (error) {
      logger.error('Upload attachment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('attachments:get', async (event, attachmentId: string) => {
    try {
      const attachment = clinicalNotesService.getAttachment(attachmentId);
      return { success: true, data: attachment };
    } catch (error) {
      logger.error('Get attachment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('attachments:getByPatient', async (event, patientId: string) => {
    try {
      const attachments = clinicalNotesService.getAttachmentsByPatient(patientId);
      return { success: true, data: attachments };
    } catch (error) {
      logger.error('Get attachments by patient failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('attachments:getMetadata', async (event, patientId: string) => {
    try {
      const metadata = clinicalNotesService.getAttachmentMetadata(patientId);
      return { success: true, data: metadata };
    } catch (error) {
      logger.error('Get attachment metadata failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('attachments:delete', async (event, attachmentId: string) => {
    try {
      const result = clinicalNotesService.deleteAttachment(attachmentId);
      return { success: true, data: result };
    } catch (error) {
      logger.error('Delete attachment failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== Visit Handlers ====================
  // A visit is one clinical session: it opens when the patient is seated and closes when
  // the dentist finishes. The appointment follows it, so the day sheet and the patient
  // history never disagree.
  ipcMain.handle('visits:open', async (event, input: any) => {
    try {
      const visit = visitService.openVisit(input || {});
      return { success: true, data: visit };
    } catch (error) {
      logger.error('Open visit failed', { error });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('visits:close', async (event, visitId: string, input: any) => {
    try {
      const visit = visitService.closeVisit(visitId, input || {});
      return { success: true, data: visit };
    } catch (error) {
      logger.error('Close visit failed', { error, visitId });
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('visits:get', async (event, visitId: string) => {
    try {
      return { success: true, data: visitService.getVisit(visitId) };
    } catch (error) {
      logger.error('Get visit failed', { error, visitId });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('visits:getByAppointment', async (event, appointmentId: string) => {
    try {
      return { success: true, data: visitService.getVisitByAppointment(appointmentId) };
    } catch (error) {
      logger.error('Get visit by appointment failed', { error, appointmentId });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('visits:getByPatient', async (event, patientId: string) => {
    try {
      return { success: true, data: visitService.getVisitsByPatient(patientId) };
    } catch (error) {
      logger.error('Get visits by patient failed', { error, patientId });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('visits:getOpen', async () => {
    try {
      return { success: true, data: visitService.getOpenVisits() };
    } catch (error) {
      logger.error('Get open visits failed', { error });
      return { success: false, error: String(error) };
    }
  });

  
  // ==================== Backup, export and restore ====================

  ipcMain.handle('backup:status', async () => {
    try {
      if (!backupService) {
        return { success: false, error: 'خدمة النسخ الاحتياطي مش متاحة' };
      }
      return { success: true, data: backupService.getStatus() };
    } catch (error) {
      logger.error('Backup status failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('backup:run', async () => {
    try {
      if (!backupService) {
        return { success: false, error: 'خدمة النسخ الاحتياطي مش متاحة' };
      }
      const backup = await backupService.backupNow('manual');
      return { success: true, data: backup };
    } catch (error) {
      logger.error('Manual backup failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('backup:list', async () => {
    try {
      if (!backupService) {
        return { success: false, error: 'خدمة النسخ الاحتياطي مش متاحة' };
      }
      return { success: true, data: backupService.listBackups() };
    } catch (error) {
      logger.error('Listing backups failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // A copy on a folder the user picks, so it can live on a USB stick or another drive.
  ipcMain.handle('backup:export', async (event) => {
    try {
      if (!backupService) {
        return { success: false, error: 'خدمة النسخ الاحتياطي مش متاحة' };
      }
      const window = BrowserWindow.fromWebContents(event.sender);
      const stamp = new Date().toISOString().slice(0, 10);
      const options = {
        title: 'حفظ نسخة من قاعدة البيانات',
        defaultPath: `clinic-backup-${stamp}.db`,
        filters: [{ name: 'نسخة قاعدة بيانات', extensions: ['db'] }],
      };
      const picked = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options);
      if (picked.canceled || !picked.filePath) {
        return { success: true, data: null };
      }
      const backup = await backupService.exportTo(picked.filePath);
      return { success: true, data: backup };
    } catch (error) {
      logger.error('Backup export failed', { error });
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('backup:restore', async (event) => {
    try {
      if (!backupService) {
        return { success: false, error: 'خدمة النسخ الاحتياطي مش متاحة' };
      }
      const window = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: 'اختر نسخة احتياطية للاستعادة',
        defaultPath: backupService.getDirectory(),
        properties: ['openFile' as const],
        filters: [{ name: 'نسخة قاعدة بيانات', extensions: ['db'] }],
      };
      const picked = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) {
        return { success: true, data: null };
      }

      const chosen = picked.filePaths[0];
      const check = await dbManager.validateDatabaseFile(chosen);
      if (!check.ok) {
        return { success: false, error: check.error || 'الملف مش صالح' };
      }

      const confirmOptions = {
        type: 'warning' as const,
        title: 'استعادة نسخة احتياطية',
        message: 'هيتم استبدال بيانات العيادة الحالية بالنسخة اللي اخترتها.',
        detail:
          'أي بيانات اتسجلت بعد تاريخ النسخة هتختفي. هتتعمل نسخة من الوضع الحالي الأول قبل الاستعادة.',
        buttons: ['استعادة', 'إلغاء'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const confirmed = window
        ? await dialog.showMessageBox(window, confirmOptions)
        : await dialog.showMessageBox(confirmOptions);
      if (confirmed.response !== 0) {
        return { success: true, data: null };
      }

      await backupService.restoreFrom(chosen);
      return { success: true, data: { restored: true, file: chosen } };
    } catch (error) {
      logger.error('Restore failed', { error });
      return { success: false, error: String(error) };
    }
  });

  // ==================== The second computer ====================
  // The main computer serves a fixed set of routes; the second computer's app talks only to those.
  // Pairing and device control are the administrator's, on the main computer.
  if (secondComputer) {
    const { host, client } = secondComputer;
    const senderOf = (event: any) => (event?.sender?.id ?? -1) as number;

    ipcMain.handle('gateway:status', async () => {
      try {
        return { success: true, data: host.status() };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    });

    ipcMain.handle('gateway:setEnabled', async (event, enabled: boolean) => {
      try {
        return { success: true, data: await host.setEnabled(!!enabled) };
      } catch (error) {
        logger.error('Gateway toggle failed', { error });
        return { success: false, error: 'تعذر تشغيل الربط' };
      }
    });

    ipcMain.handle('gateway:setAutoStart', async (event, enabled: boolean) => {
      try {
        const wanted = enabled === true;
        host.setAutoStart(wanted);
        // Windows remembers this per user; the app re-applies the saved choice on every launch.
        app.setLoginItemSettings({ openAtLogin: wanted, args: [] });
        return { success: true, data: host.status() };
      } catch (error) {
        logger.error('Set auto start failed', { error });
        return { success: false, error: error instanceof Error ? error.message : String(error) };
      }
    });

    ipcMain.handle('gateway:openPairing', async () => {
      try {
        return { success: true, data: host.openPairing() };
      } catch (error) {
        return { success: false, error: String(error instanceof Error ? error.message : error) };
      }
    });

    ipcMain.handle('gateway:listDevices', async () => {
      try {
        return { success: true, data: host.listDevices() };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    });

    ipcMain.handle('gateway:revokeDevice', async (event, deviceId: string) => {
      try {
        host.revokeDevice(String(deviceId));
        return { success: true, data: host.listDevices() };
      } catch (error) {
        return { success: false, error: String(error instanceof Error ? error.message : error) };
      }
    });

    ipcMain.handle('gatewayClient:status', async (event) => {
      return { success: true, data: client.status(senderOf(event)) };
    });

    ipcMain.handle('gatewayClient:pair', async (event, input: any) => {
      return client.pair(input || {}, senderOf(event));
    });

    ipcMain.handle('gatewayClient:login', async (event, username: string, password: string) => {
      return client.login(senderOf(event), String(username || ''), String(password || ''));
    });

    ipcMain.handle('gatewayClient:logout', async (event) => {
      return { success: true, data: await client.logout(senderOf(event)) };
    });

    ipcMain.handle('gatewayClient:unpair', async (event) => {
      return { success: true, data: client.unpair(senderOf(event)) };
    });

    ipcMain.handle('gatewayClient:appointments', async (event, from: string, to: string) => {
      return client.appointments(senderOf(event), String(from), String(to));
    });

    ipcMain.handle('gatewayClient:appointment', async (event, id: string) => {
      return client.appointment(senderOf(event), String(id));
    });

    ipcMain.handle('gatewayClient:appointmentVisit', async (event, appointmentId: string) => {
      return client.visitForAppointment(senderOf(event), String(appointmentId));
    });

    ipcMain.handle('gatewayClient:patients', async (event, query: string) => {
      return client.searchPatients(senderOf(event), String(query || ''));
    });

    ipcMain.handle('gatewayClient:clinic', async (event) => {
      return client.clinic(senderOf(event));
    });

    ipcMain.handle('gatewayClient:chart', async (event, patientId: string) => {
      return client.chart(senderOf(event), String(patientId));
    });

    ipcMain.handle('gatewayClient:chartSave', async (event, patientId: string, chart: any, expectedRevision: number) => {
      return client.saveChart(senderOf(event), String(patientId), chart, Number(expectedRevision));
    });

    ipcMain.handle('gatewayClient:visitOpen', async (event, body: any) => {
      return client.openVisit(senderOf(event), body || {});
    });

    ipcMain.handle('gatewayClient:visitClose', async (event, visitId: string, notes?: string) => {
      return client.closeVisit(senderOf(event), String(visitId), notes === undefined ? undefined : String(notes));
    });

    ipcMain.handle('gatewayClient:visitTreatments', async (event, visitId: string) => {
      return client.visitTreatments(senderOf(event), String(visitId));
    });

    ipcMain.handle('gatewayClient:discover', async () => {
      try {
        return { success: true, data: await client.discover() };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error) };
      }
    });

    ipcMain.handle('gatewayClient:adminSettings', async (event) => client.adminSettings(senderOf(event)));
    ipcMain.handle('gatewayClient:adminSaveSettings', async (event, body: any) => client.adminSaveSettings(senderOf(event), body || {}));
    ipcMain.handle('gatewayClient:adminMaterials', async (event) => client.adminMaterials(senderOf(event)));
    ipcMain.handle('gatewayClient:adminSaveMaterial', async (event, body: any) => client.adminSaveMaterial(senderOf(event), body || {}));
    ipcMain.handle('gatewayClient:adminDeleteMaterial', async (event, code: string, itemId: string) =>
      client.adminDeleteMaterial(senderOf(event), String(code || ''), String(itemId || ''))
    );
    ipcMain.handle('gatewayClient:adminInventory', async (event) => client.adminInventory(senderOf(event)));
    ipcMain.handle('gatewayClient:adminAdjustInventory', async (event, itemId: string, body: any) =>
      client.adminAdjustInventory(senderOf(event), String(itemId || ''), body || {})
    );
    ipcMain.handle('gatewayClient:adminInvoices', async (event, limit?: number) => client.adminInvoices(senderOf(event), Number(limit) || 50));
    ipcMain.handle('gatewayClient:adminReports', async (event) => client.adminReports(senderOf(event)));

    ipcMain.handle('gatewayClient:treatmentDefaults', async (event) => {
      return client.treatmentDefaults(senderOf(event));
    });

    ipcMain.handle('gatewayClient:treatmentRecord', async (event, visitId: string, treatments: any[], requestId?: string) => {
      return client.recordTreatments(senderOf(event), String(visitId), Array.isArray(treatments) ? treatments : [], requestId ? String(requestId) : undefined);
    });

    ipcMain.handle('gatewayClient:notes', async (event, patientId: string) => {
      return client.notes(senderOf(event), String(patientId));
    });

    ipcMain.handle('gatewayClient:noteCreate', async (event, patientId: string, noteText: string, noteType: string) => {
      return client.createNote(senderOf(event), String(patientId), String(noteText || ''), String(noteType || 'General'));
    });

    ipcMain.handle('gatewayClient:billing', async (event, patientId: string) => {
      return client.billing(senderOf(event), String(patientId));
    });
  }

  logger.info('IPC handlers setup complete');
}
