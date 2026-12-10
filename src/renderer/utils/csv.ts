// Reading the clinic's exported patient sheet. Excel, Google Sheets and Numbers all save CSV,
// but the separator differs by locale (Arabic Windows Excel writes semicolons), so the parser
// sniffs it instead of assuming commas.

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

const DELIMITERS = [',', ';', '\t'];

const detectDelimiter = (text: string): string => {
  const firstLine = text.split(/\r?\n/)[0] || '';
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const char of firstLine) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && char in counts) {
      counts[char] += 1;
    }
  }
  const best = DELIMITERS.map((d) => [d, counts[d]] as [string, number]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ',';
};

/** Split CSV text into a header line and data rows. Handles quoted cells and line breaks inside quotes. */
export function parseCsv(text: string): ParsedCsv {
  const source = String(text || '').replace(/^\uFEFF/, '');
  if (!source.trim()) return { headers: [], rows: [] };

  const delimiter = detectDelimiter(source);
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];

    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      record.push(cell);
      cell = '';
    } else if (char === '\n') {
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
    } else if (char === '\r') {
      // swallow; the \n that follows ends the record
    } else {
      cell += char;
    }
  }

  if (cell !== '' || record.length > 0) {
    record.push(cell);
    records.push(record);
  }

  const nonEmpty = records.filter((row) => row.some((value) => String(value).trim() !== ''));
  if (nonEmpty.length === 0) return { headers: [], rows: [] };

  const [headerRecord, ...dataRecords] = nonEmpty;
  return {
    headers: headerRecord.map((value) => String(value).trim()),
    rows: dataRecords.map((row) => headerRecord.map((_unused, index) => String(row[index] ?? '').trim())),
  };
}

/** A file the clinic can fill in, so the columns line up on the first try. */
export const PATIENT_IMPORT_TEMPLATE = [
  'الاسم الأول,اسم العائلة,الهاتف,تاريخ الميلاد',
  'أحمد,محمود,01012345678,1990-05-14',
  'سارة,عبد الله,01198765432,14/08/1985',
].join('\r\n');
