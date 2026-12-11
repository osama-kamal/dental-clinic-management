/**
 * IPC Client Wrapper
 * Provides type-safe interface for communicating with main process
 * Requirements: 9.1, 9.5
 */

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  /** On the second computer: what kind of failure this was, so a screen can tell a refusal from a lost answer. */
  kind?: 'network' | 'refused' | 'unauthorized' | 'not-paired' | 'conflict';
}

// ---- Adapters between the UI field names and the main-process field names ----
const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function appointmentToUi(apt: any, patientNames: Record<string, string> = {}) {
  const start = new Date(apt.startTime);
  const end = new Date(start.getTime() + (apt.duration || 0) * 60000);
  return {
    ...apt,
    appointmentDate: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    startTime: hhmm(start),
    endTime: hhmm(end),
    patientName: patientNames[apt.patientId] || apt.patientId,
    dentistName: apt.dentistName || 'Dentist',
    // The desk's reason for the visit wins; older rows only ever had it in notes or the type.
    reason: apt.reason || apt.notes || apt.appointmentType || '',
  };
}

export function appointmentToBackend(ui: any) {
  const start = new Date(`${ui.appointmentDate}T${ui.startTime}:00`);
  const end = new Date(`${ui.appointmentDate}T${ui.endTime}:00`);
  return {
    patientId: ui.patientId,
    dentistId: ui.dentistId,
    startTime: start.toISOString(),
    duration: Math.round((end.getTime() - start.getTime()) / 60000),
    appointmentType: ui.appointmentType || ui.reason || 'General',
    reason: ui.reason || undefined,
    notes: ui.reason || undefined,
    ...(ui.status ? { status: ui.status } : {}),
  };
}

export function inventoryToUi(item: any) {
  return { ...item, itemName: item.name, unit: item.unitOfMeasure };
}

export function inventoryToBackend(ui: any) {
  return {
    name: ui.itemName,
    category: ui.category,
    unitOfMeasure: ui.unit,
    currentQuantity: Number(ui.currentQuantity),
    minimumThreshold: Number(ui.minimumThreshold),
    unitCost: Number(ui.unitCost),
  };
}

export function transactionToUi(t: any) {
  return { ...t, transactionDate: t.createdAt, userId: t.performedBy, reason: t.reason || '' };
}

export function invoiceToUi(inv: any, patientNames: Record<string, string> = {}) {
  return {
    ...inv,
    // the invoice preview reads `total` on items and `paymentMethod` on payments
    items: (inv.items || []).map((it: any) => ({ ...it, total: it.totalPrice ?? it.total })),
    payments: (inv.payments || []).map((p: any) => ({ ...p, paymentMethod: p.method ?? p.paymentMethod })),
    invoiceDate: inv.createdAt,
    total: inv.totalAmount,
    patientName: patientNames[inv.patientId] || inv.patientId,
    status: inv.status === 'Partial' ? 'Partially Paid' : inv.status,
  };
}

const mapData = (res: ApiResponse, fn: (x: any) => any): ApiResponse => {
  if (res.success && Array.isArray(res.data)) return { ...res, data: res.data.map(fn) };
  if (res.success && res.data) return { ...res, data: fn(res.data) };
  return res;
};

export class IpcClient {
  /**
   * Invoke IPC handler and return typed response
   */
  private async invoke<T = any>(channel: string, ...args: any[]): Promise<ApiResponse<T>> {
    try {
      const response = await window.api.invoke(channel, ...args);
      return response as ApiResponse<T>;
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // ==================== Authentication ====================
  async login(username: string, password: string) {
    return this.invoke('auth:login', username, password);
  }

  async needsSetup() {
    return this.invoke<boolean>('auth:needsSetup');
  }

  async setupAdmin(input: { username: string; password: string; firstName: string; lastName: string }) {
    return this.invoke('auth:setupAdmin', input);
  }

  async logout(sessionId: string) {
    return this.invoke('auth:logout', sessionId);
  }

  async validateSession(sessionId: string) {
    return this.invoke('auth:validateSession', sessionId);
  }

  async createUser(userData: any, creatorId: string) {
    return this.invoke('auth:createUser', userData, creatorId);
  }

  async listUsers() {
    return this.invoke('auth:listUsers');
  }

  async resetPassword(userId: string, newPassword: string, actorId: string) {
    return this.invoke('auth:resetPassword', userId, newPassword, actorId);
  }

  async setUserActive(userId: string, isActive: boolean, actorId: string) {
    return this.invoke('auth:setUserActive', userId, isActive, actorId);
  }

  async changePassword(userId: string, oldPassword: string, newPassword: string) {
    return this.invoke('auth:changePassword', userId, oldPassword, newPassword);
  }

  // ==================== Patients ====================
  async createPatient(patientData: any) {
    return this.invoke('patients:create', patientData);
  }

  async getPatient(patientId: string) {
    return this.invoke('patients:get', patientId);
  }

  async previewPatientImport(headers: string[], rows: string[][]) {
    return this.invoke('patients:importPreview', headers, rows);
  }

  async importPatients(headers: string[], rows: string[][], createdBy: string) {
    return this.invoke('patients:importCommit', headers, rows, createdBy);
  }

  async updatePatient(patientId: string, patientData: any) {
    return this.invoke('patients:update', patientId, patientData);
  }

  async mergePatients(keepId: string, duplicateId: string, mergedBy?: string) {
    return this.invoke('patients:merge', keepId, duplicateId, mergedBy);
  }

  async deletePatient(patientId: string) {
    return this.invoke('patients:delete', patientId);
  }

  async searchPatients(searchQuery: any) {
    return this.invoke('patients:search', searchQuery);
  }

  // ==================== Appointments ====================
  private async patientNameMap(): Promise<Record<string, string>> {
    const res = await this.invoke('patients:search', {});
    const map: Record<string, string> = {};
    if (res.success && Array.isArray(res.data)) {
      for (const p of res.data) map[p.id] = `${p.firstName} ${p.lastName}`.trim();
    }
    return map;
  }

  async createAppointment(appointmentData: any, createdBy: string) {
    const names = await this.patientNameMap();
    const res = await this.invoke('appointments:create', appointmentToBackend(appointmentData), createdBy);
    return mapData(res, (a) => appointmentToUi(a, names));
  }

  async getAppointment(appointmentId: string) {
    const names = await this.patientNameMap();
    return mapData(await this.invoke('appointments:get', appointmentId), (a) => appointmentToUi(a, names));
  }

  async updateAppointment(appointmentId: string, appointmentData: any) {
    const names = await this.patientNameMap();
    const res = await this.invoke('appointments:update', appointmentId, appointmentToBackend(appointmentData));
    return mapData(res, (a) => appointmentToUi(a, names));
  }

  async cancelAppointment(appointmentId: string, reason: string) {
    return this.invoke('appointments:cancel', appointmentId, reason);
  }

  /** Move an appointment to a status (check-in, seated, no-show, ...). */
  async setAppointmentStatus(appointmentId: string, status: string) {
    const names = await this.patientNameMap();
    return mapData(
      await this.invoke('appointments:setStatus', appointmentId, status),
      (a) => appointmentToUi(a, names)
    );
  }

  // ==================== Visits ====================
  /** Open the visit for an appointment (the patient is seated), or a walk-in. */
  async openVisit(input: {
    appointmentId?: string;
    patientId?: string;
    dentistId?: string;
    chiefComplaint?: string;
    createdBy: string;
  }) {
    return this.invoke('visits:open', input);
  }

  /** Close a visit and complete its appointment. */
  async closeVisit(visitId: string, notes?: string) {
    return this.invoke('visits:close', visitId, { notes });
  }

  async getVisit(visitId: string) {
    return this.invoke('visits:get', visitId);
  }

  async getVisitByAppointment(appointmentId: string) {
    return this.invoke('visits:getByAppointment', appointmentId);
  }

  async getVisitsByPatient(patientId: string) {
    return this.invoke('visits:getByPatient', patientId);
  }

  /** Visits as the invoice screen sees them: schedule and status only, no clinical record. */
  async getVisitsForBilling(patientId: string) {
    return this.invoke('billing:visitsForPatient', patientId);
  }

  /** Treatments recorded in a visit, cut down to invoice lines. */
  /** Main computers answering on this network, so pairing does not start with an address. */
  async discoverHosts() {
    return this.invoke('gatewayClient:discover');
  }

  // Administrator screens on the second computer. The gateway refuses them unless an
  // Administrator is signed in there.
  async adminSettings() {
    return this.invoke('gatewayClient:adminSettings');
  }

  async adminSaveSettings(body: any) {
    return this.invoke('gatewayClient:adminSaveSettings', body);
  }

  async adminMaterials() {
    return this.invoke('gatewayClient:adminMaterials');
  }

  async adminSaveMaterial(body: { code: string; itemId: string; quantity: number }) {
    return this.invoke('gatewayClient:adminSaveMaterial', body);
  }

  async adminDeleteMaterial(code: string, itemId: string) {
    return this.invoke('gatewayClient:adminDeleteMaterial', code, itemId);
  }

  async adminInventory() {
    return this.invoke('gatewayClient:adminInventory');
  }

  async adminAdjustInventory(itemId: string, body: { quantity: number; reason?: string }) {
    return this.invoke('gatewayClient:adminAdjustInventory', itemId, body);
  }

  async adminInvoices(limit = 50) {
    return this.invoke('gatewayClient:adminInvoices', limit);
  }

  async adminReports() {
    return this.invoke('gatewayClient:adminReports');
  }

  /** What each treatment type normally uses, so the doctor's form can start from it. */
  async clientTreatmentDefaults() {
    return this.invoke('gatewayClient:treatmentDefaults');
  }

  async getTreatmentsForVisitBilling(visitId: string) {
    return this.invoke('billing:treatmentsForVisit', visitId);
  }

  async getOpenVisits() {
    return this.invoke('visits:getOpen');
  }

  async searchAppointments(searchQuery: any) {
    const names = await this.patientNameMap();
    const q: any = { ...searchQuery };
    if (q.date) {
      const day = new Date(`${q.date}T00:00:00`);
      q.dateRange = {
        start: day.toISOString(),
        end: new Date(day.getTime() + 24 * 3600 * 1000 - 1).toISOString(),
      };
      delete q.date;
    }
    return mapData(await this.invoke('appointments:search', q), (a) => appointmentToUi(a, names));
  }

  async getAppointmentsByDateRange(start: string, end: string) {
    const names = await this.patientNameMap();
    return mapData(await this.invoke('appointments:getByDateRange', start, end), (a) => appointmentToUi(a, names));
  }

  async listDueRecalls(withinDays?: number) {
    return this.invoke('followUps:listDueRecalls', withinDays);
  }

  async createRecall(input: {
    patientId: string;
    dueDate: string;
    reason: string;
    notes?: string;
    createdBy?: string;
  }) {
    return this.invoke('followUps:createRecall', input);
  }

  async setRecallStatus(id: string, status: 'booked' | 'done' | 'dismissed') {
    return this.invoke('followUps:setRecallStatus', id, status);
  }

  async listWaiting() {
    return this.invoke('followUps:listWaiting');
  }

  async addToWaitingList(input: {
    patientId: string;
    reason?: string;
    urgency?: 'low' | 'normal' | 'high';
    preferredWindow?: string;
    notes?: string;
    createdBy?: string;
  }) {
    return this.invoke('followUps:addWaiting', input);
  }

  async setWaitingStatus(id: string, status: 'offered' | 'booked' | 'removed') {
    return this.invoke('followUps:setWaitingStatus', id, status);
  }

  async recordPurchase(input: {
    itemId: string;
    quantity: number;
    unitCost: number;
    supplierName?: string;
    purchasedOn?: string;
    reference?: string;
    notes?: string;
    createdBy?: string;
  }) {
    return this.invoke('purchases:record', input);
  }

  async listPurchases() {
    return this.invoke('purchases:list');
  }

  async listSuppliers() {
    return this.invoke('purchases:suppliers');
  }

  async getPurchaseSummary() {
    return this.invoke('purchases:summary');
  }

  async getCallList() {
    return this.invoke('appointments:getCallList');
  }

  async recordAppointmentCall(
    appointmentId: string,
    outcome: 'confirmed' | 'no-answer' | 'running-late' | 'cancelled',
    note: string | undefined,
    createdBy: string | undefined
  ) {
    return this.invoke('appointments:recordCall', appointmentId, outcome, note, createdBy);
  }

  async generateReminders() {
    return this.invoke('appointments:generateReminders');
  }

  // ==================== Treatments ====================
  async createTreatmentPlan(patientId: string, treatments: any[], createdBy: string) {
    return this.invoke('treatments:createPlan', patientId, treatments, createdBy);
  }

  async getTreatmentPlan(planId: string) {
    return this.invoke('treatments:getPlan', planId);
  }

  async updateTreatmentStatus(treatmentId: string, status: string, userId: string) {
    return this.invoke('treatments:updateStatus', treatmentId, status, userId);
  }

  async completeTreatment(treatmentId: string, materialsUsed: any[], userId: string) {
    return this.invoke('treatments:complete', treatmentId, materialsUsed, userId);
  }

  async getTreatmentsByPatient(patientId: string) {
    return this.invoke('treatments:getByPatient', patientId);
  }

  // ==================== Backup and restore ====================

  async getBackupStatus() {
    return this.invoke('backup:status');
  }

  async runBackup() {
    return this.invoke('backup:run');
  }

  async listBackups() {
    return this.invoke('backup:list');
  }

  async exportBackup() {
    return this.invoke('backup:export');
  }

  async restoreBackup() {
    return this.invoke('backup:restore');
  }

  // ==================== Clinic settings ====================

  async getClinicSettings() {
    return this.invoke('settings:get');
  }

  async updateClinicSettings(input: any) {
    return this.invoke('settings:update', input);
  }

  // ==================== Diagnoses ====================

  async createDiagnosis(patientId: string, input: any, diagnosedBy: string) {
    return this.invoke('diagnoses:create', patientId, input, diagnosedBy);
  }

  async getDiagnosesByPatient(patientId: string) {
    return this.invoke('diagnoses:getByPatient', patientId);
  }

  async getDiagnosesByVisit(visitId: string) {
    return this.invoke('diagnoses:getByVisit', visitId);
  }

  async getDiagnosesByTooth(patientId: string, toothNumber: number) {
    return this.invoke('diagnoses:getByTooth', patientId, toothNumber);
  }

  async deleteDiagnosis(id: string) {
    return this.invoke('diagnoses:delete', id);
  }

  /** Record treatments in the visit they were done in; they join the patient's plan. */
  async addTreatmentsToVisit(visitId: string, treatments: any[], createdBy: string) {
    return this.invoke('treatments:addToVisit', visitId, treatments, createdBy);
  }

  async getTreatmentsByVisit(visitId: string) {
    return this.invoke('treatments:getByVisit', visitId);
  }

  // ==================== Treatment Templates ====================
  async createTemplate(templateData: any) {
    return this.invoke('templates:create', templateData);
  }

  async getAllTemplates() {
    return this.invoke('templates:getAll');
  }

  async updateTemplate(templateId: string, templateData: any) {
    return this.invoke('templates:update', templateId, templateData);
  }

  async deleteTemplate(templateId: string) {
    return this.invoke('templates:delete', templateId);
  }

  // ==================== Billing ====================
  async createInvoice(invoiceData: any, createdBy: string) {
    const names = await this.patientNameMap();
    const backendData = {
      patientId: invoiceData.patientId,
      treatmentIds: (invoiceData.items || []).map((i: any) => i.treatmentId).filter(Boolean),
      taxRate: (Number(invoiceData.taxRate) || 0) / 100,
    };
    return mapData(await this.invoke('billing:createInvoice', backendData, createdBy), (i) => invoiceToUi(i, names));
  }

  async getInvoice(invoiceId: string) {
    const names = await this.patientNameMap();
    return mapData(await this.invoke('billing:getInvoice', invoiceId), (i) => invoiceToUi(i, names));
  }

  /**
   * `requestId` stays the same across retries of one attempt, so a payment that already landed is
   * reported back instead of being taken a second time.
   */
  async recordPayment(invoiceId: string, paymentData: any, recordedBy: string, requestId?: string) {
    const names = await this.patientNameMap();
    const backendData = {
      amount: Number(paymentData.amount),
      method: paymentData.method || paymentData.paymentMethod,
      reference: paymentData.reference || undefined,
      date: new Date(),
    };
    return mapData(
      await this.invoke('billing:recordPayment', invoiceId, backendData, recordedBy, requestId),
      (i) => invoiceToUi(i, names)
    );
  }

  /** The payment an earlier request id already produced, if it landed. */
  async paymentByRequest(requestId: string) {
    return this.invoke('billing:paymentByRequest', requestId);
  }

  async applyDiscount(invoiceId: string, discountData: any, userId: string) {
    return this.invoke('billing:applyDiscount', invoiceId, discountData, userId);
  }

  async updateInvoice(invoiceId: string, input: any, userId: string) {
    return this.invoke('billing:updateInvoice', invoiceId, input, userId);
  }

  async cancelInvoice(invoiceId: string, reason: string, userId: string) {
    return this.invoke('billing:cancelInvoice', invoiceId, reason, userId);
  }

  async reversePayment(invoiceId: string, paymentId: string, reason: string, userId: string) {
    return this.invoke('billing:reversePayment', invoiceId, paymentId, reason, userId);
  }

  async getInvoiceAudit(invoiceId: string) {
    return this.invoke('billing:auditTrail', 'invoice', invoiceId);
  }

  async generateInvoicePDF(invoiceId: string) {
    return this.invoke('billing:generatePDF', invoiceId);
  }

  async searchInvoices(searchQuery: any) {
    const names = await this.patientNameMap();
    const { startDate, endDate, status, patientName, ...rest } = searchQuery || {};
    const q: any = { ...rest };
    if (status) q.status = status === 'Partially Paid' ? 'Partial' : status;
    if (startDate || endDate) {
      q.dateRange = {
        start: new Date(startDate ? `${startDate}T00:00:00` : '1970-01-01T00:00:00').toISOString(),
        end: new Date(endDate ? `${endDate}T23:59:59` : '2999-12-31T23:59:59').toISOString(),
      };
    }
    const res = mapData(await this.invoke('billing:searchInvoices', q), (i) => invoiceToUi(i, names));
    if (patientName && res.success && Array.isArray(res.data)) {
      const needle = String(patientName).toLowerCase();
      res.data = res.data.filter((i: any) => String(i.patientName).toLowerCase().includes(needle));
    }
    return res;
  }

  // ==================== Inventory ====================
  async createInventoryItem(itemData: any, createdBy: string) {
    return mapData(await this.invoke('inventory:createItem', inventoryToBackend(itemData), createdBy), inventoryToUi);
  }

  async getInventoryItem(itemId: string) {
    return mapData(await this.invoke('inventory:getItem', itemId), inventoryToUi);
  }

  async updateInventoryItem(itemId: string, itemData: any) {
    return mapData(await this.invoke('inventory:updateItem', itemId, inventoryToBackend(itemData)), inventoryToUi);
  }

  async adjustInventoryQuantity(itemId: string, quantity: number, reason: string, userId: string) {
    return this.invoke('inventory:adjustQuantity', itemId, quantity, reason, userId);
  }

  async getLowStockItems(threshold?: number) {
    return mapData(await this.invoke('inventory:getLowStock', threshold), inventoryToUi);
  }

  async getInventoryTransactionHistory(itemId: string) {
    return mapData(await this.invoke('inventory:getTransactionHistory', itemId), transactionToUi);
  }

  async duplicateTreatmentLinks() {
    return this.invoke('billing:duplicateTreatmentLinks');
  }

  async listTreatmentMaterials() {
    return this.invoke('inventory:listTreatmentDefaults');
  }

  async setTreatmentMaterial(input: { code: string; itemId: string; quantity: number }) {
    return this.invoke('inventory:setTreatmentDefault', input);
  }

  async deleteTreatmentMaterial(code: string, itemId: string) {
    return this.invoke('inventory:deleteTreatmentDefault', code, itemId);
  }

  async searchInventory(searchQuery: any) {
    const q: any = { ...searchQuery };
    if ('itemName' in q) {
      q.name = q.itemName;
      delete q.itemName;
    }
    return mapData(await this.invoke('inventory:search', q), inventoryToUi);
  }

  // ==================== Reports ====================
  async getDailyAppointmentReport(date: string) {
    return this.invoke('reports:dailyAppointments', date);
  }

  // The report screens use { startDate, endDate } (yyyy-mm-dd); the backend wants { start, end } as
  // dates, and the end date should cover the whole day.
  private toBackendRange(range: any) {
    if (range && range.start && range.end) return range;
    return {
      start: new Date(`${range.startDate}T00:00:00`),
      end: new Date(`${range.endDate}T23:59:59.999`),
    };
  }

  // The screens use kebab-case report types; the report service uses display names.
  static REPORT_TYPES: Record<string, string> = {
    'daily-appointments': 'Daily Appointment',
    revenue: 'Revenue',
    'visit-history': 'Visit History',
    inventory: 'Inventory',
  };

  async getRevenueReport(dateRange: any, groupBy: string) {
    // The "Date" option has no backend grouping: it means one overall total
    const backendGroup = groupBy === 'dentist' || groupBy === 'treatment' ? groupBy : 'none';
    return this.invoke('reports:revenue', this.toBackendRange(dateRange), backendGroup);
  }

  async getVisitHistoryReport(patientId: string) {
    return this.invoke('reports:visitHistory', patientId);
  }

  async getInventoryReport() {
    return this.invoke('reports:inventory');
  }

  async exportReportToPDF(report: any, reportType: string) {
    return this.invoke('reports:exportPDF', report, IpcClient.REPORT_TYPES[reportType] ?? reportType);
  }

  async exportReportToCSV(report: any, reportType: string) {
    return this.invoke('reports:exportCSV', report, IpcClient.REPORT_TYPES[reportType] ?? reportType);
  }

  async getDashboardAnalytics(date?: string) {
    return this.invoke('reports:dashboard', date);
  }

  async getKPIs(dateRange: any) {
    return this.invoke('reports:kpis', this.toBackendRange(dateRange));
  }

  // ==================== Dental Chart ====================
  async getDentalChart(patientId: string) {
    return this.invoke('dentalChart:get', patientId);
  }

  async saveDentalChart(patientId: string, chart: any, expectedRevision: number, userId: string) {
    return this.invoke('dentalChart:save', patientId, chart, expectedRevision, userId);
  }

  // ==================== Clinical Notes ====================
  async createClinicalNote(noteData: any, createdBy: string) {
    return this.invoke('clinicalNotes:create', noteData, createdBy);
  }

  async getClinicalNote(noteId: string) {
    return this.invoke('clinicalNotes:get', noteId);
  }

  async updateClinicalNote(noteId: string, noteText: string, userId: string) {
    return this.invoke('clinicalNotes:update', noteId, noteText, userId);
  }

  async getClinicalNotesByPatient(patientId: string) {
    return this.invoke('clinicalNotes:getByPatient', patientId);
  }

  async deleteClinicalNote(noteId: string) {
    return this.invoke('clinicalNotes:delete', noteId);
  }

  // ==================== Attachments ====================
  async uploadAttachment(attachmentData: any, uploadedBy: string) {
    return this.invoke('attachments:upload', attachmentData, uploadedBy);
  }

  async getAttachment(attachmentId: string) {
    return this.invoke('attachments:get', attachmentId);
  }

  async getAttachmentsByPatient(patientId: string) {
    return this.invoke('attachments:getByPatient', patientId);
  }

  async getAttachmentMetadata(patientId: string) {
    return this.invoke('attachments:getMetadata', patientId);
  }

  async deleteAttachment(attachmentId: string) {
    return this.invoke('attachments:delete', attachmentId);
  }

  // ==================== The second computer ====================
  // The main computer serves; the second one talks to it through the gateway. No generic request
  // from here: each method is one of the gateway's own routes.
  async gatewayStatus() {
    return this.invoke('gateway:status');
  }

  async setGatewayEnabled(enabled: boolean) {
    return this.invoke('gateway:setEnabled', enabled);
  }

  async setGatewayAutoStart(enabled: boolean) {
    return this.invoke('gateway:setAutoStart', enabled);
  }

  async openGatewayPairing() {
    return this.invoke('gateway:openPairing');
  }

  async listGatewayDevices() {
    return this.invoke('gateway:listDevices');
  }

  async revokeGatewayDevice(deviceId: string) {
    return this.invoke('gateway:revokeDevice', deviceId);
  }

  async gatewayClientStatus() {
    return this.invoke('gatewayClient:status');
  }

  async pairComputer(input: { host: string; port: number; code: string; deviceName?: string }) {
    return this.invoke('gatewayClient:pair', input);
  }

  async clientLogin(username: string, password: string) {
    return this.invoke('gatewayClient:login', username, password);
  }

  async clientLogout() {
    return this.invoke('gatewayClient:logout');
  }

  async unpairComputer() {
    return this.invoke('gatewayClient:unpair');
  }

  async clientAppointments(from: string, to: string) {
    return this.invoke('gatewayClient:appointments', from, to);
  }

  async clientAppointment(id: string) {
    return this.invoke('gatewayClient:appointment', id);
  }

  async clientClinic() {
    return this.invoke('gatewayClient:clinic');
  }

  async clientChart(patientId: string) {
    return this.invoke('gatewayClient:chart', patientId);
  }

  async clientSaveChart(patientId: string, chart: any, expectedRevision: number) {
    return this.invoke('gatewayClient:chartSave', patientId, chart, expectedRevision);
  }

  async clientVisitForAppointment(appointmentId: string) {
    return this.invoke('gatewayClient:appointmentVisit', appointmentId);
  }

  async clientOpenVisit(body: any) {
    return this.invoke('gatewayClient:visitOpen', body);
  }

  async clientCloseVisit(visitId: string, notes?: string) {
    return this.invoke('gatewayClient:visitClose', visitId, notes);
  }

  async clientVisitTreatments(visitId: string) {
    return this.invoke('gatewayClient:visitTreatments', visitId);
  }

  async clientRecordTreatments(visitId: string, treatments: any[], requestId?: string) {
    return this.invoke('gatewayClient:treatmentRecord', visitId, treatments, requestId);
  }

  async clientNotes(patientId: string) {
    return this.invoke('gatewayClient:notes', patientId);
  }

  async clientCreateNote(patientId: string, noteText: string, noteType: string) {
    return this.invoke('gatewayClient:noteCreate', patientId, noteText, noteType);
  }

  async clientBilling(patientId: string) {
    return this.invoke('gatewayClient:billing', patientId);
  }

  // ==================== Health Check ====================
  async checkAppHealth() {
    return this.invoke('app:health');
  }

  async checkDatabaseHealth() {
    return this.invoke('db:health');
  }
}

// Export singleton instance
export const ipcClient = new IpcClient();
