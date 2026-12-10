/**
 * Arabic labels for the appointment statuses.
 *
 * The status values themselves stay English: they are what the database stores and what the
 * services validate. Only what a person reads is translated.
 */
export const APPOINTMENT_STATUS_LABEL: Record<string, string> = {
  Scheduled: 'محجوز',
  Confirmed: 'مؤكد',
  Arrived: 'في الانتظار',
  'In Chair': 'على الكرسي',
  Completed: 'انتهى',
  Cancelled: 'ملغي',
  'No-Show': 'لم يحضر',
};

export const appointmentStatusLabel = (status: string): string =>
  APPOINTMENT_STATUS_LABEL[status] || status;
