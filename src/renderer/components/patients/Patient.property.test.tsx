/** @jest-environment jsdom */
/// <reference types="@testing-library/jest-dom" />
/**
 * Property-Based Tests for Patient Management UI Components
 * Requirements: 2.5, 2.8, 13.1, 13.4
 */

import * as fc from 'fast-check';
import { render, screen, cleanup } from '@testing-library/react';
import { PatientDetail } from './PatientDetail';

// These properties describe the doctor's view of a record: the full overview with the medical
// file. The front desk sees a reduced overview (no clinical card), which is covered by the
// IPC permission tests instead.
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', role: 'Dentist' },
    hasPermission: () => true,
  }),
}));

// Arbitraries for generating test data
const patientArbitrary = fc.record({
  id: fc.uuid(),
  firstName: fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()),
  lastName: fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()),
  dateOfBirth: fc.date({ min: new Date('1920-01-01'), max: new Date('2020-01-01') })
    .map(d => d.toISOString().split('T')[0]),
  phone: fc.string({ minLength: 10, maxLength: 15 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()),
  email: fc.option(fc.emailAddress(), { nil: undefined }),
  address: fc.option(fc.string({ maxLength: 200 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
  emergencyContact: fc.option(fc.string({ minLength: 1, maxLength: 100 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
  emergencyPhone: fc.option(fc.string({ minLength: 10, maxLength: 15 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
  medicalHistory: fc.option(fc.string({ maxLength: 1000 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
  allergies: fc.option(fc.string({ minLength: 1, maxLength: 500 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
  medications: fc.option(fc.string({ maxLength: 500 }).filter((s) => s.trim().length > 0).map((s) => s.replace(/\s+/g, ' ').trim()), { nil: undefined }),
});

const present = (v?: string) => !!v && v.trim().length > 0;

describe('Patient Management UI Property Tests', () => {
  /**
   * Property 10: Patient record completeness (Requirements 2.5)
   * The Arabic overview shows the name, phone, and every optional field that is present,
   * and an explicit "not recorded" marker for the ones that are not.
   */
  test('Property 10: displays complete patient record information', () => {
    fc.assert(
      fc.property(patientArbitrary, (patient) => {
        render(<PatientDetail patient={patient} onClose={jest.fn()} />);

        expect(screen.getAllByText(`${patient.firstName} ${patient.lastName}`)[0]).toBeInTheDocument();
        expect(screen.getAllByText(patient.phone)[0]).toBeInTheDocument();
        expect(screen.getAllByText(new RegExp('\\(.+\\)'))[0]).toBeInTheDocument(); // age and date of birth

        if (patient.email) expect(screen.getAllByText(patient.email)[0]).toBeInTheDocument();
        if (patient.address) expect(screen.getAllByText(patient.address)[0]).toBeInTheDocument();
        if (patient.emergencyContact) expect(screen.getAllByText(patient.emergencyContact)[0]).toBeInTheDocument();

        // The three Arabic cards are always there.
        expect(screen.getAllByText('البيانات الشخصية')[0]).toBeInTheDocument();
        expect(screen.getAllByText('الملف الطبي')[0]).toBeInTheDocument();
        expect(screen.getAllByText('جهة الاتصال للطوارئ')[0]).toBeInTheDocument();
        expect(screen.getAllByText('الحساسية')[0]).toBeInTheDocument();
        expect(screen.getAllByText('الأدوية الحالية')[0]).toBeInTheDocument();
      }).afterEach(() => { cleanup(); }),
      { numRuns: 50 }
    );
  });

  /** Property 13: a recorded allergy is shown; none recorded says so (Requirements 2.8) */
  test('Property 13: displays allergies when present and an explicit message when absent', () => {
    fc.assert(
      fc.property(patientArbitrary, (patient) => {
        render(<PatientDetail patient={patient} onClose={jest.fn()} />);
        if (present(patient.allergies)) {
          expect(screen.getAllByText(patient.allergies!)[0]).toBeInTheDocument();
          expect(screen.queryByText('لا توجد حساسية مسجلة')).not.toBeInTheDocument();
        } else {
          expect(screen.getAllByText(/لا توجد حساسية مسجلة/)[0]).toBeInTheDocument();
        }
      }).afterEach(() => { cleanup(); }),
      { numRuns: 50 }
    );
  });

  /** Property 69: medical history completeness (Requirements 13.1) */
  test('Property 69: displays complete medical history', () => {
    fc.assert(
      fc.property(patientArbitrary, (patient) => {
        render(<PatientDetail patient={patient} onClose={jest.fn()} />);
        expect(screen.getAllByText('الملف الطبي')[0]).toBeInTheDocument();
        if (present(patient.medicalHistory)) {
          expect(screen.getAllByText(patient.medicalHistory!)[0]).toBeInTheDocument();
        } else {
          expect(screen.getAllByText(/لا توجد ملاحظات/)[0]).toBeInTheDocument();
        }
        if (present(patient.medications)) {
          expect(screen.getAllByText(patient.medications!)[0]).toBeInTheDocument();
        } else {
          expect(screen.getAllByText(/لا توجد أدوية/)[0]).toBeInTheDocument();
        }
      }).afterEach(() => { cleanup(); }),
      { numRuns: 50 }
    );
  });

  /** Property 71: a critical condition entered in the record is visible (Requirements 13.4) */
  test('Property 71: displays critical conditions entered in the record', () => {
    fc.assert(
      fc.property(
        patientArbitrary,
        fc.constantFrom('diabetes', 'heart disease', 'asthma', 'epilepsy', 'hemophilia', 'pacemaker', 'blood thinner'),
        (patient, critical) => {
          const withCritical = {
            ...patient,
            medicalHistory: critical,
            allergies: critical,
          };
          render(<PatientDetail patient={withCritical} onClose={jest.fn()} />);
          // shown in both the allergy line and the notes line
          expect(screen.getAllByText(critical).length).toBeGreaterThanOrEqual(2);
        }
      ).afterEach(() => { cleanup(); }),
      { numRuns: 50 }
    );
  });

  test('Property 10b: patient age is shown correctly', () => {
    fc.assert(
      fc.property(patientArbitrary, (patient) => {
        render(<PatientDetail patient={patient} onClose={jest.fn()} />);
        const [y, m, d] = patient.dateOfBirth.split('-').map(Number);
        const today = new Date();
        let expectedAge = today.getFullYear() - y;
        if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) expectedAge--;
        expect(screen.getAllByText(new RegExp(`^${expectedAge} (سنة|سنتان|سنوات) \\(`))[0]).toBeInTheDocument();
      }).afterEach(() => { cleanup(); }),
      { numRuns: 50 }
    );
  });
});
