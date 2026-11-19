'use strict';
// Definição dos "Dados base". A API e os formulários são gerados a partir daqui:
// para acrescentar um campo basta: 1) migração SQL  2) uma linha nesta lista.
//
// Tipos: text, textarea, email, tel, date, number, select, boolean, ref (FK), multi (N:N)
// encrypted: true → guardado cifrado na coluna <nome>_enc (não aparece nas listas)

const COUNTRY = { name: 'country', label: 'País', type: 'text', max: 60, group: 'Morada', default: 'Portugal' };
const ACTIVE = { name: 'is_active', label: 'Activo', type: 'boolean', default: 1, list: true, filter: true, group: 'Outros' };
const NOTES = { name: 'notes', label: 'Notas', type: 'textarea', max: 5000, group: 'Outros' };

const RESOURCES = {
  people: {
    table: 'people',
    label: 'Pessoas',
    singular: 'Pessoa',
    order: 'last_name, first_name',
    titleSql: "CONCAT_WS(' ', first_name, last_name)",
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'type', label: 'Tipo', type: 'select', required: true, list: true, filter: true, group: 'Identificação', default: 'funcionario',
        options: [['funcionario', 'Funcionário'], ['freelancer', 'Freelancer'], ['prestador', 'Prestador de serviços']] },
      { name: 'first_name', label: 'Nome', type: 'text', required: true, max: 80, list: true, search: true, group: 'Identificação' },
      { name: 'last_name', label: 'Apelido', type: 'text', max: 80, list: true, search: true, group: 'Identificação' },
      { name: 'company_name', label: 'Empresa (prestadores)', type: 'text', max: 150, search: true, group: 'Identificação' },
      { name: 'employee_number', label: 'N.º colaborador', type: 'text', max: 20, search: true, group: 'Identificação' },
      { name: 'departments', label: 'Departamentos', type: 'multi', list: true, filter: true, group: 'Identificação',
        through: { table: 'person_departments', fk: 'person_id', rk: 'department_id', target: 'departments', title: 'name' } },
      { name: 'email', label: 'Email', type: 'email', max: 190, list: true, search: true, group: 'Contactos' },
      { name: 'phone', label: 'Telemóvel', type: 'tel', list: true, search: true, group: 'Contactos' },
      { name: 'birth_date', label: 'Data de nascimento', type: 'date', group: 'Contactos' },
      { name: 'address', label: 'Morada', type: 'text', max: 255, group: 'Morada' },
      { name: 'postal_code', label: 'Código postal', type: 'text', max: 12, group: 'Morada' },
      { name: 'city', label: 'Localidade', type: 'text', max: 80, search: true, group: 'Morada' },
      COUNTRY,
      { name: 'nif', label: 'NIF', type: 'text', encrypted: true, pattern: '^[0-9A-Za-z]{5,20}$', group: 'Dados fiscais (cifrados)' },
      { name: 'iban', label: 'IBAN', type: 'text', encrypted: true, transform: 'iban', pattern: '^[A-Z]{2}[0-9A-Z]{13,32}$', group: 'Dados fiscais (cifrados)' },
      // Condições acordadas: só Moderação e Admin aqui (o Financeiro usa Finanças → Pessoas & condições)
      { name: 'rate_type', label: 'Forma de pagamento', type: 'select', minLevel: 60, group: 'Valores e horário', default: 'hora',
        options: [['hora', 'À hora'], ['dia', 'Ao dia']] },
      { name: 'hourly_rate', label: 'Valor/hora (€)', type: 'decimal', min: 0, max: 9999, minLevel: 60, group: 'Valores e horário' },
      { name: 'daily_rate', label: 'Valor/dia (€)', type: 'decimal', min: 0, max: 99999, minLevel: 60, group: 'Valores e horário' },
      { name: 'km_rate', label: 'Valor por km (€)', type: 'decimal', min: 0, max: 99, step: '0.001', minLevel: 60, group: 'Valores e horário' },
      { name: 'weekly_hours', label: 'Horas semanais contratadas (banco de horas)', type: 'decimal', min: 0, max: 80, minLevel: 60, group: 'Valores e horário' },
      { name: 'day_hours', label: 'Horas incluídas no dia (acima disto conta como extra)', type: 'decimal', min: 0, max: 24, step: '0.5', minLevel: 60, group: 'Valores e horário' },
      { name: 'overtime_rate', label: 'Valor da hora extra (€)', type: 'decimal', min: 0, max: 9999, minLevel: 60, group: 'Valores e horário' },
      { name: 'work_schedule', label: 'Horário acordado (ex.: 09:00–18:00, seg. a sex.)', type: 'text', max: 150, minLevel: 60, group: 'Valores e horário' },
      { name: 'conditions_note', label: 'Outras condições acordadas', type: 'textarea', max: 1000, minLevel: 60, group: 'Valores e horário' },
      { name: 'vacation_days', label: 'Dias de férias por ano (vazio = regra da empresa, 22)', type: 'decimal', min: 0, max: 60, minLevel: 60, group: 'Valores e horário' },
      { name: 'emergency_contact', label: 'Contacto de emergência', type: 'text', max: 150, group: 'Emergência' },
      { name: 'emergency_phone', label: 'Telefone de emergência', type: 'tel', group: 'Emergência' },
      NOTES,
      ACTIVE,
    ],
    // Coluna extra na lista (SQL fixo, definido aqui)
    listExtras: [{
      name: '_photo', label: '', hidden: true,
      sql: '(SELECT UNIX_TIMESTAMP(ph.updated_at) FROM person_photos ph WHERE ph.person_id = t.id)',
    }, {
      name: 'skills', label: 'Capacidades',
      sql: "(SELECT GROUP_CONCAT(CONCAT(s.skill, ' ', REPEAT('★', s.rating)) ORDER BY s.rating DESC, s.skill SEPARATOR ' · ') FROM person_skills s WHERE s.person_id = t.id)",
    }],
    // Pesquisa por capacidade: ?f_skill=texto&f_skill_min=3
    skillFilter: { table: 'person_skills', fk: 'person_id', text: 'skill', num: 'rating' },
    children: [{
      name: 'skills', label: 'Capacidades', table: 'person_skills', fk: 'person_id', max: 40,
      fields: [
        { name: 'skill', label: 'Capacidade', type: 'text', required: true, max: 80, suggest: 'skills' },
        { name: 'rating', label: 'Nível', type: 'rating', min: 0, max: 5, default: 0 },
      ],
    }],
  },

  clients: {
    table: 'clients',
    label: 'Clientes',
    singular: 'Cliente',
    order: 'name',
    titleSql: 'name',
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'kind', label: 'Tipo', type: 'select', required: true, list: true, filter: true, group: 'Identificação', default: 'empresa',
        options: [['empresa', 'Empresa'], ['particular', 'Particular']] },
      { name: 'name', label: 'Nome', type: 'text', required: true, max: 150, list: true, search: true, group: 'Identificação' },
      { name: 'nif', label: 'NIF', type: 'text', pattern: '^[0-9A-Za-z]{5,20}$', list: true, search: true, group: 'Identificação' },
      { name: 'email', label: 'Email', type: 'email', max: 190, list: true, search: true, group: 'Contactos' },
      { name: 'phone', label: 'Telefone', type: 'tel', list: true, group: 'Contactos' },
      { name: 'website', label: 'Website', type: 'text', max: 190, group: 'Contactos' },
      { name: 'address', label: 'Morada', type: 'text', max: 255, group: 'Morada' },
      { name: 'postal_code', label: 'Código postal', type: 'text', max: 12, group: 'Morada' },
      { name: 'city', label: 'Localidade', type: 'text', max: 80, list: true, search: true, group: 'Morada' },
      COUNTRY,
      NOTES,
      ACTIVE,
    ],
    children: [{
      name: 'contacts', label: 'Pessoas de contacto', table: 'client_contacts', fk: 'client_id', max: 50,
      fields: [
        { name: 'name', label: 'Nome', type: 'text', required: true, max: 150 },
        { name: 'role', label: 'Função', type: 'text', max: 80 },
        { name: 'email', label: 'Email', type: 'email', max: 190 },
        { name: 'phone', label: 'Telefone', type: 'tel' },
      ],
    }],
  },

  locations: {
    table: 'locations',
    label: 'Locais',
    singular: 'Local',
    order: 'name',
    titleSql: 'name',
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'name', label: 'Nome do local', type: 'text', required: true, max: 150, list: true, search: true, group: 'Identificação' },
      { name: 'client_id', label: 'Cliente', type: 'ref', ref: 'clients', list: true, group: 'Identificação' },
      { name: 'address', label: 'Morada', type: 'text', max: 255, search: true, group: 'Morada' },
      { name: 'postal_code', label: 'Código postal', type: 'text', max: 12, group: 'Morada' },
      { name: 'city', label: 'Localidade', type: 'text', max: 80, list: true, search: true, group: 'Morada' },
      COUNTRY,
      { name: 'gps', label: 'GPS: coordenadas ou link do Google Maps (ex.: 38.7223, -9.1393)', type: 'text', max: 300, group: 'Morada', gps: true },
      { name: 'contact_name', label: 'Responsável no local', type: 'text', max: 150, list: true, group: 'Contacto no local' },
      { name: 'contact_phone', label: 'Telefone', type: 'tel', group: 'Contacto no local' },
      { name: 'access_info', label: 'Acessos, cargas e descargas', type: 'textarea', max: 5000, group: 'Logística' },
      NOTES,
      ACTIVE,
    ],
  },

  vehicles: {
    table: 'vehicles',
    label: 'Viaturas',
    singular: 'Viatura',
    order: 'name',
    titleSql: "CONCAT_WS(' · ', name, plate)",
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'name', label: 'Nome / identificação', type: 'text', required: true, max: 80, list: true, search: true, group: 'Identificação' },
      { name: 'plate', label: 'Matrícula', type: 'text', max: 15, transform: 'upper', list: true, search: true, unique: true, group: 'Identificação' },
      { name: 'kind', label: 'Tipo', type: 'select', required: true, list: true, filter: true, group: 'Identificação', default: 'carrinha',
        options: [['ligeiro', 'Ligeiro'], ['carrinha', 'Carrinha'], ['camiao', 'Camião'], ['reboque', 'Reboque'], ['outro', 'Outro']] },
      { name: 'brand_model', label: 'Marca / modelo', type: 'text', max: 100, list: true, search: true, group: 'Identificação' },
      { name: 'seats', label: 'Lugares', type: 'number', min: 1, max: 60, group: 'Capacidade' },
      { name: 'payload_kg', label: 'Carga útil (kg)', type: 'number', min: 0, max: 60000, group: 'Capacidade' },
      { name: 'license_required', label: 'Carta necessária', type: 'select', group: 'Capacidade',
        options: [['B', 'B'], ['C1', 'C1'], ['C', 'C'], ['BE', 'BE'], ['CE', 'CE'], ['outra', 'Outra']] },
      { name: 'inspection_due', label: 'Inspeção válida até', type: 'date', list: true, expiry: true, group: 'Inspeção' },
      { name: 'insurer_name', label: 'Seguradora', type: 'text', max: 120, search: true, group: 'Seguro' },
      { name: 'policy_number', label: 'N.º da apólice', type: 'text', max: 60, search: true, group: 'Seguro' },
      { name: 'insurer_phone', label: 'Contacto da seguradora (telefone)', type: 'tel', group: 'Seguro' },
      { name: 'insurer_email', label: 'Contacto da seguradora (email)', type: 'email', max: 190, group: 'Seguro' },
      { name: 'insurance_due', label: 'Seguro válido até', type: 'date', list: true, expiry: true, group: 'Seguro' },
      NOTES,
      ACTIVE,
    ],
  },

  certificates: {
    table: 'certificates',
    label: 'Certificados & formações',
    singular: 'Certificado',
    order: 'expires_at, name',
    titleSql: "CONCAT(name, ' — ', (SELECT CONCAT_WS(' ', p.first_name, p.last_name) FROM people p WHERE p.id = person_id))",
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'person_id', label: 'Pessoa', type: 'ref', ref: 'people', required: true, list: true, group: 'Certificado' },
      { name: 'kind', label: 'Tipo', type: 'select', required: true, list: true, filter: true, group: 'Certificado', default: 'certificado',
        options: [['certificado', 'Certificado'], ['formacao', 'Formação'], ['carta', 'Carta de condução'], ['medicina', 'Medicina do trabalho'], ['outro', 'Outro']] },
      { name: 'name', label: 'Nome', type: 'text', required: true, max: 150, list: true, search: true, group: 'Certificado' },
      { name: 'issuer', label: 'Entidade emissora', type: 'text', max: 150, search: true, group: 'Certificado' },
      { name: 'issued_at', label: 'Emitido em', type: 'date', group: 'Validade' },
      { name: 'expires_at', label: 'Válido até', type: 'date', list: true, expiry: true, group: 'Validade' },
      { name: 'file_id', label: 'Documento (PDF/imagem)', type: 'file', group: 'Documento' },
      NOTES,
      ACTIVE,
    ],
  },

  equipment: {
    table: 'equipment',
    label: 'Equipamento',
    singular: 'Equipamento',
    order: 'name',
    titleSql: "CONCAT_WS(' · ', name, serial)",
    perms: { view: 50, edit: 50, del: 60 },
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, max: 150, list: true, search: true, group: 'Equipamento' },
      { name: 'category', label: 'Categoria', type: 'text', max: 60, list: true, search: true, group: 'Equipamento' },
      { name: 'serial', label: 'N.º de série / inventário', type: 'text', max: 80, list: true, search: true, group: 'Equipamento' },
      { name: 'status', label: 'Estado', type: 'select', required: true, list: true, filter: true, group: 'Atribuição', default: 'disponivel',
        options: [['disponivel', 'Disponível'], ['atribuido', 'Atribuído'], ['reparacao', 'Em reparação'], ['abatido', 'Abatido']] },
      { name: 'person_id', label: 'Atribuído a', type: 'ref', ref: 'people', list: true, group: 'Atribuição' },
      { name: 'assigned_at', label: 'Atribuído em', type: 'date', group: 'Atribuição' },
      NOTES,
      ACTIVE,
    ],
  },
};

module.exports = { RESOURCES };
