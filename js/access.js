const SETTINGS_KEY = 'arquivo_dho_fsa_settings_v2';

export function getSettings() {
  const defaults = {
    responsible: 'Operador local',
    capacity: 300,
    dark: false,
    touchAnimation: true,
    touchSound: true,
    touchHaptic: true,
    pinEnabled: false,
    lockMinutes: 5,
    sessionUserId: null,
    sessionUserName: null,
    sessionUserRole: 'ADMINISTRADOR',
    lastAuthAt: 0,
    backgroundAt: 0
  };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

export function saveSettings(partial) {
  const merged = { ...getSettings(), ...partial };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  return merged;
}

export function getCurrentOperator() {
  const s = getSettings();
  return s.sessionUserName || s.responsible || 'Operador local';
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function derivePinHash(pinStr, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pinStr), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 120000, hash: 'SHA-256' },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export class AccessManager {
  constructor(repo) {
    this.repo = repo;
  }

  get isPinEnabled() { return Boolean(getSettings().pinEnabled); }
  get lockMinutes() { return Math.min(120, Math.max(1, Number(getSettings().lockMinutes) || 5)); }
  get currentRole() { return getSettings().sessionUserRole || 'ADMINISTRADOR'; }

  async createUser(name, role, pin) {
    if (!/^\d{4,12}$/.test(pin)) throw new Error('O PIN deve conter de 4 a 12 números.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derivePinHash(pin, salt);
    return this.repo.addLocalUser(name, role, bytesToBase64(salt), bytesToBase64(hash));
  }

  async updateUser(user, newName, newRole, newPin) {
    const activeUsers = await this.repo.getActiveUsers();
    if (this.isPinEnabled && user.role === 'ADMINISTRADOR' && newRole !== 'ADMINISTRADOR') {
      const otherAdmins = activeUsers.filter((u) => u.id !== user.id && u.role === 'ADMINISTRADOR').length;
      if (otherAdmins === 0) throw new Error('Mantenha ao menos um Administrador ativo enquanto o PIN estiver ativado.');
    }
    const updated = { ...user, displayName: newName.trim(), role: newRole };
    if (newPin && newPin.trim().length > 0) {
      if (!/^\d{4,12}$/.test(newPin.trim())) throw new Error('O PIN deve conter de 4 a 12 números.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const hash = await derivePinHash(newPin.trim(), salt);
      updated.pinSalt = bytesToBase64(salt);
      updated.pinHash = bytesToBase64(hash);
    }
    return this.repo.updateLocalUser(updated);
  }

  async deactivateUser(user) {
    const activeUsers = await this.repo.getActiveUsers();
    if (this.isPinEnabled) {
      if (activeUsers.length <= 1) throw new Error('Desative o PIN antes de remover o último usuário.');
      if (user.role === 'ADMINISTRADOR') {
        const otherAdmins = activeUsers.filter((u) => u.id !== user.id && u.role === 'ADMINISTRADOR').length;
        if (otherAdmins === 0) throw new Error('Mantenha ao menos um Administrador ativo enquanto o PIN estiver ativado.');
      }
    }
    return this.repo.deactivateLocalUser(user.id);
  }

  async authenticate(user, pin) {
    const salt = base64ToBytes(user.pinSalt);
    const expected = base64ToBytes(user.pinHash);
    const actual = await derivePinHash(String(pin || ''), salt);
    const ok = timingSafeEqual(expected, actual);
    if (ok) {
      saveSettings({
        sessionUserId: user.id,
        sessionUserName: user.displayName,
        sessionUserRole: user.role,
        lastAuthAt: Date.now(),
        backgroundAt: 0
      });
      await this.repo.markUserLogin(user.id);
    }
    return ok;
  }

  markBackground() {
    saveSettings({ backgroundAt: Date.now() });
  }

  shouldLock() {
    const s = getSettings();
    if (!s.pinEnabled) return false;
    if (!s.lastAuthAt) return true;
    return s.backgroundAt > 0 && (Date.now() - s.backgroundAt) >= this.lockMinutes * 60000;
  }

  clearSession() {
    saveSettings({ sessionUserId: null, sessionUserName: null, sessionUserRole: 'ADMINISTRADOR', lastAuthAt: 0 });
  }
}
