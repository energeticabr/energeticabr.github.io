import { isValidRhidReportDate, rhidStandardWorkday, RHID_ATTENDANCE_TOLERANCE_MINUTES } from './rhid-attendance-table.js';
import { attendanceClockExempt } from './attendance-bulk-selection.js';
import { buildAttendanceRhidBadge } from './attendance-rhid-badges.js';

export const ATTENDANCE_NOTHING_TO_REPORT = 'NADA A APONTAR';

const PUNCH_SLOTS = [
  ['entry1', 'H1'], ['exit1', 'S1'], ['entry2', 'H2'], ['exit2', 'S2'],
];

export function isAttendanceHolidayReason(value) {
  return String(value ?? '').trim().toLocaleUpperCase('pt-BR') === 'FERIADO';
}

function formatWorkMinutes(minutes) {
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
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
  const workday = rhidStandardWorkday(date);
  if (!workday) return null;
  const minimum = workday.workedMinutes - RHID_ATTENDANCE_TOLERANCE_MINUTES;
  const maximum = workday.workedMinutes + RHID_ATTENDANCE_TOLERANCE_MINUTES;
  if (minutes >= minimum && minutes <= maximum) return null;
  return {
    date, minutes, limit: `${formatWorkMinutes(minimum)} a ${formatWorkMinutes(maximum)}`,
    duration: formatWorkMinutes(minutes),
    direction: minutes < minimum ? 'below' : 'above',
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
