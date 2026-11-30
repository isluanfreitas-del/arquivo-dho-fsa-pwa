import { sha256Hex } from './xlsx.js';

/** Converte texto Unicode para string literal PDF em WinAnsiEncoding (suporta acentos PT-BR). */
function pdfTextLiteral(str) {
  let out = '(';
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code === 0x2022) code = 0x95; // bullet •
    else if (code === 0x2014 || code === 0x2013) code = 0x2D; // — -> -
    else if (code === 0x2713) code = 0x2A; // ✓ -> *
    else if (code > 255) code = 0x3F; // ?
    if (code === 0x28 || code === 0x29 || code === 0x5C) {
      out += '\\' + String.fromCharCode(code);
    } else if (code < 32 || code > 126) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out + ')';
}

function wrapLine(text, maxChars = 84) {
  const s = String(text || '');
  if (s.length <= maxChars) return [s];
  const parts = [];
  for (let i = 0; i < s.length; i += maxChars) parts.push(s.slice(i, i + maxChars));
  return parts;
}

function buildPdfBytes(pagesCommands) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const pageIds = [];
  const pagesPlaceholderId = addObj('');

  pagesCommands.forEach((cmd) => {
    const stream = cmd.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 595 842] ` +
      `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xFF;
  return bytes;
}

export async function exportAuditPdfBytes(repo, auditId) {
  const [session, items, findings, marks] = await Promise.all([
    repo.getAuditSession(auditId),
    repo.getAuditItems(auditId),
    repo.getAuditFindings(auditId),
    repo.getEmployeeMarksMap()
  ]);
  if (!session) throw new Error('Auditoria não encontrada.');

  const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString('pt-BR') : 'Em andamento');
  const fmtD = (ts) => (ts ? new Date(ts).toLocaleDateString('pt-BR') : 'Não definido');

  const pages = [];
  let cmds = [];
  let y = 800;

  const newPage = () => {
    if (cmds.length) pages.push(cmds);
    cmds = [];
    y = 800;
    cmds.push(`BT /F2 13 Tf 40 ${y} Td ${pdfTextLiteral('Arquivo DHO FSA')} Tj ET`);
    cmds.push(`BT /F1 10 Tf 360 ${y} Td ${pdfTextLiteral(`${session.code} • revisão ${session.reportRevision || 1}`)} Tj ET`);
    y -= 28;
  };

  const addLine = (text, bold = false, size = 10, gap = 15) => {
    const font = bold ? '/F2' : '/F1';
    wrapLine(text, size > 13 ? 52 : 84).forEach((part) => {
      if (y < 48) newPage();
      cmds.push(`BT ${font} ${size} Tf 40 ${y} Td ${pdfTextLiteral(part)} Tj ET`);
      y -= gap;
    });
  };

  newPage();
  addLine('RELATÓRIO DE AUDITORIA RÁPIDA', true, 18, 26);
  addLine(`Título: ${session.title}`);
  addLine(`Data da auditoria: ${session.auditDate || fmtD(session.startedAt)} | Setor: ${session.sector} | Escopo: ${session.scopeType}`);
  addLine(`Auditor: ${session.auditorName}`);
  addLine(`Início: ${fmtDT(session.startedAt)} | Encerramento: ${fmtDT(session.completedAt)}`);
  addLine(`Esperadas: ${session.expectedCount} | Verificadas: ${session.verifiedCount} | Conformes: ${session.compliantCount} | Divergências: ${session.discrepancyCount}`);

  y -= 8;
  addLine('RESULTADOS (ORDENADOS POR ARMÁRIO E GAVETA)', true, 12, 20);
  if (!items.length) addLine('Nenhum item registrado.');
  items.forEach((item) => {
    const m = marks.get(item.registration);
    const local = `Arm. ${item.expectedCabinet ?? '-'} / Gav. ${item.expectedDrawer ?? '-'}`;
    const ret = item.withdrawnInAudit ? (item.returnedAt ? ' • Devolvida' : ' • Retirada (pendente devolução)') : '';
    const markTag = m && (m.classification || m.observation)
      ? ` • [${[m.classification, m.observation ? `Obs: ${m.observation}` : null].filter(Boolean).join(' | ')}]`
      : '';
    addLine(`${local} • ${item.registration} • ${item.employeeName} • ${item.result.replace(/_/g, ' ')}${ret}${markTag}`);
    if (item.observation) addLine(`  Evidência: ${item.observation}`);
  });

  y -= 8;
  addLine('ACHADOS E AÇÕES', true, 12, 20);
  if (!findings.length) addLine('Nenhum achado registrado.');
  findings.forEach((f, idx) => {
    addLine(`${idx + 1}. ${f.classification} • ${f.status} • Matrícula ${f.registration || '-'}`);
    addLine(`Descrição: ${f.description}`);
    addLine(`Evidência: ${f.objectiveEvidence}`);
    addLine(`Responsável: ${f.responsible || 'Não definido'} | Prazo: ${fmtD(f.dueDate)}`);
    if (f.correctiveAction) addLine(`Ação corretiva: ${f.correctiveAction}`);
    if (f.effectiveness) addLine(`Verificação de eficácia: ${f.effectiveness}`);
    y -= 4;
  });

  const integrityRaw = JSON.stringify({ session, items, findings });
  const hash = await sha256Hex(new TextEncoder().encode(integrityRaw));
  y -= 10;
  addLine('INTEGRIDADE', true, 12, 20);
  addLine(`SHA-256: ${hash}`);
  addLine(`Gerado localmente em ${new Date().toLocaleString('pt-BR')}. Alterações posteriores exigem nova revisão.`);
  pages.push(cmds);

  return { code: session.code, bytes: buildPdfBytes(pages) };
}
