import { isExcludedFromDailyRhidReport, isExcludedFromRegularRhidReports } from "./rhid-report-participants.js";

export const RHID_ATTENDANCE_TOLERANCE_MINUTES = 30;

function punchText(value) {
  if (Array.isArray(value)) return value.flatMap(punchText);
  if (value && typeof value === "object") {
    return punchText(value.dataHora ?? value.DataHora ?? value.timestamp ?? value.hora ?? value.value ?? "");
  }
  if (value == null) return [];
  const raw = String(value).trim();
  if (raw.startsWith("[")) {
    try { return punchText(JSON.parse(raw)); } catch { /* Read the string as ordinary text. */ }
  }
  return [raw];
}

export function isValidRhidReportDate(value) {
  const text = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

export function rhidStandardWorkday(date) {
  if (!isValidRhidReportDate(date)) return null;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return null;

  const shortDay = weekday >= 3;
  const endHour = shortDay ? 16 : 17;
  return {
    shortDay,
    entry1: "07:00",
    exit2: `${endHour}:00`,
    workedMinutes: (endHour - 7 - 1) * 60, // Exclude the one-hour lunch break.
  };
}

export function shiftRhidReportDate(value, days) {
  if (!isValidRhidReportDate(value) || !Number.isInteger(days) || Math.abs(days) !== 1) return "";
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function saoPauloClockParts(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const fields = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(fields.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
}

export function isRhidAttendanceDayFinalized(reportDate, now = new Date()) {
  if (!isValidRhidReportDate(reportDate)) return false;
  const local = saoPauloClockParts(now);
  if (!local) return false;
  const today = `${local.year}-${local.month}-${local.day}`;
  if (reportDate < today) return true;
  if (reportDate > today) return false;
  return Number(local.hour) * 60 + Number(local.minute) >= 17 * 60 + 15;
}

export function isRhidAttendanceRowDiscrepant(row, reportDate, now = new Date()) {
  if (!Array.isArray(row) || row.length < 6 || !isRhidAttendanceDayFinalized(reportDate, now)) return false;
  const workday = rhidStandardWorkday(reportDate);
  if (!workday) return false;
  const requiredMinutes = workday.workedMinutes - 15;
  const slots = row.slice(1, -1).map(value => String(value ?? "").trim());
  const isTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const isBlank = value => !value || value === "—" || value === "-";
  if (slots.length < 4 || slots.slice(0, 4).some(value => !isTime(value))) return true;

  const extraSlots = slots.slice(4);
  let foundGap = false;
  const extraPunches = [];
  for (const value of extraSlots) {
    if (isTime(value)) {
      if (foundGap) return true;
      extraPunches.push(value);
    } else if (isBlank(value)) {
      foundGap = true;
    } else {
      return true;
    }
  }
  if (extraPunches.length % 2) return true;

  const punches = [...slots.slice(0, 4), ...extraPunches];
  let workedMinutes = 0;
  for (let index = 0; index < punches.length; index += 2) {
    const [entryHour, entryMinute] = punches[index].split(":").map(Number);
    const [exitHour, exitMinute] = punches[index + 1].split(":").map(Number);
    const interval = (exitHour * 60 + exitMinute) - (entryHour * 60 + entryMinute);
    if (interval < 0) return true;
    workedMinutes += interval;
  }
  return workedMinutes < requiredMinutes;
}

export function isRhidAttendanceRowWithoutPunches(row) {
  return Array.isArray(row) && row.length >= 4 && row.slice(1, -1)
    .every(value => !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(value ?? "").trim()));
}

export function summarizeRhidAttendance(tableOrRows) {
  const rows = Array.isArray(tableOrRows) ? tableOrRows : tableOrRows?.rows;
  const validRows = Array.isArray(rows) ? rows.filter(Array.isArray) : [];
  const withPunches = validRows.filter(row => !isRhidAttendanceRowWithoutPunches(row)).length;
  return {
    collaborators: validRows.length,
    withPunches,
    withoutPunches: validRows.length - withPunches,
  };
}

function punchTimes(value) {
  return punchText(value).flatMap(text => [...text.replace(/[+-](?:[01]?\d|2[0-3]):[0-5]\d\b/g, "")
    .matchAll(/(?:^|[^\d])((?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(?!\d)/g)]
    .map(match => match[1].slice(0, 5).padStart(5, "0")));
}

const RHID_ENTRY2_END = 13 * 60 + 30;
const RHID_LUNCH_MAX_MINUTES = 90;
const RHID_SLOTS = [
  ["entry1", "Entrada 1", 5 * 60, 8 * 60], ["exit1", "Saída 1", 11 * 60, 12 * 60 + 29],
  ["entry2", "Entrada 2", 12 * 60 + 30, RHID_ENTRY2_END], ["exit2", "Saída 2", 15 * 60 + 30, 23 * 60 + 59],
];

function punchMinutes(time) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function classifyRhidPunch(value) {
  const text = String(value ?? "").trim();
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) return null;
  const minutes = punchMinutes(text);
  return RHID_SLOTS.find(([, , start, end]) => minutes >= start && minutes <= end)?.[0] || null;
}

// A unique midday pair can stand on its own for 30–90 minutes.
// A longer break needs a separate, unambiguous final departure.
function assignShiftedRhidLunch(candidates, outside, person) {
  const recognized = new Set();
  if (candidates.exit1.length && candidates.entry2.length) return recognized;
  const midday = [...candidates.exit1, ...candidates.entry2,
    ...outside.filter(time => time >= '11:00' && time <= '14:30')].sort();
  if (midday.length !== 2) return recognized;
  const [departure, arrival] = midday;
  const interval = punchMinutes(arrival) - punchMinutes(departure);
  if (departure > '13:30' || interval < 30) return recognized;
  if (interval > RHID_LUNCH_MAX_MINUTES) {
    // With a regular lunch departure, the outside-range fallback already
    // assigns the late return and retains its warning.
    if (candidates.exit1.length) return recognized;
    const hasFinalDeparture = candidates.exit2.length === 1 && person.punches.at(-2) === arrival
      && !person.duplicates.length && !person.malformed.length;
    if (!hasFinalDeparture) return recognized;

    const proposed = [candidates.entry1.at(-1) || "", departure, arrival, candidates.exit2[0]];
    const effective = RHID_SLOTS.map(([slot], index) => person.adjustments[slot]?.time || proposed[index]);
    if (effective.some((time, index) => index > 0 && time <= effective[index - 1])) return recognized;
  }
  candidates.exit1 = [departure];
  candidates.entry2 = [arrival];
  recognized.add(departure); recognized.add(arrival);
  return recognized;
}

function assignEarlyRhidReturn(candidates, person) {
  const { punches, duplicates, malformed, adjustments } = person;
  if (punches.length !== 4 || duplicates.length || malformed.length
    || candidates.entry1.length !== 1 || candidates.exit1.length !== 2 || candidates.entry2.length) return null;
  const [, departure, arrival, finalExit] = punches;
  if (punchMinutes(finalExit) <= RHID_ENTRY2_END) return null;

  // A complete day can corroborate a 25-minute break. Keep closer pairs
  // under the same-period rule and retain the warning on an early return.
  const interval = punchMinutes(arrival) - punchMinutes(departure);
  if (interval < 25 || interval > RHID_LUNCH_MAX_MINUTES) return null;
  const effective = RHID_SLOTS.map(([slot], index) => adjustments[slot]?.time || punches[index]);
  if (effective[1] >= arrival || effective[2] >= finalExit
    || effective.some((time, index) => index > 0 && time <= effective[index - 1])) return null;

  candidates.entry2.push(candidates.exit1.pop());
  return arrival;
}

// Only fill genuinely empty raw slots. Keep in-range punches/duplicates in place,
// respect chronological neighbours and retain the outside-range warning for audit.
function assignOutsideRhidPunches(candidates, outside, adjustments) {
  const assigned = new Set();
  const anchors = ([slot]) => adjustments[slot]?.time ? [adjustments[slot].time] : candidates[slot];
  const compatibleSlots = time => RHID_SLOTS.filter(([slot], index) => !candidates[slot].length
    && RHID_SLOTS.slice(0, index).flatMap(anchors).every(anchor => anchor < time)
    && RHID_SLOTS.slice(index + 1).flatMap(anchors).every(anchor => anchor > time));
  const forced = outside.map(time => ({ time, slots: compatibleSlots(time) })).filter(item => item.slots.length === 1);
  // Retain competing outside-range punches for review; a chronological gap
  // alone cannot prove that both belong to the same regular period.
  for (const { time, slots } of forced) {
    const slot = slots[0][0];
    candidates[slot].push(time);
    assigned.add(slot);
  }
  const forcedTimes = new Set(forced.map(item => item.time));
  for (const time of outside.filter(time => !forcedTimes.has(time))) {
    const minutes = punchMinutes(time);
    const distance = ([, , start, end]) => Math.max(start - minutes, minutes - end, 0);
    const compatible = compatibleSlots(time).sort((left, right) => distance(left) - distance(right));
    const slot = compatible[0]?.[0];
    if (slot) { candidates[slot].push(time); assigned.add(slot); }
  }
  return assigned;
}

function malformedPunchTimes(value) {
  return punchText(value).flatMap(text => [...text.replace(/[+-](?:[01]?\d|2[0-3]):[0-5]\d\b/g, "")
    .matchAll(/(?:^|[^\d])(\d{1,2}:\d{2})(?!\d)/g)]
    .map(match => match[1])
    .filter(time => !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(time)));
}

function isEmptyRhidPunchSource(value) {
  return value === null || Array.isArray(value) && value.length === 0
    || typeof value === "string" && /^(?:\[\s*\])?$/.test(value.trim());
}

function totalFromSlots(times) {
  let minutes = 0;
  let completed = 0;
  for (let index = 0; index < 4; index += 2) {
    if (!times[index] || !times[index + 1]) continue;
    const [entryHours, entryMinutes] = times[index].split(":").map(Number);
    const [exitHours, exitMinutes] = times[index + 1].split(":").map(Number);
    const interval = (exitHours * 60 + exitMinutes) - (entryHours * 60 + entryMinutes);
    if (interval < 0) return "— (parcial)";
    minutes += interval;
    completed += 1;
  }
  if (!completed) return "— (parcial)";
  const total = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  return times.every(Boolean) ? total : `${total} (parcial)`;
}

function timestampInSaoPaulo(value) {
  const text = String(value || "").trim();
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) return null;
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function rhidUpdateLabel(report = {}) {
  const deviceTime = timestampInSaoPaulo(report.clockUpdatedAt);
  const collectionTimes = (Array.isArray(report.rows) ? report.rows : [])
    .map(row => timestampInSaoPaulo(row?.COLETADO_EM)).filter(Boolean);
  const stamp = deviceTime || (collectionTimes.length
    ? new Date(Math.max(...collectionTimes.map(value => value.getTime()))) : null);
  if (!stamp) return "HORÁRIO DA COLETA DO RHID INDISPONÍVEL";
  const time = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(stamp);
  return deviceTime
    ? `DADOS ATUALIZADOS NO RELÓGIO DE PONTO ÀS ${time}`
    : `ÚLTIMA COLETA DO RHID ÀS ${time}`;
}

export function suggestedRhidAdjustmentTime(slot, reportDate, slots) {
  if (!isValidRhidReportDate(reportDate)) return "";
  const lunchExit = slot === "exit1";
  if (lunchExit || slot === "entry2") {
    const opposite = slots?.[lunchExit ? "entry2" : "exit1"];
    if (slots?.[slot]?.rhidCandidates?.length || (opposite?.rhidCandidates?.length && !opposite.effective)) return "";

    let suggestion = lunchExit ? "11:00" : "12:00";
    if (opposite?.effective) {
      const [hour, minute] = opposite.effective.split(":");
      const suggestedHour = Number(hour) + (lunchExit ? -1 : 1);
      if (suggestedHour < 0 || suggestedHour > 23) return "";
      suggestion = `${String(suggestedHour).padStart(2, "0")}:${minute}`;
    }

    const dayStart = slots?.entry1?.effective;
    const dayEnd = slots?.exit2?.effective;
    if ((dayStart && suggestion <= dayStart) || (dayEnd && suggestion >= dayEnd)) return "";
    return suggestion;
  }
  const workday = rhidStandardWorkday(reportDate);
  if (slot === "entry1") return workday?.entry1 ?? "";
  if (slot === "exit2") return workday?.exit2 ?? "";
  return "";
}

export function rhidIrregularCountsByDate(rows = [], month = "") {
  return rhidCountsByDate(rows, month, person => {
    const times = RHID_SLOTS.map(([slot]) => person.slots[slot].effective);
    // Absence is not an incomplete recorded presence.
    return (person.rawPunches.length || times.some(Boolean)) && times.some(time => !time);
  });
}

export function rhidOutOfRangeCountsByDate(rows = [], month = "") {
  return rhidCountsByDate(rows, month, person => {
    const fields = Object.values(person.slots);
    return fields.some(field => field.outOfRange && !field.adjustment)
      || person.rawPunches.some(time => !classifyRhidPunch(time)
        && !fields.some(field => field.rhidCandidates.includes(time)));
  });
}

function rhidCountsByDate(rows, month, predicate) {
  const days = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const day = String(row?.DATA_REFERENCIA ?? "").slice(0, 10);
    if (!isValidRhidReportDate(day) || day.slice(0, 7) !== month) continue;
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(row);
  }
  const counts = {};
  for (const [day, dailyRows] of days) {
    const count = buildDailyRhidAttendanceTable(dailyRows).people.filter(predicate).length;
    if (count) counts[day] = count;
  }
  return counts;
}

export function buildDailyRhidAttendanceTable(rows) {
  return buildRhidAttendanceTable(rows.filter(row => !isExcludedFromDailyRhidReport(row)));
}

export function buildRhidAttendanceTable(rows = [], { includeNonRegular = false } = {}) {
  const people = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const name = String(row.NOME_COLABORADOR ?? "").trim();
    const rhidId = String(row.ID_PESSOA_RHID ?? "").trim();
    const id = rhidId || String(row.Id ?? "").trim();
    const normalizedName = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR").replace(/\s+/g, " ").trim();
    if (/^PIS NAO LOCALIZADO\b/.test(normalizedName) || /\bNAO APAGAR\b/.test(normalizedName)
      || (!includeNonRegular && isExcludedFromRegularRhidReports(name))) continue;
    const key = rhidId ? `rhid:${rhidId}` : id ? `id:${id}` : `name:${normalizedName}`;
    if (!name && !id) continue;
    const times = punchTimes(row.BATIDAS_RHID);
    if (!people.has(key)) people.set(key, {
      personKey: rhidId ? `rhid:${rhidId}` : id ? `id:${id}` : "",
      name: name || `ID ${id}`, times: new Set(), duplicates: [], malformed: [], inactive: false, adjustments: {}, pendingPresenceIds: new Set(),
      emptyPunchSource: true,
    });
    const person = people.get(key);
    person.emptyPunchSource &&= isEmptyRhidPunchSource(row.BATIDAS_RHID);
    for (const pendingId of Array.isArray(row.pendingPresenceIds) ? row.pendingPresenceIds : []) {
      if (/^[1-9]\d*$/.test(String(pendingId))) person.pendingPresenceIds.add(String(pendingId));
    }
    if (String(row.STATUS_RHID ?? "").trim().toUpperCase() === "INATIVO") person.inactive = true;
    const rowTimes = new Set();
    for (const time of times) {
      if (rowTimes.has(time)) person.duplicates.push(time);
      rowTimes.add(time);
      person.times.add(time);
    }
    person.malformed.push(...malformedPunchTimes(row.BATIDAS_RHID));
    const adjustments = row.ADMIN_AJUSTES;
    if (adjustments && typeof adjustments === "object") {
      for (const [slot] of RHID_SLOTS) {
        const adjustment = adjustments[slot];
        if (adjustment && typeof adjustment === "object" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(adjustment.time || ""))) {
          const previous = person.adjustments[slot];
          if (!previous || String(previous.adjustedAt || "") <= String(adjustment.adjustedAt || "")) {
            person.adjustments[slot] = adjustment;
          }
        }
      }
    }
  }

  const persons = [...people.values()]
    .map(person => ({ ...person, punches: [...person.times].sort() }))
    .filter(person => person.punches.length || Object.keys(person.adjustments).length || !person.inactive)
    .sort((left, right) => Number(Boolean(right.punches.length || Object.keys(right.adjustments).length)) - Number(Boolean(left.punches.length || Object.keys(left.adjustments).length))
      || left.name.localeCompare(right.name, "pt-BR", { sensitivity: "base" }));
  const headers = ["Nome", ...RHID_SLOTS.map(([, label]) => label), "Total de horas/dia"];
  const details = persons.map(person => {
    const candidates = Object.fromEntries(RHID_SLOTS.map(([slot]) => [slot, []]));
    const outside = [];
    for (const time of person.punches) {
      const slot = classifyRhidPunch(time);
      if (slot) candidates[slot].push(time);
      else outside.push(time);
    }
    const shiftedLunch = assignShiftedRhidLunch(candidates, outside, person);
    const unclassifiedOutside = outside.filter(time => !shiftedLunch.has(time));
    const earlyReturn = assignEarlyRhidReturn(candidates, person);
    const outsideSlots = assignOutsideRhidPunches(candidates, unclassifiedOutside, person.adjustments);
    if (earlyReturn) {
      outsideSlots.add("entry2");
      unclassifiedOutside.unshift(earlyReturn);
    }
    const issues = [];
    const slots = {};
    for (const [slot, label] of RHID_SLOTS) {
      const rhidCandidates = candidates[slot];
      const samePeriodPair = rhidCandidates.length === 2
        && rhidCandidates.every(time => classifyRhidPunch(time) === slot);
      // Candidates are chronological: start work later and leave work earlier.
      // Keep every original punch for audit; manual adjustments still win below.
      const rhid = rhidCandidates.length === 1 ? rhidCandidates[0]
        : samePeriodPair ? rhidCandidates[slot.startsWith('entry') ? 1 : 0] : null;
      if (rhidCandidates.length > 1 && !samePeriodPair) issues.push(`Batidas duplicadas em ${label}: ${rhidCandidates.join(", ")}`);
      const adjustment = person.adjustments[slot] || null;
      slots[slot] = {
        rhid, rhidCandidates, effective: adjustment?.time || rhid || null,
        source: adjustment ? rhidCandidates.length ? "corrected" : "added" : rhid ? "rhid" : "empty",
        adjustment, outOfRange: outsideSlots.has(slot),
      };
    }
    for (const time of unclassifiedOutside) issues.push(`Batida fora das faixas: ${time}`);
    for (const time of person.duplicates) issues.push(`Batidas duplicadas no RHID: ${time}`);
    for (const time of person.malformed) issues.push(`Batida inválida do RHID: ${time}`);
    const ordered = RHID_SLOTS.map(([slot]) => slots[slot].effective).filter(Boolean);
    if (ordered.some((time, index) => index > 0 && time <= ordered[index - 1])) issues.push("Horários fora de ordem cronológica");
    return { personKey: person.personKey, name: person.name, rawPunches: person.punches, emptyPunchSource: person.emptyPunchSource,
      pendingPresenceIds: [...person.pendingPresenceIds], slots, issues };
  });

  return {
    kind: "rhid_attendance",
    headers,
    people: details,
    rows: details.map(person => {
      const times = RHID_SLOTS.map(([slot]) => person.slots[slot].effective);
      return [person.name, ...times.map(time => time || "—"), person.issues.some(issue => issue.includes("ordem cronológica")) ? "— (parcial)" : totalFromSlots(times)];
    }),
  };
}
