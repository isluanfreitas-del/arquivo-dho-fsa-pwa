import { getSettings, getCurrentOperator } from './access.js';
import { PRESET_CLASSIFICATIONS } from './domain.js';

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('pt-BR');
}

export function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function todayBr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function todayShortBr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

let audioCtx = null;
export function performFeedback() {
  const s = getSettings();
  if (s.touchHaptic && typeof navigator !== 'undefined' && navigator.vibrate) {
    try { navigator.vibrate(12); } catch {}
  }
  if (s.touchSound && typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 620;
      gain.gain.value = 0.03;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.035);
    } catch {}
  }
}

export function closeModal() {
  const root = document.getElementById('modalRoot');
  if (!root) return;
  root.classList.add('hidden');
  root.innerHTML = '';
}

export function openModal({ title, message = '', bodyHtml = '', actions = [], cancelable = true, onMount = null }) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `
    <div class="modal-sheet">
      <h3 class="modal-title">${esc(title)}</h3>
      ${message ? `<p class="modal-msg">${esc(message)}</p>` : ''}
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-actions"></div>
    </div>
  `;
  const actionsWrap = root.querySelector('.modal-actions');
  actions.forEach((act) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn btn-sm ${act.variant || ''}`;
    btn.textContent = act.label;
    btn.addEventListener('click', async () => {
      performFeedback();
      if (act.onClick) {
        const keepOpen = await act.onClick(root.querySelector('.modal-sheet'));
        if (keepOpen === false) return;
      }
      if (act.close !== false) closeModal();
    });
    actionsWrap.appendChild(btn);
  });

  root.onclick = (e) => {
    if (cancelable && e.target === root) closeModal();
  };

  root.classList.remove('hidden');
  if (onMount) onMount(root.querySelector('.modal-sheet'));
}

export function attachLongPress(el, callback) {
  let timer = null;
  let triggered = false;
  el.addEventListener('touchstart', () => {
    triggered = false;
    timer = setTimeout(() => {
      triggered = true;
      performFeedback();
      callback();
    }, 480);
  }, { passive: true });
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener('touchend', cancel);
  el.addEventListener('touchmove', cancel);
  el.addEventListener('touchcancel', cancel);
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    callback();
  });
  return () => triggered;
}

export function showEmployeeMarkModal({ repo, registration, employeeName, currentMark, onOpenProfile = null, onSaved = null }) {
  const presetsHtml = PRESET_CLASSIFICATIONS.map(
    (p) => `<button type="button" class="chip preset-btn" data-val="${esc(p)}">${esc(p)}</button>`
  ).join('');

  openModal({
    title: 'Classificação e observação',
    message: `${employeeName}\nMatrícula ${registration}`,
    bodyHtml: `
      <label class="switch-row">
        <span>Marcar como encontrada / concluída</span>
        <input id="markCheck" type="checkbox" ${currentMark?.checked ? 'checked' : ''} />
      </label>
      <div class="field-group">
        <span class="field-label">Classificações rápidas:</span>
        <div class="chips-row">${presetsHtml}</div>
      </div>
      <div class="field-group">
        <label class="field-label" for="markClass">Classificação (ou personalizada)</label>
        <input id="markClass" class="input" placeholder="Ex.: Encontrada, Pendente, Sem pasta..." value="${esc(currentMark?.classification || '')}" />
      </div>
      <div class="field-group">
        <label class="field-label" for="markObs">Observação manual</label>
        <textarea id="markObs" class="textarea" placeholder="Observação opcional">${esc(currentMark?.observation || '')}</textarea>
      </div>
      ${onOpenProfile ? `<button id="markOpenProfile" type="button" class="btn btn-ghost btn-block btn-sm">Abrir ficha completa do colaborador</button>` : ''}
    `,
    onMount: (sheet) => {
      const checkEl = sheet.querySelector('#markCheck');
      const classEl = sheet.querySelector('#markClass');
      sheet.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          performFeedback();
          const val = btn.dataset.val;
          classEl.value = val;
          if (val === 'Encontrada' || val === 'Concluída') checkEl.checked = true;
          if (val === 'Pendente' || val === 'Sem pasta') checkEl.checked = false;
        });
      });
      const openBtn = sheet.querySelector('#markOpenProfile');
      if (openBtn && onOpenProfile) {
        openBtn.addEventListener('click', () => {
          closeModal();
          onOpenProfile();
        });
      }
    },
    actions: [
      {
        label: 'Limpar',
        variant: 'btn-danger-outline',
        onClick: async () => {
          await repo.clearEmployeeMark(registration);
          showToast('Marcação removida.');
          if (onSaved) await onSaved(null);
        }
      },
      { label: 'Cancelar', variant: 'btn-outline' },
      {
        label: 'Salvar',
        onClick: async (sheet) => {
          const checked = sheet.querySelector('#markCheck').checked;
          const classification = sheet.querySelector('#markClass').value;
          const observation = sheet.querySelector('#markObs').value;
          const saved = await repo.saveEmployeeMark(registration, checked, classification, observation, getCurrentOperator());
          showToast('Classificação e observação salvas.');
          if (onSaved) await onSaved(saved);
        }
      }
    ]
  });
}

export const IMPORT_PATTERN_TEXT = `PADRÃO ATUAL CONFIRMADO

Orgânico — Orgânico_08_2026.xlsx
A — Matrícula
B — Colaborador
C — Sexo (não é importado)
D — Data Admissão
E — Cargo

Desligados — DESLIGADOS 22.07.xlsx
A — Matrícula
B — Colaborador
C — Data Admissão
BO — Cargo
CW — Tipo de Situação
CX — Situação
CY — Data de Rescisão
CZ — Motivo Desligamento

O aplicativo identifica a planilha pelos nomes dos cabeçalhos, não pelo nome do arquivo ou da aba. Somente os campos necessários acima são armazenados; CPF, RG, salário e demais dados pessoais são descartados na leitura.`;
