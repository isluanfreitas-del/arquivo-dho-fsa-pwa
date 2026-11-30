import { normalizeRegistration } from './ranges.js';

export const PRESET_CLASSIFICATIONS = ['Encontrada', 'Concluída', 'Pendente', 'Sem pasta'];

export function applyQuickToggle(current, registration, checked, operator, now = Date.now()) {
  const currentClassification = current?.classification?.trim() || null;
  const currentObservation = current?.observation?.trim() || null;
  const cleanOperator = (operator || 'Operador local').trim() || 'Operador local';

  if (checked) {
    return {
      registration: String(registration),
      checked: true,
      classification: currentClassification || 'Encontrada',
      observation: currentObservation,
      updatedAt: now,
      updatedBy: cleanOperator
    };
  }

  const isDefault = currentClassification && (
    currentClassification.toLowerCase() === 'encontrada' ||
    currentClassification.toLowerCase() === 'achada'
  );
  const remainingClassification = isDefault ? null : currentClassification;
  if (!remainingClassification && !currentObservation) return null;
  return {
    registration: String(registration),
    checked: false,
    classification: remainingClassification,
    observation: currentObservation,
    updatedAt: now,
    updatedBy: cleanOperator
  };
}

export function normalizeEmployeeMark(registration, checked, classification, observation, operator, now = Date.now()) {
  const cleanClass = classification?.trim() || null;
  const cleanObs = observation?.trim() || null;
  if (!checked && !cleanClass && !cleanObs) return null;
  return {
    registration: String(registration),
    checked: Boolean(checked),
    classification: cleanClass,
    observation: cleanObs,
    updatedAt: now,
    updatedBy: (operator || 'Operador local').trim() || 'Operador local'
  };
}

export function formatMarkCompact(mark) {
  if (!mark) return null;
  const parts = [];
  if (mark.classification) {
    parts.push(mark.checked ? `✓ ${mark.classification}` : mark.classification);
  } else if (mark.checked) {
    parts.push('✓ Encontrada');
  }
  if (mark.observation) {
    parts.push(`Obs: ${mark.observation}`);
  }
  return parts.length ? parts.join(' • ') : null;
}

/* ---------- History Rules ---------- */
export const HISTORY_FILTERS = [
  { id: 'ALL', label: 'Todos' },
  { id: 'TODAY', label: 'Hoje' },
  { id: 'YESTERDAY', label: 'Ontem' },
  { id: 'LAST_7_DAYS', label: 'Últimos 7 dias' },
  { id: 'LAST_30_DAYS', label: 'Últimos 30 dias' }
];

function startOfDay(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function matchesHistoryFilter(timestamp, filterId, now = Date.now()) {
  const day = startOfDay(timestamp);
  const today = startOfDay(now);
  const diffDays = Math.round((today - day) / 86400000);
  switch (filterId) {
    case 'TODAY': return diffDays === 0;
    case 'YESTERDAY': return diffDays === 1;
    case 'LAST_7_DAYS': return diffDays >= 0 && diffDays <= 6;
    case 'LAST_30_DAYS': return diffDays >= 0 && diffDays <= 29;
    default: return true;
  }
}

export function historyPeriodLabel(timestamp, now = Date.now()) {
  const diffDays = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86400000);
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  if (diffDays >= 0 && diffDays <= 6) return 'Últimos 7 dias';
  return 'Mais antigos';
}

/* ---------- OCR List Extractor (Mixed Stacked Folders + Numbers + Names + Homonyms) ---------- */
const DATE_REGEX = /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/g;
const TIME_REGEX = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const CPF_REGEX = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const DIGIT_RUN_REGEX = /\d{4,12}/g;
const FOLDER_REG_REGEX = /(?<![0-9])[0-9OoIl|]{7,8}(?![0-9])/g;
const CONNECTORS = new Set(['DE', 'DA', 'DO', 'DOS', 'DAS', 'E']);
const IGNORED_NOISE = new Set([
  'NOME', 'COLABORADOR', 'COLABORADORES', 'FUNCIONARIO', 'FUNCIONARIOS',
  'MATRICULA', 'MATRICULAS', 'RE', 'CARGO', 'SETOR', 'DEPARTAMENTO',
  'ARMARIO', 'GAVETA', 'INTERVALO', 'DATA', 'ADMISSAO', 'RESCISAO',
  'STATUS', 'SITUACAO', 'ASSINATURA', 'OBSERVACAO', 'LISTA', 'DHO', 'FSA',
  'ATIVO', 'ATIVOS', 'DESLIGADO', 'DESLIGADOS', 'TOTAL', 'PAGINA',
  'UPPR', 'OK', 'PASTA', 'PASTAS', 'ARQUIVO', 'RH', 'DOC', 'DOCS'
]);

export function normalizeName(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(value) {
  return normalizeName(value)
    .split(' ')
    .filter((t) => t.length > 0 && !CONNECTORS.has(t) && !IGNORED_NOISE.has(t));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function extractFolderRegsFromLine(sanitized) {
  const out = [];
  const seen = new Set();
  const matches = sanitized.match(FOLDER_REG_REGEX) || [];
  matches.forEach((raw) => {
    const digitCount = (raw.match(/\d/g) || []).length;
    if (digitCount < 6) return;
    const repaired = raw
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1');
    if (/^\d{7,8}$/.test(repaired) && !seen.has(repaired)) {
      seen.add(repaired);
      out.push(repaired);
    }
  });
  return out;
}

function cleanNameSegment(rawLine, allowSingleWord = false) {
  const cleaned = String(rawLine || '')
    .replace(CPF_REGEX, ' ')
    .replace(DATE_REGEX, ' ')
    .replace(TIME_REGEX, ' ')
    .replace(FOLDER_REG_REGEX, ' ')
    .replace(/[0-9]+/g, ' ')
    .replace(/[|/_\-–—•]+/g, ' ')
    .replace(/[^\p{L}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 3) return null;
  const normTokens = normalizeName(cleaned).split(' ').filter(Boolean);
  const filtered = normTokens.filter((t) => !IGNORED_NOISE.has(t));
  if (!filtered.length) return null;
  if (!allowSingleWord && filtered.length < 2) return null;
  if (filtered.every((t) => t.length <= 2)) return null;
  return filtered.join(' ');
}

function isValidNameCandidate(candidate) {
  if (!candidate || candidate.length < 6) return false;
  const tokens = significantTokens(candidate);
  if (tokens.length < 2) return false;
  return tokens.some((t) => t.length >= 4);
}

function scoreNameMatch(rawCandidate, indexedEmp) {
  const qTokens = significantTokens(rawCandidate);
  if (qTokens.length < 2 || !indexedEmp.tokens.length) return 0;

  const remaining = [...indexedEmp.tokens];
  let matchedWeight = 0;
  let totalWeight = 0;
  let fullWordMatches = 0;

  for (const q of qTokens) {
    const weight = q.length === 1 ? 0.5 : 1.0;
    totalWeight += weight;
    let bestIdx = -1;
    let bestScore = 0;

    for (let j = 0; j < remaining.length; j++) {
      const e = remaining[j];
      let s = 0;
      if (e === q) s = 1.0;
      else if (q.length === 1 && e.startsWith(q)) s = 0.92;
      else if (q.length >= 4 && e.startsWith(q)) s = 0.90;
      else if (q.length >= 5 && e.length >= 5 && levenshtein(q, e) <= 1) s = 0.88;
      else if (q.length >= 7 && e.length >= 7 && levenshtein(q, e) <= 2) s = 0.80;
      if (s > bestScore) {
        bestScore = s;
        bestIdx = j;
      }
    }

    if (bestIdx >= 0) {
      matchedWeight += bestScore * weight;
      if (q.length >= 3) fullWordMatches++;
      remaining.splice(bestIdx, 1);
    }
  }

  if (fullWordMatches < 2) return 0;
  const q0 = qTokens[0];
  const firstOk = indexedEmp.tokens.some(
    (e) => e === q0 || (q0.length >= 4 && e.startsWith(q0)) || (q0.length >= 5 && levenshtein(q0, e) <= 1)
  );
  if (!firstOk) return 0;

  const coverage = matchedWeight / totalWeight;
  const bonus = (fullWordMatches / Math.max(1, indexedEmp.tokens.length)) * 0.08;
  return Math.min(0.99, coverage * 0.92 + bonus);
}

function matchSingleCandidate(rawCandidate, indexed) {
  const normCandidate = normalizeName(rawCandidate);
  if (!normCandidate) return { kind: 'none' };

  const exact = indexed.filter((x) => x.norm === normCandidate).map((x) => x.emp);
  if (exact.length === 1) return { kind: 'unique', employee: exact[0] };
  if (exact.length > 1) return { kind: 'ambiguous', candidates: [...exact].sort((a, b) => a.registration.localeCompare(b.registration)) };

  const scored = indexed
    .map((x) => ({ emp: x.emp, score: scoreNameMatch(rawCandidate, x) }))
    .filter((x) => x.score >= 0.72)
    .sort((a, b) => (b.score - a.score) || a.emp.registration.localeCompare(b.emp.registration));

  if (!scored.length) return { kind: 'none' };
  if (scored.length === 1) {
    return scored[0].score >= 0.78
      ? { kind: 'unique', employee: scored[0].emp }
      : { kind: 'ambiguous', candidates: [scored[0].emp] };
  }

  const best = scored[0];
  const second = scored[1];
  if (best.score >= 0.88 && (best.score - second.score) >= 0.12) {
    return { kind: 'unique', employee: best.emp };
  }
  const top = scored.filter((x) => best.score - x.score <= 0.14).slice(0, 6).map((x) => x.emp);
  return { kind: 'ambiguous', candidates: top.sort((a, b) => a.registration.localeCompare(b.registration)) };
}

export function extractRegistrationsFromOcr(rawText) {
  const seen = new Set();
  const list = [];
  String(rawText || '').split(/\r?\n/).forEach((line) => {
    const sanitized = line.replace(CPF_REGEX, ' ').replace(DATE_REGEX, ' ').replace(TIME_REGEX, ' ');
    const matches = sanitized.match(DIGIT_RUN_REGEX) || [];
    matches.forEach((token) => {
      const res = normalizeRegistration(token);
      if (res.kind === 'valid' && !seen.has(res.value)) {
        seen.add(res.value);
        list.push(res.value);
      }
    });
  });
  return list;
}

export function extractCandidateNamesFromOcr(rawText) {
  const seen = new Set();
  const list = [];
  String(rawText || '').split(/\r?\n/).forEach((rawLine) => {
    const cleaned = cleanNameSegment(rawLine);
    if (!cleaned) return;
    const key = normalizeName(cleaned);
    if (!seen.has(key)) {
      seen.add(key);
      list.push(cleaned);
    }
  });
  return list;
}

export function matchOcrNames(candidateNames, employees) {
  const indexed = employees.map((emp) => ({ emp, tokens: significantTokens(emp.name), norm: normalizeName(emp.name) }));
  const uniqueMap = new Map();
  const ambiguousMatches = [];
  const unmatchedNames = [];

  candidateNames.forEach((rawCandidate) => {
    const res = matchSingleCandidate(rawCandidate, indexed);
    if (res.kind === 'unique') uniqueMap.set(res.employee.registration, res.employee);
    else if (res.kind === 'ambiguous') ambiguousMatches.push({ extractedName: rawCandidate, candidates: res.candidates });
    else unmatchedNames.push(rawCandidate);
  });

  return {
    uniqueMatches: Array.from(uniqueMap.values()),
    ambiguousMatches,
    unmatchedNames
  };
}

/**
 * Modo misto automático para fotos de pastas suspensas enfileiradas:
 * Prioriza matrículas 7-8 dígitos na base local, junta nomes quebrados em até 3 linhas,
 * tolera abreviações/acentos/ruídos, ignora rabiscos de capa ("UPPR") e alerta homônimos.
 */
export function extractMixedFromOcr(rawText, employees) {
  const byReg = new Map(employees.map((e) => [e.registration, e]));
  const indexed = employees.map((emp) => ({ emp, tokens: significantTokens(emp.name), norm: normalizeName(emp.name) }));

  const directMatched = new Map();
  const unverifiedRegs = new Set();
  const nameMatched = new Map();
  const ambiguousMatches = [];
  let ignoredNoiseCount = 0;

  const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lineHasVerifiedReg = new Array(lines.length).fill(false);

  lines.forEach((line, idx) => {
    const sanitized = line.replace(CPF_REGEX, ' ').replace(DATE_REGEX, ' ').replace(TIME_REGEX, ' ');
    extractFolderRegsFromLine(sanitized).forEach((reg) => {
      const emp = byReg.get(reg);
      if (emp) {
        directMatched.set(emp.registration, emp);
        lineHasVerifiedReg[idx] = true;
      } else {
        unverifiedRegs.add(reg);
      }
    });
  });

  const consumed = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    if (!lineHasVerifiedReg[i]) continue;
    consumed[i] = true;
    const curName = cleanNameSegment(lines[i], true);
    if (i + 1 < lines.length && !lineHasVerifiedReg[i + 1] && curName) {
      const nextClean = cleanNameSegment(lines[i + 1], true);
      if (nextClean) {
        const combined = `${curName} ${nextClean}`;
        const matchesDirect = Array.from(directMatched.values()).some(
          (emp) => scoreNameMatch(combined, { emp, tokens: significantTokens(emp.name), norm: normalizeName(emp.name) }) >= 0.65
        );
        if (matchesDirect) {
          consumed[i + 1] = true;
          if (i + 2 < lines.length && !lineHasVerifiedReg[i + 2]) {
            const thirdClean = cleanNameSegment(lines[i + 2], true);
            if (thirdClean) {
              const combined3 = `${combined} ${thirdClean}`;
              const matches3 = Array.from(directMatched.values()).some(
                (emp) => scoreNameMatch(combined3, { emp, tokens: significantTokens(emp.name), norm: normalizeName(emp.name) }) >= 0.65
              );
              if (matches3) consumed[i + 2] = true;
            }
          }
        }
      }
    }
  }

  const seenAmbKeys = new Set();
  let i = 0;
  while (i < lines.length) {
    if (consumed[i]) { i++; continue; }
    let matchedWindow = false;
    for (let span = 3; span >= 1; span--) {
      if (i + span > lines.length) continue;
      let blocked = false;
      for (let k = i; k < i + span; k++) {
        if (consumed[k]) { blocked = true; break; }
        if (k > i && extractFolderRegsFromLine(lines[k]).length > 0) { blocked = true; break; }
      }
      if (blocked) continue;

      const joined = lines.slice(i, i + span)
        .map((l) => cleanNameSegment(l, span > 1))
        .filter(Boolean)
        .join(' ')
        .trim();
      if (!isValidNameCandidate(joined)) continue;

      const res = matchSingleCandidate(joined, indexed);
      if (res.kind === 'unique') {
        if (!directMatched.has(res.employee.registration)) {
          nameMatched.set(res.employee.registration, res.employee);
        }
        for (let k = i; k < i + span; k++) consumed[k] = true;
        extractFolderRegsFromLine(lines[i]).forEach((r) => unverifiedRegs.delete(r));
        i += span;
        matchedWindow = true;
        break;
      } else if (res.kind === 'ambiguous') {
        const key = res.candidates.map((c) => c.registration).join(',');
        if (!seenAmbKeys.has(key)) {
          seenAmbKeys.add(key);
          ambiguousMatches.push({ extractedName: joined, candidates: res.candidates });
        }
        for (let k = i; k < i + span; k++) consumed[k] = true;
        extractFolderRegsFromLine(lines[i]).forEach((r) => unverifiedRegs.delete(r));
        i += span;
        matchedWindow = true;
        break;
      }
    }
    if (!matchedWindow) {
      ignoredNoiseCount++;
      i++;
    }
  }

  const finalUnverified = Array.from(unverifiedRegs).filter((r) => !directMatched.has(r) && !nameMatched.has(r));

  return {
    directRegistrationMatches: Array.from(directMatched.values()),
    unverifiedRegistrations: finalUnverified,
    nameUniqueMatches: Array.from(nameMatched.values()),
    ambiguousMatches,
    ignoredNoiseCount
  };
}
