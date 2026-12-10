import { DatabaseManager } from '../../database/DatabaseManager';
import { AppointmentService } from './AppointmentService';
import { VisitService } from './VisitService';
import { PatientService } from './PatientService';
import { AuthService } from './AuthService';
import path from 'path';
import fs from 'fs';

describe('VisitService and appointment status', () => {
  let db: DatabaseManager;
  let appointments: AppointmentService;
  let visits: VisitService;
  let patients: PatientService;
  let auth: AuthService;
  let testDbPath: string;
  let adminId: string;
  let dentistId: string;
  let patientId: string;

  beforeEach(async () => {
    testDbPath = path.join(__dirname, `../../test-visits-${Date.now()}-${Math.random()}.db`);
    db = new DatabaseManager(testDbPath);
    await db.initialize();

    appointments = new AppointmentService(db);
    visits = new VisitService(db, appointments);
    patients = new PatientService(db);
    auth = new AuthService(db);

    adminId = (
      await auth.createUser({
        username: 'admin',
        password: 'password123',
        firstName: 'Admin',
        lastName: 'User',
        role: 'Administrator',
      })
    ).data!.id;

    dentistId = (
      await auth.createUser({
        username: 'dentist',
        password: 'password123',
        firstName: 'Test',
        lastName: 'Dentist',
        role: 'Dentist',
      })
    ).data!.id;

    patientId = patients.createPatient({
      firstName: 'Test',
      lastName: 'Patient',
      dateOfBirth: new Date('1990-01-01'),
      phone: '555-0100',
    }).id;
  });

  afterEach(() => {
    db.close();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  });

  const book = () =>
    appointments.createAppointment(
      {
        patientId,
        dentistId,
        startTime: new Date('2026-12-10T09:00:00'),
        duration: 30,
        appointmentType: 'Checkup',
      },
      adminId
    );

  it('saves a status change and stamps the check-in time', () => {
    const appointment = book();

    const arrived = appointments.setStatus(appointment.id, 'Arrived');

    expect(arrived.status).toBe('Arrived');
    expect(arrived.checkedInAt).toBeInstanceOf(Date);
    // and it is on the row, not only in the returned object
    expect(appointments.getAppointment(appointment.id)!.status).toBe('Arrived');
  });

  it('accepts No-Show, which the old constraint rejected', () => {
    const appointment = book();

    const noShow = appointments.setStatus(appointment.id, 'No-Show');

    expect(noShow.status).toBe('No-Show');
    expect(appointments.getAppointment(appointment.id)!.status).toBe('No-Show');
  });

  it('will not move a finished appointment back', () => {
    const appointment = book();
    appointments.setStatus(appointment.id, 'No-Show');

    expect(() => appointments.setStatus(appointment.id, 'Arrived')).toThrow(/already No-Show/);
  });

  it('keeps the check-in time when the status moves on', () => {
    const appointment = book();
    const arrived = appointments.setStatus(appointment.id, 'Arrived');

    const seated = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });

    const afterSeating = appointments.getAppointment(appointment.id)!;
    expect(afterSeating.status).toBe('In Chair');
    expect(afterSeating.checkedInAt?.toISOString()).toBe(arrived.checkedInAt!.toISOString());
    expect(seated.status).toBe('Open');
  });

  it('opens one visit per appointment, even when the button is pressed twice', () => {
    const appointment = book();

    const first = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });
    const second = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });

    expect(second.id).toBe(first.id);
    expect(visits.getVisitsByPatient(patientId)).toHaveLength(1);
  });

  it('closes the visit and completes the appointment', () => {
    const appointment = book();
    const visit = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });

    const closed = visits.closeVisit(visit.id, { notes: 'Filling done' });

    expect(closed.status).toBe('Closed');
    expect(closed.closedAt).toBeInstanceOf(Date);
    expect(closed.notes).toBe('Filling done');

    const saved = appointments.getAppointment(appointment.id)!;
    expect(saved.status).toBe('Completed');
    expect(saved.completedAt).toBeInstanceOf(Date);
  });

  it('refuses to start a cancelled appointment', () => {
    const appointment = book();
    appointments.cancelAppointment(appointment.id, 'Patient called');

    expect(() => visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId })).toThrow(
      /cancelled/
    );
  });

  it('refuses to start an appointment that is already completed', () => {
    const appointment = book();
    const visit = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });
    visits.closeVisit(visit.id, {});

    expect(() => visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId })).toThrow(
      /already completed/
    );
  });

  it('opens a walk-in visit without an appointment', () => {
    const visit = visits.openVisit({ patientId, dentistId, createdBy: dentistId });

    expect(visit.appointmentId).toBeUndefined();
    expect(visit.status).toBe('Open');
    expect(visits.getOpenVisits().map((v) => v.id)).toContain(visit.id);
  });

  it('lists a patient history newest first', () => {
    const appointment = book();
    const first = visits.openVisit({ appointmentId: appointment.id, createdBy: dentistId });
    visits.closeVisit(first.id, { notes: 'first' });
    const second = visits.openVisit({ patientId, dentistId, createdBy: dentistId });

    const history = visits.getVisitsByPatient(patientId);
    expect(history).toHaveLength(2);
    expect(history[0].id).toBe(second.id);
  });
});
