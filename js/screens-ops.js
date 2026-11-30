import { getCurrentOperator, getSettings, saveSettings } from './access.js';
import { createEncryptedBackupBytes, restoreEncryptedBackupBytes } from './backup.js';
import {
  extractCandidateNamesFromOcr,
  extractMixedFromOcr,
  extractRegistrationsFromOcr,
  formatMarkCompact,
  matchOcrNames
} from './domain.js';
import { recognizeImageOffline } from './ocr.js';
import { exportAuditPdfBytes } from './pdf.js';
import { drawerContains, parseRegistrationBatch } from './ranges.js';
import {
  IMPORT_PATTERN_TEXT,
  attachLongPress,
  esc,
  fmtDate,
  fmtDateTime,
  openModal,
  performFeedback,
  showEmployeeMarkModal,
  showToast,
  todayBr,
  todayIso,
  todayShortBr
} from './ui-helpers.js';
import {
  buildImportPreview,
  buildInventoryCsv,
  exportAuditExcel,
  exportConsolidatedExcel,
  shareOrDownloadFile
} from './xlsx.js';

/* ==================== 6. NOVOS COLABORADORES + LOTE ==================== */
export async function renderNewEmployees(ctx) {
  const { container, repo, navigate } = ctx;
  const [employees, drawers, marks] = await Promise.all([
    repo.getPendingFolders(),
    repo.getDrawers(),
    repo.getEmployeeMarksMap()
  ]);

  container.innerHTML = `
    <p class="section-sub">Colaboradores ativos sem pasta confirmada. Segure em qualquer linha para editar classificação e observação global.</p>
    <button id="batchBtn" type="button" class="btn btn-block" style="margin-bottom:12px">Adicionar pastas em lote</button>
    <div id="newList"></div>
  `;

  container.querySelector('#batchBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Adicionar pastas em lote',
      message: 'Cole as matrículas (uma por linha). O aplicativo mostrará armário, gaveta, intervalo e capacidade antes de registrar.',
      bodyHtml: `<textarea id="batchRaw" class="textarea" style="min-height:160px" placeholder="Cole as matrículas aqui..."></textarea>`,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Analisar',
          onClick: async (sheet) => {
            const raw = sheet.querySelector('#batchRaw').value;
            try {
              const preview = await repo.previewBatchAssignment(raw);
              let summary = `${preview.validEmployees.length} colaboradores válidos`;
              preview.destinations.forEach((d) => {
                summary += `\n\nArmário ${d.cabinet} | Gaveta ${d.drawer}\nIntervalo: ${d.range}\n${d.registrations.length} pastas • ocupação após: ${d.currentCount + d.registrations.length}/${d.capacity}`;
              });
              if (preview.alreadyCreated.length) summary += `\n\nJá arquivadas: ${preview.alreadyCreated.length}`;
              if (preview.notFound.length) summary += `\nNão cadastradas: ${preview.notFound.length}`;
              if (preview.duplicates.length) summary += `\nDuplicadas: ${preview.duplicates.length}`;
              if (preview.invalid.length) summary += `\nInválidas: ${preview.invalid.length}`;
              if (preview.withoutRange.length) summary += `\nSem intervalo: ${preview.withoutRange.length}`;

              setTimeout(() => {
                openModal({
                  title: 'Confirmar direcionamento?',
                  message: summary,
                  actions: [
                    { label: 'Cancelar', variant: 'btn-outline' },
                    {
                      label: `Confirmar ${preview.validEmployees.length}`,
                      onClick: async () => {
                        try {
                          const count = await repo.confirmBatchAssignment(preview, getCurrentOperator());
                          showToast(`${count} pastas registradas com localização e histórico.`);
                          renderNewEmployees(ctx);
                        } catch (e) {
                          showToast(e.message || 'Não foi possível confirmar o lote.');
                          return false;
                        }
                      }
                    }
                  ]
                });
              }, 60);
            } catch (e) {
              showToast(e.message || 'Falha ao analisar matrículas.');
              return false;
            }
          }
        }
      ]
    });
  });

  const listEl = container.querySelector('#newList');
  if (!employees.length) {
    listEl.innerHTML = `<div class="empty-state">Nenhuma pasta pendente de criação.</div>`;
    return;
  }

  listEl.innerHTML = employees.map((emp) => {
    const m = marks.get(emp.registration);
    const badge = formatMarkCompact(m);
    const d = drawers.find((dr) => dr.status === 'EM USO' && drawerContains(dr, emp.registration));
    const sug = d ? `Armário ${d.cabinetNumber}, gaveta ${d.drawerNumber}\nIntervalo: ${d.rangeLabel}` : 'Nova faixa necessária; consultar reserva';
    const label = d ? `ARMÁRIO ${d.cabinetNumber} | GAVETA ${d.drawerNumber} | MATRÍCULA ${emp.registration}` : 'Definir nova faixa';
    return `
      <div class="card" data-reg="${esc(emp.registration)}">
        <div class="list-row">
          <input type="checkbox" class="row-checkbox" data-check="${esc(emp.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          <div class="row-body">
            <div class="row-title">${esc(emp.name)} • ${esc(emp.registration)}</div>
            <div class="row-sub">${esc(sug)}\nEtiqueta: ${esc(label)}</div>
            ${badge ? `<span class="mark-badge">${esc(badge)}</span>` : ''}
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm confirm-btn">Confirmar pasta</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card').forEach((card) => {
    const reg = card.dataset.reg;
    const emp = employees.find((e) => e.registration === reg);
    const cb = card.querySelector('.row-checkbox');
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', async () => {
      performFeedback();
      await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
      renderNewEmployees(ctx);
    });

    const editMark = () => showEmployeeMarkModal({
      repo,
      registration: reg,
      employeeName: emp.name,
      currentMark: marks.get(reg),
      onOpenProfile: () => navigate('search', { registration: reg, source: 'Novos colaboradores' }),
      onSaved: () => renderNewEmployees(ctx)
    });
    attachLongPress(card, editMark);
    const badge = card.querySelector('.mark-badge');
    if (badge) badge.addEventListener('click', (e) => { e.stopPropagation(); editMark(); });

    const confirmSingle = () => {
      performFeedback();
      openModal({
        title: 'Confirmar pasta criada?',
        message: `${emp.name}\nMatrícula ${emp.registration}\n${emp.folderRange || 'Fora dos intervalos'}`,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Confirmar',
            onClick: async () => {
              await repo.markFolderCreated(emp, getCurrentOperator());
              showToast('Pasta criada e movimentação registrada.');
              renderNewEmployees(ctx);
            }
          }
        ]
      });
    };
    card.querySelector('.confirm-btn').addEventListener('click', (e) => { e.stopPropagation(); confirmSingle(); });
    card.addEventListener('click', confirmSingle);
  });
}

/* ==================== 7. MAPA FÍSICO COM OCUPAÇÃO REAL ==================== */
export async function renderPhysicalMap(ctx) {
  const { container, repo } = ctx;
  const [drawers, occupancy] = await Promise.all([repo.getDrawers(), repo.getDrawerOccupancyMap()]);

  container.innerHTML = `
    <p class="section-sub">Mapa de armários e gavetas com ocupação real. Faixas invertidas ou sobrepostas são bloqueadas.</p>
    <button id="addDrawerBtn" type="button" class="btn btn-block" style="margin-bottom:12px">+ Cadastrar gaveta</button>
    <div id="mapList"></div>
  `;

  function openDrawerModal(current = null) {
    openModal({
      title: current ? 'Editar gaveta' : 'Cadastrar gaveta',
      bodyHtml: `
        <div class="field-group"><label class="field-label">Armário</label><input id="drCab" class="input" type="number" inputmode="numeric" value="${current?.cabinetNumber ?? ''}" /></div>
        <div class="field-group"><label class="field-label">Gaveta</label><input id="drNum" class="input" type="number" inputmode="numeric" value="${current?.drawerNumber ?? ''}" /></div>
        <div class="field-group"><label class="field-label">Matrícula inicial (vazio para reserva)</label><input id="drStart" class="input" inputmode="numeric" value="${esc(current?.rangeStart || '')}" /></div>
        <div class="field-group"><label class="field-label">Matrícula final</label><input id="drEnd" class="input" inputmode="numeric" value="${esc(current?.rangeEnd || '')}" /></div>
        <div class="field-group">
          <label class="field-label">Status</label>
          <select id="drStatus" class="select">
            ${['EM USO', 'RESERVA', 'LOTADA', 'INATIVA'].map((s) => `<option value="${s}" ${(current?.status || 'RESERVA') === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="field-group"><label class="field-label">Capacidade</label><input id="drCap" class="input" type="number" inputmode="numeric" value="${current?.capacity ?? 300}" /></div>
      `,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Salvar',
          onClick: async (sheet) => {
            try {
              await repo.saveDrawer(
                current?.id ?? null,
                Number(sheet.querySelector('#drCab').value),
                Number(sheet.querySelector('#drNum').value),
                sheet.querySelector('#drStart').value,
                sheet.querySelector('#drEnd').value,
                sheet.querySelector('#drStatus').value,
                Number(sheet.querySelector('#drCap').value) || 300
              );
              showToast('Mapa físico atualizado.');
              renderPhysicalMap(ctx);
            } catch (e) {
              showToast(e.message || 'Não foi possível salvar a gaveta.');
              return false;
            }
          }
        }
      ]
    });
  }

  container.querySelector('#addDrawerBtn').addEventListener('click', () => {
    performFeedback();
    openDrawerModal(null);
  });

  const listEl = container.querySelector('#mapList');
  listEl.innerHTML = drawers.map((d) => {
    const occ = occupancy.get(`${d.cabinetNumber}:${d.drawerNumber}`) || { confirmed: 0, total: 0 };
    const pct = d.capacity > 0 ? Math.round((occ.confirmed * 100) / d.capacity) : 0;
    let warn = '';
    if (d.status === 'LOTADA' || occ.confirmed >= d.capacity) warn = `⚠ LOTADA (${occ.confirmed}/${d.capacity} • ${pct}%)`;
    else if (pct >= 90) warn = `⚠ PRÓXIMA DA LOTAÇÃO (${occ.confirmed}/${d.capacity} • ${pct}%)`;
    return `
      <div class="card" data-id="${d.id}">
        <div class="row-title">Armário ${d.cabinetNumber} • Gaveta ${d.drawerNumber} • ${esc(d.status)}</div>
        <div class="row-sub">Faixa: ${esc(d.rangeLabel)}\nOcupação confirmada: ${occ.confirmed}/${d.capacity} (${pct}%) • Total na faixa: ${occ.total}</div>
        ${warn ? `<span class="warn-badge">${esc(warn)}</span>` : ''}
        <div class="row-actions"><button type="button" class="btn btn-outline btn-sm edit-btn">Editar</button></div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card').forEach((card) => {
    const d = drawers.find((x) => x.id === Number(card.dataset.id));
    card.addEventListener('click', () => { performFeedback(); openDrawerModal(d); });
  });
}

/* ==================== 8. MOVIMENTAÇÕES ==================== */
export async function renderMovements(ctx) {
  const { container, repo, navigate } = ctx;
  const [rows, marks] = await Promise.all([repo.getRecentMovements(), repo.getEmployeeMarksMap()]);

  container.innerHTML = `
    <p class="section-sub">Histórico imutável das últimas movimentações registradas neste aparelho. Toque ou segure para classificar.</p>
    <div id="movList"></div>
  `;

  const listEl = container.querySelector('#movList');
  if (!rows.length) {
    listEl.innerHTML = `<div class="empty-state">Nenhuma movimentação registrada.</div>`;
    return;
  }

  listEl.innerHTML = rows.map((row) => {
    const m = marks.get(row.registration);
    const badge = formatMarkCompact(m);
    const extra = row.withdrawnBy ? ` • Retirada por: ${row.withdrawnBy}` : '';
    const obs = row.observation ? `\nObs: ${row.observation}` : '';
    return `
      <div class="card" data-reg="${esc(row.registration)}" data-name="${esc(row.employeeNameSnapshot)}">
        <div class="list-row">
          <input type="checkbox" class="row-checkbox" data-check="${esc(row.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          <div class="row-body">
            <div class="row-title">${esc(row.action)} • ${esc(row.employeeNameSnapshot)}</div>
            <div class="row-sub">${esc(row.registration)} • ${fmtDateTime(row.occurredAt)}\nResponsável: ${esc(row.responsible)}${esc(extra)}${esc(obs)}</div>
            ${badge ? `<span class="mark-badge">${esc(badge)}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card').forEach((card) => {
    const reg = card.dataset.reg;
    const name = card.dataset.name;
    const cb = card.querySelector('.row-checkbox');
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', async () => {
      performFeedback();
      await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
      renderMovements(ctx);
    });
    const openMark = () => {
      performFeedback();
      showEmployeeMarkModal({
        repo,
        registration: reg,
        employeeName: name,
        currentMark: marks.get(reg),
        onOpenProfile: () => navigate('search', { registration: reg, source: 'Movimentações' }),
        onSaved: () => renderMovements(ctx)
      });
    };
    card.addEventListener('click', openMark);
    attachLongPress(card, openMark);
  });
}

/* ==================== 9. AUDITORIA RÁPIDA + DEVOLUÇÃO ORDENADA ==================== */
function scopeLabel(type) {
  switch (type) {
    case 'COM_RETIRADA': return 'Com retirada de pastas (devolução ordenada)';
    case 'RETIRADAS': return 'Pastas atualmente retiradas';
    case 'TODOS': return 'Arquivo completo';
    case 'ARMÁRIO': return 'Por armário';
    case 'GAVETA': return 'Por gaveta';
    case 'AMOSTRA': return 'Amostra aleatória';
    default: return type;
  }
}

export async function renderAuditList(ctx) {
  const { container, repo, navigate } = ctx;
  const sessions = await repo.getAuditSessions();

  container.innerHTML = `
    <p class="section-sub">Crie auditorias com nome e data (incluindo retirada com devolução ordenada por Armário e Gaveta), completas, por armário, gaveta ou amostra.</p>
    <button id="newAuditBtn" type="button" class="btn btn-block" style="margin-bottom:12px">+ Iniciar nova auditoria</button>
    <div id="auditSessionsList"></div>
  `;

  container.querySelector('#newAuditBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Nova auditoria',
      bodyHtml: `
        <div class="field-group"><label class="field-label">Nome da auditoria</label><input id="audTitle" class="input" value="Auditoria ${todayShortBr()} (DHO)" /></div>
        <div class="field-group"><label class="field-label">Data da auditoria</label><input id="audDate" class="input" value="${todayBr()}" /></div>
        <div class="field-group"><label class="field-label">Setor</label><input id="audSector" class="input" value="DHO FSA" /></div>
        <div class="field-group">
          <label class="field-label">Escopo</label>
          <select id="audScope" class="select">
            <option value="COM_RETIRADA">Com retirada de pastas (devolução ordenada)</option>
            <option value="RETIRADAS">Pastas atualmente retiradas</option>
            <option value="TODOS">Arquivo completo</option>
            <option value="ARMÁRIO">Por armário</option>
            <option value="GAVETA">Por gaveta</option>
            <option value="AMOSTRA">Amostra aleatória</option>
          </select>
        </div>
        <div class="field-group"><label class="field-label">Armário (quando aplicável)</label><input id="audCab" class="input" type="number" inputmode="numeric" /></div>
        <div class="field-group"><label class="field-label">Gaveta (quando aplicável)</label><input id="audDraw" class="input" type="number" inputmode="numeric" /></div>
        <div class="field-group"><label class="field-label">Tamanho da amostra</label><input id="audSample" class="input" type="number" inputmode="numeric" value="30" /></div>
      `,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Criar',
          onClick: async (sheet) => {
            try {
              const title = sheet.querySelector('#audTitle').value.trim();
              const id = await repo.startAudit({
                title,
                auditDate: sheet.querySelector('#audDate').value.trim(),
                sector: sheet.querySelector('#audSector').value.trim(),
                scopeType: sheet.querySelector('#audScope').value,
                cabinet: Number(sheet.querySelector('#audCab').value) || null,
                drawer: Number(sheet.querySelector('#audDraw').value) || null,
                sampleSize: Number(sheet.querySelector('#audSample').value) || 30,
                auditor: getCurrentOperator()
              });
              navigate('auditRun', { auditId: id, title: title || 'Auditoria' });
            } catch (e) {
              showToast(e.message || 'Não foi possível criar a auditoria.');
              return false;
            }
          }
        }
      ]
    });
  });

  const listEl = container.querySelector('#auditSessionsList');
  if (!sessions.length) {
    listEl.innerHTML = `<div class="empty-state">Nenhuma auditoria registrada.</div>`;
    return;
  }

  listEl.innerHTML = sessions.map((s) => `
    <div class="card" data-id="${s.id}">
      <div class="row-title">${esc(s.title)} • ${esc(s.status)}</div>
      <div class="row-sub">${esc(s.code)} • Data: ${esc(s.auditDate || fmtDate(s.startedAt))} • Setor: ${esc(s.sector)}
${esc(scopeLabel(s.scopeType))} • ${s.verifiedCount}/${s.expectedCount} verificadas • ${s.discrepancyCount} divergências</div>
      <div class="row-actions"><button type="button" class="btn btn-outline btn-sm">Abrir</button></div>
    </div>
  `).join('');

  listEl.querySelectorAll('.card').forEach((card) => {
    const s = sessions.find((x) => x.id === Number(card.dataset.id));
    card.addEventListener('click', () => {
      performFeedback();
      navigate('auditRun', { auditId: s.id, title: s.title });
    });
  });
}

export async function renderAuditRun(ctx) {
  const { container, repo, navigate, params = {} } = ctx;
  const auditId = Number(params.auditId);
  let activeFilter = 'ALL';
  let lastBatchSummary = '';
  let draftInput = '';
  let pendingOcrMode = 'MIXED';

  function formatBatchSummary(res, plural, singular) {
    const parts = [res.processedCount === 1 ? `1 ${singular}` : `${res.processedCount} ${plural}`];
    if (res.duplicateCount > 0) parts.push(res.duplicateCount === 1 ? '1 duplicada' : `${res.duplicateCount} duplicadas`);
    if (res.notFoundCount > 0) parts.push(res.notFoundCount === 1 ? '1 não cadastrada' : `${res.notFoundCount} não cadastradas`);
    if (res.invalidCount > 0) parts.push(res.invalidCount === 1 ? '1 inválida ignorada' : `${res.invalidCount} inválidas ignoradas`);
    return parts.join(', ');
  }

  async function render() {
    const [session, items, findings, marks] = await Promise.all([
      repo.getAuditSession(auditId),
      repo.getAuditItems(auditId),
      repo.getAuditFindings(auditId),
      repo.getEmployeeMarksMap()
    ]);
    if (!session) {
      container.innerHTML = `<div class="empty-state">Auditoria não encontrada.</div>`;
      return;
    }

    const pct = session.expectedCount ? Math.round((session.verifiedCount * 100) / session.expectedCount) : 0;
    const toReturn = items.filter((i) => i.withdrawnInAudit && !i.returnedAt).length;
    const closed = session.status === 'ENCERRADA';

    const filtered = items.filter((i) => {
      if (activeFilter === 'TO_RETURN') return i.withdrawnInAudit && !i.returnedAt;
      if (activeFilter === 'PENDING') return i.result === 'PENDENTE';
      if (activeFilter === 'DISCREPANCIES') return i.result !== 'PENDENTE' && i.result !== 'CORRETA';
      return true;
    });

    container.innerHTML = `
      <div class="card">
        <div class="row-title">${esc(session.title)} • ${esc(session.status)}</div>
        <div class="row-sub">${esc(session.code)} • Data: ${esc(session.auditDate || fmtDate(session.startedAt))} • Setor: ${esc(session.sector)}
Escopo: ${esc(scopeLabel(session.scopeType))}
${session.verifiedCount} de ${session.expectedCount} verificadas (${pct}%) • ${session.compliantCount} conformes • ${session.discrepancyCount} divergências${toReturn ? `\nPastas retiradas aguardando devolução ordenada: ${toReturn}` : ''}</div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>

      <div class="card">
        <div class="field-group">
          <label class="field-label" for="audRegInput">Matrículas para conferir ou retirar (uma ou várias coladas em lote)</label>
          <textarea id="audRegInput" class="textarea" placeholder="Cole uma ou várias matrículas (uma por linha, espaço ou vírgula) ou use Texto ao Vivo / OCR..." autocomplete="off" autocorrect="off" spellcheck="false" ${closed ? 'disabled' : ''}>${esc(draftInput)}</textarea>
        </div>
        <div class="btn-row">
          <button id="audVerifyBtn" type="button" class="btn" ${closed ? 'disabled' : ''}>Conferir</button>
          <button id="audWithdrawBtn" type="button" class="btn btn-outline" ${closed ? 'disabled' : ''}>Retirar pasta</button>
          <button id="audOcrBtn" type="button" class="btn btn-outline" style="flex:0.75" ${closed ? 'disabled' : ''}>📷 OCR</button>
        </div>
        <input id="audOcrCamera" type="file" accept="image/*" capture="environment" class="hidden" />
        <input id="audOcrGallery" type="file" accept="image/*" class="hidden" />
        <div id="audOcrCard" class="hidden" style="margin-top:8px">
          <div class="spinner"></div>
          <div class="progress-track"><div id="audOcrBar" class="progress-fill"></div></div>
          <div id="audOcrText" class="row-sub" style="text-align:center">Iniciando OCR offline...</div>
        </div>
        ${lastBatchSummary ? `<div id="audBatchResult" class="mark-badge" style="margin-top:8px">Último lote: ${esc(lastBatchSummary)}</div>` : ''}
      </div>

      <h3 class="section-title" style="font-size:16px;margin-top:14px">Pastas ordenadas por Armário e Gaveta</h3>
      <div class="chips-row" id="audFilters">
        <button type="button" class="chip ${activeFilter === 'ALL' ? 'active' : ''}" data-f="ALL">Todas (${items.length})</button>
        <button type="button" class="chip ${activeFilter === 'TO_RETURN' ? 'active' : ''}" data-f="TO_RETURN">Para devolver (${toReturn})</button>
        <button type="button" class="chip ${activeFilter === 'PENDING' ? 'active' : ''}" data-f="PENDING">Pendentes</button>
        <button type="button" class="chip ${activeFilter === 'DISCREPANCIES' ? 'active' : ''}" data-f="DISCREPANCIES">Divergências</button>
      </div>

      <div id="audItemsList">
        ${filtered.length ? filtered.map((item) => {
          const m = marks.get(item.registration);
          const badge = formatMarkCompact(m);
          const local = `Armário ${item.expectedCabinet ?? '—'} • Gaveta ${item.expectedDrawer ?? '—'}`;
          const retTxt = item.withdrawnInAudit
            ? (item.returnedAt ? `\nDevolvida em ${fmtDateTime(item.returnedAt)}` : '\nAguardando devolução física nesta ordem')
            : '';
          const actionBtn = (item.withdrawnInAudit && !item.returnedAt)
            ? `<button type="button" class="btn btn-amber btn-sm item-act-btn">Devolver</button>`
            : (!closed ? `<button type="button" class="btn btn-outline btn-sm item-act-btn">Conferir</button>` : '');
          return `
            <div class="card" data-reg="${esc(item.registration)}">
              <div class="list-row">
                <input type="checkbox" class="row-checkbox" data-check="${esc(item.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
                <div class="row-body">
                  <div class="row-title">${esc(item.employeeName)} • ${esc(item.registration)}</div>
                  <div class="row-sub">${esc(local)} • ${esc(item.result.replace(/_/g, ' '))}${item.expectedRange ? `\nIntervalo: ${item.expectedRange}` : ''}${esc(retTxt)}${item.observation ? `\nAuditoria: ${item.observation}` : ''}</div>
                  ${badge ? `<span class="mark-badge">${esc(badge)}</span>` : ''}
                  ${actionBtn ? `<div class="row-actions">${actionBtn}</div>` : ''}
                </div>
              </div>
            </div>
          `;
        }).join('') : `<div class="empty-state">Nenhuma pasta neste filtro.</div>`}
      </div>

      <h3 class="section-title" style="font-size:16px;margin-top:16px">Achados e ações (${findings.length})</h3>
      <div id="audFindingsList">
        ${findings.length ? findings.map((f) => `
          <div class="card" data-fid="${f.id}">
            <div class="row-title">${esc(f.classification)} • ${esc(f.status)}</div>
            <div class="row-sub">${esc(f.registration || 'Sem matrícula')} • ${esc(f.description)}\nResponsável: ${esc(f.responsible || 'não definido')}</div>
            <div class="row-actions"><button type="button" class="btn btn-outline btn-sm">Tratar</button></div>
          </div>
        `).join('') : `<div class="empty-state">Nenhum achado registrado.</div>`}
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px">
        <button id="audCloseBtn" type="button" class="btn btn-block" ${closed ? 'disabled' : ''}>Encerrar auditoria</button>
        <button id="audPdfBtn" type="button" class="btn btn-outline btn-block">Exportar relatório PDF</button>
        <button id="audXlsxBtn" type="button" class="btn btn-outline btn-block">Exportar relatório Excel</button>
      </div>
    `;

    container.querySelectorAll('#audFilters .chip').forEach((ch) => {
      ch.addEventListener('click', () => {
        performFeedback();
        activeFilter = ch.dataset.f;
        render();
      });
    });

    const regInput = container.querySelector('#audRegInput');
    regInput.addEventListener('input', () => { draftInput = regInput.value; });

    container.querySelector('#audVerifyBtn').addEventListener('click', () => {
      performFeedback();
      chooseVerificationResult(regInput.value.trim(), true);
    });

    container.querySelector('#audWithdrawBtn').addEventListener('click', () => {
      performFeedback();
      const raw = regInput.value.trim();
      const parsed = parseRegistrationBatch(raw);
      if (!parsed.valid.length) { showToast('Informe ou cole ao menos uma matrícula válida.'); return; }
      const count = parsed.valid.length;
      const msg = [
        count === 1
          ? `1 matrícula válida (${parsed.valid[0]}) será retirada e ordenada por Armário e Gaveta.`
          : `${count} matrículas válidas serão retiradas em lote e ordenadas por Armário e Gaveta para devolução.`,
        parsed.duplicates.length ? `Duplicadas ignoradas: ${parsed.duplicates.length}` : '',
        parsed.invalid.length ? `Textos inválidos ignorados: ${parsed.invalid.length}` : ''
      ].filter(Boolean).join('\n');

      openModal({
        title: count === 1 ? 'Retirar pasta na auditoria' : `Retirar ${count} pastas em lote`,
        message: msg,
        bodyHtml: `
          <div class="field-group"><label class="field-label">Retirada por (responsável pelo lote)</label><input id="awWho" class="input" value="${esc(getCurrentOperator())}" /></div>
          <div class="field-group"><label class="field-label">Observação (opcional)</label><input id="awObs" class="input" /></div>
        `,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Confirmar retirada',
            onClick: async (sheet) => {
              try {
                const res = await repo.withdrawBatchInAudit(auditId, raw, sheet.querySelector('#awWho').value, sheet.querySelector('#awObs').value, getCurrentOperator());
                lastBatchSummary = formatBatchSummary(res, 'pastas retiradas', 'pasta retirada');
                draftInput = '';
                showToast(lastBatchSummary);
                render();
              } catch (e) {
                showToast(e.message || 'Não foi possível retirar as pastas.');
                return false;
              }
            }
          }
        ]
      });
    });

    /* OCR offline direto dentro da Auditoria */
    const ocrCam = container.querySelector('#audOcrCamera');
    const ocrGal = container.querySelector('#audOcrGallery');
    const ocrCard = container.querySelector('#audOcrCard');
    const ocrBar = container.querySelector('#audOcrBar');
    const ocrText = container.querySelector('#audOcrText');

    container.querySelector('#audOcrBtn').addEventListener('click', () => {
      performFeedback();
      openModal({
        title: 'Leitor OCR offline na Auditoria',
        message: 'Leia fotos de pastas enfileiradas para preencher a caixa em lote automaticamente:',
        bodyHtml: `
          <div class="field-group">
            <label class="field-label">Modo de leitura</label>
            <select id="audOcrMode" class="select">
              <option value="MIXED">Automático — Pastas enfileiradas (RE + Nome)</option>
              <option value="NUMBERS">Somente números (RE / Matrícula)</option>
              <option value="NAMES">Somente nomes (cruzar com o banco + homônimos)</option>
            </select>
          </div>
        `,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: '🖼 Galeria / Arquivos',
            variant: 'btn-outline',
            onClick: (sheet) => {
              pendingOcrMode = sheet.querySelector('#audOcrMode').value;
              ocrGal.value = '';
              ocrGal.click();
            }
          },
          {
            label: '📷 Tirar foto',
            onClick: (sheet) => {
              pendingOcrMode = sheet.querySelector('#audOcrMode').value;
              ocrCam.value = '';
              ocrCam.click();
            }
          }
        ]
      });
    });

    function resolveAuditHomonyms(queue, idx, resolved, suffix = '') {
      if (idx >= queue.length) {
        if (!resolved.size) { showToast('Nenhum colaborador confirmado pelo OCR.'); return; }
        const regs = Array.from(resolved);
        draftInput = draftInput.trim() ? `${draftInput.trim()}\n${regs.join('\n')}` : regs.join('\n');
        regInput.value = draftInput;
        showToast(`OCR preencheu ${regs.length} matrícula(s)${suffix}. Toque em Conferir ou Retirar pasta.`);
        return;
      }
      const item = queue[idx];
      const buttonsHtml = item.candidates.map((emp, cIdx) => {
        const loc = emp.cabinetNumber != null ? `A${emp.cabinetNumber} • G${emp.drawerNumber}` : 'Sem local';
        return `
          <button type="button" class="card homonym-opt" data-cidx="${cIdx}" style="width:100%;text-align:left;cursor:pointer">
            <div class="row-title">${esc(emp.name)}</div>
            <div class="row-sub">RE ${esc(emp.registration)} • ${esc(emp.currentStatus)} • ${esc(emp.jobTitle || '—')} • ${esc(loc)}</div>
          </button>
        `;
      }).join('');

      openModal({
        title: `Confirmar colaborador (${idx + 1}/${queue.length})`,
        message: `O texto lido "${item.extractedName}" corresponde a ${item.candidates.length} possível(is) colaborador(es). Selecione a matrícula correta:`,
        bodyHtml: buttonsHtml,
        cancelable: false,
        onMount: (sheet) => {
          sheet.querySelectorAll('.homonym-opt').forEach((btn) => {
            btn.addEventListener('click', () => {
              performFeedback();
              resolved.add(item.candidates[Number(btn.dataset.cidx)].registration);
              const root = document.getElementById('modalRoot');
              root.classList.add('hidden');
              root.innerHTML = '';
              resolveAuditHomonyms(queue, idx + 1, resolved, suffix);
            });
          });
        },
        actions: [
          {
            label: 'Ignorar este item',
            variant: 'btn-outline',
            onClick: () => resolveAuditHomonyms(queue, idx + 1, resolved, suffix)
          }
        ]
      });
    }

    async function handleAuditOcrFile(file) {
      if (!file) return;
      ocrCard.classList.remove('hidden');
      ocrBar.style.width = '8%';
      ocrText.textContent = 'Pré-processando imagem (contraste/cinza)...';
      try {
        const rawText = await recognizeImageOffline(file, (label, p) => {
          ocrBar.style.width = `${p}%`;
          ocrText.textContent = `${label} (${p}%)`;
        });
        ocrCard.classList.add('hidden');
        if (!rawText.trim()) { showToast('Nenhum texto legível encontrado na imagem.'); return; }
        if (pendingOcrMode === 'MIXED') {
          const mixed = extractMixedFromOcr(rawText, await repo.getEmployees());
          const resolved = new Set([
            ...mixed.directRegistrationMatches.map((e) => e.registration),
            ...mixed.nameUniqueMatches.map((e) => e.registration),
            ...mixed.unverifiedRegistrations
          ]);
          const suffix = mixed.ignoredNoiseCount ? ` (${mixed.ignoredNoiseCount} ruído(s) ignorado(s))` : '';
          resolveAuditHomonyms(mixed.ambiguousMatches, 0, resolved, suffix);
        } else if (pendingOcrMode === 'NUMBERS') {
          const regs = extractRegistrationsFromOcr(rawText);
          if (!regs.length) { showToast('Nenhuma matrícula numérica identificada.'); return; }
          draftInput = draftInput.trim() ? `${draftInput.trim()}\n${regs.join('\n')}` : regs.join('\n');
          regInput.value = draftInput;
          showToast(`OCR preencheu ${regs.length} matrícula(s). Toque em Conferir ou Retirar pasta.`);
        } else {
          const candidates = extractCandidateNamesFromOcr(rawText);
          if (!candidates.length) { showToast('Nenhum nome válido identificado.'); return; }
          const matchRes = matchOcrNames(candidates, await repo.getEmployees());
          const resolved = new Set(matchRes.uniqueMatches.map((e) => e.registration));
          resolveAuditHomonyms(matchRes.ambiguousMatches, 0, resolved, '');
        }
      } catch (e) {
        ocrCard.classList.add('hidden');
        showToast(`Erro no OCR offline: ${e.message || 'tente uma foto mais nítida.'}`);
      }
    }

    ocrCam.addEventListener('change', () => handleAuditOcrFile(ocrCam.files[0]));
    ocrGal.addEventListener('change', () => handleAuditOcrFile(ocrGal.files[0]));

    function chooseVerificationResult(rawInput, clearDraft = false) {
      const parsed = parseRegistrationBatch(rawInput);
      if (!parsed.valid.length) { showToast('Informe ou cole ao menos uma matrícula válida.'); return; }
      const count = parsed.valid.length;
      const options = ['CORRETA', 'PASTA AUSENTE', 'LOCAL INCORRETO', 'PASTA RETIRADA', 'NÃO CADASTRADA', 'ETIQUETA INCORRETA', 'NÃO FOI POSSÍVEL VERIFICAR'];
      openModal({
        title: count === 1 ? `Resultado da conferência (${parsed.valid[0]})` : `Conferir ${count} matrículas em lote`,
        bodyHtml: `
          <div class="field-group">
            <label class="field-label">Resultado</label>
            <select id="vrSel" class="select">${options.map((o) => `<option value="${o.replace(/ /g, '_')}">${o}</option>`).join('')}</select>
          </div>
          <div class="field-group">
            <label class="field-label">Evidência / observação (opcional)</label>
            <textarea id="vrObs" class="textarea" placeholder="Descreva a evidência objetiva"></textarea>
          </div>
        `,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Registrar',
            onClick: async (sheet) => {
              try {
                const res = sheet.querySelector('#vrSel').value;
                const obs = sheet.querySelector('#vrObs').value;
                const batchRes = await repo.verifyBatchInAudit(auditId, rawInput, res, obs, getCurrentOperator());
                lastBatchSummary = formatBatchSummary(batchRes, 'pastas conferidas', 'pasta conferida');
                if (clearDraft) draftInput = '';
                showToast(lastBatchSummary);
                render();
              } catch (e) {
                showToast(e.message || 'Erro ao registrar conferência.');
                return false;
              }
            }
          }
        ]
      });
    }

    container.querySelectorAll('#audItemsList .card').forEach((card) => {
      const reg = card.dataset.reg;
      const item = filtered.find((x) => x.registration === reg);
      if (!item) return;

      const cb = card.querySelector('.row-checkbox');
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', async () => {
        performFeedback();
        await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
        render();
      });

      const editMark = () => showEmployeeMarkModal({
        repo,
        registration: reg,
        employeeName: item.employeeName,
        currentMark: marks.get(reg),
        onOpenProfile: () => navigate('search', { registration: reg, source: 'Auditoria rápida' }),
        onSaved: () => render()
      });
      card.addEventListener('click', () => { performFeedback(); editMark(); });
      attachLongPress(card, editMark);

      const actBtn = card.querySelector('.item-act-btn');
      if (actBtn) {
        actBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          performFeedback();
          if (item.withdrawnInAudit && !item.returnedAt) {
            const loc = `Armário ${item.expectedCabinet ?? '—'}, Gaveta ${item.expectedDrawer ?? '—'}`;
            openModal({
              title: 'Confirmar devolução ordenada?',
              message: `${item.employeeName}\nMatrícula ${item.registration}\nDestino físico: ${loc}\nIntervalo: ${item.expectedRange || '—'}`,
              bodyHtml: `<input id="retObs" class="input" placeholder="Observação da devolução (opcional)" />`,
              actions: [
                { label: 'Cancelar', variant: 'btn-outline' },
                {
                  label: 'Confirmar devolução',
                  onClick: async (sheet) => {
                    await repo.returnInAudit(auditId, reg, sheet.querySelector('#retObs').value, getCurrentOperator());
                    showToast(`Pasta devolvida ao ${loc}.`);
                    render();
                  }
                }
              ]
            });
          } else {
            chooseVerificationResult(reg);
          }
        });
      }
    });

    container.querySelectorAll('#audFindingsList .card').forEach((card) => {
      const f = findings.find((x) => x.id === Number(card.dataset.fid));
      card.addEventListener('click', () => {
        performFeedback();
        openModal({
          title: 'Tratar achado',
          message: `${f.registration || '—'} • ${f.description}`,
          bodyHtml: `
            <div class="field-group"><label class="field-label">Responsável</label><input id="fResp" class="input" value="${esc(f.responsible || '')}" /></div>
            <div class="field-group"><label class="field-label">Prazo (AAAA-MM-DD)</label><input id="fDue" class="input" value="${f.dueDate ? new Date(f.dueDate).toISOString().slice(0, 10) : ''}" /></div>
            <div class="field-group"><label class="field-label">Correção imediata</label><input id="fCorr" class="input" value="${esc(f.correction || '')}" /></div>
            <div class="field-group"><label class="field-label">Causa identificada</label><input id="fCause" class="input" value="${esc(f.rootCause || '')}" /></div>
            <div class="field-group"><label class="field-label">Ação corretiva</label><input id="fAct" class="input" value="${esc(f.correctiveAction || '')}" /></div>
            <div class="field-group"><label class="field-label">Verificação de eficácia</label><input id="fEff" class="input" value="${esc(f.effectiveness || '')}" /></div>
            <div class="field-group">
              <label class="field-label">Status</label>
              <select id="fStatus" class="select">
                ${['ABERTO', 'EM TRATAMENTO', 'ENCERRADO'].map((st) => `<option value="${st}" ${f.status === st ? 'selected' : ''}>${st}</option>`).join('')}
              </select>
            </div>
          `,
          actions: [
            { label: 'Cancelar', variant: 'btn-outline' },
            {
              label: 'Salvar',
              onClick: async (sheet) => {
                const status = sheet.querySelector('#fStatus').value;
                const action = sheet.querySelector('#fAct').value.trim();
                const eff = sheet.querySelector('#fEff').value.trim();
                if (status === 'ENCERRADO' && (!action || !eff)) {
                  showToast('Informe ação corretiva e eficácia antes de encerrar.');
                  return false;
                }
                const dueStr = sheet.querySelector('#fDue').value.trim();
                const dueDate = dueStr ? new Date(`${dueStr}T00:00:00`).getTime() : null;
                await repo.saveFinding({
                  ...f,
                  responsible: sheet.querySelector('#fResp').value.trim() || null,
                  dueDate: Number.isNaN(dueDate) ? null : dueDate,
                  correction: sheet.querySelector('#fCorr').value.trim() || null,
                  rootCause: sheet.querySelector('#fCause').value.trim() || null,
                  correctiveAction: action || null,
                  effectiveness: eff || null,
                  status,
                  closedAt: status === 'ENCERRADO' ? Date.now() : null
                });
                showToast('Achado atualizado.');
                render();
              }
            }
          ]
        });
      });
    });

    container.querySelector('#audCloseBtn').addEventListener('click', () => {
      performFeedback();
      const rem = Math.max(0, session.expectedCount - session.verifiedCount);
      openModal({
        title: 'Encerrar auditoria?',
        message: `Verificadas ${session.verifiedCount} de ${session.expectedCount} pastas. ${rem > 0 ? `${rem} permanecerão não verificadas.` : 'Escopo totalmente verificado.'}`,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Encerrar',
            onClick: async () => {
              await repo.completeAudit(auditId, getCurrentOperator());
              showToast('Auditoria encerrada.');
              render();
            }
          }
        ]
      });
    });

    container.querySelector('#audPdfBtn').addEventListener('click', async () => {
      performFeedback();
      try {
        const { code, bytes } = await exportAuditPdfBytes(repo, auditId);
        await shareOrDownloadFile(bytes, `${code}.pdf`, 'application/pdf');
        showToast('Relatório PDF pronto.');
      } catch (e) {
        showToast(e.message || 'Falha ao exportar PDF.');
      }
    });

    container.querySelector('#audXlsxBtn').addEventListener('click', async () => {
      performFeedback();
      try {
        const { code, bytes } = await exportAuditExcel(repo, auditId);
        await shareOrDownloadFile(bytes, `${code}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        showToast('Relatório Excel pronto.');
      } catch (e) {
        showToast(e.message || 'Falha ao exportar Excel.');
      }
    });
  }

  await render();
}

/* ==================== 10. IMPORTAÇÃO DE PLANILHAS (.xlsx) ==================== */
export async function renderImport(ctx) {
  const { container, repo } = ctx;
  let activeFile = null;
  let terminatedFile = null;
  let preview = null;
  const batches = await repo.getImportBatches();

  container.innerHTML = `
    <p class="section-sub">Selecione as planilhas pelo aplicativo <strong>Arquivos</strong> do iPhone. A leitura identifica as colunas pelos cabeçalhos e descarta dados sensíveis.</p>
    <div style="text-align:right;margin-bottom:8px">
      <button id="impPatternBtn" type="button" class="btn btn-ghost btn-sm">Ver padrão exigido das colunas</button>
    </div>

    <div class="card">
      <input id="impActiveFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="hidden" />
      <input id="impTermFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="hidden" />
      <button id="pickActiveBtn" type="button" class="btn btn-outline btn-block">Selecionar Orgânico (.xlsx)</button>
      <div id="activeFileName" class="row-sub" style="margin:6px 0 12px">Nenhum arquivo selecionado</div>
      <button id="pickTermBtn" type="button" class="btn btn-outline btn-block">Selecionar Desligados (.xlsx)</button>
      <div id="termFileName" class="row-sub" style="margin:6px 0 12px">Nenhum arquivo selecionado</div>
      <button id="analyzeBtn" type="button" class="btn btn-block">Analisar e gerar prévia</button>
    </div>

    <div id="impProgressCard" class="card hidden">
      <div class="spinner"></div>
      <div class="progress-track"><div id="impBar" class="progress-fill"></div></div>
      <div id="impProgressText" class="row-sub" style="text-align:center">Lendo planilha...</div>
    </div>

    <div id="impPreviewCard" class="card hidden">
      <div class="row-title">Prévia da atualização</div>
      <div id="impSummary" class="row-sub" style="margin-top:8px"></div>
      <div id="impIssues" class="row-sub" style="color:var(--amber-600);margin-top:8px"></div>
      <button id="impConfirmBtn" type="button" class="btn btn-block" style="margin-top:12px">Confirmar atualização transacional</button>
    </div>

    <h3 class="section-title" style="font-size:16px;margin-top:14px">Histórico de importações</h3>
    <div class="card">
      <div id="impHist" class="row-sub">${batches.length ? batches.slice(0, 5).map((b) => `${fmtDateTime(b.createdAt)} • ${b.status}\n${b.totalRead} lidos • ${b.newCount} novos • ${b.updatedCount} atualizados • ${b.conflictCount} conflitos`).join('\n\n') : 'Nenhuma importação registrada.'}</div>
    </div>
    <button id="impUndoBtn" type="button" class="btn btn-outline btn-block">Desfazer última importação segura</button>
  `;

  const actInput = container.querySelector('#impActiveFile');
  const termInput = container.querySelector('#impTermFile');
  const progCard = container.querySelector('#impProgressCard');
  const progBar = container.querySelector('#impBar');
  const progText = container.querySelector('#impProgressText');
  const prevCard = container.querySelector('#impPreviewCard');

  container.querySelector('#impPatternBtn').addEventListener('click', () => {
    performFeedback();
    openModal({ title: 'Padrão das planilhas', message: IMPORT_PATTERN_TEXT, actions: [{ label: 'Entendi' }] });
  });

  container.querySelector('#pickActiveBtn').addEventListener('click', () => actInput.click());
  container.querySelector('#pickTermBtn').addEventListener('click', () => termInput.click());

  actInput.addEventListener('change', () => {
    activeFile = actInput.files[0] || null;
    container.querySelector('#activeFileName').textContent = activeFile ? activeFile.name : 'Nenhum arquivo selecionado';
    prevCard.classList.add('hidden');
    preview = null;
  });

  termInput.addEventListener('change', () => {
    terminatedFile = termInput.files[0] || null;
    container.querySelector('#termFileName').textContent = terminatedFile ? terminatedFile.name : 'Nenhum arquivo selecionado';
    prevCard.classList.add('hidden');
    preview = null;
  });

  container.querySelector('#analyzeBtn').addEventListener('click', async () => {
    performFeedback();
    progCard.classList.remove('hidden');
    prevCard.classList.add('hidden');
    try {
      preview = await buildImportPreview(repo, activeFile, terminatedFile, (p) => {
        const pct = p.total > 0 ? Math.round((p.processed * 100) / p.total) : 35;
        progBar.style.width = `${pct}%`;
        progText.textContent = p.total > 0 ? `${p.stage}: ${p.processed} de ${p.total} (${pct}%)` : p.stage;
      });
      progCard.classList.add('hidden');
      prevCard.classList.remove('hidden');
      container.querySelector('#impSummary').textContent =
        `${preview.totalRead} registros lidos\n${preview.newRecords} novos • ${preview.updatedRecords} atualizados • ${preview.unchangedRecords} iguais\n${preview.newlyTerminated} novos desligamentos • ${preview.conflicts} conflitos\n${preview.duplicates} duplicados • ${preview.ignored} ignorados`;
      const repeated = preview.issues.some((i) => i.message.includes('já foi importado anteriormente'));
      container.querySelector('#impIssues').textContent = preview.issues.length
        ? preview.issues.slice(0, 8).map((i) => `• ${i.message}`).join('\n') + (repeated ? '\n• Confirmação bloqueada para evitar importação duplicada.' : '')
        : 'Nenhuma inconsistência estrutural.';
      container.querySelector('#impConfirmBtn').disabled = repeated;
    } catch (e) {
      progCard.classList.add('hidden');
      showToast(e.message || 'Falha ao analisar planilhas.');
    }
  });

  container.querySelector('#impConfirmBtn').addEventListener('click', () => {
    if (!preview) return;
    performFeedback();
    openModal({
      title: 'Confirmar atualização?',
      message: 'Os colaboradores serão atualizados em uma transação única. Localizações, marcações e movimentações existentes serão preservadas.',
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Confirmar',
          onClick: async () => {
            try {
              await repo.confirmImport(preview, getCurrentOperator());
              showToast('Importação confirmada com segurança.');
              renderImport(ctx);
            } catch (e) {
              showToast(e.message || 'Falha na confirmação.');
            }
          }
        }
      ]
    });
  });

  container.querySelector('#impUndoBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Desfazer última importação?',
      message: 'A operação só continuará se não existirem movimentações ou edições dependentes posteriores.',
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Desfazer',
          variant: 'btn-danger-outline',
          onClick: async () => {
            try {
              const count = await repo.undoLastImport(getCurrentOperator());
              showToast(`Importação desfeita; ${count} registros restaurados.`);
              renderImport(ctx);
            } catch (e) {
              showToast(e.message || 'Não foi seguro desfazer.');
            }
          }
        }
      ]
    });
  });
}

/* ==================== 11. BACKUP (.asb v1–v4) E EXPORTAÇÃO ==================== */
export async function renderBackup(ctx) {
  const { container, repo } = ctx;

  container.innerHTML = `
    <h2 class="section-title">Backup e exportação</h2>
    <p class="section-sub">Os arquivos são gerados localmente e entregues pelo compartilhamento nativo do iOS (Arquivos, AirDrop etc.). Compatível 100% com o backup <strong>.asb</strong> do Android.</p>

    <div style="display:flex;flex-direction:column;gap:10px">
      <button id="expCsvBtn" type="button" class="btn btn-block">Exportar inventário em CSV</button>
      <button id="expXlsxBtn" type="button" class="btn btn-block">Exportar base consolidada em Excel (8 abas)</button>
      <button id="createAsbBtn" type="button" class="btn btn-outline btn-block">Criar backup criptografado (.asb v4)</button>
      <button id="restoreAsbBtn" type="button" class="btn btn-outline btn-block">Restaurar backup (.asb v1–v4)</button>
    </div>

    <input id="asbFileInput" type="file" accept=".asb,application/octet-stream,*/*" class="hidden" />

    <div id="bkStatusCard" class="card" style="margin-top:14px">
      <div id="bkStatusText" class="row-sub">Pronto.</div>
    </div>
  `;

  const statusEl = container.querySelector('#bkStatusText');
  const asbInput = container.querySelector('#asbFileInput');

  container.querySelector('#expCsvBtn').addEventListener('click', async () => {
    performFeedback();
    statusEl.textContent = 'Exportando inventário CSV...';
    try {
      const csv = await buildInventoryCsv(repo);
      await shareOrDownloadFile(csv, `inventario-dho-fsa-${todayIso()}.csv`, 'text/csv;charset=utf-8');
      statusEl.textContent = 'Inventário CSV exportado.';
    } catch (e) {
      statusEl.textContent = e.message || 'Falha ao exportar CSV.';
    }
  });

  container.querySelector('#expXlsxBtn').addEventListener('click', async () => {
    performFeedback();
    statusEl.textContent = 'Preparando exportação Excel...';
    try {
      const bytes = await exportConsolidatedExcel(repo, (stage) => { statusEl.textContent = stage; });
      await shareOrDownloadFile(bytes, `Arquivo-DHO-FSA-Base-Consolidada-${todayIso()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      statusEl.textContent = 'Base consolidada Excel exportada com oito abas.';
    } catch (e) {
      statusEl.textContent = e.message || 'Falha ao exportar Excel.';
    }
  });

  container.querySelector('#createAsbBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Proteger backup (.asb)',
      message: 'Crie uma senha com pelo menos 8 caracteres. O arquivo pode ser restaurado tanto neste iPhone quanto no tablet Android.',
      bodyHtml: `<input id="asbPass" class="input" type="password" placeholder="Senha (mín. 8 caracteres)" />`,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Criar backup',
          onClick: async (sheet) => {
            const pass = sheet.querySelector('#asbPass').value;
            statusEl.textContent = 'Criptografando backup (AES-GCM / PBKDF2)...';
            try {
              const bytes = await createEncryptedBackupBytes(repo, pass);
              await shareOrDownloadFile(bytes, `arquivo-dho-fsa-${todayIso()}.asb`, 'application/octet-stream');
              statusEl.textContent = 'Backup criptografado (.asb v4) criado com sucesso.';
            } catch (e) {
              statusEl.textContent = e.message || 'Falha ao criar backup.';
              showToast(e.message || 'Falha ao criar backup.');
              return false;
            }
          }
        }
      ]
    });
  });

  container.querySelector('#restoreAsbBtn').addEventListener('click', () => {
    performFeedback();
    asbInput.value = '';
    asbInput.click();
  });

  asbInput.addEventListener('change', async () => {
    const file = asbInput.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    openModal({
      title: 'Restaurar backup (.asb)',
      message: `Arquivo: ${file.name}\nInforme a senha usada na criação do backup. Os dados locais serão substituídos somente após validação.`,
      bodyHtml: `<input id="restorePass" class="input" type="password" placeholder="Senha do backup" />`,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Validar e restaurar',
          onClick: async (sheet) => {
            const pass = sheet.querySelector('#restorePass').value;
            statusEl.textContent = 'Validando e restaurando backup...';
            try {
              const res = await restoreEncryptedBackupBytes(repo, new Uint8Array(buf), pass, getCurrentOperator());
              statusEl.textContent = `Backup v${res.version} restaurado com sucesso (${res.employeeCount} colaboradores).`;
              showToast('Backup restaurado com sucesso!');
            } catch (e) {
              statusEl.textContent = `Restauração cancelada: ${e.message}`;
              showToast(e.message || 'Falha ao restaurar backup.');
              return false;
            }
          }
        }
      ]
    });
  });
}

/* ==================== 12. CONFIGURAÇÕES ==================== */
const ROLES = ['OPERADOR', 'AUDITOR', 'APROVADOR', 'ADMINISTRADOR'];

export async function renderSettings(ctx) {
  const { container, repo, access, applyTheme } = ctx;
  const s = getSettings();
  let users = await repo.getActiveUsers();

  container.innerHTML = `
    <h2 class="section-title">Configurações locais</h2>
    <div class="card">
      <div class="field-group"><label class="field-label">Responsável padrão</label><input id="setResp" class="input" value="${esc(s.responsible)}" /></div>
      <div class="field-group"><label class="field-label">Capacidade padrão por gaveta</label><input id="setCap" class="input" type="number" inputmode="numeric" value="${s.capacity}" /></div>
      <label class="switch-row"><span>Modo escuro</span><input id="setDark" type="checkbox" ${s.dark ? 'checked' : ''} /></label>
    </div>

    <h3 class="section-title" style="font-size:16px">Interação</h3>
    <div class="card">
      <label class="switch-row"><span>Animações de toque</span><input id="setAnim" type="checkbox" ${s.touchAnimation ? 'checked' : ''} /></label>
      <label class="switch-row"><span>Som ao tocar</span><input id="setSound" type="checkbox" ${s.touchSound ? 'checked' : ''} /></label>
      <label class="switch-row"><span>Vibração curta ao tocar</span><input id="setHaptic" type="checkbox" ${s.touchHaptic ? 'checked' : ''} /></label>
      <button id="testFbBtn" type="button" class="btn btn-outline btn-block btn-sm" style="margin-top:6px">Testar feedback</button>
    </div>

    <h3 class="section-title" style="font-size:16px">Acesso e segurança</h3>
    <div class="card">
      <label class="switch-row"><span>Solicitar usuário e PIN ao abrir</span><input id="setPin" type="checkbox" ${s.pinEnabled ? 'checked' : ''} /></label>
      <div class="field-group"><label class="field-label">Bloquear após quantos minutos</label><input id="setLock" class="input" type="number" inputmode="numeric" value="${s.lockMinutes}" /></div>
      <div class="btn-row" style="margin-bottom:8px">
        <button id="addUserBtn" type="button" class="btn btn-outline btn-sm">Adicionar usuário</button>
        <button id="manageUsersBtn" type="button" class="btn btn-outline btn-sm" ${users.length ? '' : 'disabled'}>Gerenciar usuários</button>
      </div>
      <div id="usersSummary" class="row-sub">${users.length ? users.map((u) => `${u.displayName} • ${u.role}`).join('\n') : 'Nenhum usuário configurado.'}</div>
    </div>

    <button id="saveSetBtn" type="button" class="btn btn-block" style="margin-bottom:10px">Salvar configurações</button>
    <button id="togglePatternBtn" type="button" class="btn btn-outline btn-block btn-sm">Ver padrão das planilhas de importação</button>
    <div id="patternBox" class="card hidden" style="margin-top:8px"><div class="row-sub">${esc(IMPORT_PATTERN_TEXT)}</div></div>

    <div class="card" style="margin-top:12px">
      <strong>Arquivo DHO FSA 2.2.0-final (Web App PWA)</strong>
      <div class="row-sub">100% offline • IndexedDB v4 • Backup .asb v1–v4 compatível com Android • Otimizado para Safari iOS.</div>
    </div>
  `;

  container.querySelector('#testFbBtn').addEventListener('click', () => {
    saveSettings({
      touchAnimation: container.querySelector('#setAnim').checked,
      touchSound: container.querySelector('#setSound').checked,
      touchHaptic: container.querySelector('#setHaptic').checked
    });
    performFeedback();
    showToast('Feedback testado.');
  });

  container.querySelector('#togglePatternBtn').addEventListener('click', () => {
    const box = container.querySelector('#patternBox');
    box.classList.toggle('hidden');
  });

  container.querySelector('#addUserBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Novo usuário local',
      bodyHtml: `
        <div class="field-group"><label class="field-label">Nome do usuário</label><input id="uName" class="input" /></div>
        <div class="field-group"><label class="field-label">Perfil</label><select id="uRole" class="select">${ROLES.map((r) => `<option value="${r}">${r}</option>`).join('')}</select></div>
        <div class="field-group"><label class="field-label">PIN (4 a 12 números)</label><input id="uPin" class="input" type="password" inputmode="numeric" /></div>
      `,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Adicionar',
          onClick: async (sheet) => {
            try {
              await access.createUser(sheet.querySelector('#uName').value, sheet.querySelector('#uRole').value, sheet.querySelector('#uPin').value);
              showToast('Usuário criado. Ative o PIN e salve as configurações.');
              renderSettings(ctx);
            } catch (e) {
              showToast(e.message || 'Erro ao criar usuário.');
              return false;
            }
          }
        }
      ]
    });
  });

  container.querySelector('#manageUsersBtn').addEventListener('click', () => {
    performFeedback();
    if (!users.length) return;
    openModal({
      title: 'Gerenciar usuários locais',
      bodyHtml: users.map((u) => `<button type="button" class="card user-pick" data-uid="${u.id}" style="width:100%;text-align:left;cursor:pointer"><strong>${esc(u.displayName)}</strong><div class="row-sub">${esc(u.role)}</div></button>`).join(''),
      onMount: (sheet) => {
        sheet.querySelectorAll('.user-pick').forEach((btn) => {
          btn.addEventListener('click', () => {
            const u = users.find((x) => x.id === Number(btn.dataset.uid));
            openEditUserModal(u);
          });
        });
      },
      actions: [{ label: 'Fechar', variant: 'btn-outline' }]
    });
  });

  function openEditUserModal(user) {
    openModal({
      title: `Editar usuário: ${user.displayName}`,
      bodyHtml: `
        <div class="field-group"><label class="field-label">Nome</label><input id="euName" class="input" value="${esc(user.displayName)}" /></div>
        <div class="field-group"><label class="field-label">Perfil</label><select id="euRole" class="select">${ROLES.map((r) => `<option value="${r}" ${r === user.role ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
        <div class="field-group"><label class="field-label">Novo PIN (deixe vazio para manter)</label><input id="euPin" class="input" type="password" inputmode="numeric" /></div>
      `,
      actions: [
        {
          label: 'Desativar',
          variant: 'btn-danger-outline',
          onClick: async () => {
            try {
              await access.deactivateUser(user);
              showToast(`Usuário ${user.displayName} desativado.`);
              renderSettings(ctx);
            } catch (e) {
              showToast(e.message || 'Não foi possível desativar.');
              return false;
            }
          }
        },
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Salvar',
          onClick: async (sheet) => {
            try {
              await access.updateUser(user, sheet.querySelector('#euName').value, sheet.querySelector('#euRole').value, sheet.querySelector('#euPin').value);
              showToast('Usuário atualizado.');
              renderSettings(ctx);
            } catch (e) {
              showToast(e.message || 'Não foi possível atualizar.');
              return false;
            }
          }
        }
      ]
    });
  }

  container.querySelector('#saveSetBtn').addEventListener('click', () => {
    performFeedback();
    const pinOn = container.querySelector('#setPin').checked;
    if (pinOn && !users.length) {
      showToast('Adicione ao menos um usuário antes de ativar o PIN.');
      container.querySelector('#setPin').checked = false;
      return;
    }
    const dark = container.querySelector('#setDark').checked;
    saveSettings({
      responsible: container.querySelector('#setResp').value.trim() || 'Operador local',
      capacity: Math.min(5000, Math.max(1, Number(container.querySelector('#setCap').value) || 300)),
      dark,
      touchAnimation: container.querySelector('#setAnim').checked,
      touchSound: container.querySelector('#setSound').checked,
      touchHaptic: container.querySelector('#setHaptic').checked,
      pinEnabled: pinOn,
      lockMinutes: Math.min(120, Math.max(1, Number(container.querySelector('#setLock').value) || 5))
    });
    applyTheme(dark);
    showToast('Configurações salvas neste dispositivo.');
  });
}
