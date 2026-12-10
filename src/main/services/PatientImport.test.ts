import { mapImportColumns, parseImportDate } from './PatientService';

describe('patient import column mapping', () => {
  it('finds Arabic headers in any order and ignores unknown columns', () => {
    const columns = mapImportColumns(['ملاحظات', 'الهاتف', 'الاسم الأول', 'اسم العائلة', 'تاريخ الميلاد']);
    expect(columns).toEqual({ phone: 1, firstName: 2, lastName: 3, dateOfBirth: 4 });
  });

  it('finds English headers with different casing and spacing', () => {
    const columns = mapImportColumns(['First Name', 'last_name', 'Mobile', 'DOB']);
    expect(columns).toEqual({ firstName: 0, lastName: 1, phone: 2, dateOfBirth: 3 });
  });

  it('reports missing fields instead of guessing', () => {
    expect(mapImportColumns(['الاسم الأول', 'الهاتف'])).toEqual({ firstName: 0, phone: 1 });
  });
});

describe('patient import dates', () => {
  it('reads ISO and day-first dates', () => {
    expect(parseImportDate('1990-05-14')?.getTime()).toBe(new Date(1990, 4, 14).getTime());
    expect(parseImportDate('14/05/1990')?.getTime()).toBe(new Date(1990, 4, 14).getTime());
    expect(parseImportDate('14-05-1990')?.getTime()).toBe(new Date(1990, 4, 14).getTime());
  });

  it('rejects impossible and out of range dates', () => {
    expect(parseImportDate('31/02/1990')).toBeNull();
    expect(parseImportDate('1990-02-31')).toBeNull();
    expect(parseImportDate('1899-12-31')).toBeNull();
    expect(parseImportDate('14 May 1990')).toBeNull();
    expect(parseImportDate('')).toBeNull();
  });

  it('rejects a birth date in the future', () => {
    const nextYear = new Date().getFullYear() + 1;
    expect(parseImportDate(`${nextYear}-01-01`)).toBeNull();
  });
});
