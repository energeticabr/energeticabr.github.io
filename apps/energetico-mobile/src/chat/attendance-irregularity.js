import { isValidRhidReportDate } from './rhid-attendance-table.js';
import { attendanceClockExempt } from './attendance-bulk-selection.js';
import { buildAttendanceRhidBadge } from './attendance-rhid-badges.js';

export const ATTENDANCE_NOTHING_TO_REPORT = 'NADA A APONTAR';

const PUNCH_SLOTS = [
  ['entry1', 'H1'], ['exit1', 'S1'], ['entry2', 'H2'], ['exit2', 'S2'],
];

export function isAttendanceHolidayReason(value) {
  return String(value ?? '').trim().toLocaleUpperCase('pt-BR') === 'FERIADO';
}

/** Allow up to 30 minutes either side of the workday; missing punches still require justification. */
export function attendanceIrregularity({ date, minutes, punches, status } = {}) {
  if (!isValidRhidReportDate(date)) return null;
  const hasPunches = Boolean(punches && typeof punches === 'object' && !Array.isArray(punches));
  const missingPunches = status === 'absent'
    ? PUNCH_SLOTS.map(([, label]) => label)
    : hasPunches
      ? PUNCH_SLOTS.filter(([slot]) => !String(punches[slot] ?? '').trim()).map(([, label]) => label)
      : [];
  if (missingPunches.length) return { date, missingPunches };
  if (!Number.isInteger(minutes) || minutes < 0) return null;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const range = day === 5 ? [450, 510, '7h30 a 8h30']
    : day >= 1 && day <= 4 ? [510, 570, '8h30 a 9h30'] : null;
  if (!range || (minutes >= range[0] && minutes <= range[1])) return null;
  return {
    date, minutes, limit: range[2],
    duration: `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`,
    direction: minutes < range[0] ? 'below' : 'above',
    completePunches: hasPunches,
  };
}

export function canCopyAttendanceIrregularity(record, report, explanation) {
  const option = { id: `pending_attendance_record:${record.id}`, name: record.name, date: record.date };
  if (attendanceClockExempt(option)) return false;
  const irregularity = attendanceIrregularity(buildAttendanceRhidBadge({
    presenceId: record.id, name: record.name, date: record.date,
  }, report));
  if (!irregularity) return false;
  return explanation.trim().toLocaleUpperCase('pt-BR') !== ATTENDANCE_NOTHING_TO_REPORT
    || irregularity.completePunches === true;
}
