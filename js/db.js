import {
  PRODUCTION_RANGES,
  compareRegistrations,
  drawerContains,
  normalizeRegistration,
  parseRegistrationBatch,
  validateDrawerRange
} from './ranges.js';
import { applyQuickToggle, normalizeEmployeeMark } from './domain.js';

const DB_NAME = 'arquivo-seguro-pwa-v4';
const DB_VERSION = 1;

export const STORES = [
  'employees',
  'drawers',
  'movements',
  'open_checkouts',
  'employment_events',
  'import_batches',
  'import_changes',
  'audit_events',
  'local_users',
  'audit_sessions',
  'audit_items',
  'audit_findings',
  'attention_marks',
  'consultation_history',
  'employee_marks'
];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('employees')) db.createObjectStore('employees', { keyPath: 'registration' });
      if (!db.objectStoreNames.contains('drawers')) {
        const s = db.createObjectStore('drawers', { keyPath: 'id', autoIncrement: true });
        s.createIndex('cabinet_drawer', ['cabinetNumber', 'drawerNumber'], { unique: true });
      }
      if (!db.objectStoreNames.contains('movements')) {
        const s = db.createObjectStore('movements', { keyPath: 'id', autoIncrement: true });
        s.createIndex('registration', 'registration', { unique: false });
      }
      if (!db.objectStoreNames.contains('open_checkouts')) db.createObjectStore('open_checkouts', { keyPath: 'registration' });
      if (!db.objectStoreNames.contains('employment_events')) db.createObjectStore('employment_events', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('import_batches')) db.createObjectStore('import_batches', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('import_changes')) {
        const s = db.createObjectStore('import_changes', { keyPath: 'id', autoIncrement: true });
        s.createIndex('batchId', 'batchId', { unique: false });
      }
      if (!db.objectStoreNames.contains('audit_events')) db.createObjectStore('audit_events', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('local_users')) {
        const s = db.createObjectStore('local_users', { keyPath: 'id', autoIncrement: true });
        s.createIndex('displayName', 'displayName', { unique: true });
      }
      if (!db.objectStoreNames.contains('audit_sessions')) db.createObjectStore('audit_sessions', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('audit_items')) {
        const s = db.createObjectStore('audit_items', { keyPath: 'id', autoIncrement: true });
        s.createIndex('auditId', 'auditId', { unique: false });
      }
      if (!db.objectStoreNames.contains('audit_findings')) {
        const s = db.createObjectStore('audit_findings', { keyPath: 'id', autoIncrement: true });
        s.createIndex('auditId', 'auditId', { unique: false });
      }
      if (!db.objectStoreNames.contains('attention_marks')) db.createObjectStore('attention_marks', { keyPath: 'registration' });
      if (!db.objectStoreNames.contains('consultation_history')) {
        const s = db.createObjectStore('consultation_history', { keyPath: 'id', autoIncrement: true });
        s.createIndex('registration', 'registration', { unique: false });
      }
      if (!db.objectStoreNames.contains('employee_marks')) db.createObjectStore('employee_marks', { keyPath: 'registration' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function reqPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transação cancelada.'));
  });
}

export class ArchiveRepository {
  constructor() {
    this.dbPromise = openDatabase();
  }

  async db() {
    return this.dbPromise;
  }

  async getAll(storeName) {
    const db = await this.db();
    return reqPromise(db.transaction(storeName, 'readonly').objectStore(storeName).getAll());
  }

  async getOne(storeName, key) {
    const db = await this.db();
    return reqPromise(db.transaction(storeName, 'readonly').objectStore(storeName).get(key));
  }

  async putOne(storeName, value) {
    const db = await this.db();
    const tx = db.transaction(storeName, 'readwrite');
    const id = await reqPromise(tx.objectStore(storeName).put(value));
    await txDone(tx);
    return id;
  }

  async addOne(storeName, value) {
    const db = await this.db();
    const tx = db.transaction(storeName, 'readwrite');
    const clean = { ...value };
    if (clean.id === 0 || clean.id === undefined) delete clean.id;
    const id = await reqPromise(tx.objectStore(storeName).add(clean));
    await txDone(tx);
    return id;
  }

  async deleteOne(storeName, key) {
    const db = await this.db();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await txDone(tx);
  }

  async clearStore(storeName) {
    const db = await this.db();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    await txDone(tx);
  }

  /* ---------- Seed & Production Ranges ---------- */
  async ensureDemoData() {
    await this.ensureProductionMap();
    const employees = await this.getAll('employees');
    if (employees.length > 0) return;
    const now = Date.now();
    const demo = [
      { registration: '99000001', name: 'ANA DEMONSTRAÇÃO', admissionDate: '2024-02-05', jobTitle: 'ASSISTENTE ADMINISTRATIVO', currentStatus: 'ATIVO', currentSituation: 'Ativo', terminationDate: null, terminationReason: null, cabinetNumber: 10, drawerNumber: 3, folderRange: '37808805 em diante', folderCreated: true, notes: null, updatedAt: now, updateSource: 'DADOS DE DEMONSTRAÇÃO' },
      { registration: '99000002', name: 'BRUNO EXEMPLO', admissionDate: '2025-06-10', jobTitle: 'ANALISTA DE ARQUIVO', currentStatus: 'ATIVO', currentSituation: 'Ativo', terminationDate: null, terminationReason: null, cabinetNumber: 10, drawerNumber: 3, folderRange: '37808805 em diante', folderCreated: true, notes: null, updatedAt: now, updateSource: 'DADOS DE DEMONSTRAÇÃO' },
      { registration: '99000003', name: 'CARLA TESTE', admissionDate: '2026-08-01', jobTitle: 'AUXILIAR ADMINISTRATIVO', currentStatus: 'ATIVO', currentSituation: 'Ativo', terminationDate: null, terminationReason: null, cabinetNumber: 10, drawerNumber: 3, folderRange: '37808805 em diante', folderCreated: false, notes: null, updatedAt: now, updateSource: 'DADOS DE DEMONSTRAÇÃO' },
      { registration: '99000004', name: 'DIEGO MODELO', admissionDate: '2022-03-14', jobTitle: 'OPERADOR', currentStatus: 'DESLIGADO', currentSituation: 'RESC DEMONSTRAÇÃO', terminationDate: '2026-01-20', terminationReason: 'Registro fictício', cabinetNumber: 10, drawerNumber: 3, folderRange: '37808805 em diante', folderCreated: true, notes: null, updatedAt: now, updateSource: 'DADOS DE DEMONSTRAÇÃO' }
    ];
    const db = await this.db();
    const tx = db.transaction('employees', 'readwrite');
    demo.forEach((e) => tx.objectStore('employees').put(e));
    await txDone(tx);
  }

  async ensureProductionMap() {
    const now = Date.now();
    const existing = await this.getAll('drawers');
    const existingKeys = new Set(existing.map((d) => `${d.cabinetNumber}:${d.drawerNumber}`));
    const missing = PRODUCTION_RANGES.filter((r) => !existingKeys.has(`${r.cabinet}:${r.drawer}`));
    if (missing.length > 0) {
      const db = await this.db();
      const tx = db.transaction('drawers', 'readwrite');
      const store = tx.objectStore('drawers');
      missing.forEach((r) => {
        store.add({
          cabinetNumber: r.cabinet,
          drawerNumber: r.drawer,
          rangeStart: r.start,
          rangeEnd: r.end,
          rangeLabel: r.label,
          status: r.status,
          capacity: 300,
          openedAt: r.status === 'EM USO' ? now : null,
          updatedAt: now
        });
      });
      await txDone(tx);
    }
  }

  /* ---------- Dashboard & Core Queries ---------- */
  async getDashboardStats() {
    const [employees, checkouts, drawers] = await Promise.all([
      this.getAll('employees'),
      this.getAll('open_checkouts'),
      this.getAll('drawers')
    ]);
    return {
      total: employees.length,
      active: employees.filter((e) => e.currentStatus === 'ATIVO').length,
      terminated: employees.filter((e) => e.currentStatus === 'DESLIGADO').length,
      pendingFolders: employees.filter((e) => e.currentStatus === 'ATIVO' && !e.folderCreated).length,
      withdrawn: checkouts.length,
      drawersInUse: drawers.filter((d) => d.status === 'EM USO').length,
      drawersReserve: drawers.filter((d) => d.status === 'RESERVA').length,
      drawersFull: drawers.filter((d) => d.status === 'LOTADA').length,
      hasRealData: employees.some((e) => e.updateSource !== 'DADOS DE DEMONSTRAÇÃO')
    };
  }

  async getEmployees() {
    const list = await this.getAll('employees');
    return list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async getEmployee(registration) {
    return this.getOne('employees', String(registration));
  }

  async getDrawers() {
    const list = await this.getAll('drawers');
    return list.sort((a, b) => (a.cabinetNumber - b.cabinetNumber) || (a.drawerNumber - b.drawerNumber));
  }

  async getDrawerOccupancyMap() {
    const employees = await this.getAll('employees');
    const map = new Map();
    employees.forEach((e) => {
      if (e.cabinetNumber == null || e.drawerNumber == null) return;
      const key = `${e.cabinetNumber}:${e.drawerNumber}`;
      const cur = map.get(key) || { confirmed: 0, total: 0 };
      cur.total += 1;
      if (e.folderCreated) cur.confirmed += 1;
      map.set(key, cur);
    });
    return map;
  }

  async getOpenCheckoutsMap() {
    const list = await this.getAll('open_checkouts');
    return new Map(list.map((c) => [c.registration, c]));
  }

  async getEmployeeMarksMap() {
    const list = await this.getAll('employee_marks');
    return new Map(list.map((m) => [m.registration, m]));
  }

  async toggleEmployeeMark(registration, checked, operator) {
    const current = await this.getOne('employee_marks', String(registration));
    const updated = applyQuickToggle(current, String(registration), checked, operator);
    if (!updated) await this.deleteOne('employee_marks', String(registration));
    else await this.putOne('employee_marks', updated);
    return updated;
  }

  async saveEmployeeMark(registration, checked, classification, observation, operator) {
    const updated = normalizeEmployeeMark(String(registration), checked, classification, observation, operator);
    if (!updated) await this.deleteOne('employee_marks', String(registration));
    else await this.putOne('employee_marks', updated);
    return updated;
  }

  async clearEmployeeMark(registration) {
    await this.deleteOne('employee_marks', String(registration));
  }

  /* ---------- Attention & Consultation History ---------- */
  async getAttentionList() {
    const [marks, employees] = await Promise.all([this.getAll('attention_marks'), this.getAll('employees')]);
    const byReg = new Map(employees.map((e) => [e.registration, e]));
    return marks
      .filter((m) => byReg.has(m.registration))
      .map((m) => {
        const emp = byReg.get(m.registration);
        return {
          registration: emp.registration,
          employeeName: emp.name,
          currentStatus: emp.currentStatus,
          markedAt: m.markedAt,
          note: m.note || null,
          updatedAt: m.updatedAt
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getAttentionMark(registration) {
    return this.getOne('attention_marks', String(registration));
  }

  async saveAttention(registration, note) {
    const emp = await this.getEmployee(registration);
    if (!emp) throw new Error('Colaborador não encontrado.');
    const existing = await this.getAttentionMark(registration);
    const now = Date.now();
    await this.putOne('attention_marks', {
      registration: String(registration),
      markedAt: existing ? existing.markedAt : now,
      note: note?.trim() || null,
      updatedAt: now
    });
  }

  async removeAttention(registration) {
    await this.deleteOne('attention_marks', String(registration));
  }

  async recordConsultation(employee, source) {
    await this.addOne('consultation_history', {
      registration: employee.registration,
      employeeNameSnapshot: employee.name,
      consultedAt: Date.now(),
      source: source || 'Consulta'
    });
  }

  async recordConsultations(employees, source) {
    if (!employees.length) return;
    const db = await this.db();
    const tx = db.transaction('consultation_history', 'readwrite');
    const store = tx.objectStore('consultation_history');
    const now = Date.now();
    employees.forEach((emp, i) => {
      store.add({
        registration: emp.registration,
        employeeNameSnapshot: emp.name,
        consultedAt: now + i,
        source: source || 'Consulta múltipla'
      });
    });
    await txDone(tx);
  }

  async getHistorySummaries() {
    const [events, employees] = await Promise.all([this.getAll('consultation_history'), this.getAll('employees')]);
    const byReg = new Map(employees.map((e) => [e.registration, e]));
    const grouped = new Map();
    events.forEach((ev) => {
      const cur = grouped.get(ev.registration);
      if (!cur) {
        grouped.set(ev.registration, {
          registration: ev.registration,
          employeeName: byReg.get(ev.registration)?.name || ev.employeeNameSnapshot,
          currentStatus: byReg.get(ev.registration)?.currentStatus || 'NÃO CADASTRADO',
          lastConsultedAt: ev.consultedAt,
          accessCount: 1,
          lastSource: ev.source,
          lastId: ev.id || 0
        });
      } else {
        cur.accessCount += 1;
        if (ev.consultedAt > cur.lastConsultedAt || (ev.consultedAt === cur.lastConsultedAt && (ev.id || 0) > cur.lastId)) {
          cur.lastConsultedAt = ev.consultedAt;
          cur.lastSource = ev.source;
          cur.lastId = ev.id || 0;
        }
      }
    });
    return Array.from(grouped.values()).sort((a, b) => b.lastConsultedAt - a.lastConsultedAt);
  }

  async deleteHistoryForRegistration(registration) {
    const events = await this.getAll('consultation_history');
    const db = await this.db();
    const tx = db.transaction('consultation_history', 'readwrite');
    const store = tx.objectStore('consultation_history');
    events.filter((e) => e.registration === String(registration)).forEach((e) => store.delete(e.id));
    await txDone(tx);
  }

  async clearConsultationHistory() {
    await this.clearStore('consultation_history');
  }

  /* ---------- Employee, Location, Folders & Movements ---------- */
  async addEmployee(registrationRaw, name, admissionDate, jobTitle, responsible) {
    const norm = normalizeRegistration(registrationRaw);
    if (norm.kind !== 'valid') throw new Error('Informe uma matrícula válida contendo somente dígitos.');
    if (!name || !name.trim()) throw new Error('Informe o nome do colaborador.');
    if (await this.getEmployee(norm.value)) throw new Error('Esta matrícula já está cadastrada.');
    const now = Date.now();
    const drawers = await this.getDrawers();
    const drawer = drawers.find((d) => d.status === 'EM USO' && drawerContains(d, norm.value));
    await this.putOne('employees', {
      registration: norm.value,
      name: name.trim().toUpperCase(),
      admissionDate: admissionDate?.trim() || null,
      jobTitle: jobTitle?.trim() || null,
      currentStatus: 'ATIVO',
      currentSituation: 'Cadastro manual',
      terminationDate: null,
      terminationReason: null,
      cabinetNumber: drawer ? drawer.cabinetNumber : null,
      drawerNumber: drawer ? drawer.drawerNumber : null,
      folderRange: drawer ? drawer.rangeLabel : 'Fora dos intervalos',
      folderCreated: false,
      notes: null,
      updatedAt: now,
      updateSource: 'CADASTRO MANUAL'
    });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'CADASTRO',
      registration: norm.value,
      responsible,
      description: 'Colaborador cadastrado manualmente.'
    });
  }

  async changeLocation(employee, cabinet, drawerNumber, responsible) {
    const drawers = await this.getDrawers();
    const drawer = drawers.find((d) => d.cabinetNumber === cabinet && d.drawerNumber === drawerNumber);
    if (!drawer) throw new Error('Armário/gaveta não cadastrados no mapa físico.');
    if (drawer.status === 'INATIVA') throw new Error('A gaveta está inativa.');
    const now = Date.now();
    await this.putOne('employees', {
      ...employee,
      cabinetNumber: cabinet,
      drawerNumber: drawerNumber,
      folderRange: drawer.rangeLabel,
      updatedAt: now,
      updateSource: 'MOVIMENTAÇÃO MANUAL'
    });
    await this.addOne('movements', {
      occurredAt: now,
      registration: employee.registration,
      employeeNameSnapshot: employee.name,
      action: 'TRANSFERIDA',
      previousCabinet: employee.cabinetNumber,
      previousDrawer: employee.drawerNumber,
      newCabinet: cabinet,
      newDrawer: drawerNumber,
      responsible,
      withdrawnBy: null,
      expectedReturnAt: null,
      observation: null
    });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'MOVIMENTAÇÃO',
      registration: employee.registration,
      responsible,
      description: `Localização alterada para armário ${cabinet}, gaveta ${drawerNumber}.`
    });
  }

  async saveDrawer(id, cabinet, drawerNumber, start, end, status, capacity) {
    if (!(cabinet > 0 && drawerNumber > 0)) throw new Error('Armário e gaveta devem ser maiores que zero.');
    if (!['EM USO', 'RESERVA', 'LOTADA', 'INATIVA'].includes(status)) throw new Error('Status de gaveta inválido.');
    const existing = await this.getDrawers();
    const err = validateDrawerRange(start, end, existing, id);
    if (err) throw new Error(err);
    const current = id != null ? existing.find((d) => d.id === id) : null;
    const dupPos = existing.find((d) => d.id !== id && d.cabinetNumber === cabinet && d.drawerNumber === drawerNumber);
    if (dupPos) throw new Error(`Já existe cadastro para Armário ${cabinet}, Gaveta ${drawerNumber}.`);
    const now = Date.now();
    const s = start?.trim() || null;
    const e = end?.trim() || null;
    const label = s && e ? `${s} até ${e}` : 'Disponível';
    const entity = {
      cabinetNumber: cabinet,
      drawerNumber: drawerNumber,
      rangeStart: s,
      rangeEnd: e,
      rangeLabel: label,
      status,
      capacity: Math.min(5000, Math.max(1, Number(capacity) || 300)),
      openedAt: current?.openedAt || (status === 'EM USO' ? now : null),
      updatedAt: now
    };
    if (current) {
      entity.id = current.id;
      await this.putOne('drawers', entity);
    } else {
      await this.addOne('drawers', entity);
    }
  }

  async getEmployeeMovements(registration) {
    const all = await this.getAll('movements');
    return all.filter((m) => m.registration === String(registration)).sort((a, b) => b.occurredAt - a.occurredAt);
  }

  async getRecentMovements() {
    const all = await this.getAll('movements');
    return all.sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 300);
  }

  async withdraw(registration, withdrawnBy, responsible, observation) {
    const emp = await this.getEmployee(registration);
    if (!emp) throw new Error('Colaborador não encontrado.');
    if (await this.getOne('open_checkouts', emp.registration)) throw new Error('A pasta já está retirada.');
    const now = Date.now();
    const who = withdrawnBy?.trim() || responsible;
    const obs = observation?.trim() || null;
    await this.putOne('open_checkouts', {
      registration: emp.registration,
      withdrawnAt: now,
      withdrawnBy: who,
      responsible,
      expectedReturnAt: null,
      observation: obs
    });
    await this.addOne('movements', {
      occurredAt: now,
      registration: emp.registration,
      employeeNameSnapshot: emp.name,
      action: 'RETIRADA',
      previousCabinet: emp.cabinetNumber,
      previousDrawer: emp.drawerNumber,
      newCabinet: null,
      newDrawer: null,
      responsible,
      withdrawnBy: who,
      expectedReturnAt: null,
      observation: obs
    });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'MOVIMENTAÇÃO',
      registration: emp.registration,
      responsible,
      description: `Pasta retirada por ${who}.`
    });
  }

  async returnFolder(registration, responsible, observation) {
    const emp = await this.getEmployee(registration);
    if (!emp) throw new Error('Colaborador não encontrado.');
    if (!(await this.getOne('open_checkouts', emp.registration))) throw new Error('A pasta não está registrada como retirada.');
    const now = Date.now();
    const obs = observation?.trim() || null;
    await this.deleteOne('open_checkouts', emp.registration);
    await this.addOne('movements', {
      occurredAt: now,
      registration: emp.registration,
      employeeNameSnapshot: emp.name,
      action: 'DEVOLVIDA',
      previousCabinet: null,
      previousDrawer: null,
      newCabinet: emp.cabinetNumber,
      newDrawer: emp.drawerNumber,
      responsible,
      withdrawnBy: null,
      expectedReturnAt: null,
      observation: obs
    });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'MOVIMENTAÇÃO',
      registration: emp.registration,
      responsible,
      description: 'Pasta devolvida ao arquivo.'
    });
  }

  async getPendingFolders() {
    const all = await this.getEmployees();
    return all
      .filter((e) => e.currentStatus === 'ATIVO' && !e.folderCreated)
      .sort((a, b) => (b.admissionDate || '').localeCompare(a.admissionDate || '') || a.name.localeCompare(b.name, 'pt-BR'));
  }

  async markFolderCreated(employee, responsible) {
    const now = Date.now();
    const drawers = await this.getDrawers();
    const suggested = drawers.find((d) => d.status === 'EM USO' && drawerContains(d, employee.registration));
    await this.putOne('employees', {
      ...employee,
      cabinetNumber: suggested ? suggested.cabinetNumber : null,
      drawerNumber: suggested ? suggested.drawerNumber : null,
      folderRange: suggested ? suggested.rangeLabel : 'Fora dos intervalos',
      folderCreated: true,
      updatedAt: now,
      updateSource: 'CADASTRO MANUAL'
    });
    await this.addOne('movements', {
      occurredAt: now,
      registration: employee.registration,
      employeeNameSnapshot: employee.name,
      action: 'PASTA CRIADA',
      previousCabinet: null,
      previousDrawer: null,
      newCabinet: suggested ? suggested.cabinetNumber : null,
      newDrawer: suggested ? suggested.drawerNumber : null,
      responsible,
      withdrawnBy: null,
      expectedReturnAt: null,
      observation: null
    });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'PASTA',
      registration: employee.registration,
      responsible,
      description: 'Pasta física marcada como criada.'
    });
  }

  async previewBatchAssignment(raw) {
    const tokens = String(raw || '').split(/[\s,;]+/).filter(Boolean);
    const seen = new Set();
    const duplicates = [];
    const invalid = [];
    const normalized = [];
    tokens.forEach((tok) => {
      const res = normalizeRegistration(tok);
      if (res.kind === 'valid') {
        if (seen.has(res.value)) duplicates.push(res.value);
        else { seen.add(res.value); normalized.push(res.value); }
      } else if (res.kind === 'invalid') {
        invalid.push(tok);
      }
    });
    const allEmps = await this.getAll('employees');
    const byReg = new Map(allEmps.map((e) => [e.registration, e]));
    const notFound = normalized.filter((r) => !byReg.has(r));
    const found = normalized.map((r) => byReg.get(r)).filter(Boolean);
    const alreadyCreated = found.filter((e) => e.folderCreated).map((e) => e.registration);
    const candidates = found.filter((e) => !e.folderCreated && e.currentStatus === 'ATIVO');
    const drawers = await this.getDrawers();
    const occupancy = await this.getDrawerOccupancyMap();
    const withoutRange = [];
    const grouped = new Map();
    candidates.forEach((emp) => {
      const d = drawers.find((dr) => dr.status === 'EM USO' && drawerContains(dr, emp.registration));
      if (!d) withoutRange.push(emp.registration);
      else {
        const key = `${d.cabinetNumber}:${d.drawerNumber}`;
        if (!grouped.has(key)) grouped.set(key, { drawer: d, list: [] });
        grouped.get(key).list.push(emp);
      }
    });
    const destinations = Array.from(grouped.values()).map(({ drawer, list }) => ({
      cabinet: drawer.cabinetNumber,
      drawer: drawer.drawerNumber,
      range: drawer.rangeLabel,
      currentCount: (occupancy.get(`${drawer.cabinetNumber}:${drawer.drawerNumber}`)?.confirmed) || 0,
      capacity: drawer.capacity,
      registrations: list.map((e) => e.registration).sort(compareRegistrations)
    })).sort((a, b) => (a.cabinet - b.cabinet) || (a.drawer - b.drawer));
    const assigned = new Set(destinations.flatMap((d) => d.registrations));
    return {
      validEmployees: candidates.filter((e) => assigned.has(e.registration)),
      destinations,
      duplicates,
      notFound,
      invalid,
      alreadyCreated,
      withoutRange
    };
  }

  async confirmBatchAssignment(preview, responsible) {
    if (!preview.validEmployees.length) throw new Error('Nenhum colaborador válido para confirmar.');
    const byId = new Map(preview.validEmployees.map((e) => [e.registration, e]));
    const drawers = await this.getDrawers();
    const occupancy = await this.getDrawerOccupancyMap();
    for (const dest of preview.destinations) {
      const drawer = drawers.find((d) => d.cabinetNumber === dest.cabinet && d.drawerNumber === dest.drawer);
      if (!drawer) throw new Error('Destino não encontrado no mapa físico.');
      const cur = occupancy.get(`${dest.cabinet}:${dest.drawer}`)?.confirmed || 0;
      if (cur + dest.registrations.length > drawer.capacity) {
        throw new Error(`Armário ${drawer.cabinetNumber}, gaveta ${drawer.drawerNumber} não possui capacidade para todo o lote.`);
      }
    }
    const now = Date.now();
    let changed = 0;
    for (const dest of preview.destinations) {
      for (const reg of dest.registrations) {
        const emp = byId.get(reg);
        await this.putOne('employees', {
          ...emp,
          cabinetNumber: dest.cabinet,
          drawerNumber: dest.drawer,
          folderRange: dest.range,
          folderCreated: true,
          updatedAt: now,
          updateSource: 'ARQUIVAMENTO EM LOTE'
        });
        await this.addOne('movements', {
          occurredAt: now,
          registration: reg,
          employeeNameSnapshot: emp.name,
          action: 'PASTA CRIADA',
          previousCabinet: emp.cabinetNumber,
          previousDrawer: emp.drawerNumber,
          newCabinet: dest.cabinet,
          newDrawer: dest.drawer,
          responsible,
          withdrawnBy: null,
          expectedReturnAt: null,
          observation: `Inclusão simultânea confirmada. Intervalo: ${dest.range}.`
        });
        await this.addOne('audit_events', {
          createdAt: now,
          category: 'PASTA',
          registration: reg,
          responsible,
          description: `Pasta criada em lote no armário ${dest.cabinet}, gaveta ${dest.drawer}, intervalo ${dest.range}.`
        });
        changed++;
      }
    }
    return changed;
  }

  /* ---------- Users ---------- */
  async getActiveUsers() {
    const all = await this.getAll('local_users');
    return all.filter((u) => u.active).sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
  }

  async addLocalUser(name, role, pinSalt, pinHash) {
    if (!name || name.trim().length < 3) throw new Error('Informe o nome do usuário (mín. 3 letras).');
    if (!['OPERADOR', 'AUDITOR', 'APROVADOR', 'ADMINISTRADOR'].includes(role)) throw new Error('Perfil inválido.');
    return this.addOne('local_users', {
      displayName: name.trim(),
      role,
      pinSalt,
      pinHash,
      active: true,
      createdAt: Date.now(),
      lastLoginAt: null
    });
  }

  async updateLocalUser(user) {
    if (!user.displayName || user.displayName.trim().length < 3) throw new Error('Informe o nome do usuário.');
    await this.putOne('local_users', { ...user, displayName: user.displayName.trim() });
  }

  async deactivateLocalUser(userId) {
    const user = await this.getOne('local_users', userId);
    if (user) await this.putOne('local_users', { ...user, active: false });
  }

  async markUserLogin(userId) {
    const user = await this.getOne('local_users', userId);
    if (user) await this.putOne('local_users', { ...user, lastLoginAt: Date.now() });
  }

  /* ---------- Audits ---------- */
  async getAuditSessions() {
    const all = await this.getAll('audit_sessions');
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }

  async getAuditSession(id) {
    return this.getOne('audit_sessions', Number(id));
  }

  async getAuditItems(auditId) {
    const all = await this.getAll('audit_items');
    return all
      .filter((i) => i.auditId === Number(auditId))
      .sort((a, b) =>
        ((a.expectedCabinet ?? 999999) - (b.expectedCabinet ?? 999999)) ||
        ((a.expectedDrawer ?? 999999) - (b.expectedDrawer ?? 999999)) ||
        compareRegistrations(a.registration, b.registration)
      );
  }

  async getAuditFindings(auditId) {
    const all = await this.getAll('audit_findings');
    return all.filter((f) => f.auditId === Number(auditId)).sort((a, b) => b.createdAt - a.createdAt);
  }

  async startAudit({ title, scopeType, cabinet, drawer, sampleSize, auditor, sector = 'DHO FSA', auditDate = null }) {
    const now = Date.now();
    const d = new Date(now);
    const pad = (n) => String(n).padStart(2, '0');
    const code = `AUD-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const cleanSector = sector?.trim() || 'DHO FSA';
    const cleanDate = auditDate?.trim() || `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    const allEmps = await this.getAll('employees');
    const located = allEmps.filter((e) => e.cabinetNumber != null && e.drawerNumber != null);
    let scoped = [];
    if (scopeType === 'ARMÁRIO') scoped = located.filter((e) => e.cabinetNumber === cabinet);
    else if (scopeType === 'GAVETA') scoped = located.filter((e) => e.cabinetNumber === cabinet && e.drawerNumber === drawer);
    else if (scopeType === 'AMOSTRA') {
      const copy = [...located];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      scoped = copy.slice(0, Math.min(Math.max(1, sampleSize || 30), copy.length));
    } else if (scopeType === 'RETIRADAS') {
      const checkouts = await this.getOpenCheckoutsMap();
      scoped = allEmps.filter((e) => checkouts.has(e.registration));
    } else if (scopeType === 'COM_RETIRADA') {
      scoped = [];
    } else {
      scoped = located;
    }

    scoped.sort((a, b) =>
      ((a.cabinetNumber ?? 999999) - (b.cabinetNumber ?? 999999)) ||
      ((a.drawerNumber ?? 999999) - (b.drawerNumber ?? 999999)) ||
      compareRegistrations(a.registration, b.registration)
    );

    if (scopeType !== 'COM_RETIRADA' && scoped.length === 0) {
      throw new Error('Nenhuma pasta localizada para o escopo informado.');
    }

    const ranges = [...new Set(scoped.map((e) => e.folderRange).filter(Boolean))];
    const sessionId = await this.addOne('audit_sessions', {
      code,
      title: title?.trim() || `Auditoria ${cleanDate} (${cleanSector})`,
      sector: cleanSector,
      scopeType,
      cabinetNumber: cabinet || null,
      drawerNumber: drawer || null,
      rangeLabel: ranges.length === 1 ? ranges[0] : null,
      auditorName: auditor,
      startedAt: now,
      updatedAt: now,
      completedAt: null,
      status: 'EM ANDAMENTO',
      expectedCount: scoped.length,
      verifiedCount: 0,
      compliantCount: 0,
      discrepancyCount: 0,
      notes: null,
      reportRevision: 1,
      auditDate: cleanDate
    });

    if (scoped.length > 0) {
      const db = await this.db();
      const tx = db.transaction('audit_items', 'readwrite');
      const store = tx.objectStore('audit_items');
      scoped.forEach((emp) => {
        store.add({
          auditId: sessionId,
          registration: emp.registration,
          employeeName: emp.name,
          expectedCabinet: emp.cabinetNumber,
          expectedDrawer: emp.drawerNumber,
          expectedRange: emp.folderRange,
          result: 'PENDENTE',
          observation: null,
          verifiedAt: null,
          verifiedBy: null,
          withdrawnInAudit: scopeType === 'RETIRADAS',
          returnedAt: null
        });
      });
      await txDone(tx);
    }

    await this.addOne('audit_events', {
      createdAt: now,
      category: 'AUDITORIA',
      registration: null,
      responsible: auditor,
      description: `Auditoria iniciada (${cleanDate} • ${cleanSector}) com ${scoped.length} pastas.`
    });
    return sessionId;
  }

  async withdrawInAudit(auditId, registrationRaw, withdrawnBy, observation, auditor) {
    const norm = normalizeRegistration(registrationRaw);
    if (norm.kind !== 'valid') throw new Error('Matrícula inválida.');
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    if (session.status === 'ENCERRADA') throw new Error('A auditoria já foi encerrada.');
    const emp = await this.getEmployee(norm.value);
    if (!emp) throw new Error('Colaborador não cadastrado no banco local.');

    const now = Date.now();
    const who = withdrawnBy?.trim() || auditor;
    const note = `Retirada na auditoria ${session.title}${observation?.trim() ? ` — ${observation.trim()}` : ''}`;
    if (!(await this.getOne('open_checkouts', emp.registration))) {
      await this.withdraw(emp.registration, who, auditor, note);
    }
    await this.recordConsultation(emp, 'Auditoria rápida');

    const items = await this.getAuditItems(auditId);
    const existing = items.find((i) => i.registration === emp.registration);
    const updated = {
      ...(existing || {
        auditId: Number(auditId),
        registration: emp.registration,
        employeeName: emp.name,
        expectedCabinet: emp.cabinetNumber,
        expectedDrawer: emp.drawerNumber,
        expectedRange: emp.folderRange
      }),
      result: 'PASTA_RETIRADA',
      observation: observation?.trim() || 'Retirada vinculada à auditoria',
      verifiedAt: now,
      verifiedBy: auditor,
      withdrawnInAudit: true,
      returnedAt: null
    };
    if (existing) await this.putOne('audit_items', updated);
    else await this.addOne('audit_items', updated);
    await this.refreshAuditStats(auditId, now);
  }

  async returnInAudit(auditId, registration, observation, auditor) {
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    const emp = await this.getEmployee(registration);
    if (!emp) throw new Error('Colaborador não encontrado.');
    const items = await this.getAuditItems(auditId);
    const existing = items.find((i) => i.registration === String(registration));
    if (!existing) throw new Error('Item não encontrado nesta auditoria.');

    const now = Date.now();
    const note = `Devolução ordenada da auditoria ${session.title}${observation?.trim() ? ` — ${observation.trim()}` : ''}`;
    if (await this.getOne('open_checkouts', emp.registration)) {
      await this.returnFolder(emp.registration, auditor, note);
    }
    await this.putOne('audit_items', {
      ...existing,
      result: (existing.result === 'PASTA_RETIRADA' || existing.result === 'PENDENTE') ? 'CORRETA' : existing.result,
      returnedAt: now,
      verifiedAt: now,
      verifiedBy: auditor,
      observation: observation?.trim() || existing.observation
    });
    await this.refreshAuditStats(auditId, now);
  }

  async withdrawBatchInAudit(auditId, rawInput, withdrawnBy, observation, auditor) {
    const parsed = parseRegistrationBatch(rawInput);
    if (!parsed.valid.length) throw new Error('Nenhuma matrícula válida encontrada.');
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    if (session.status === 'ENCERRADA') throw new Error('A auditoria já foi encerrada.');

    const [allEmps, existingItems, checkouts] = await Promise.all([
      this.getAll('employees'),
      this.getAuditItems(auditId),
      this.getOpenCheckoutsMap()
    ]);
    const byReg = new Map(allEmps.map((e) => [e.registration, e]));
    const itemByReg = new Map(existingItems.map((i) => [i.registration, i]));
    const now = Date.now();
    const who = withdrawnBy?.trim() || auditor;
    const cleanObs = observation?.trim() || null;
    const note = `Retirada em lote na auditoria ${session.title}${cleanObs ? ` — ${cleanObs}` : ''}`;

    let processedCount = 0;
    let notFoundCount = 0;
    const db = await this.db();
    const tx = db.transaction(['open_checkouts', 'movements', 'audit_events', 'audit_items', 'consultation_history'], 'readwrite');
    const coStore = tx.objectStore('open_checkouts');
    const movStore = tx.objectStore('movements');
    const audEvStore = tx.objectStore('audit_events');
    const itemStore = tx.objectStore('audit_items');
    const histStore = tx.objectStore('consultation_history');

    parsed.valid.forEach((reg, idx) => {
      const emp = byReg.get(reg);
      if (!emp) {
        notFoundCount++;
        return;
      }
      const ts = now + idx;
      if (!checkouts.has(reg)) {
        coStore.put({ registration: reg, withdrawnAt: ts, withdrawnBy: who, responsible: auditor, expectedReturnAt: null, observation: note });
        movStore.add({
          occurredAt: ts, registration: reg, employeeNameSnapshot: emp.name, action: 'RETIRADA',
          previousCabinet: emp.cabinetNumber, previousDrawer: emp.drawerNumber, newCabinet: null, newDrawer: null,
          responsible: auditor, withdrawnBy: who, expectedReturnAt: null, observation: note
        });
        audEvStore.add({
          createdAt: ts, category: 'MOVIMENTAÇÃO', registration: reg, responsible: auditor,
          description: `Pasta retirada em lote na auditoria ${session.code} por ${who}.`
        });
        checkouts.set(reg, true);
      }
      histStore.add({ registration: reg, employeeNameSnapshot: emp.name, consultedAt: ts, source: 'Auditoria rápida' });
      const existing = itemByReg.get(reg);
      const item = {
        ...(existing || {
          auditId: Number(auditId),
          registration: emp.registration,
          employeeName: emp.name,
          expectedCabinet: emp.cabinetNumber,
          expectedDrawer: emp.drawerNumber,
          expectedRange: emp.folderRange
        }),
        result: 'PASTA_RETIRADA',
        observation: cleanObs || 'Retirada vinculada à auditoria',
        verifiedAt: ts,
        verifiedBy: auditor,
        withdrawnInAudit: true,
        returnedAt: null
      };
      if (existing) itemStore.put(item);
      else itemStore.add(item);
      processedCount++;
    });

    await txDone(tx);
    await this.refreshAuditStats(auditId, now);
    return {
      processedCount,
      duplicateCount: parsed.duplicates.length,
      notFoundCount,
      invalidCount: parsed.invalid.length
    };
  }

  async verifyBatchInAudit(auditId, rawInput, result, observation, auditor) {
    const parsed = parseRegistrationBatch(rawInput);
    if (!parsed.valid.length) throw new Error('Nenhuma matrícula válida encontrada.');
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    if (session.status === 'ENCERRADA') throw new Error('A auditoria já foi encerrada.');

    const [allEmps, existingItems] = await Promise.all([
      this.getAll('employees'),
      this.getAuditItems(auditId)
    ]);
    const byReg = new Map(allEmps.map((e) => [e.registration, e]));
    const itemByReg = new Map(existingItems.map((i) => [i.registration, i]));
    const now = Date.now();
    const cleanObs = observation?.trim() || null;

    let processedCount = 0;
    let notFoundCount = 0;
    const db = await this.db();
    const tx = db.transaction(['audit_items', 'audit_findings', 'consultation_history'], 'readwrite');
    const itemStore = tx.objectStore('audit_items');
    const findStore = tx.objectStore('audit_findings');
    const histStore = tx.objectStore('consultation_history');

    parsed.valid.forEach((reg, idx) => {
      const emp = byReg.get(reg);
      if (!emp && result !== 'NÃO_CADASTRADA') {
        notFoundCount++;
        return;
      }
      const ts = now + idx;
      if (emp) {
        histStore.add({ registration: reg, employeeNameSnapshot: emp.name, consultedAt: ts, source: 'Auditoria rápida' });
      }
      const existing = itemByReg.get(reg);
      const base = existing || (emp ? {
        auditId: Number(auditId),
        registration: reg,
        employeeName: emp.name,
        expectedCabinet: emp.cabinetNumber,
        expectedDrawer: emp.drawerNumber,
        expectedRange: emp.folderRange,
        result: 'PENDENTE',
        withdrawnInAudit: false,
        returnedAt: null
      } : {
        auditId: Number(auditId),
        registration: reg,
        employeeName: 'NÃO CADASTRADA',
        expectedCabinet: null,
        expectedDrawer: null,
        expectedRange: null,
        result: 'PENDENTE',
        withdrawnInAudit: false,
        returnedAt: null
      });
      const effective = (!existing && result === 'CORRETA' && session.scopeType !== 'COM_RETIRADA') ? 'NÃO ESPERADA' : result;
      const updated = { ...base, result: effective, observation: cleanObs, verifiedAt: ts, verifiedBy: auditor };
      if (existing) itemStore.put(updated);
      else itemStore.add(updated);

      if (effective !== 'CORRETA' && base.result === 'PENDENTE') {
        findStore.add({
          auditId: Number(auditId),
          registration: reg,
          classification: 'NÃO CONFORMIDADE',
          description: effective.replace(/_/g, ' '),
          objectiveEvidence: cleanObs || 'Resultado registrado durante conferência física em lote.',
          responsible: null,
          dueDate: null,
          correction: null,
          rootCause: null,
          correctiveAction: null,
          effectiveness: null,
          status: 'ABERTO',
          createdAt: ts,
          closedAt: null
        });
      }
      processedCount++;
    });

    await txDone(tx);
    await this.refreshAuditStats(auditId, now);
    return {
      processedCount,
      duplicateCount: parsed.duplicates.length,
      notFoundCount,
      invalidCount: parsed.invalid.length
    };
  }

  async verifyAuditItem(auditId, registrationRaw, result, observation, auditor) {
    const norm = normalizeRegistration(registrationRaw);
    if (norm.kind !== 'valid') throw new Error('Matrícula inválida.');
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    if (session.status === 'ENCERRADA') throw new Error('A auditoria já foi encerrada.');
    const emp = await this.getEmployee(norm.value);
    if (emp) await this.recordConsultation(emp, 'Auditoria rápida');

    const items = await this.getAuditItems(auditId);
    const existing = items.find((i) => i.registration === norm.value);
    const now = Date.now();
    const base = existing || (emp ? {
      auditId: Number(auditId),
      registration: norm.value,
      employeeName: emp.name,
      expectedCabinet: emp.cabinetNumber,
      expectedDrawer: emp.drawerNumber,
      expectedRange: emp.folderRange,
      result: 'PENDENTE',
      withdrawnInAudit: false,
      returnedAt: null
    } : {
      auditId: Number(auditId),
      registration: norm.value,
      employeeName: 'NÃO CADASTRADA',
      expectedCabinet: null,
      expectedDrawer: null,
      expectedRange: null,
      result: 'PENDENTE',
      withdrawnInAudit: false,
      returnedAt: null
    });
    const effective = (!existing && result === 'CORRETA') ? 'NÃO ESPERADA' : result;
    const updated = { ...base, result: effective, observation: observation?.trim() || null, verifiedAt: now, verifiedBy: auditor };
    if (existing) await this.putOne('audit_items', updated);
    else await this.addOne('audit_items', updated);

    if (effective !== 'CORRETA' && base.result === 'PENDENTE') {
      await this.addOne('audit_findings', {
        auditId: Number(auditId),
        registration: norm.value,
        classification: 'NÃO CONFORMIDADE',
        description: effective.replace(/_/g, ' '),
        objectiveEvidence: observation?.trim() || 'Resultado registrado durante conferência física.',
        responsible: null,
        dueDate: null,
        correction: null,
        rootCause: null,
        correctiveAction: null,
        effectiveness: null,
        status: 'ABERTO',
        createdAt: now,
        closedAt: null
      });
    }
    await this.refreshAuditStats(auditId, now);
  }

  async completeAudit(auditId, auditor) {
    const now = Date.now();
    await this.refreshAuditStats(auditId, now);
    const session = await this.getAuditSession(auditId);
    if (!session) throw new Error('Auditoria não encontrada.');
    await this.putOne('audit_sessions', { ...session, status: 'ENCERRADA', completedAt: now, updatedAt: now });
    await this.addOne('audit_events', {
      createdAt: now,
      category: 'AUDITORIA',
      registration: null,
      responsible: auditor,
      description: `Auditoria ${session.code} encerrada com ${session.verifiedCount}/${session.expectedCount} verificações.`
    });
  }

  async saveFinding(finding) {
    await this.putOne('audit_findings', finding);
    const session = await this.getAuditSession(finding.auditId);
    if (session && session.status === 'ENCERRADA') {
      await this.putOne('audit_sessions', { ...session, reportRevision: (session.reportRevision || 1) + 1, updatedAt: Date.now() });
    }
  }

  async refreshAuditStats(auditId, now = Date.now()) {
    const session = await this.getAuditSession(auditId);
    if (!session) return;
    const items = await this.getAuditItems(auditId);
    const expected = session.scopeType === 'COM_RETIRADA' ? items.length : Math.max(session.expectedCount, items.length);
    const verified = items.filter((i) => i.result !== 'PENDENTE').length;
    const compliant = items.filter((i) => i.result === 'CORRETA').length;
    const discrepancy = items.filter((i) => i.result !== 'PENDENTE' && i.result !== 'CORRETA').length;
    await this.putOne('audit_sessions', {
      ...session,
      updatedAt: now,
      expectedCount: expected,
      verifiedCount: verified,
      compliantCount: compliant,
      discrepancyCount: discrepancy
    });
  }

  /* ---------- Import History & Undo ---------- */
  async getImportBatches() {
    const all = await this.getAll('import_batches');
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async getImportedHashes() {
    const batches = await this.getAll('import_batches');
    const set = new Set();
    batches.forEach((b) => {
      if (b.activeHash) set.add(b.activeHash);
      if (b.terminatedHash) set.add(b.terminatedHash);
    });
    return set;
  }

  async confirmImport(preview, responsible) {
    const now = Date.now();
    const active = new Map(preview.activeRecords.map((r) => [r.registration, r]));
    const terminated = new Map(preview.terminatedRecords.map((r) => [r.registration, r]));
    const ids = [...new Set([...active.keys(), ...terminated.keys()])];
    const existingList = await this.getAll('employees');
    const existing = new Map(existingList.map((e) => [e.registration, e]));
    const drawers = await this.getDrawers();

    const batchId = await this.addOne('import_batches', {
      activeFileName: preview.activeFileName,
      activeHash: preview.activeHash,
      terminatedFileName: preview.terminatedFileName,
      terminatedHash: preview.terminatedHash,
      createdAt: now,
      confirmedAt: now,
      totalRead: preview.totalRead,
      newCount: preview.newRecords,
      updatedCount: preview.updatedRecords,
      unchangedCount: preview.unchangedRecords,
      terminatedCount: preview.newlyTerminated,
      conflictCount: preview.conflicts,
      duplicateCount: preview.duplicates,
      ignoredCount: preview.ignored,
      status: 'CONFIRMADA'
    });

    const db = await this.db();
    const tx = db.transaction(['employees', 'import_changes', 'employment_events', 'audit_events'], 'readwrite');
    const empStore = tx.objectStore('employees');
    const changeStore = tx.objectStore('import_changes');
    const eventStore = tx.objectStore('employment_events');
    const auditStore = tx.objectStore('audit_events');

    existingList.filter((e) => e.updateSource === 'DADOS DE DEMONSTRAÇÃO').forEach((e) => empStore.delete(e.registration));

    ids.forEach((id) => {
      const activeRow = active.get(id);
      const termRow = terminated.get(id);
      const source = activeRow || termRow;
      const old = existing.get(id);
      const isActive = Boolean(activeRow);
      const suggested = drawers.find((d) => d.status === 'EM USO' && drawerContains(d, id));

      changeStore.add({
        batchId,
        registration: id,
        previousEmployeeJson: old ? JSON.stringify(old) : null
      });

      empStore.put({
        registration: id,
        name: source.name,
        admissionDate: source.admissionDate,
        jobTitle: source.jobTitle,
        currentStatus: isActive ? 'ATIVO' : 'DESLIGADO',
        currentSituation: isActive ? 'Ativo' : source.situation,
        terminationDate: isActive ? null : source.terminationDate,
        terminationReason: isActive ? null : source.terminationReason,
        cabinetNumber: old?.cabinetNumber ?? suggested?.cabinetNumber ?? null,
        drawerNumber: old?.drawerNumber ?? suggested?.drawerNumber ?? null,
        folderRange: (old?.folderRange && old.folderRange !== 'Fora dos intervalos') ? old.folderRange : (suggested?.rangeLabel || 'Fora dos intervalos'),
        folderCreated: old?.folderCreated ?? false,
        notes: old?.notes ?? null,
        updatedAt: now,
        updateSource: isActive ? 'IMPORTAÇÃO ORGÂNICO' : 'IMPORTAÇÃO DESLIGADOS'
      });

      if (termRow && (old?.currentStatus !== 'DESLIGADO' || isActive)) {
        eventStore.add({
          registration: id,
          eventType: isActive ? 'DESLIGAMENTO HISTÓRICO / CONFLITO' : 'DESLIGAMENTO',
          eventDate: termRow.terminationDate,
          situation: termRow.situation,
          reason: termRow.terminationReason,
          sourceImportId: batchId,
          recordedAt: now
        });
      }
    });

    auditStore.add({
      createdAt: now,
      category: 'IMPORTAÇÃO',
      registration: null,
      responsible,
      description: `Importação confirmada: ${preview.totalRead} registros lidos.`
    });

    await txDone(tx);
    return batchId;
  }

  async undoLastImport(responsible) {
    const batches = (await this.getAll('import_batches'))
      .filter((b) => b.status === 'CONFIRMADA')
      .sort((a, b) => (b.confirmedAt || 0) - (a.confirmedAt || 0));
    const batch = batches[0];
    if (!batch || !batch.confirmedAt) throw new Error('Não existe importação confirmada para desfazer.');
    const audits = await this.getAll('audit_events');
    const dependent = audits.filter((a) => a.createdAt > batch.confirmedAt && a.category !== 'IMPORTAÇÃO').length;
    if (dependent > 0) throw new Error('Existem alterações posteriores dependentes. Restaure um backup em vez de desfazer.');

    const changes = (await this.getAll('import_changes')).filter((c) => c.batchId === batch.id);
    const db = await this.db();
    const tx = db.transaction(['employees', 'import_batches', 'audit_events'], 'readwrite');
    const empStore = tx.objectStore('employees');
    changes.forEach((c) => {
      if (!c.previousEmployeeJson) empStore.delete(c.registration);
      else empStore.put(JSON.parse(c.previousEmployeeJson));
    });
    tx.objectStore('import_batches').put({ ...batch, status: 'DESFEITA' });
    tx.objectStore('audit_events').add({
      createdAt: Date.now(),
      category: 'IMPORTAÇÃO',
      registration: null,
      responsible,
      description: `Última importação desfeita com ${changes.length} registros restaurados.`
    });
    await txDone(tx);
    return changes.length;
  }
}
