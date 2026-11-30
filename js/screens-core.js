import { getCurrentOperator } from './access.js';
import {
  HISTORY_FILTERS,
  extractCandidateNamesFromOcr,
  extractMixedFromOcr,
  extractRegistrationsFromOcr,
  formatMarkCompact,
  historyPeriodLabel,
  matchOcrNames,
  matchesHistoryFilter
} from './domain.js';
import { compareRegistrations, formatCompactRange, normalizeRegistration } from './ranges.js';
import { recognizeImageOffline } from './ocr.js';
import {
  attachLongPress,
  esc,
  fmtDateTime,
  openModal,
  performFeedback,
  showEmployeeMarkModal,
  showToast
} from './ui-helpers.js';

/* ==================== 1. PAINEL INTERATIVO ==================== */
export async function renderDashboard(ctx) {
  const { container, repo, navigate } = ctx;
  const stats = await repo.getDashboardStats();

  container.innerHTML = `
    <h2 class="section-title">Visão geral</h2>
    <p class="section-sub">Dados locais do arquivo físico • Toque em um cartão para abrir</p>

    <div class="stat-grid">
      <button type="button" class="stat-card" data-go="total">
        <div class="stat-num">${stats.total}</div>
        <div class="stat-label">Total de colaboradores</div>
      </button>
      <button type="button" class="stat-card" data-go="active">
        <div class="stat-num">${stats.active}</div>
        <div class="stat-label">Ativos</div>
      </button>
      <button type="button" class="stat-card" data-go="terminated">
        <div class="stat-num">${stats.terminated}</div>
        <div class="stat-label">Desligados</div>
      </button>
      <button type="button" class="stat-card" data-go="pending">
        <div class="stat-num">${stats.pendingFolders}</div>
        <div class="stat-label">Pastas pendentes</div>
      </button>
      <button type="button" class="stat-card" data-go="withdrawn">
        <div class="stat-num">${stats.withdrawn}</div>
        <div class="stat-label">Pastas retiradas</div>
      </button>
      <button type="button" class="stat-card" data-go="map">
        <div class="stat-num">${stats.drawersInUse}</div>
        <div class="stat-label">Em uso • ${stats.drawersReserve} reserva • ${stats.drawersFull} lotadas</div>
      </button>
    </div>

    ${stats.hasRealData ? '' : `
      <div class="card">
        <strong>Dados de demonstração</strong>
        <div class="row-sub">As matrículas 99000001–99000004 são fictícias e serão substituídas automaticamente na primeira importação real ou restauração de backup .asb.</div>
      </div>
    `}
  `;

  container.querySelectorAll('.stat-card').forEach((card) => {
    card.addEventListener('click', () => {
      performFeedback();
      const go = card.dataset.go;
      if (go === 'total') navigate('search', { filter: 'ALL' });
      else if (go === 'active') navigate('search', { filter: 'ACTIVE' });
      else if (go === 'terminated') navigate('search', { filter: 'TERMINATED' });
      else if (go === 'pending') navigate('newEmployees');
      else if (go === 'withdrawn') navigate('search', { filter: 'WITHDRAWN' });
      else if (go === 'map') navigate('physicalMap');
    });
  });
}

/* ==================== 2. CONSULTA INDIVIDUAL ==================== */
const SEARCH_FILTERS = [
  { id: 'ALL', label: 'Todos' },
  { id: 'ACTIVE', label: 'Ativos' },
  { id: 'TERMINATED', label: 'Desligados' },
  { id: 'WITHDRAWN', label: 'Retiradas' },
  { id: 'NO_LOCATION', label: 'Sem local' },
  { id: 'MARKED', label: 'Marcados' }
];

export async function renderSearch(ctx) {
  const { container, repo, navigate, params = {} } = ctx;
  let activeFilter = params.filter || 'ALL';
  let queryText = params.registration || '';
  let selectedReg = params.registration || null;
  const openSource = params.source || 'Consulta';

  container.innerHTML = `
    <div class="field-group">
      <input id="searchInput" class="input" type="search" placeholder="Buscar por matrícula ou nome..." value="${esc(queryText)}" autocomplete="off" />
    </div>
    <div id="searchFilters" class="chips-row">
      ${SEARCH_FILTERS.map((f) => `<button type="button" class="chip ${f.id === activeFilter ? 'active' : ''}" data-filter="${f.id}">${f.label}</button>`).join('')}
    </div>
    <button id="addEmpBtn" type="button" class="btn btn-outline btn-block btn-sm" style="margin-bottom:10px">+ Cadastrar colaborador manualmente</button>
    <div class="search-split">
      <div id="searchList"></div>
      <div id="searchDetail"></div>
    </div>
  `;

  const inputEl = container.querySelector('#searchInput');
  const listEl = container.querySelector('#searchList');
  const detailEl = container.querySelector('#searchDetail');

  let employees = [];
  let marks = new Map();
  let checkouts = new Map();

  async function reloadData() {
    [employees, marks, checkouts] = await Promise.all([
      repo.getEmployees(),
      repo.getEmployeeMarksMap(),
      repo.getOpenCheckoutsMap()
    ]);
  }

  function renderList() {
    const q = queryText.trim().toLowerCase();
    const filtered = employees.filter((e) => {
      const m = marks.get(e.registration);
      const matchesQuery = !q ||
        e.registration.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        (m?.classification || '').toLowerCase().includes(q) ||
        (m?.observation || '').toLowerCase().includes(q);
      if (!matchesQuery) return false;
      if (activeFilter === 'ACTIVE') return e.currentStatus === 'ATIVO';
      if (activeFilter === 'TERMINATED') return e.currentStatus === 'DESLIGADO';
      if (activeFilter === 'WITHDRAWN') return checkouts.has(e.registration);
      if (activeFilter === 'NO_LOCATION') return e.cabinetNumber == null || e.drawerNumber == null;
      if (activeFilter === 'MARKED') return marks.has(e.registration);
      return true;
    }).slice(0, 150);

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">Nenhum colaborador encontrado neste filtro.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((emp) => {
      const m = marks.get(emp.registration);
      const co = checkouts.get(emp.registration);
      const loc = (emp.cabinetNumber != null && emp.drawerNumber != null)
        ? `Arm. ${emp.cabinetNumber} • Gav. ${emp.drawerNumber}`
        : 'Sem localização';
      const badge = formatMarkCompact(m);
      return `
        <div class="card ${emp.registration === selectedReg ? 'selected' : ''}" data-reg="${esc(emp.registration)}">
          <div class="list-row">
            <input type="checkbox" class="row-checkbox" data-check="${esc(emp.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
            <div class="row-body">
              <div class="row-title">${esc(emp.name)}</div>
              <div class="row-sub">${esc(emp.registration)} • ${esc(emp.currentStatus)} • ${esc(loc)}${co ? ' • PASTA RETIRADA' : ''}\nIntervalo: ${esc(emp.folderRange || '—')}</div>
              ${badge ? `<span class="mark-badge" data-mark="${esc(emp.registration)}">${esc(badge)}</span>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.card').forEach((card) => {
      const reg = card.dataset.reg;
      const emp = employees.find((e) => e.registration === reg);
      if (!emp) return;

      const cb = card.querySelector('.row-checkbox');
      cb.addEventListener('click', (ev) => ev.stopPropagation());
      cb.addEventListener('change', async () => {
        performFeedback();
        await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
        await reloadData();
        renderList();
        if (selectedReg === reg) await renderDetail(reg, false);
      });

      const badgeEl = card.querySelector('.mark-badge');
      if (badgeEl) {
        badgeEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openMarkFor(emp);
        });
      }

      attachLongPress(card, () => openMarkFor(emp));

      card.addEventListener('click', async () => {
        performFeedback();
        selectedReg = reg;
        renderList();
        await renderDetail(reg, true, 'Consulta');
        if (window.innerWidth < 760) detailEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function openMarkFor(emp) {
    showEmployeeMarkModal({
      repo,
      registration: emp.registration,
      employeeName: emp.name,
      currentMark: marks.get(emp.registration),
      onSaved: async () => {
        await reloadData();
        renderList();
        if (selectedReg === emp.registration) await renderDetail(emp.registration, false);
      }
    });
  }

  async function renderDetail(reg, logHistory = false, source = openSource) {
    if (!reg) {
      detailEl.innerHTML = '';
      return;
    }
    const emp = await repo.getEmployee(reg);
    if (!emp) {
      detailEl.innerHTML = '';
      return;
    }
    if (logHistory) await repo.recordConsultation(emp, source);
    const [att, co, mark, movs] = await Promise.all([
      repo.getAttentionMark(reg),
      repo.getOne('open_checkouts', reg),
      repo.getOne('employee_marks', reg),
      repo.getEmployeeMovements(reg)
    ]);

    const compact = formatMarkCompact(mark);
    const physicalLine = co
      ? `PASTA RETIRADA por ${co.withdrawnBy} em ${fmtDateTime(co.withdrawnAt)}`
      : 'NO ARQUIVO';

    const movText = movs.length
      ? 'Últimas movimentações:\n' + movs.slice(0, 5).map((m) => `• ${fmtDateTime(m.occurredAt)} — ${m.action} (${m.responsible})${m.withdrawnBy ? ` • Por: ${m.withdrawnBy}` : ''}`).join('\n')
      : 'Movimentações: nenhum registro até o momento.';

    detailEl.innerHTML = `
      <div class="card">
        <div class="list-row">
          <input id="detailCheck" type="checkbox" class="row-checkbox" ${mark?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          <div class="row-body">
            <div id="detailName" class="row-title" style="font-size:18px">${esc(emp.name)}</div>
            <div id="detailMarkLine" class="mark-badge">${esc(compact || 'Toque no nome para definir classificação / observação')}</div>
          </div>
        </div>

        <div class="row-sub" style="margin-top:10px">Matrícula: ${esc(emp.registration)}
Cargo: ${esc(emp.jobTitle || '—')}
Status: ${esc(emp.currentStatus)}
Situação: ${esc(emp.currentSituation || '—')}
Admissão: ${esc(emp.admissionDate || '—')}
Rescisão: ${esc(emp.terminationDate || '—')}
Armário: ${emp.cabinetNumber ?? '—'}  •  Gaveta: ${emp.drawerNumber ?? '—'}
Intervalo da pasta: ${esc(emp.folderRange || '—')}
Localização: ${emp.folderCreated ? 'CONFIRMADA' : 'SUGERIDA PELO INTERVALO'}
Situação física: ${esc(physicalLine)}</div>

        <div class="movements-box">${esc(movText)}</div>

        <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
          <button id="detailMarkBtn" type="button" class="btn btn-outline btn-block btn-sm">Classificação e observação</button>
          <button id="detailAttBtn" type="button" class="btn ${att ? 'btn-amber-outline' : 'btn-outline'} btn-block btn-sm">
            ${att ? '★ Marcado para Atenção' : '☆ Marcar para Atenção'}
          </button>
          <div class="btn-row">
            <button id="detailWithdrawBtn" type="button" class="btn ${co ? 'btn-amber' : ''}">
              ${co ? 'Pasta retirada' : 'Registrar retirada'}
            </button>
            <button id="detailReturnBtn" type="button" class="btn btn-outline">Registrar devolução</button>
          </div>
          <button id="detailLocBtn" type="button" class="btn btn-ghost btn-block btn-sm">Editar localização / transferir pasta</button>
        </div>
      </div>
    `;

    detailEl.querySelector('#detailCheck').addEventListener('change', async (ev) => {
      performFeedback();
      await repo.toggleEmployeeMark(reg, ev.target.checked, getCurrentOperator());
      await reloadData();
      renderList();
      await renderDetail(reg, false);
    });

    const openEditMark = () => openMarkFor(emp);
    detailEl.querySelector('#detailName').addEventListener('click', openEditMark);
    attachLongPress(detailEl.querySelector('#detailName'), openEditMark);
    detailEl.querySelector('#detailMarkLine').addEventListener('click', openEditMark);
    detailEl.querySelector('#detailMarkBtn').addEventListener('click', openEditMark);

    /* Retorno automático ao desmarcar Atenção (item 4) */
    detailEl.querySelector('#detailAttBtn').addEventListener('click', () => {
      performFeedback();
      const acts = [{ label: 'Cancelar', variant: 'btn-outline' }];
      if (att) {
        acts.unshift({
          label: 'Remover atenção',
          variant: 'btn-danger-outline',
          onClick: async () => {
            await repo.removeAttention(reg);
            if (openSource === 'Atenção') {
              showToast('Colaborador removido da área Atenção.');
              navigate('attention');
            } else {
              await reloadData();
              await renderDetail(reg, false);
              showToast('Colaborador removido da área Atenção.');
            }
          }
        });
      }
      acts.push({
        label: 'Salvar',
        onClick: async (sheet) => {
          await repo.saveAttention(reg, sheet.querySelector('#attNote').value);
          await reloadData();
          await renderDetail(reg, false);
          showToast('Colaborador marcado para acompanhamento.');
        }
      });
      openModal({
        title: att ? 'Atenção' : 'Marcar para Atenção',
        message: `${emp.name}\nMatrícula ${emp.registration}`,
        bodyHtml: `<textarea id="attNote" class="textarea" placeholder="Anotação opcional">${esc(att?.note || '')}</textarea>`,
        actions: acts
      });
    });

    /* Botão dinâmico de Retirada (item 5) */
    detailEl.querySelector('#detailWithdrawBtn').addEventListener('click', () => {
      performFeedback();
      if (co) {
        openModal({
          title: 'Pasta retirada',
          message: `Colaborador: ${emp.name}\nMatrícula: ${emp.registration}\n\nRetirada por: ${co.withdrawnBy}\nRegistrado por: ${co.responsible}\nData e hora: ${fmtDateTime(co.withdrawnAt)}${co.observation ? `\nObservação: ${co.observation}` : ''}`,
          actions: [
            { label: 'Fechar', variant: 'btn-outline' },
            {
              label: 'Registrar devolução',
              onClick: () => openMovementModal(emp, false)
            }
          ]
        });
      } else {
        openMovementModal(emp, true);
      }
    });

    detailEl.querySelector('#detailReturnBtn').addEventListener('click', () => {
      performFeedback();
      openMovementModal(emp, false);
    });

    detailEl.querySelector('#detailLocBtn').addEventListener('click', () => {
      performFeedback();
      openModal({
        title: 'Editar localização',
        message: 'A alteração será registrada como transferência.',
        bodyHtml: `
          <div class="field-group"><label class="field-label">Armário</label><input id="locCab" class="input" type="number" inputmode="numeric" value="${emp.cabinetNumber ?? ''}" /></div>
          <div class="field-group"><label class="field-label">Gaveta</label><input id="locDraw" class="input" type="number" inputmode="numeric" value="${emp.drawerNumber ?? ''}" /></div>
        `,
        actions: [
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Salvar',
            onClick: async (sheet) => {
              try {
                const c = Number(sheet.querySelector('#locCab').value);
                const d = Number(sheet.querySelector('#locDraw').value);
                await repo.changeLocation(emp, c, d, getCurrentOperator());
                await reloadData();
                renderList();
                await renderDetail(reg, false);
                showToast('Localização atualizada e movimentação registrada.');
              } catch (e) {
                showToast(e.message || 'Não foi possível alterar a localização.');
                return false;
              }
            }
          }
        ]
      });
    });
  }

  function openMovementModal(emp, isWithdraw) {
    openModal({
      title: isWithdraw ? 'Registrar retirada' : 'Registrar devolução',
      message: `${emp.name}\nMatrícula ${emp.registration}`,
      bodyHtml: isWithdraw
        ? `
          <div class="field-group"><label class="field-label">Retirada por (responsável)</label><input id="movWho" class="input" placeholder="Nome de quem retirou" /></div>
          <div class="field-group"><label class="field-label">Observação (opcional)</label><input id="movObs" class="input" placeholder="Motivo ou setor" /></div>
        `
        : `<div class="field-group"><label class="field-label">Observação da devolução (opcional)</label><input id="movObs" class="input" placeholder="Observação" /></div>`,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Confirmar',
          onClick: async (sheet) => {
            try {
              if (isWithdraw) {
                const who = sheet.querySelector('#movWho').value.trim() || getCurrentOperator();
                const obs = sheet.querySelector('#movObs').value.trim() || null;
                await repo.withdraw(emp.registration, who, getCurrentOperator(), obs);
                showToast('Retirada registrada.');
              } else {
                const obs = sheet.querySelector('#movObs').value.trim() || null;
                await repo.returnFolder(emp.registration, getCurrentOperator(), obs);
                showToast('Devolução registrada.');
              }
              await reloadData();
              renderList();
              await renderDetail(emp.registration, false);
            } catch (e) {
              showToast(e.message || 'Não foi possível registrar.');
              return false;
            }
          }
        }
      ]
    });
  }

  container.querySelector('#searchFilters').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.chip');
    if (!btn) return;
    performFeedback();
    activeFilter = btn.dataset.filter;
    container.querySelectorAll('#searchFilters .chip').forEach((c) => c.classList.toggle('active', c.dataset.filter === activeFilter));
    renderList();
  });

  inputEl.addEventListener('input', () => {
    queryText = inputEl.value;
    renderList();
  });

  container.querySelector('#addEmpBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Cadastro manual',
      bodyHtml: `
        <div class="field-group"><label class="field-label">Matrícula</label><input id="newReg" class="input" inputmode="numeric" placeholder="Somente números" /></div>
        <div class="field-group"><label class="field-label">Nome completo</label><input id="newName" class="input" placeholder="Nome do colaborador" /></div>
        <div class="field-group"><label class="field-label">Admissão (AAAA-MM-DD)</label><input id="newAdm" class="input" placeholder="2026-11-29" /></div>
        <div class="field-group"><label class="field-label">Cargo</label><input id="newJob" class="input" placeholder="Cargo" /></div>
      `,
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Cadastrar',
          onClick: async (sheet) => {
            try {
              await repo.addEmployee(
                sheet.querySelector('#newReg').value,
                sheet.querySelector('#newName').value,
                sheet.querySelector('#newAdm').value,
                sheet.querySelector('#newJob').value,
                getCurrentOperator()
              );
              await reloadData();
              renderList();
              showToast('Colaborador cadastrado. A pasta ficará na fila de novos.');
            } catch (e) {
              showToast(e.message || 'Não foi possível cadastrar.');
              return false;
            }
          }
        }
      ]
    });
  });

  await reloadData();
  renderList();
  if (selectedReg) await renderDetail(selectedReg, true, openSource);
}

/* ==================== 3. CONSULTA MÚLTIPLA (GRADE EXCEL RESPONSIVA + OCR PASTAS ENFILEIRADAS) ==================== */
export async function renderMultiSearch(ctx) {
  const { container, repo, navigate } = ctx;
  let currentRows = [];
  let marks = await repo.getEmployeeMarksMap();
  let pendingOcrMode = 'MIXED';

  container.innerHTML = `
    <p class="section-sub">Cole uma matrícula por linha, use o <strong>Texto ao Vivo</strong> do iPhone ou o leitor <strong>OCR offline</strong> (pastas enfileiradas). Toque/segure no nome para classificar.</p>

    <div class="field-group">
      <textarea id="multiInput" class="textarea" placeholder="Cole as matrículas aqui (uma por linha) ou use Texto ao Vivo / Câmera OCR..." autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
    </div>

    <div class="btn-row" style="margin-bottom:8px">
      <button id="multiRunBtn" type="button" class="btn">Localizar</button>
      <button id="multiOcrBtn" type="button" class="btn btn-outline">📷 Câmera / OCR</button>
      <button id="multiCopyBtn" type="button" class="btn btn-outline" style="flex:0.65">Copiar</button>
    </div>

    <input id="ocrCameraInput" type="file" accept="image/*" capture="environment" class="hidden" />
    <input id="ocrGalleryInput" type="file" accept="image/*" class="hidden" />

    <div id="ocrStatusCard" class="card hidden">
      <div class="spinner"></div>
      <div class="progress-track"><div id="ocrBar" class="progress-fill"></div></div>
      <div id="ocrStatusText" class="row-sub" style="text-align:center">Iniciando OCR offline...</div>
    </div>

    <div id="multiSummary" class="row-title" style="font-size:13px;margin:6px 0"></div>

    <div class="excel-wrap">
      <!-- Modo compacto (iPhone / celular retrato): 3 colunas = 100% largura, ZERO rolagem horizontal -->
      <table class="excel-table excel-compact-only">
        <colgroup>
          <col style="width:40px" />
          <col style="width:98px" />
          <col style="width:auto" />
        </colgroup>
        <thead>
          <tr>
            <th class="excel-center">✓</th>
            <th class="excel-center">Localização</th>
            <th>Colaborador</th>
          </tr>
        </thead>
        <tbody id="multiTableCompact">
          <tr><td colspan="3" class="empty-state">Informe matrículas ou use o OCR para gerar a tabela.</td></tr>
        </tbody>
      </table>

      <!-- Modo tela larga (Tablet / Paisagem / Desktop): 7 colunas proporcionais sem cortes -->
      <table class="excel-table excel-wide-only">
        <colgroup>
          <col style="width:44px" />
          <col style="width:52px" />
          <col style="width:52px" />
          <col style="width:16%" />
          <col style="width:13%" />
          <col style="width:29%" />
          <col style="width:24%" />
        </colgroup>
        <thead>
          <tr>
            <th class="excel-center">✓</th>
            <th class="excel-center">Arm.</th>
            <th class="excel-center">Gav.</th>
            <th>Intervalo</th>
            <th>Matrícula</th>
            <th>Nome</th>
            <th>Classificação / Obs.</th>
          </tr>
        </thead>
        <tbody id="multiTableWide">
          <tr><td colspan="7" class="empty-state">Informe matrículas ou use o OCR para gerar a tabela.</td></tr>
        </tbody>
      </table>
    </div>
  `;

  const inputEl = container.querySelector('#multiInput');
  const summaryEl = container.querySelector('#multiSummary');
  const compactBody = container.querySelector('#multiTableCompact');
  const wideBody = container.querySelector('#multiTableWide');
  const ocrCard = container.querySelector('#ocrStatusCard');
  const ocrBar = container.querySelector('#ocrBar');
  const ocrText = container.querySelector('#ocrStatusText');
  const camInput = container.querySelector('#ocrCameraInput');
  const galInput = container.querySelector('#ocrGalleryInput');

  function bindTableInteractions(tbody) {
    tbody.querySelectorAll('.row-checkbox').forEach((cb) => {
      cb.addEventListener('change', async () => {
        performFeedback();
        await repo.toggleEmployeeMark(cb.dataset.check, cb.checked, getCurrentOperator());
        marks = await repo.getEmployeeMarksMap();
        renderTable();
      });
    });

    tbody.querySelectorAll('[data-mark]').forEach((cell) => {
      const reg = cell.dataset.mark;
      const row = currentRows.find((r) => r.type === 'located' && r.employee.registration === reg);
      if (!row) return;
      const openDialog = () => {
        performFeedback();
        showEmployeeMarkModal({
          repo,
          registration: reg,
          employeeName: row.employee.name,
          currentMark: marks.get(reg),
          onOpenProfile: () => navigate('search', { registration: reg, source: 'Consulta múltipla' }),
          onSaved: async () => {
            marks = await repo.getEmployeeMarksMap();
            renderTable();
          }
        });
      };
      cell.addEventListener('click', openDialog);
      attachLongPress(cell, openDialog);
    });

    tbody.querySelectorAll('.excel-open').forEach((cell) => {
      cell.addEventListener('click', () => {
        performFeedback();
        navigate('search', { registration: cell.dataset.reg, source: 'Consulta múltipla' });
      });
    });
  }

  function renderTable() {
    if (!currentRows.length) {
      compactBody.innerHTML = `<tr><td colspan="3" class="empty-state">Nenhuma matrícula informada.</td></tr>`;
      wideBody.innerHTML = `<tr><td colspan="7" class="empty-state">Nenhuma matrícula informada.</td></tr>`;
      return;
    }

    compactBody.innerHTML = currentRows.map((row) => {
      if (row.type === 'notice') {
        return `
          <tr class="notice-row">
            <td class="excel-center">—</td>
            <td class="excel-center"><div class="excel-loc-range">${esc(row.status)}</div></td>
            <td><strong>${esc(row.value)}</strong> • Verificar entrada</td>
          </tr>
        `;
      }
      const emp = row.employee;
      const m = marks.get(emp.registration);
      const compact = formatMarkCompact(m);
      const locPrimary = (emp.cabinetNumber != null && emp.drawerNumber != null)
        ? `A${emp.cabinetNumber} • G${emp.drawerNumber}`
        : 'Sem local';
      const compactRange = formatCompactRange(emp.folderRange);
      return `
        <tr>
          <td class="excel-center">
            <input type="checkbox" class="row-checkbox" data-check="${esc(emp.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          </td>
          <td class="excel-center excel-open" data-reg="${esc(emp.registration)}">
            <div class="excel-loc-primary">${esc(locPrimary)}</div>
            <div class="excel-loc-range">${esc(compactRange)}</div>
          </td>
          <td data-mark="${esc(emp.registration)}">
            <div class="excel-emp-line"><span class="excel-emp-reg">${esc(emp.registration)}</span>${esc(emp.name)}</div>
            ${compact ? `<span class="excel-compact-mark">${esc(compact)}</span>` : ''}
          </td>
        </tr>
      `;
    }).join('');

    wideBody.innerHTML = currentRows.map((row) => {
      if (row.type === 'notice') {
        return `
          <tr class="notice-row">
            <td class="excel-center">—</td>
            <td class="excel-center">—</td>
            <td class="excel-center">—</td>
            <td>${esc(row.status)}</td>
            <td>${esc(row.value)}</td>
            <td>${esc(row.status)}</td>
            <td>Verificar entrada</td>
          </tr>
        `;
      }
      const emp = row.employee;
      const m = marks.get(emp.registration);
      const compact = formatMarkCompact(m);
      const compactRange = formatCompactRange(emp.folderRange);
      return `
        <tr>
          <td class="excel-center">
            <input type="checkbox" class="row-checkbox" data-check="${esc(emp.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          </td>
          <td class="excel-center excel-open" style="font-weight:700" data-reg="${esc(emp.registration)}">${emp.cabinetNumber ?? '—'}</td>
          <td class="excel-center excel-open" style="font-weight:700" data-reg="${esc(emp.registration)}">${emp.drawerNumber ?? '—'}</td>
          <td class="excel-range-cell excel-open" data-reg="${esc(emp.registration)}">${esc(compactRange)}</td>
          <td class="excel-open" style="font-weight:700;font-size:12px" data-reg="${esc(emp.registration)}">${esc(emp.registration)}</td>
          <td class="excel-name-cell" data-mark="${esc(emp.registration)}">${esc(emp.name)}</td>
          <td class="excel-mark-cell" data-mark="${esc(emp.registration)}">${esc(compact || 'Toque para classificar')}</td>
        </tr>
      `;
    }).join('');

    bindTableInteractions(compactBody);
    bindTableInteractions(wideBody);
  }

  async function runSearch() {
    const tokens = inputEl.value.split(/[\s,;]+/).filter(Boolean);
    const seen = new Set();
    const invalid = [];
    const duplicates = [];
    const valid = [];
    tokens.forEach((tok) => {
      const res = normalizeRegistration(tok);
      if (res.kind === 'valid') {
        if (seen.has(res.value)) duplicates.push(res.value);
        else { seen.add(res.value); valid.push(res.value); }
      } else if (res.kind === 'invalid') {
        invalid.push(tok);
      }
    });

    const [allEmps, freshMarks] = await Promise.all([repo.getAll('employees'), repo.getEmployeeMarksMap()]);
    marks = freshMarks;
    const byReg = new Map(allEmps.map((e) => [e.registration, e]));
    const found = valid.map((r) => byReg.get(r)).filter(Boolean);
    found.sort((a, b) =>
      ((a.cabinetNumber ?? 999999) - (b.cabinetNumber ?? 999999)) ||
      ((a.drawerNumber ?? 999999) - (b.drawerNumber ?? 999999)) ||
      compareRegistrations(a.registration, b.registration)
    );
    const missing = valid.filter((r) => !byReg.has(r));
    await repo.recordConsultations(found, 'Consulta múltipla');

    currentRows = [
      ...found.map((e) => ({ type: 'located', employee: e })),
      ...missing.map((v) => ({ type: 'notice', status: 'NÃO CADASTRADA', value: v })),
      ...duplicates.map((v) => ({ type: 'notice', status: 'DUPLICADA', value: v })),
      ...invalid.map((v) => ({ type: 'notice', status: 'FORMATO INVÁLIDO', value: v }))
    ];
    summaryEl.textContent = `${found.length} localizadas • ${missing.length} não cadastradas • ${duplicates.length} duplicadas • ${invalid.length} inválidas`;
    renderTable();
  }

  async function handleOcrFile(file) {
    if (!file) return;
    ocrCard.classList.remove('hidden');
    ocrBar.style.width = '5%';
    ocrText.textContent = 'Pré-processando imagem (contraste/cinza)...';
    try {
      const rawText = await recognizeImageOffline(file, (label, pct) => {
        ocrBar.style.width = `${pct}%`;
        ocrText.textContent = `${label} (${pct}%)`;
      });
      ocrCard.classList.add('hidden');
      if (!rawText.trim()) {
        showToast('Nenhum texto legível encontrado na imagem.');
        return;
      }
      if (pendingOcrMode === 'MIXED') {
        const employees = await repo.getEmployees();
        const mixed = extractMixedFromOcr(rawText, employees);
        const resolved = new Set([
          ...mixed.directRegistrationMatches.map((e) => e.registration),
          ...mixed.nameUniqueMatches.map((e) => e.registration),
          ...mixed.unverifiedRegistrations
        ]);
        const suffix = mixed.ignoredNoiseCount ? ` (${mixed.ignoredNoiseCount} ruído(s) ignorado(s))` : '';
        resolveHomonyms(mixed.ambiguousMatches, 0, resolved, [], suffix);
      } else if (pendingOcrMode === 'NUMBERS') {
        const regs = extractRegistrationsFromOcr(rawText);
        if (!regs.length) {
          showToast('Nenhuma matrícula numérica identificada na imagem.');
          return;
        }
        appendAndRun(regs, `OCR offline identificou ${regs.length} matrícula(s).`);
      } else {
        const candidates = extractCandidateNamesFromOcr(rawText);
        if (!candidates.length) {
          showToast('Nenhum nome válido identificado na imagem.');
          return;
        }
        const employees = await repo.getEmployees();
        const matchRes = matchOcrNames(candidates, employees);
        const resolved = new Set(matchRes.uniqueMatches.map((e) => e.registration));
        resolveHomonyms(matchRes.ambiguousMatches, 0, resolved, matchRes.unmatchedNames);
      }
    } catch (err) {
      ocrCard.classList.add('hidden');
      showToast(`Erro no OCR offline: ${err.message || 'tente uma foto mais nítida.'}`);
    }
  }

  function resolveHomonyms(queue, idx, resolved, unmatched, suffix = '') {
    if (idx >= queue.length) {
      if (resolved.size === 0) {
        showToast('Nenhum colaborador foi confirmado pelo OCR.');
        return;
      }
      const extra = unmatched.length ? ` (${unmatched.length} nome(s) não encontrado(s))` : suffix;
      appendAndRun(Array.from(resolved), `OCR identificou ${resolved.size} colaborador(es)${extra}.`);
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
            resolveHomonyms(queue, idx + 1, resolved, unmatched, suffix);
          });
        });
      },
      actions: [
        {
          label: 'Ignorar este item',
          variant: 'btn-outline',
          onClick: () => resolveHomonyms(queue, idx + 1, resolved, unmatched, suffix)
        }
      ]
    });
  }

  async function appendAndRun(regs, toastMsg) {
    const existing = inputEl.value.trim();
    inputEl.value = existing ? `${existing}\n${regs.join('\n')}` : regs.join('\n');
    showToast(toastMsg);
    await runSearch();
  }

  container.querySelector('#multiRunBtn').addEventListener('click', () => {
    performFeedback();
    runSearch();
  });

  container.querySelector('#multiOcrBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Leitor OCR offline',
      message: 'Escolha o modo de leitura e a origem da imagem (pré-processamento de alto contraste automático):',
      bodyHtml: `
        <div class="field-group">
          <label class="field-label">Modo de leitura</label>
          <select id="ocrModeSel" class="select">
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
            pendingOcrMode = sheet.querySelector('#ocrModeSel').value;
            galInput.value = '';
            galInput.click();
          }
        },
        {
          label: '📷 Tirar foto',
          onClick: (sheet) => {
            pendingOcrMode = sheet.querySelector('#ocrModeSel').value;
            camInput.value = '';
            camInput.click();
          }
        }
      ]
    });
  });

  camInput.addEventListener('change', () => handleOcrFile(camInput.files[0]));
  galInput.addEventListener('change', () => handleOcrFile(galInput.files[0]));

  container.querySelector('#multiCopyBtn').addEventListener('click', async () => {
    performFeedback();
    if (!currentRows.length) { showToast('Gere uma consulta antes de copiar.'); return; }
    const text = currentRows.map((row) => {
      if (row.type === 'notice') return `${row.status} | ${row.value}`;
      const e = row.employee;
      const m = formatMarkCompact(marks.get(e.registration));
      return `A${e.cabinetNumber ?? '—'} • G${e.drawerNumber ?? '—'} | ${formatCompactRange(e.folderRange)} | ${e.registration} | ${e.name}${m ? ` | ${m}` : ''}`;
    }).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('Lista organizada copiada.');
    } catch {
      showToast('Não foi possível acessar a área de transferência.');
    }
  });
}

/* ==================== 4. ★ ATENÇÃO ==================== */
export async function renderAttention(ctx) {
  const { container, repo, navigate } = ctx;
  const [items, marks] = await Promise.all([repo.getAttentionList(), repo.getEmployeeMarksMap()]);

  container.innerHTML = `
    <p class="section-sub">Colaboradores marcados para acompanhamento. Ao desmarcar a estrela na ficha, o app retorna automaticamente para esta lista.</p>
    <div id="attList"></div>
  `;

  const listEl = container.querySelector('#attList');
  if (!items.length) {
    listEl.innerHTML = `<div class="empty-state">Nenhum colaborador marcado para Atenção.</div>`;
    return;
  }

  listEl.innerHTML = items.map((item) => {
    const m = marks.get(item.registration);
    const badge = formatMarkCompact(m);
    return `
      <div class="card" data-reg="${esc(item.registration)}">
        <div class="list-row">
          <input type="checkbox" class="row-checkbox" data-check="${esc(item.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
          <div class="row-body">
            <div class="row-title">★ ${esc(item.employeeName)}</div>
            <div class="row-sub">Matrícula ${esc(item.registration)} • ${esc(item.currentStatus)}
Marcado em ${fmtDateTime(item.markedAt)}${item.note ? `\nAnotação Atenção: ${item.note}` : ''}</div>
            ${badge ? `<span class="mark-badge">${esc(badge)}</span>` : ''}
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm manage-btn">Gerenciar</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card').forEach((card) => {
    const reg = card.dataset.reg;
    const item = items.find((i) => i.registration === reg);
    const cb = card.querySelector('.row-checkbox');
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', async () => {
      performFeedback();
      await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
      renderAttention(ctx);
    });

    const editMark = () => showEmployeeMarkModal({
      repo,
      registration: reg,
      employeeName: item.employeeName,
      currentMark: marks.get(reg),
      onOpenProfile: () => navigate('search', { registration: reg, source: 'Atenção' }),
      onSaved: () => renderAttention(ctx)
    });
    attachLongPress(card, editMark);
    const badge = card.querySelector('.mark-badge');
    if (badge) badge.addEventListener('click', (e) => { e.stopPropagation(); editMark(); });

    card.querySelector('.manage-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      performFeedback();
      openModal({
        title: 'Gerenciar Atenção',
        message: `${item.employeeName}\nMatrícula ${item.registration}`,
        bodyHtml: `<textarea id="attEditNote" class="textarea" placeholder="Anotação opcional">${esc(item.note || '')}</textarea>`,
        actions: [
          {
            label: 'Remover atenção',
            variant: 'btn-danger-outline',
            onClick: async () => {
              await repo.removeAttention(reg);
              showToast('Colaborador removido da área Atenção.');
              renderAttention(ctx);
            }
          },
          { label: 'Cancelar', variant: 'btn-outline' },
          {
            label: 'Salvar anotação',
            onClick: async (sheet) => {
              const note = sheet.querySelector('#attEditNote').value;
              await repo.saveAttention(reg, note);
              showToast(note.trim() ? 'Anotação atualizada.' : 'Anotação removida; a estrela foi mantida.');
              renderAttention(ctx);
            }
          }
        ]
      });
    });

    card.addEventListener('click', () => {
      performFeedback();
      navigate('search', { registration: reg, source: 'Atenção' });
    });
  });
}

/* ==================== 5. HISTÓRICO DE CONSULTAS ==================== */
export async function renderHistory(ctx) {
  const { container, repo, navigate } = ctx;
  let allItems = await repo.getHistorySummaries();
  let marks = await repo.getEmployeeMarksMap();
  let filterId = 'ALL';
  let query = '';

  container.innerHTML = `
    <div class="field-group">
      <input id="histQuery" class="input" type="search" placeholder="Pesquisar nome ou matrícula no histórico..." />
    </div>
    <div class="btn-row" style="align-items:center;margin-bottom:10px">
      <select id="histFilter" class="select" style="flex:1.4">
        ${HISTORY_FILTERS.map((f) => `<option value="${f.id}">${f.label}</option>`).join('')}
      </select>
      <button id="histClearBtn" type="button" class="btn btn-danger-outline btn-sm" style="flex:0.8">Limpar histórico</button>
    </div>
    <div id="histList"></div>
  `;

  const listEl = container.querySelector('#histList');

  function render() {
    const q = query.trim().toLowerCase();
    const filtered = allItems.filter((item) =>
      matchesHistoryFilter(item.lastConsultedAt, filterId) &&
      (!q || item.registration.toLowerCase().includes(q) || item.employeeName.toLowerCase().includes(q))
    );
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">Nenhum histórico de consultas neste filtro.</div>`;
      return;
    }

    const groups = new Map();
    filtered.forEach((item) => {
      const p = historyPeriodLabel(item.lastConsultedAt);
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(item);
    });

    let html = '';
    for (const [period, items] of groups.entries()) {
      html += `<div class="group-header">${esc(period)}</div>`;
      html += items.map((item) => {
        const m = marks.get(item.registration);
        const badge = formatMarkCompact(m);
        return `
          <div class="card" data-reg="${esc(item.registration)}">
            <div class="list-row">
              <input type="checkbox" class="row-checkbox" data-check="${esc(item.registration)}" ${m?.checked ? 'checked' : ''} aria-label="Marcar como encontrada" />
              <div class="row-body">
                <div class="row-title">${esc(item.employeeName)}</div>
                <div class="row-sub">Matrícula ${esc(item.registration)} • ${esc(item.currentStatus)}
Último acesso: ${fmtDateTime(item.lastConsultedAt)} • ${esc(item.lastSource)} • ${item.accessCount} ${item.accessCount === 1 ? 'acesso' : 'acessos'}</div>
                ${badge ? `<span class="mark-badge">${esc(badge)}</span>` : ''}
                <div class="row-actions">
                  <button type="button" class="btn btn-outline btn-sm del-btn">Excluir</button>
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
    listEl.innerHTML = html;

    listEl.querySelectorAll('.card').forEach((card) => {
      const reg = card.dataset.reg;
      const item = filtered.find((i) => i.registration === reg);
      const cb = card.querySelector('.row-checkbox');
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', async () => {
        performFeedback();
        await repo.toggleEmployeeMark(reg, cb.checked, getCurrentOperator());
        marks = await repo.getEmployeeMarksMap();
        render();
      });

      const editMark = () => showEmployeeMarkModal({
        repo,
        registration: reg,
        employeeName: item.employeeName,
        currentMark: marks.get(reg),
        onOpenProfile: () => navigate('search', { registration: reg, source: 'Histórico' }),
        onSaved: async () => {
          marks = await repo.getEmployeeMarksMap();
          render();
        }
      });
      attachLongPress(card, editMark);
      const badge = card.querySelector('.mark-badge');
      if (badge) badge.addEventListener('click', (e) => { e.stopPropagation(); editMark(); });

      card.querySelector('.del-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        performFeedback();
        openModal({
          title: 'Excluir do histórico?',
          message: `Os acessos de ${item.employeeName} serão removidos somente do Histórico. O cadastro não será alterado.`,
          actions: [
            { label: 'Cancelar', variant: 'btn-outline' },
            {
              label: 'Excluir',
              variant: 'btn-danger-outline',
              onClick: async () => {
                await repo.deleteHistoryForRegistration(reg);
                allItems = await repo.getHistorySummaries();
                render();
              }
            }
          ]
        });
      });

      card.addEventListener('click', () => {
        performFeedback();
        navigate('search', { registration: reg, source: 'Histórico' });
      });
    });
  }

  container.querySelector('#histQuery').addEventListener('input', (e) => { query = e.target.value; render(); });
  container.querySelector('#histFilter').addEventListener('change', (e) => { filterId = e.target.value; render(); });
  container.querySelector('#histClearBtn').addEventListener('click', () => {
    performFeedback();
    openModal({
      title: 'Limpar histórico?',
      message: 'Todos os registros do histórico de buscas e consultas serão removidos. Nenhum colaborador ou item de Atenção será excluído.',
      actions: [
        { label: 'Cancelar', variant: 'btn-outline' },
        {
          label: 'Limpar histórico',
          variant: 'btn-danger-outline',
          onClick: async () => {
            await repo.clearConsultationHistory();
            allItems = [];
            render();
            showToast('Histórico limpo.');
          }
        }
      ]
    });
  });

  render();
}
