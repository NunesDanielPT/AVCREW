'use strict';
// Gerador de ficheiros Excel (.xlsx) sem dependências: título, cabeçalho com cor, formatos (€, h:mm, datas),
// larguras automáticas, linhas alternadas, totais com SUBTOTAL, filtros, cabeçalho fixo e impressão em paisagem.
const { buildZip } = require('./zip');

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const EPOCH = Date.UTC(1899, 11, 30);
function serial(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(v || ''));
  if (!m) return null;
  return (Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) - EPOCH) / 864e5;
}

// ---------- Estilos ----------
// Tipos de coluna: text, int, num, num1, money, duration (minutos → h:mm), hours (decimal), date, datetime, time, pct, link
const TYPES = ['text', 'int', 'num', 'num1', 'money', 'duration', 'hours', 'date', 'datetime', 'time', 'pct', 'link', 'status'];
const NUMFMT = { text: 0, int: 3, num: 4, num1: 168, money: 164, duration: 165, hours: 4, date: 166, datetime: 167, time: 170, pct: 169, link: 0, status: 0 };
const ALIGN = { text: 'left', link: 'left', date: 'center', datetime: 'center', time: 'center', status: 'center',
  int: 'right', num: 'right', num1: 'right', money: 'right', duration: 'right', hours: 'right', pct: 'right' };
const NUMERIC = new Set(['int', 'num', 'num1', 'money', 'duration', 'hours', 'pct']);
// Estado com cor: verde (ok), laranja (pendente), vermelho (recusado/anulado)
const TONE_FONT = { ok: 6, warn: 7, err: 8 };
function toneOf(v) {
  const t = String(v || '').toLowerCase();
  if (/recus|rejeit|anulad|cancel/.test(t)) return 'err';
  if (/pendente|por aprovar|registad|pedido|solicitad|rascunho|emitida|em curso/.test(t)) return 'warn';
  if (/aprovad|pag|marcad|conclu|confirmad|activ/.test(t)) return 'ok';
  return null;
}
// fontes: 0 normal, 1 título, 2 subtítulo, 3 cabeçalho, 4 ligação, 5 negrito
// fundos: 0 nenhum, 1 gray125, 2 cabeçalho, 3 riscas, 4 totais
// limites: 0 nenhum, 1 fino, 2 totais
const XF = [];
const xf = (o) => { XF.push(o); return XF.length - 1; };
const S = {
  normal: xf({ font: 0, fill: 0, border: 0, fmt: 0 }),
  title: xf({ font: 1, fill: 0, border: 0, fmt: 0 }),
  subtitle: xf({ font: 2, fill: 0, border: 0, fmt: 0 }),
  header: xf({ font: 3, fill: 2, border: 1, fmt: 0, h: 'center', v: 'center', wrap: true }),
  body: {}, zebra: {}, total: {}, tone: {},
  totalLabel: xf({ font: 5, fill: 4, border: 2, fmt: 0, h: 'left' }),
};
for (const t of TYPES) {
  S.body[t] = xf({ font: t === 'link' ? 4 : 0, fill: 0, border: 1, fmt: NUMFMT[t], h: ALIGN[t], v: 'center', indent: NUMERIC.has(t) || t === 'text' || t === 'link' ? 1 : 0 });
  S.zebra[t] = xf({ font: t === 'link' ? 4 : 0, fill: 3, border: 1, fmt: NUMFMT[t], h: ALIGN[t], v: 'center', indent: NUMERIC.has(t) || t === 'text' || t === 'link' ? 1 : 0 });
  S.total[t] = xf({ font: 5, fill: 4, border: 2, fmt: NUMFMT[t], h: ALIGN[t], v: 'center', indent: NUMERIC.has(t) || t === 'text' || t === 'link' ? 1 : 0 });
}
for (const [tone, font] of Object.entries(TONE_FONT)) {
  S.tone[tone] = [xf({ font, fill: 0, border: 1, fmt: 0, h: 'center', v: 'center' }), xf({ font, fill: 3, border: 1, fmt: 0, h: 'center', v: 'center' })];
}

function stylesXml(accent) {
  const head = (accent || '1F2937').replace('#', '').toUpperCase();
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="7">
<numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/>
<numFmt numFmtId="165" formatCode="[h]:mm"/>
<numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>
<numFmt numFmtId="167" formatCode="dd/mm/yyyy\\ hh:mm"/>
<numFmt numFmtId="168" formatCode="#,##0.0"/>
<numFmt numFmtId="169" formatCode="0%"/>
<numFmt numFmtId="170" formatCode="hh:mm"/>
</numFmts>
<fonts count="9">
<font><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="15"/><color rgb="FF111827"/><name val="Calibri"/><family val="2"/></font>
<font><i/><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><u/><sz val="10"/><color rgb="FF2563EB"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FF15803D"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF${head}"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF5F7FA"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFE5E7EB"/></left><right style="thin"><color rgb="FFE5E7EB"/></right><top style="thin"><color rgb="FFE5E7EB"/></top><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border>
<border><left/><right/><top style="medium"><color rgb="FF111827"/></top><bottom style="thin"><color rgb="FF9CA3AF"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${XF.length}">
${XF.map((x) => `<xf numFmtId="${x.fmt}" fontId="${x.font}" fillId="${x.fill}" borderId="${x.border}" xfId="0"${x.fmt ? ' applyNumberFormat="1"' : ''} applyFont="1" applyFill="1" applyBorder="1"${x.h || x.v || x.wrap ? ` applyAlignment="1"><alignment${x.h ? ` horizontal="${x.h}"` : ''}${x.v ? ` vertical="${x.v}"` : ''}${x.indent ? ` indent="${x.indent}"` : ''}${x.wrap ? ' wrapText="1"' : ''}/></xf>` : '/>'}`).join('\n')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

// Texto como é visto (para calcular larguras)
function shown(t, v) {
  if (v === null || v === undefined || v === '') return '';
  if (t === 'money') return `${Number(v).toFixed(2)} €__`;
  if (t === 'duration') return `${Math.floor(v / 60)}:00`;
  if (t === 'date') return '00/00/0000';
  if (t === 'datetime') return '00/00/0000 00:00';
  if (t === 'link') return String(v.text || v.href || '');
  if (typeof v === 'number') return v.toLocaleString('pt-PT', { maximumFractionDigits: 2 });
  return String(v);
}

function cellXml(ref, t, v, style, links) {
  if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${style}"/>`;
  if (t === 'link') {
    if (v.href) links.push({ ref, href: v.href });
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v.text || v.href || '')}</t></is></c>`;
  }
  let n = null;
  if (t === 'date' || t === 'datetime') n = serial(v);
  else if (t === 'time') { const m = /(\d{2}):(\d{2})/.exec(String(v)); n = m ? (+m[1] * 60 + +m[2]) / 1440 : null; }
  else if (t === 'duration') n = Number(v) / 1440;
  else if (t !== 'text') n = Number(v);
  if (n !== null && Number.isFinite(n)) return `<c r="${ref}" s="${style}"><v>${n}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v).slice(0, 32000))}</t></is></c>`;
}

/**
 * sheet = { name, title, subtitle, columns:[{header, type, width?, total?: 'sum'|'label'}], rows:[[...]], notes?:[string] }
 * Os valores de cada linha seguem a ordem das colunas. duration em minutos; date 'AAAA-MM-DD'; link {text, href}.
 */
function sheetXml(sh) {
  const cols = sh.columns; const nCols = cols.length; const last = colName(nCols - 1);
  const rowsXml = []; const merges = []; const links = [];
  let r = 0;
  const pushRow = (cells, attrs = '') => { r += 1; rowsXml.push(`<row r="${r}"${attrs}>${cells.join('')}</row>`); };
  if (sh.title) { pushRow([cellXml(`A${r + 1}`, 'text', sh.title, S.title, links)], ' ht="24" customHeight="1"'); merges.push(`A${r}:${last}${r}`); }
  if (sh.subtitle) { pushRow([cellXml(`A${r + 1}`, 'text', sh.subtitle, S.subtitle, links)]); merges.push(`A${r}:${last}${r}`); }
  if (sh.title || sh.subtitle) pushRow([]);
  const headerRow = r + 1;
  pushRow(cols.map((c, i) => cellXml(`${colName(i)}${headerRow}`, 'text', c.header, S.header, links)), ' ht="30" customHeight="1"');
  const first = r + 1;
  sh.rows.forEach((row, k) => {
    const rr = r + 1;
    pushRow(cols.map((c, i) => {
      const t = c.type || 'text';
      let style = (k % 2 ? S.zebra : S.body)[t];
      if (t === 'status') { const tone = toneOf(row[i]); if (tone) style = S.tone[tone][k % 2]; }
      return cellXml(`${colName(i)}${rr}`, t === 'status' ? 'text' : t, row[i], style, links);
    }), ' ht="18" customHeight="1"');
  });
  const lastData = r;
  const hasTotals = cols.some((c) => c.total) && sh.rows.length;
  if (hasTotals) {
    const tr = r + 1;
    pushRow(cols.map((c, i) => {
      const ref = `${colName(i)}${tr}`; const t = c.type || 'text';
      if (c.total === 'sum') {
        const sum = sh.rows.reduce((s, row) => s + (Number(row[i]) || 0), 0);
        const cached = t === 'duration' ? sum / 1440 : sum;
        return `<c r="${ref}" s="${S.total[t]}"><f>SUBTOTAL(109,${colName(i)}${first}:${colName(i)}${lastData})</f><v>${cached}</v></c>`;
      }
      if (c.total === 'label' || i === 0) return cellXml(ref, 'text', c.totalLabel || 'Total', S.totalLabel, links);
      return `<c r="${ref}" s="${S.total[t]}"/>`;
    }), ' ht="20" customHeight="1"');
  }
  for (const note of sh.notes || []) { pushRow([]); pushRow([cellXml(`A${r + 1}`, 'text', note, S.subtitle, links)]); merges.push(`A${r}:${last}${r}`); }

  // Larguras automáticas
  const widths = cols.map((c, i) => {
    if (c.width) return c.width;
    const lens = [String(c.header).length * 0.9 + 2, ...sh.rows.slice(0, 500).map((row) => shown(c.type, row[i]).length)];
    return Math.max(NUMERIC.has(c.type) ? 11 : 9, Math.min(60, Math.ceil(Math.max(...lens) * 1.1) + 3));
  });
  const hl = links.length
    ? `<hyperlinks>${links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rIdL${i + 1}"/>`).join('')}</hyperlinks>` : '';
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${last}${Math.max(r, 1)}"/>
<sheetViews><sheetView workbookViewId="0" zoomScale="110" zoomScaleNormal="110"${sh.showGrid ? '' : ' showGridLines="0"'}><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml.join('')}</sheetData>
${sh.rows.length ? `<autoFilter ref="A${headerRow}:${last}${lastData}"/>` : ''}
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
${hl}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;L${esc(sh.footer || 'AVCREW')}&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter>
</worksheet>`;
  const rels = links.length ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map((l, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(encodeURI(l.href))}" TargetMode="External"/>`).join('')}</Relationships>` : null;
  return { xml, rels, headerRow, lastData, nCols, hasFilter: sh.rows.length > 0 };
}

const safeSheetName = (n, i) => (String(n || `Folha ${i + 1}`).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `Folha ${i + 1}`);

// Devolve o Buffer do .xlsx
function buildXlsx({ sheets, creator = 'AVCREW', accent }) {
  const names = [];
  const parts = sheets.map((sh, i) => {
    let name = safeSheetName(sh.name, i);
    while (names.includes(name)) name = `${name.slice(0, 28)} ${names.length}`;
    names.push(name);
    return { name, ...sheetXml(sh) };
  });
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${parts.map((p, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(sheets[0].title || 'AVCREW')}</dc:title><dc:creator>${esc(creator)}</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>AVCREW</Application></Properties>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${parts.map((p, i) => `<sheet name="${esc(p.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${parts.map((p, i) => [
    p.hasFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(p.name.replace(/'/g, "''"))}'!$A$${p.headerRow}:$${colName(p.nCols - 1)}$${p.lastData}</definedName>` : '',
    `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(p.name.replace(/'/g, "''"))}'!$${p.headerRow}:$${p.headerRow}</definedName>`,
  ].join('')).join('')}</definedNames>
</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${parts.map((p, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${parts.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>` },
    { name: 'xl/styles.xml', data: stylesXml(accent) },
  ];
  parts.forEach((p, i) => {
    files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: p.xml });
    if (p.rels) files.push({ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: p.rels });
  });
  return buildZip(files.map((f) => ({ name: f.name, data: Buffer.from(f.data, 'utf8') })));
}

function sendXlsx(res, filename, wb) {
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.-]+/g, '_')}"`);
  res.set('Cache-Control', 'no-store');
  res.send(buildXlsx(wb));
}

module.exports = { buildXlsx, sendXlsx, serial, colName };
