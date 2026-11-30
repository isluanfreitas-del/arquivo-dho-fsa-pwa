import { normalizeRegistration } from './ranges.js';

const ACTIVE_FIELDS = {
  registration: new Set(['matricula']),
  name: new Set(['colaborador']),
  admission: new Set(['data admissao']),
  job: new Set(['cargo'])
};

const TERMINATED_FIELDS = {
  registration: new Set(['matricula']),
  name: new Set(['colaborador']),
  admission: new Set(['data admissao']),
  job: new Set(['cargo']),
  situationType: new Set(['tipo de situacao']),
  situation: new Set(['situacao']),
  termination: new Set(['data de rescisao']),
  reason: new Set(['motivo desligamento', 'motivo do desligamento'])
};

function getFflate() {
  if (typeof globalThis.fflate !== 'undefined') return globalThis.fflate;
  throw new Error('Biblioteca ZIP local (fflate) não carregada.');
}

function normalizeHeader(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function columnIndex(ref) {
  const letters = String(ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!letters) return -1;
  let result = 0;
  for (let i = 0; i < letters.length; i++) {
    result = result * 26 + (letters.charCodeAt(i) - 64);
  }
  return result - 1;
}

function columnName(index) {
  let value = index;
  let result = '';
  while (value > 0) {
    value--;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function parseExcelDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial >= 1 && serial <= 100000) {
      const base = Date.UTC(1899, 11, 30);
      const dt = new Date(base + Math.floor(serial) * 86400000);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (br) return `${br[3].padStart(4, '0')}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  return raw;
}

function parseXml(xmlText) {
  const parser = new DOMParser();
  return parser.parseFromString(xmlText, 'application/xml');
}

function decodeUtf8(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

function resolveTarget(target) {
  if (target.startsWith('/')) return target.slice(1);
  if (target.startsWith('xl/')) return target;
  return `xl/${target.replace(/^\.\.\//, '')}`;
}

export function parseXlsxBuffer(arrayBuffer, kind, onProgress = () => {}) {
  const fflate = getFflate();
  const files = fflate.unzipSync(new Uint8Array(arrayBuffer));

  const sharedStrings = [];
  if (files['xl/sharedStrings.xml']) {
    const doc = parseXml(decodeUtf8(files['xl/sharedStrings.xml']));
    const siNodes = doc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i++) {
      const tNodes = siNodes[i].getElementsByTagName('t');
      let text = '';
      for (let j = 0; j < tNodes.length; j++) text += tNodes[j].textContent || '';
      sharedStrings.push(text);
    }
  }

  const relBytes = files['xl/_rels/workbook.xml.rels'];
  const wbBytes = files['xl/workbook.xml'];
  if (!relBytes || !wbBytes) throw new Error('Estrutura XLSX inválida: workbook ou relações ausentes.');

  const relDoc = parseXml(decodeUtf8(relBytes));
  const rels = new Map();
  const relNodes = relDoc.getElementsByTagName('Relationship');
  for (let i = 0; i < relNodes.length; i++) {
    const id = relNodes[i].getAttribute('Id');
    const target = relNodes[i].getAttribute('Target');
    if (id && target) rels.set(id, target);
  }

  const wbDoc = parseXml(decodeUtf8(wbBytes));
  const sheetNodes = wbDoc.getElementsByTagName('sheet');
  const sheets = [];
  for (let i = 0; i < sheetNodes.length; i++) {
    const name = sheetNodes[i].getAttribute('name') || '';
    const rId = sheetNodes[i].getAttribute('r:id') ||
      sheetNodes[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = rels.get(rId);
    if (target) sheets.push({ name, path: resolveTarget(target) });
  }

  const required = kind === 'ACTIVE' ? ACTIVE_FIELDS : TERMINATED_FIELDS;
  const checkedSheets = [];

  for (const sheet of sheets) {
    const entry = files[sheet.path];
    if (!entry) continue;
    const result = parseSheetXml(decodeUtf8(entry), sharedStrings, required, kind, sheet.name, onProgress);
    if (result) return result;
    checkedSheets.push(sheet.name);
  }

  throw new Error(`Nenhuma aba contém todas as colunas obrigatórias. Abas verificadas: ${checkedSheets.join(', ')}.`);
}

function parseSheetXml(xmlText, sharedStrings, required, kind, sheetName, onProgress) {
  const doc = parseXml(xmlText);
  const rowNodes = doc.getElementsByTagName('row');
  let headerCols = null;
  let originalHeaders = {};
  const employees = [];
  const issues = [];
  const seenRegs = new Set();
  let duplicateCount = 0;

  for (let r = 0; r < rowNodes.length; r++) {
    const rowEl = rowNodes[r];
    const rowNum = Number(rowEl.getAttribute('r')) || (r + 1);
    const cells = rowEl.getElementsByTagName('c');
    const rowMap = new Map();

    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      const col = columnIndex(cell.getAttribute('r'));
      if (col < 0) continue;
      const type = cell.getAttribute('t');
      let raw = '';
      if (type === 'inlineStr') {
        const ts = cell.getElementsByTagName('t');
        for (let k = 0; k < ts.length; k++) raw += ts[k].textContent || '';
      } else {
        const v = cell.getElementsByTagName('v')[0];
        if (v) raw = v.textContent || '';
        else {
          const ts = cell.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) raw += ts[k].textContent || '';
        }
      }
      let val = raw;
      if (type === 's') val = sharedStrings[Number(raw)] ?? '';
      else if (type === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
      rowMap.set(col, val);
    }

    if (!headerCols) {
      const matched = {};
      const orig = {};
      let allFound = true;
      for (const [field, aliases] of Object.entries(required)) {
        let foundCol = null;
        for (const [colIdx, cellVal] of rowMap.entries()) {
          if (aliases.has(normalizeHeader(cellVal))) {
            foundCol = colIdx;
            orig[field] = cellVal;
            break;
          }
        }
        if (foundCol === null) {
          allFound = false;
          break;
        }
        matched[field] = foundCol;
      }
      if (allFound) {
        headerCols = matched;
        originalHeaders = orig;
      }
      continue;
    }

    const regRaw = rowMap.get(headerCols.registration);
    const norm = normalizeRegistration(regRaw);
    if (norm.kind === 'empty') {
      const hasAny = Array.from(rowMap.values()).some((v) => String(v || '').trim().length > 0);
      if (hasAny) issues.push({ row: rowNum, field: 'Matrícula', message: 'Linha ignorada: matrícula vazia.' });
    } else if (norm.kind === 'invalid') {
      issues.push({ row: rowNum, field: 'Matrícula', message: 'Linha ignorada: formato inválido.' });
    } else {
      if (seenRegs.has(norm.value)) {
        duplicateCount++;
        issues.push({ row: rowNum, field: 'Matrícula', message: 'Duplicidade no mesmo arquivo; mantida a primeira ocorrência.' });
      } else {
        seenRegs.add(norm.value);
        const name = String(rowMap.get(headerCols.name) || '').trim();
        if (!name) {
          issues.push({ row: rowNum, field: 'Colaborador', message: 'Linha ignorada: nome vazio.' });
        } else {
          employees.push({
            registration: norm.value,
            name,
            admissionDate: parseExcelDate(rowMap.get(headerCols.admission)),
            jobTitle: String(rowMap.get(headerCols.job) || '').trim() || null,
            source: kind,
            situationType: headerCols.situationType != null ? (String(rowMap.get(headerCols.situationType) || '').trim() || null) : null,
            situation: headerCols.situation != null ? (String(rowMap.get(headerCols.situation) || '').trim() || null) : null,
            terminationDate: headerCols.termination != null ? parseExcelDate(rowMap.get(headerCols.termination)) : null,
            terminationReason: headerCols.reason != null ? (String(rowMap.get(headerCols.reason) || '').trim() || null) : null,
            sourceRow: rowNum
          });
          if (employees.length % 200 === 0) onProgress(employees.length);
        }
      }
    }
  }

  if (!headerCols) return null;
  return { employees, issues, duplicateCount, recognizedSheet: sheetName, recognizedHeaders: originalHeaders };
}

export async function sha256Hex(arrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildImportPreview(repo, activeFile, terminatedFile, onProgress = () => {}) {
  if (!activeFile && !terminatedFile) throw new Error('Selecione ao menos um arquivo .xlsx.');
  const previousHashes = await repo.getImportedHashes();

  let activeParsed = null;
  let activeHash = null;
  if (activeFile) {
    if (!activeFile.name.toLowerCase().endsWith('.xlsx')) throw new Error(`O arquivo ${activeFile.name} não está no formato .xlsx.`);
    onProgress({ stage: 'Lendo arquivo Orgânico', processed: 0, total: 0 });
    const buf = await activeFile.arrayBuffer();
    activeHash = await sha256Hex(buf);
    activeParsed = parseXlsxBuffer(buf, 'ACTIVE', (c) => onProgress({ stage: 'Lendo Orgânico', processed: c, total: 0 }));
  }

  let terminatedParsed = null;
  let terminatedHash = null;
  if (terminatedFile) {
    if (!terminatedFile.name.toLowerCase().endsWith('.xlsx')) throw new Error(`O arquivo ${terminatedFile.name} não está no formato .xlsx.`);
    onProgress({ stage: 'Lendo arquivo de desligados', processed: 0, total: 0 });
    const buf = await terminatedFile.arrayBuffer();
    terminatedHash = await sha256Hex(buf);
    terminatedParsed = parseXlsxBuffer(buf, 'TERMINATED', (c) => onProgress({ stage: 'Lendo desligados', processed: c, total: 0 }));
  }

  const activeRecords = activeParsed?.employees || [];
  const terminatedRecords = terminatedParsed?.employees || [];
  const activeById = new Map(activeRecords.map((r) => [r.registration, r]));
  const termById = new Map(terminatedRecords.map((r) => [r.registration, r]));
  const allIds = [...new Set([...activeById.keys(), ...termById.keys()])];
  const existing = new Map((await repo.getAll('employees')).map((e) => [e.registration, e]));

  let newRecords = 0;
  let updatedRecords = 0;
  let unchangedRecords = 0;
  let newlyTerminated = 0;
  const conflicts = [];

  onProgress({ stage: 'Comparando colaboradores', processed: 0, total: allIds.length });
  allIds.forEach((id, idx) => {
    const inActive = activeById.has(id);
    const inTerm = termById.has(id);
    if (inActive && inTerm) conflicts.push(id);
    const source = activeById.get(id) || termById.get(id);
    const old = existing.get(id);
    const desiredStatus = inActive ? 'ATIVO' : 'DESLIGADO';
    if (!old) {
      newRecords++;
    } else {
      const changed = old.name !== source.name ||
        old.admissionDate !== source.admissionDate ||
        old.jobTitle !== source.jobTitle ||
        old.currentStatus !== desiredStatus ||
        (desiredStatus === 'DESLIGADO' && (
          old.currentSituation !== source.situation ||
          old.terminationDate !== source.terminationDate ||
          old.terminationReason !== source.terminationReason
        ));
      if (changed) updatedRecords++;
      else unchangedRecords++;
      if (old.currentStatus === 'ATIVO' && desiredStatus === 'DESLIGADO') newlyTerminated++;
    }
    if (idx % 200 === 0) onProgress({ stage: 'Comparando colaboradores', processed: idx + 1, total: allIds.length });
  });

  const issues = [
    ...(activeParsed?.issues || []),
    ...(terminatedParsed?.issues || [])
  ];
  if (activeHash && previousHashes.has(activeHash)) {
    issues.push({ row: null, field: null, message: 'O arquivo Orgânico já foi importado anteriormente.' });
  }
  if (terminatedHash && previousHashes.has(terminatedHash)) {
    issues.push({ row: null, field: null, message: 'O arquivo de desligados já foi importado anteriormente.' });
  }
  conflicts.forEach(() => {
    issues.push({ row: null, field: 'Matrícula', message: 'Conflito entre fontes: Orgânico terá prioridade e o desligamento será preservado no histórico.' });
  });

  return {
    activeRecords,
    terminatedRecords,
    totalRead: activeRecords.length + terminatedRecords.length,
    newRecords,
    updatedRecords,
    unchangedRecords,
    newlyTerminated,
    conflicts: conflicts.length,
    duplicates: (activeParsed?.duplicateCount || 0) + (terminatedParsed?.duplicateCount || 0),
    ignored: issues.filter((i) => i.message.includes('ignorada')).length,
    issues,
    activeFileName: activeFile?.name || null,
    activeHash,
    terminatedFileName: terminatedFile?.name || null,
    terminatedHash
  };
}

/* ---------- OOXML Writer (8-sheet Consolidated Excel & Audit Excel) ---------- */
function xmlEscape(value) {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildXlsxBytes(sheets) {
  const fflate = getFflate();
  const enc = new TextEncoder();
  const count = sheets.length;

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((s, i) => `<sheet name="${xmlEscape(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
    '</sheets></workbook>';

  const wbRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${count + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173A63"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
    '</styleSheet>';

  const zipEntries = {
    '[Content_Types].xml': enc.encode(contentTypes),
    '_rels/.rels': enc.encode(rootRels),
    'xl/workbook.xml': enc.encode(workbook),
    'xl/_rels/workbook.xml.rels': enc.encode(wbRels),
    'xl/styles.xml': enc.encode(styles)
  };

  sheets.forEach((sheet, idx) => {
    const maxCols = Math.max(1, ...sheet.rows.map((r) => r.length));
    const colsXml = Array.from({ length: maxCols }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="${c === 1 ? 32 : 18}" customWidth="1"/>`).join('');
    const rowsXml = sheet.rows.map((row, rIdx) => {
      const cellsXml = row.map((val, cIdx) => {
        if (val === null || val === undefined) return '';
        const ref = `${columnName(cIdx + 1)}${rIdx + 1}`;
        const style = rIdx === 0 ? ' s="1"' : '';
        return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
      }).join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    }).join('');
    const ws =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      `<cols>${colsXml}</cols><sheetData>${rowsXml}</sheetData>` +
      `<autoFilter ref="A1:${columnName(maxCols)}${Math.max(1, sheet.rows.length)}"/>` +
      '</worksheet>';
    zipEntries[`xl/worksheets/sheet${idx + 1}.xml`] = enc.encode(ws);
  });

  return fflate.zipSync(zipEntries, { level: 6 });
}

function fmtDateTime(ts) {
  return ts ? new Date(ts).toLocaleString('pt-BR') : '';
}

function fmtDate(ts) {
  return ts ? new Date(ts).toLocaleDateString('pt-BR') : '';
}

export async function exportConsolidatedExcel(repo, onProgress = () => {}) {
  onProgress('Lendo base local', 0, 0);
  const [employees, drawers, movements, audits, findings, attention, history, marks, occupancy] = await Promise.all([
    repo.getEmployees(),
    repo.getDrawers(),
    repo.getAll('movements'),
    repo.getAuditSessions(),
    repo.getAll('audit_findings'),
    repo.getAll('attention_marks'),
    repo.getAll('consultation_history'),
    repo.getEmployeeMarksMap(),
    repo.getDrawerOccupancyMap()
  ]);

  const byReg = new Map(employees.map((e) => [e.registration, e]));
  const codeById = new Map(audits.map((a) => [a.id, a.code]));
  const manual = employees.filter((e) => (e.updateSource || '').includes('MANUAL'));

  onProgress('Montando oito abas', 50, 100);
  const baseRows = [
    ['Matrícula', 'Colaborador', 'Data de admissão', 'Cargo', 'Status atual', 'Situação atual', 'Data de rescisão', 'Motivo do desligamento', 'Armário', 'Gaveta', 'Intervalo da pasta', 'Marcado', 'Classificação', 'Observação manual'],
    ...employees.map((e) => {
      const m = marks.get(e.registration);
      return [e.registration, e.name, e.admissionDate, e.jobTitle, e.currentStatus, e.currentSituation, e.terminationDate, e.terminationReason, e.cabinetNumber, e.drawerNumber, e.folderRange, m?.checked ? 'SIM' : '', m?.classification || null, m?.observation || null];
    })
  ];

  const mapRows = [
    ['Armário', 'Gaveta', 'Matrícula inicial', 'Matrícula final', 'Intervalo', 'Status', 'Capacidade', 'Pastas confirmadas'],
    ...drawers.map((d) => [d.cabinetNumber, d.drawerNumber, d.rangeStart, d.rangeEnd, d.rangeLabel, d.status, d.capacity, occupancy.get(`${d.cabinetNumber}:${d.drawerNumber}`)?.confirmed || 0])
  ];

  const movRows = [
    ['Data e hora', 'Matrícula', 'Colaborador', 'Ação', 'Armário anterior', 'Gaveta anterior', 'Novo armário', 'Nova gaveta', 'Responsável', 'Observação'],
    ...movements.sort((a, b) => a.occurredAt - b.occurredAt).map((m) => [fmtDateTime(m.occurredAt), m.registration, m.employeeNameSnapshot, m.action, m.previousCabinet, m.previousDrawer, m.newCabinet, m.newDrawer, m.responsible, m.observation])
  ];

  const auditRows = [
    ['Código', 'Título', 'Data', 'Setor', 'Escopo', 'Auditor', 'Início', 'Conclusão', 'Status', 'Esperadas', 'Verificadas', 'Conformes', 'Divergências'],
    ...audits.map((a) => [a.code, a.title, a.auditDate || fmtDate(a.startedAt), a.sector, a.scopeType, a.auditorName, fmtDateTime(a.startedAt), fmtDateTime(a.completedAt), a.status, a.expectedCount, a.verifiedCount, a.compliantCount, a.discrepancyCount])
  ];

  const findingRows = [
    ['Auditoria', 'Matrícula', 'Classificação', 'Descrição', 'Evidência', 'Responsável', 'Prazo', 'Correção', 'Causa', 'Ação corretiva', 'Eficácia', 'Status'],
    ...findings.map((f) => [codeById.get(f.auditId) || null, f.registration, f.classification, f.description, f.objectiveEvidence, f.responsible, fmtDate(f.dueDate), f.correction, f.rootCause, f.correctiveAction, f.effectiveness, f.status])
  ];

  const attRows = [
    ['Matrícula', 'Colaborador', 'Status', 'Marcado em', 'Anotação', 'Atualizado em'],
    ...attention.map((a) => {
      const emp = byReg.get(a.registration);
      return [a.registration, emp?.name || null, emp?.currentStatus || null, fmtDateTime(a.markedAt), a.note, fmtDateTime(a.updatedAt)];
    })
  ];

  const histRows = [
    ['Data e hora', 'Matrícula', 'Colaborador', 'Origem'],
    ...history.sort((a, b) => b.consultedAt - a.consultedAt).map((h) => [fmtDateTime(h.consultedAt), h.registration, h.employeeNameSnapshot, h.source])
  ];

  const manualRows = [
    ['Matrícula', 'Colaborador', 'Admissão', 'Cargo', 'Localização', 'Origem'],
    ...manual.map((e) => [e.registration, e.name, e.admissionDate, e.jobTitle, `Armário ${e.cabinetNumber ?? '—'} | Gaveta ${e.drawerNumber ?? '—'} | ${e.folderRange ?? '—'}`, e.updateSource])
  ];

  onProgress('Compactando arquivo Excel', 90, 100);
  const bytes = buildXlsxBytes([
    { name: 'Base_Consolidada', rows: baseRows },
    { name: 'Mapa_Arquivos', rows: mapRows },
    { name: 'Movimentacoes', rows: movRows },
    { name: 'Auditorias', rows: auditRows },
    { name: 'Achados', rows: findingRows },
    { name: 'Atencao', rows: attRows },
    { name: 'Historico_Consultas', rows: histRows },
    { name: 'Cadastros_Manuais', rows: manualRows }
  ]);
  onProgress('Concluído', 100, 100);
  return bytes;
}

export async function exportAuditExcel(repo, auditId) {
  const [session, items, findings, marks] = await Promise.all([
    repo.getAuditSession(auditId),
    repo.getAuditItems(auditId),
    repo.getAuditFindings(auditId),
    repo.getEmployeeMarksMap()
  ]);
  if (!session) throw new Error('Auditoria não encontrada.');

  const summary = [
    ['Campo', 'Valor'],
    ['Código', session.code],
    ['Título', session.title],
    ['Data da auditoria', session.auditDate || fmtDate(session.startedAt)],
    ['Setor', session.sector],
    ['Escopo', session.scopeType],
    ['Auditor', session.auditorName],
    ['Início', fmtDateTime(session.startedAt)],
    ['Encerramento', fmtDateTime(session.completedAt)],
    ['Status', session.status],
    ['Esperadas', session.expectedCount],
    ['Verificadas', session.verifiedCount],
    ['Conformes', session.compliantCount],
    ['Divergências', session.discrepancyCount]
  ];

  const itemRows = [
    ['Armário esperado', 'Gaveta esperada', 'Intervalo', 'Matrícula', 'Colaborador', 'Resultado', 'Retirada na auditoria', 'Devolvida em', 'Marcado', 'Classificação global', 'Observação global', 'Observação auditoria', 'Verificado por', 'Data'],
    ...items.map((i) => {
      const m = marks.get(i.registration);
      return [i.expectedCabinet, i.expectedDrawer, i.expectedRange, i.registration, i.employeeName, i.result, i.withdrawnInAudit ? 'SIM' : 'NÃO', fmtDateTime(i.returnedAt), m?.checked ? 'SIM' : '', m?.classification || null, m?.observation || null, i.observation, i.verifiedBy, fmtDateTime(i.verifiedAt)];
    })
  ];

  const findingRows = [
    ['Matrícula', 'Classificação', 'Descrição', 'Evidência', 'Responsável', 'Prazo', 'Correção', 'Causa', 'Ação corretiva', 'Eficácia', 'Status'],
    ...findings.map((f) => [f.registration, f.classification, f.description, f.objectiveEvidence, f.responsible, fmtDate(f.dueDate), f.correction, f.rootCause, f.correctiveAction, f.effectiveness, f.status])
  ];

  return {
    code: session.code,
    bytes: buildXlsxBytes([
      { name: 'Resumo', rows: summary },
      { name: 'Itens', rows: itemRows },
      { name: 'Achados', rows: findingRows }
    ])
  };
}

export async function buildInventoryCsv(repo) {
  const [employees, marks] = await Promise.all([repo.getEmployees(), repo.getEmployeeMarksMap()]);
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    'Matrícula;Colaborador;Data de admissão;Cargo;Status;Situação;Data de rescisão;Motivo;Armário;Gaveta;Faixa;Marcado;Classificação;Observação manual'
  ];
  employees.forEach((e) => {
    const m = marks.get(e.registration);
    lines.push([
      e.registration, e.name, e.admissionDate, e.jobTitle, e.currentStatus, e.currentSituation,
      e.terminationDate, e.terminationReason, e.cabinetNumber, e.drawerNumber, e.folderRange,
      m?.checked ? 'SIM' : '', m?.classification, m?.observation
    ].map(esc).join(';'));
  });
  return '\uFEFF' + lines.join('\n');
}

export async function shareOrDownloadFile(data, filename, mimeType) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  if (typeof navigator !== 'undefined' && navigator.share && typeof File !== 'undefined') {
    const file = new File([blob], filename, { type: mimeType });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
