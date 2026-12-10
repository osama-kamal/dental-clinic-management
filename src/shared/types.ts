/**
 * Shared type definitions used across main and renderer processes
 */

// User types
export type UserRole = 'Administrator' | 'Dentist' | 'Receptionist';

export interface User {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  email?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// Patient types
export interface EmergencyContact {
  name: string;
  phone: string;
}

export interface Patient {
  id: string;
  /** Clinic file number shown to staff (the UUID stays internal). */
  fileNumber?: number;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  phone: string;
  email?: string;
  address?: string;
  emergencyContact?: EmergencyContact;
  allergies: string[];
  medicalConditions: string[];
  currentMedications: string[];
  createdAt: Date;
  updatedAt: Date;
}

// Appointment types
//
// The status is the patient's journey through the chair: booked, confirmed by the
// patient, arrived at the desk, seated, done. No-Show is the one that saves the
// clinic money, so it is a status of its own rather than a kind of cancellation.
export type AppointmentStatus =
  | 'Scheduled'
  | 'Confirmed'
  | 'Arrived'
  | 'In Chair'
  | 'Completed'
  | 'Cancelled'
  | 'No-Show';

export interface Appointment {
  id: string;
  patientId: string;
  dentistId: string;
  /** Joined from the users table, for display. */
  dentistName?: string;
  startTime: Date;
  duration: number; // minutes
  appointmentType: string;
  status: AppointmentStatus;
  /** Why the patient is coming, as the desk wrote it. Not a clinical diagnosis. */
  reason?: string;
  notes?: string;
  cancellationReason?: string;
  /** When the patient checked in at the desk. */
  checkedInAt?: Date;
  /** When the patient was seated and the visit opened. */
  inChairAt?: Date;
  /** When the visit was closed. */
  completedAt?: Date;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

// Visit types
//
// A visit is one clinical session: the thing that joins an appointment to the chart,
// the treatments done in it and the invoice that follows. It is opened when the patient
// is seated and closed when the dentist finishes.
export type VisitStatus = 'Open' | 'Closed';

export type DiagnosisSeverity = 'Mild' | 'Moderate' | 'Severe';

/** What the dentist found: on a tooth, during a visit, or both. */
export interface Diagnosis {
  id: string;
  patientId: string;
  visitId?: string;
  /** FDI tooth number, when the finding is on a tooth. */
  toothNumber?: number;
  title: string;
  details?: string;
  severity?: DiagnosisSeverity;
  diagnosedBy: string;
  /** Joined from the users table, for display. */
  dentistName?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Visit {
  id: string;
  /** The appointment this visit came from, when the patient was booked. */
  appointmentId?: string;
  patientId: string;
  dentistId: string;
  /** Joined from the users table, for display. */
  dentistName?: string;
  status: VisitStatus;
  startedAt: Date;
  closedAt?: Date;
  chiefComplaint?: string;
  notes?: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

// Treatment types
export type TreatmentStatus = 'Planned' | 'In Progress' | 'Completed' | 'Cancelled';

export interface Treatment {
  id: string;
  treatmentPlanId: string;
  code: string;
  description: string;
  estimatedCost: number;
  /** The visit the work was done in, when it was recorded during a session. */
  visitId?: string;
  /** FDI tooth number (11-48), stored as a number rather than read out of the description. */
  toothNumber?: number;
  status: TreatmentStatus;
  completedDate?: Date;
  completedBy?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TreatmentPlan {
  id: string;
  patientId: string;
  treatments: Treatment[];
  totalEstimatedCost: number;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

// Invoice types
export type InvoiceStatus = 'Unpaid' | 'Partial' | 'Paid' | 'Cancelled';
export type PaymentMethod = 'Cash' | 'Credit Card' | 'Debit Card' | 'Check' | 'Insurance';

export interface InvoiceItem {
  id: string;
  invoiceId: string;
  treatmentId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  patientId: string;
  items: InvoiceItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  amountPaid: number;
  balance: number;
  status: InvoiceStatus;
  dueDate?: Date;
  /** The payments recorded against this invoice, including any that were reversed. */
  payments?: Payment[];
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  /** Why the invoice was cancelled, who did it and when. */
  cancelReason?: string;
  cancelledAt?: Date;
  cancelledBy?: string;
}

export interface Payment {
  id: string;
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  reference?: string;
  paymentDate: Date;
  recordedBy: string;
  createdAt: Date;
  /** Set when the payment was taken back. A reversed payment no longer counts towards the paid amount. */
  reversedAt?: Date;
  reversedBy?: string;
  reverseReason?: string;
}

// Inventory types
export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  unitOfMeasure: string;
  currentQuantity: number;
  minimumThreshold: number;
  unitCost: number;
  createdAt: Date;
  updatedAt: Date;
}

export type InventoryTransactionType = 'Addition' | 'Usage' | 'Adjustment';

export interface InventoryTransaction {
  id: string;
  itemId: string;
  transactionType: InventoryTransactionType;
  quantityChange: number;
  quantityAfter: number;
  reason?: string;
  referenceId?: string;
  performedBy: string;
  createdAt: Date;
}

// Clinical notes types
export type ClinicalNoteType = 'General' | 'Treatment' | 'Consultation';

export interface ClinicalNote {
  id: string;
  patientId: string;
  noteText: string;
  noteType: ClinicalNoteType;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

// Attachment types
export interface Attachment {
  id: string;
  patientId: string;
  fileName: string;
  fileType: string;
  fileData: Buffer;
  fileSize: number;
  uploadedBy: string;
  createdAt: Date;
}

// Treatment template types
export interface TreatmentTemplate {
  id: string;
  code: string;
  description: string;
  category: string;
  defaultCost: number;
  defaultDuration?: number; // minutes
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// Session types
export interface Session {
  id: string;
  userId: string;
  createdAt: Date;
  lastActivity: Date;
}

// API Response types
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  details?: any;
}

// Search and filter types
export interface SearchQuery {
  query?: string;
  filters?: Record<string, any>;
  page?: number;
  pageSize?: number;
}

export interface SearchResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// Date range type
export interface DateRange {
  start: Date;
  end: Date;
}
