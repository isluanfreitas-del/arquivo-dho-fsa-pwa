/** Mapa físico confirmado no gerenciador de arquivo (34 gavetas: 29 EM USO + 5 RESERVA). */
export const PRODUCTION_RANGES = [
  { cabinet: 1, drawer: 3, start: '37025025', end: '37025403', label: '37025025 até 37025403', status: 'EM USO' },
  { cabinet: 1, drawer: 4, start: '37025404', end: '37025696', label: '37025404 até 37025696', status: 'EM USO' },
  { cabinet: 1, drawer: 5, start: '37025699', end: '37025956', label: '37025699 até 37025956', status: 'EM USO' },
  { cabinet: 1, drawer: 6, start: '37025957', end: '37026253', label: '37025957 até 37026253', status: 'EM USO' },
  { cabinet: 2, drawer: 3, start: '37026254', end: '37026434', label: '37026254 até 37026434', status: 'EM USO' },
  { cabinet: 2, drawer: 4, start: '37026437', end: '37026608', label: '37026437 até 37026608', status: 'EM USO' },
  { cabinet: 2, drawer: 5, start: '37026610', end: '37026823', label: '37026610 até 37026823', status: 'EM USO' },
  { cabinet: 3, drawer: 3, start: '37026827', end: '37026999', label: '37026827 até 37026999', status: 'EM USO' },
  { cabinet: 3, drawer: 4, start: '37027785', end: '37027944', label: '37027785 até 37027944', status: 'EM USO' },
  { cabinet: 3, drawer: 5, start: '37027951', end: '37028126', label: '37027951 até 37028126', status: 'EM USO' },
  { cabinet: 4, drawer: 3, start: '37028130', end: '37028322', label: '37028130 até 37028322', status: 'EM USO' },
  { cabinet: 4, drawer: 4, start: '37028329', end: '37028538', label: '37028329 até 37028538', status: 'EM USO' },
  { cabinet: 4, drawer: 5, start: '37028540', end: '37028716', label: '37028540 até 37028716', status: 'EM USO' },
  { cabinet: 5, drawer: 3, start: '37028720', end: '37040997', label: '37028720 até 37040997', status: 'EM USO' },
  { cabinet: 5, drawer: 4, start: '37040998', end: '37060579', label: '37040998 até 37060579', status: 'EM USO' },
  { cabinet: 5, drawer: 5, start: '37060581', end: '37071110', label: '37060581 até 37071110', status: 'EM USO' },
  { cabinet: 6, drawer: 3, start: '37071111', end: '37502476', label: '37071111 até 37502476', status: 'EM USO' },
  { cabinet: 6, drawer: 4, start: '37502477', end: '37502840', label: '37502477 até 37502840', status: 'EM USO' },
  { cabinet: 6, drawer: 5, start: '37502843', end: '37503470', label: '37502843 até 37503470', status: 'EM USO' },
  { cabinet: 7, drawer: 3, start: '37504089', end: '37505503', label: '37504089 até 37505503', status: 'EM USO' },
  { cabinet: 7, drawer: 4, start: '37505520', end: '37803660', label: '37505520 até 37803660', status: 'EM USO' },
  { cabinet: 7, drawer: 5, start: '37803676', end: '37804144', label: '37803676 até 37804144', status: 'EM USO' },
  { cabinet: 8, drawer: 3, start: '37804145', end: '37804752', label: '37804145 até 37804752', status: 'EM USO' },
  { cabinet: 8, drawer: 4, start: '37804886', end: '37806634', label: '37804886 até 37806634', status: 'EM USO' },
  { cabinet: 8, drawer: 5, start: '37806676', end: '37806970', label: '37806676 até 37806970', status: 'EM USO' },
  { cabinet: 9, drawer: 3, start: '37806971', end: '37807160', label: '37806971 até 37807160', status: 'EM USO' },
  { cabinet: 9, drawer: 4, start: '37807162', end: '37807402', label: '37807162 até 37807402', status: 'EM USO' },
  { cabinet: 9, drawer: 5, start: '37807403', end: '37808804', label: '37807403 até 37808804', status: 'EM USO' },
  { cabinet: 10, drawer: 3, start: '37808805', end: '99999999', label: '37808805 em diante', status: 'EM USO' },
  { cabinet: 1, drawer: 1, start: null, end: null, label: 'Disponível', status: 'RESERVA' },
  { cabinet: 1, drawer: 2, start: null, end: null, label: 'Disponível', status: 'RESERVA' },
  { cabinet: 2, drawer: 1, start: null, end: null, label: 'Disponível', status: 'RESERVA' },
  { cabinet: 2, drawer: 2, start: null, end: null, label: 'Disponível', status: 'RESERVA' },
  { cabinet: 2, drawer: 6, start: null, end: null, label: 'Disponível', status: 'RESERVA' }
];

const DECIMAL_ARTIFACT = /^([0-9]+)\.0+$/;

export function normalizeRegistration(value) {
  const raw = value == null ? '' : String(value).trim();
  if (!raw) return { kind: 'empty' };
  const match = DECIMAL_ARTIFACT.exec(raw);
  const normalized = match ? match[1] : raw;
  if (!/^[0-9]+$/.test(normalized)) return { kind: 'invalid', raw };
  return { kind: 'valid', value: normalized };
}

export function parseRegistrationBatch(raw) {
  const seen = new Set();
  const valid = [];
  const duplicates = [];
  const invalid = [];
  String(raw || '').split(/[\s,;\t]+/).filter(Boolean).forEach((token) => {
    const res = normalizeRegistration(token);
    if (res.kind === 'valid') {
      if (seen.has(res.value)) duplicates.push(res.value);
      else { seen.add(res.value); valid.push(res.value); }
    } else if (res.kind === 'invalid') {
      invalid.push(token.trim());
    }
  });
  return { valid, duplicates, invalid };
}

function toBigIntOrNull(value) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

export function compareRegistrations(a, b) {
  const aNum = toBigIntOrNull(a);
  const bNum = toBigIntOrNull(b);
  if (aNum !== null && bNum !== null) {
    return aNum < bNum ? -1 : (aNum > bNum ? 1 : 0);
  }
  return String(a).localeCompare(String(b));
}

export function drawerContains(drawer, registration) {
  if (!drawer || !drawer.rangeStart || !drawer.rangeEnd) return false;
  return compareRegistrations(registration, drawer.rangeStart) >= 0 &&
    compareRegistrations(registration, drawer.rangeEnd) <= 0;
}

export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return compareRegistrations(aStart, bEnd) <= 0 && compareRegistrations(bStart, aEnd) <= 0;
}

export function validateDrawerRange(start, end, existingDrawers, ignoreId = null) {
  const s = start ? String(start).trim() : '';
  const e = end ? String(end).trim() : '';
  if (!s && !e) return null;
  if (!s || !e) return 'Informe o início e o fim da faixa.';
  if (!/^[0-9]+$/.test(s) || !/^[0-9]+$/.test(e)) return 'A faixa deve conter somente dígitos.';
  if (compareRegistrations(s, e) > 0) return 'A matrícula inicial não pode ser maior que a final.';
  const conflict = existingDrawers.find(
    (d) => d.id !== ignoreId && d.rangeStart && d.rangeEnd && rangesOverlap(s, e, d.rangeStart, d.rangeEnd)
  );
  if (conflict) return `A faixa sobrepõe o armário ${conflict.cabinetNumber}, gaveta ${conflict.drawerNumber}.`;
  return null;
}

export function formatCompactRange(range) {
  const raw = String(range || '').trim();
  if (!raw || raw.toLowerCase() === 'fora dos intervalos') return 'Sem faixa';
  return raw
    .replace(/\s+at[ée]\s+/gi, '-')
    .replace(/\s+em\s+diante/gi, '+');
}
