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

/* ---------- OCR List Extractor (Numbers or Names + Homonyms) ---------- */
const DATE_REGEX = /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/g;
const TIME_REGEX = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const CPF_REGEX = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const DIGIT_RUN_REGEX = /\d{4,12}/g;
const IGNORED_HEADERS = new Set([
  'NOME', 'COLABORADOR', 'COLABORADORES', 'FUNCIONARIO', 'FUNCIONARIOS',
  'MATRICULA', 'MATRICULAS', 'RE', 'CARGO', 'SETOR', 'DEPARTAMENTO',
  'ARMARIO', 'GAVETA', 'INTERVALO', 'DATA', 'ADMISSAO', 'RESCISAO',
  'STATUS', 'SITUACAO', 'ASSINATURA', 'OBSERVACAO', 'LISTA', 'DHO', 'FSA',
  'ATIVO', 'ATIVOS', 'DESLIGADO', 'DESLIGADOS', 'TOTAL', 'PAGINA'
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
    const cleaned = rawLine
      .replace(CPF_REGEX, ' ')
      .replace(DATE_REGEX, ' ')
      .replace(TIME_REGEX, ' ')
      .replace(/[0-9]+/g, ' ')
      .replace(/[^\p{L}\s'-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 5) return;
    const norm = normalizeName(cleaned);
    const tokens = norm.split(' ').filter((t) => t.length >= 2);
    if (tokens.length < 2) return;
    const filtered = tokens.filter((t) => !IGNORED_HEADERS.has(t));
    if (filtered.length < 2) return;
    const key = filtered.join(' ');
    if (!seen.has(key)) {
      seen.add(key);
      list.push(cleaned);
    }
  });
  return list;
}

export function matchOcrNames(candidateNames, employees) {
  const indexed = employees.map((emp) => ({ emp, norm: normalizeName(emp.name) }));
  const uniqueMap = new Map();
  const ambiguousMatches = [];
  const unmatchedNames = [];

  candidateNames.forEach((rawCandidate) => {
    const normCandidate = normalizeName(rawCandidate);
    if (!normCandidate) return;

    let matches = indexed.filter((x) => x.norm === normCandidate).map((x) => x.emp);
    if (!matches.length) {
      const queryTokens = normCandidate.split(' ').filter((t) => t.length >= 2);
      if (queryTokens.length >= 2) {
        matches = indexed.filter((x) => {
          const empTokens = x.norm.split(' ');
          return queryTokens.every((q) => empTokens.some((et) => et === q || (q.length >= 4 && et.startsWith(q))));
        }).map((x) => x.emp);
      }
    }

    if (matches.length === 0) {
      unmatchedNames.push(rawCandidate);
    } else if (matches.length === 1) {
      uniqueMap.set(matches[0].registration, matches[0]);
    } else {
      ambiguousMatches.push({
        extractedName: rawCandidate,
        candidates: [...matches].sort((a, b) => a.registration.localeCompare(b.registration))
      });
    }
  });

  return {
    uniqueMatches: Array.from(uniqueMap.values()),
    ambiguousMatches,
    unmatchedNames
  };
}
