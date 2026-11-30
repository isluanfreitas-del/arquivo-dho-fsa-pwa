import { STORES } from './db.js';

const MAGIC = new Uint8Array([0x41, 0x53, 0x42, 0x31]); // "ASB1"

async function deriveAesKey(password, salt) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAsbPayload(jsonObject, password) {
  if (!password || password.length < 8) {
    throw new Error('A senha do backup deve ter pelo menos 8 caracteres.');
  }
  const plainBytes = new TextEncoder().encode(JSON.stringify(jsonObject));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, plainBytes);
  const cipherBytes = new Uint8Array(cipherBuffer);

  const out = new Uint8Array(4 + 16 + 12 + cipherBytes.length);
  out.set(MAGIC, 0);
  out.set(salt, 4);
  out.set(iv, 20);
  out.set(cipherBytes, 32);
  return out;
}

export async function decryptAsbPayload(bytes, password) {
  if (!password || password.length < 8) {
    throw new Error('Informe a senha usada na criação do backup.');
  }
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length <= 32 || data[0] !== 0x41 || data[1] !== 0x53 || data[2] !== 0x42 || data[3] !== 0x31) {
    throw new Error('Arquivo não reconhecido como backup do Arquivo DHO FSA (.asb).');
  }
  const salt = data.slice(4, 20);
  const iv = data.slice(20, 32);
  const ciphertext = data.slice(32);
  const key = await deriveAesKey(password, salt);
  let plainBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, ciphertext);
  } catch {
    throw new Error('Senha incorreta ou arquivo de backup corrompido.');
  }
  return JSON.parse(new TextDecoder('utf-8').decode(plainBuffer));
}

export async function createEncryptedBackupBytes(repo, password) {
  const [
    employees, drawers, movements, checkouts, users,
    auditSessions, auditItems, auditFindings, attention, consultationHistory, employeeMarks
  ] = await Promise.all([
    repo.getAll('employees'),
    repo.getAll('drawers'),
    repo.getAll('movements'),
    repo.getAll('open_checkouts'),
    repo.getActiveUsers(),
    repo.getAll('audit_sessions'),
    repo.getAll('audit_items'),
    repo.getAll('audit_findings'),
    repo.getAll('attention_marks'),
    repo.getAll('consultation_history'),
    repo.getAll('employee_marks')
  ]);

  const payload = {
    format: 'ArquivoSeguroBackup',
    version: 4,
    createdAt: new Date().toISOString(),
    employees,
    drawers,
    movements,
    checkouts,
    users,
    auditSessions,
    auditItems,
    auditFindings,
    attention,
    consultationHistory,
    employeeMarks
  };

  return encryptAsbPayload(payload, password);
}

export async function restoreEncryptedBackupBytes(repo, bytes, password, operator = 'Operador local') {
  const payload = await decryptAsbPayload(bytes, password);
  const version = Number(payload.version);
  if (payload.format !== 'ArquivoSeguroBackup' || !(version >= 1 && version <= 4)) {
    throw new Error('Backup incompatível.');
  }

  const employees = (payload.employees || []).map((e) => ({
    registration: String(e.registration),
    name: String(e.name),
    admissionDate: e.admissionDate ?? null,
    jobTitle: e.jobTitle ?? null,
    currentStatus: String(e.currentStatus),
    currentSituation: e.currentSituation ?? null,
    terminationDate: e.terminationDate ?? null,
    terminationReason: e.terminationReason ?? null,
    cabinetNumber: e.cabinetNumber ?? null,
    drawerNumber: e.drawerNumber ?? null,
    folderRange: e.folderRange ?? null,
    folderCreated: Boolean(e.folderCreated),
    notes: e.notes ?? null,
    updatedAt: Number(e.updatedAt) || Date.now(),
    updateSource: String(e.updateSource || 'BACKUP')
  }));

  const uniqueRegs = new Set(employees.map((e) => e.registration));
  if (uniqueRegs.size !== employees.length) {
    throw new Error('Backup inválido: matrículas duplicadas.');
  }

  const drawers = payload.drawers || [];
  const movements = payload.movements || [];
  const checkouts = payload.checkouts || [];
  const users = version >= 2 ? (payload.users || []) : [];
  const auditSessions = version >= 2 ? (payload.auditSessions || []).map((a) => ({ ...a, auditDate: a.auditDate ?? null })) : [];
  const auditItems = version >= 2 ? (payload.auditItems || []).map((i) => ({ ...i, withdrawnInAudit: Boolean(i.withdrawnInAudit), returnedAt: i.returnedAt ?? null })) : [];
  const auditFindings = version >= 2 ? (payload.auditFindings || []) : [];
  const attention = version >= 3 ? (payload.attention || []) : [];
  const consultationHistory = version >= 3 ? (payload.consultationHistory || []) : [];
  const employeeMarks = version >= 4 ? (payload.employeeMarks || []) : [];

  const db = await repo.db();
  const tx = db.transaction(STORES, 'readwrite');
  STORES.forEach((name) => tx.objectStore(name).clear());

  drawers.forEach((d) => tx.objectStore('drawers').put(d));
  employees.forEach((e) => tx.objectStore('employees').put(e));
  movements.forEach((m) => tx.objectStore('movements').put(m));
  checkouts.forEach((c) => tx.objectStore('open_checkouts').put(c));
  users.forEach((u) => tx.objectStore('local_users').put(u));
  auditSessions.forEach((s) => tx.objectStore('audit_sessions').put(s));
  auditItems.forEach((i) => tx.objectStore('audit_items').put(i));
  auditFindings.forEach((f) => tx.objectStore('audit_findings').put(f));
  attention.forEach((a) => tx.objectStore('attention_marks').put(a));
  consultationHistory.forEach((h) => tx.objectStore('consultation_history').put(h));
  employeeMarks.forEach((m) => tx.objectStore('employee_marks').put(m));
  tx.objectStore('audit_events').add({
    createdAt: Date.now(),
    category: 'BACKUP',
    registration: null,
    responsible: operator,
    description: `Backup .asb v${version} restaurado com confirmação (${employees.length} colaboradores).`
  });

  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restauração cancelada.'));
  });
  return { version, employeeCount: employees.length };
}
