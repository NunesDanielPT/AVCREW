'use strict';
// AVCREW — conteúdo da Ajuda: o que cada grupo pode fazer + tutorial passo a passo.
// Usado na aplicação (#/ajuda) e no painel do Super Admin. Manter alinhado com as regras do servidor.
window.AV_HELP = (() => {
  // Grupos (nível de acesso)
  const ROLES = [
    { level: 80, name: 'Admin', short: 'Admin', desc: 'Dono da conta da empresa. Pode tudo dentro da empresa, incluindo definições, logotipo e gerir outros Admins.' },
    { level: 60, name: 'Moderação', short: 'Moder.', desc: 'Gestão e finanças: tudo o que o Header faz, mais apagar, valores (€), faturação, estatísticas e saldos de férias.' },
    { level: 50, name: 'Header', short: 'Header', desc: 'Chefe de equipa / produção: cria eventos, escala pessoas, gere dados base, aprova despesas e férias e corrige horas.' },
    { level: 40, name: 'Financeiro', short: 'Financ.', desc: 'Área só de finanças: horas e despesas da equipa, faturas dos freelancers (descarregar, marcar paga e avisar por email), condições acordadas (valor/dia, hora extra…), apuramento e estatísticas. Não cria eventos nem escala pessoas.' },
    { level: 20, name: 'Funcionário', short: 'Func.', desc: 'Equipa da casa: vê os seus serviços, regista ponto, despesas e km, pede férias (tem saldo de férias).' },
    { level: 10, name: 'Freelancer', short: 'Freel.', desc: 'Colaborador externo: vê os seus serviços, regista ponto, despesas de refeição e vê os seus pagamentos.' },
  ];
  // ✔ pode · ◐ só o que é seu / com limites · ✖ não pode. Valores por grupo: [Admin, Moderação, Header, Funcionário, Freelancer]
  const Y = 'yes'; const O = 'own'; const N = 'no';
  const MATRIX = [
    { area: 'Dia-a-dia', items: [
      ['Ecrã "Hoje": iniciar/terminar trabalho (evento, viagem, condução, armazém)', [Y, Y, Y, Y, Y], 'Condução só aparece a quem é motorista de uma viatura num evento de hoje.'],
      ['Corrigir a hora de entrada/saída do ponto (até 16 h para trás)', [Y, Y, Y, Y, Y]],
      ['Os meus serviços: aceitar / recusar pedidos', [Y, Y, Y, Y, Y]],
      ['Registar e corrigir horas (as horas não precisam de aprovação)', [Y, Y, Y, O, O], 'Funcionário/Freelancer: só as suas, e corrigir até 7 dias depois. Responsáveis: de qualquer pessoa, a qualquer altura.'],
      ['Registar quilómetros da viatura', [Y, Y, Y, O, O], 'Os próprios registos podem ser alterados durante 7 dias.'],
      ['Lançar despesas com foto da fatura', [Y, Y, Y, O, O], 'Freelancers só lançam refeições. Refeição exige sempre foto.'],
      ['Pedir férias / folgas / ausências', [Y, Y, Y, Y, Y], 'Férias só até ao saldo disponível (funcionários).'],
      ['Ver o próprio saldo de férias', [Y, Y, Y, Y, N], 'Só funcionários têm saldo de férias.'],
      ['Tarefas: criar e gerir as suas', [Y, Y, Y, Y, Y]],
      ['Instruções de serviço: ler e confirmar', [Y, Y, Y, Y, Y]],
      ['Notificações no telemóvel e por email (ligar/desligar)', [Y, Y, Y, Y, Y]],
      ['A minha conta: foto, dados, password (com código por email), sessões', [Y, Y, Y, Y, Y]],
    ] },
    { area: 'Calendário e eventos', items: [
      ['Calendário (anual, mensal, semanal, barras dia/semana/mês)', [Y, Y, Y, O, O], 'Funcionário/Freelancer vêem só os seus serviços, ausências e aniversários, e a sua própria linha nas barras.'],
      ['Barras de toda a equipa e das viaturas', [Y, Y, Y, N, N]],
      ['Planeamento (pessoas × dias)', [Y, Y, Y, N, N]],
      ['Ver eventos', [Y, Y, Y, O, O], 'Funcionário/Freelancer: só onde estão escalados, sem notas internas nem contactos do cliente.'],
      ['Criar e editar eventos e serviços', [Y, Y, Y, N, N]],
      ['Escalar pessoas (pedir confirmação ou marcar)', [Y, Y, Y, N, N], 'Quem está de férias/ausente não pode ser escolhido.'],
      ['Viaturas e motoristas no evento', [Y, Y, Y, N, N]],
      ['Documentos do evento (carregar)', [Y, Y, Y, N, N], 'A equipa vê os documentos "da equipa" do seu departamento.'],
      ['Apagar eventos', [Y, Y, N, N, N]],
      ['Custos do evento (planeado vs registado)', [Y, Y, N, N, N]],
    ] },
    { area: 'Aprovações', items: [
      ['Ver e corrigir as horas da equipa (sem aprovação nem notificações)', [Y, Y, Y, N, N]],
      ['Aprovar / recusar despesas (uma a uma ou "Aprovar todas" no evento)', [Y, Y, Y, N, N]],
      ['Aprovar / recusar férias e ausências', [Y, Y, Y, N, N]],
      ['Marcar férias/folgas a alguém (ficam logo aprovadas)', [Y, Y, Y, N, N], 'Pode forçar acima do saldo, com aviso.'],
      ['Marcar despesas como pagas (reembolso)', [Y, Y, N, N, N]],
      ['Relatório de despesas do evento (PDF com fotos / Excel + fotos)', [Y, Y, Y, N, N]],
    ] },
    { area: 'Dados base', items: [
      ['Pessoas, clientes, locais, viaturas, certificados, equipamento: ver, criar, editar', [Y, Y, Y, N, N]],
      ['Apagar registos dos dados base', [Y, Y, N, N, N]],
      ['Ver e alterar valores (€/hora, €/dia, €/km, horas semanais, dias de férias)', [Y, Y, N, N, N]],
      ['NIF e IBAN (guardados cifrados)', [Y, Y, Y, N, N]],
      ['Alertas de validade (seguro, inspeção, certificados)', [Y, Y, N, O, O], 'Cada pessoa recebe os alertas dos seus certificados.'],
    ] },
    { area: 'Equipa e férias', items: [
      ['Ver ausências de toda a equipa', [Y, Y, Y, N, N]],
      ['Ver saldos de férias da equipa', [Y, Y, Y, N, N]],
      ['Ajustar dias de férias de uma pessoa / dias transitados', [Y, Y, N, N, N]],
      ['Regras de férias da empresa (dias base, Carnaval, feriado municipal)', [Y, N, N, N, N]],
      ['Atribuir tarefas a outras pessoas', [Y, Y, Y, N, N]],
      ['Criar / editar instruções de serviço', [Y, Y, Y, N, N]],
      ['Arquivar instruções de serviço', [Y, Y, N, N, N]],
      ['Banco de horas da equipa', [Y, Y, Y, O, O]],
    ] },
    { area: 'Finanças e relatórios', items: [
      ['Enviar faturas / recibos verdes (com os eventos a que se referem)', [N, N, N, N, O], 'Só freelancers e prestadores. Podem editar ou apagar enquanto está "Em análise".'],
      ['Separador "Freelancers": faturas por evento, marcar Em análise / Paga / Recusada', [Y, Y, N, N, N]],
      ['Ficha de cada freelancer: todas as faturas, descarregar, estado e email "fatura paga"', [Y, Y, N, N, N]],
      ['Pessoas & condições acordadas (valor/dia ou hora, horas incluídas, hora extra, horário)', [Y, Y, N, N, N], 'O apuramento de horas conta as horas extra acima das horas incluídas no dia.'],
      ['Apuramento de horas de freelancers (documentos internos)', [Y, Y, N, N, O], 'O freelancer vê os seus documentos emitidos/pagos.'],
      ['Estatísticas (pessoas, departamentos, km, clientes…)', [Y, Y, N, N, N]],
      ['Exportar Excel: horas, despesas e km', [Y, Y, Y, O, O], 'Funcionário/Freelancer exportam só os seus.'],
      ['Exportar Excel: eventos', [Y, Y, Y, N, N]],
      ['Exportar Excel: faturação e estatísticas', [Y, Y, N, N, N]],
    ] },
    { area: 'Contas e definições', items: [
      ['Dar acesso / criar contas', [Y, Y, Y, N, N], 'Só para perfis abaixo do seu. O Admin também gere outros Admins.'],
      ['Repor password / desactivar contas', [Y, Y, Y, N, N], 'Mesma regra: só contas de nível inferior.'],
      ['Definições: logotipo e email de boas-vindas', [Y, N, N, N, N]],
    ] },
  ];

  // Coluna do grupo Financeiro (nível 40): por omissão igual ao Funcionário; nas finanças pode quase tudo
  const FIN_COL = {
    'Ver e corrigir as horas da equipa': Y, 'Aprovar / recusar despesas': Y, 'Marcar despesas como pagas': Y, 'Relatório de despesas do evento': Y,
    'Ver e alterar valores': Y, 'NIF e IBAN': O, 'Banco de horas da equipa': Y, 'Separador "Freelancers"': Y, 'Ficha de cada freelancer': Y,
    'Pessoas & condições': Y, 'Apuramento de horas': Y, 'Estatísticas': Y, 'Exportar Excel: horas': Y, 'Exportar Excel: faturação': Y,
    'Enviar faturas': N,
  };
  const FIN_IDX = ROLES.findIndex((r) => r.level === 40);
  for (const g of MATRIX) for (const it of g.items) {
    const k = Object.keys(FIN_COL).find((x) => it[0].startsWith(x));
    it[1].splice(FIN_IDX, 0, k ? FIN_COL[k] : it[1][FIN_IDX]);
  }

  // Tutorial: cada guia tem nível mínimo para aparecer (minLevel) e passos
  const GUIDES = [
    { id: 'inicio', icon: '👋', title: 'Primeiros passos', minLevel: 0, steps: [
      'Entre com o código da empresa, utilizador e password. Na primeira vez a plataforma pede uma password nova (12+ caracteres, maiúsculas, minúsculas, números e símbolos).',
      'O menu da esquerda (☰ no telemóvel) tem tudo. Os números vermelhos ao lado de cada secção mostram o que precisa da sua atenção.',
      'O sino 🔔 em cima mostra as notificações. Toque numa para ir directamente ao sítio certo.',
      'Em "A minha conta" (carregue no seu nome, em baixo no menu) põe a sua fotografia, muda a password e vê onde tem sessão aberta.',
      'Use "◐ Tema" para alternar entre claro e escuro.',
    ] },
    { id: 'app', icon: '📱', title: 'Instalar a app no telemóvel e ligar notificações', minLevel: 0, steps: [
      'Android (Chrome): menu ⋮ › "Instalar aplicação", ou o botão "📱 Instalar app" no menu da AVCREW.',
      'iPhone (Safari): botão Partilhar (□↑) › "Adicionar ao ecrã principal". Depois abra sempre pelo ícone.',
      'No ecrã "Hoje" toque em "🔔 Activar notificações" e aceite. Em "A minha conta" pode enviar uma notificação de teste.',
      'Recebe avisos de novos serviços, respostas e aprovações. Ao iniciar o trabalho aparece uma só notificação silenciosa ("desde 09:00"); o relógio ao segundo está no ecrã Hoje.',
      'Ao "Sair" da conta, aquele telemóvel deixa de receber os seus avisos (útil em telemóveis partilhados).',
      'Nota: precisa que a plataforma abra com https:// (domínio com certificado).',
    ] },
    { id: 'ponto', icon: '⏱', title: 'Livro de ponto (entrada e saída)', minLevel: 0, steps: [
      'Abra "Hoje" e toque em "▶ Iniciar trabalho".',
      'Escolha o que vai fazer: Evento (escolha o serviço), Viagem, Condução (só se for o motorista de uma viatura num evento de hoje) ou Armazém/escritório.',
      'Esqueceu-se de marcar? Mude a "Hora de entrada" antes de começar (até 16 horas para trás).',
      'Para trocar de actividade (ex.: acabou a viagem e começa o evento) use "⇄ Mudar" — fecha uma e abre a outra à mesma hora.',
      'No fim toque em "■ Terminar": confirme a hora de saída e as pausas. Se estava a conduzir, indique os km do conta-quilómetros.',
      'As horas ficam registadas logo (não precisam de aprovação). Pode ver e corrigir os seus registos em "Livro de ponto & horas" durante 7 dias; depois disso, peça a um responsável.',
    ] },
    { id: 'calendario', icon: '📅', title: 'Usar o calendário', minLevel: 0, steps: [
      'No painel "Vistas e filtros" escolha: Vista anual, mensal, semanal ou em barras (Dia, Semana, Mês). Os responsáveis têm também o Planeamento.',
      'Os números a vermelho à esquerda são as semanas do ano; clique num para abrir essa semana. Clique num dia para ver as barras desse dia.',
      'Use as listas em cima para saltar para um dia, semana, mês ou ano, ou as setas ‹ Hoje ›.',
      'Vista em barras: uma linha por pessoa (e viatura), com o total de serviços e horas. Verde = marcado, laranja = solicitado, vermelho = recusado, tracejado = ausência.',
      'Responsáveis: em "Recursos" escolha funcionários, freelancers, prestadores e viaturas; "Agrupar por departamento" organiza as linhas.',
      'Os filtros (estado dos serviços, férias, aniversários) ficam guardados neste dispositivo. "Repor filtros" volta ao normal. No telemóvel, toque em "› Vistas e filtros".',
    ] },
    { id: 'servicos', icon: '🗓', title: 'Responder a pedidos de serviço', minLevel: 0, steps: [
      'Quando é escalado recebe uma notificação. Abra "Os meus serviços".',
      'Em "À espera da sua resposta" toque em "Aceitar" ou "Recusar" (pode dizer o motivo).',
      'Se já aceitou e afinal não pode, use "Já não posso" — o responsável é avisado.',
      'Toque no nome do evento para ver horários, local (com morada) e os documentos da equipa: "👁 Ver" abre, "⬇ Descarregar" guarda (no telemóvel abre o menu para Guardar em Ficheiros, WhatsApp, email…).',
      'Depois do serviço, use "⏱ Registar horas" se não marcou o ponto.',
    ] },
    { id: 'despesas', icon: '🧾', title: 'Lançar despesas com foto da fatura', minLevel: 0, steps: [
      'No "Hoje" toque em "🧾 Despesa", ou dentro do evento em "+ Despesa".',
      'Escolha o tipo. Refeição exige sempre fotografia da fatura. Freelancers só podem lançar refeições.',
      'Toque em "📷 Tirar foto" e fotografe a fatura (a imagem é reduzida automaticamente para poupar dados).',
      'Indique o valor (para quilómetros pode deixar vazio: é calculado pelos km × valor/km da sua ficha).',
      'Guarde: fica "Por aprovar". Recebe um aviso quando for aprovada ou recusada.',
    ] },
    { id: 'faturas', icon: '🧾', title: 'Freelancers: enviar uma fatura', minLevel: 0, steps: [
      'Abra "Faturas" (barra de baixo no telemóvel) e toque em "+ Nova fatura".',
      'Tire uma foto à fatura ou junte o PDF do recibo verde.',
      'Escreva o número, a data e o valor total.',
      'Escolha os eventos a que se refere: a lista mostra os eventos em que trabalhou. Use "Todos de novembro" ou "Todos de outubro" para escolher o mês inteiro. Os que já foram faturados aparecem marcados.',
      'Envie: fica "Em análise". Recebe um aviso quando for marcada como paga (ou recusada, com o motivo).',
    ] },
    { id: 'km', icon: '🚐', title: 'Quilómetros da viatura', minLevel: 0, steps: [
      'Ao terminar uma condução no ponto, escreva os km que o conta-quilómetros marca — a distância é calculada.',
      'Também pode registar em "Quilómetros" › "+ Registar km": viatura, data e km no fim do dia.',
      'A app mostra a última leitura dessa viatura e não aceita um valor menor.',
      'Pode corrigir os seus registos durante 7 dias.',
    ] },
    { id: 'ferias', icon: '🏖', title: 'Férias, folgas e ausências', minLevel: 0, steps: [
      'Abra "Férias & ausências" e veja quantos dias tem disponíveis (funcionários).',
      'Toque em "+ Pedir ausência", escolha o tipo e as datas. A app conta só dias úteis (sem fins de semana nem feriados) e diz se excede o saldo.',
      'Para meio dia, escolha o mesmo dia de início e fim e marque "Meio dia".',
      'O pedido vai para os responsáveis. Pode cancelar enquanto não começou — os dias voltam ao saldo.',
    ] },
    { id: 'eventos', icon: '🎤', title: 'Criar um evento e escalar a equipa', minLevel: 50, steps: [
      'Em "Eventos & serviços" toque em "+ Evento": título, cliente, local, datas e estado.',
      'Dentro do evento, adicione serviços (montagem, evento, desmontagem…) com departamento, horário e nº de pessoas. As datas têm de estar dentro das do evento.',
      'Em cada serviço use "Escalar": filtre por capacidade (★) e "Só quem está livre". Quem está de férias aparece bloqueado com o motivo.',
      '"Pedir confirmação" envia um pedido à pessoa; "Marcar" escala directamente. A pessoa é avisada no telemóvel.',
      'Em "Viaturas" escolha a viatura e o motorista — só assim essa pessoa pode iniciar "Condução" no ponto.',
      'Carregue documentos (rider, planta, horário…) e escolha quem os vê (equipa / só responsáveis, por departamento).',
    ] },
    { id: 'aprovar', icon: '✔', title: 'Aprovar despesas e férias; corrigir horas', minLevel: 50, steps: [
      'Os números no menu (e o botão "Aprovar" no telemóvel) mostram as despesas e férias por aprovar.',
      'Horas: não precisam de aprovação. Em "Livro de ponto & horas" › "Equipa" pode consultar e "Editar" qualquer registo quando for preciso.',
      'Despesas: dentro do evento, em "Despesas da equipa", veja as fotos e aprove uma a uma ou "Aprovar todas".',
      'No fim do evento use "📄 Relatório PDF" (tabela + fotos) ou "⬇ Excel + fotos (ZIP)" para a contabilidade.',
      'Férias: "Férias & ausências" › "Pedidos para aprovar". Para marcar férias/folga a alguém, use "+ Pedir / marcar ausência" e escolha a pessoa.',
      'Não pode aprovar as suas próprias despesas e férias (excepto o Admin).',
    ] },
    { id: 'acessos', icon: '🔑', title: 'Dar acesso a uma pessoa', minLevel: 50, steps: [
      'Crie primeiro a ficha em "Dados base › Pessoas" (tipo: funcionário, freelancer ou prestador).',
      'Na ficha da pessoa use "Dar acesso" e escolha o perfil (só perfis abaixo do seu).',
      'Copie a mensagem com os dados ou envie-a por email (o texto do email é editável pelo Admin em Definições).',
      'Na primeira entrada a pessoa muda a password. Se se esquecer, use "Nova password" em "Utilizadores & acessos".',
    ] },
    { id: 'valores', icon: '€', title: 'Valores, faturação e banco de horas', minLevel: 60, steps: [
      'Na ficha da pessoa (grupo "Valores e horário") defina: forma de pagamento (hora/dia), valor/hora, valor/dia, valor por km, horas semanais e dias de férias.',
      'Banco de horas: "Livro de ponto & horas" › "Banco de horas" compara as horas registadas com as esperadas no mês.',
      'Faturação: "Faturação freelancers" › "Por faturar" mostra horas e despesas aprovadas no período. "Criar documento" bloqueia esses registos.',
      'Depois marque "Emitida" e, quando pagar, "Paga" (anexe o recibo verde). O freelancer é avisado e vê em "Os meus pagamentos".',
      'Se houver um erro, "Anular" devolve as horas e despesas a "por faturar".',
    ] },
    { id: 'freelancers', icon: '💶', title: 'Pagar faturas de freelancers', minLevel: 60, fin: true, steps: [
      'Abra "Freelancers (faturas)". O separador "Freelancers" lista cada freelancer com o que tem por pagar — toque num para abrir a ficha.',
      'Na ficha vê todas as faturas que ele já emitiu, as condições acordadas e os eventos ainda sem fatura. "⬇ Descarregar" guarda a fatura; "✔ Paga" pede a data e pode enviar logo um email a avisar que está paga; "✉ Enviar email" envia o aviso quando quiser.',
      '"Por evento" mostra, em cada evento, os freelancers que lá trabalharam e se a fatura está em falta, em análise ou paga.',
      'No separador "Faturas" vê cada fatura com a foto/PDF e os eventos. Marque "✔ Paga" (indica a data), "Em análise" ou "Recusar" (com motivo). O freelancer é avisado.',
      'Dentro de cada evento aparece também a secção "Faturas de freelancers".',
      'Use o filtro de estado e as datas, e "⬇ Excel" para enviar à contabilidade.',
    ] },
    { id: 'condicoes', icon: '🤝', title: 'Condições acordadas de cada pessoa', minLevel: 60, fin: true, steps: [
      'Em "Finanças › Pessoas & condições" vê de uma vez o que está acordado com cada pessoa (valor por dia ou por hora, hora extra, horário).',
      'Toque em ✎ para alterar. "Horas incluídas no dia" + "Valor da hora extra": no apuramento, o que passar dessas horas em cada dia é pago como extra.',
      'Moderação e Admin vêem os mesmos campos na ficha da pessoa (grupo "Valores e horário").',
    ] },
    { id: 'saldos', icon: '📅', title: 'Saldos de férias da equipa', minLevel: 60, steps: [
      '"Férias & ausências" › "Saldos de férias": direito, transitados, gozados, pendentes e disponíveis por pessoa.',
      '"Ajustar" muda os dias de um ano específico (ex.: 1.º ano de contrato) e os dias transitados do ano anterior.',
      'O Admin define em "Regras da empresa" os dias base (22 por omissão), se o Carnaval é folga e o feriado municipal.',
    ] },
    { id: 'estatisticas', icon: '📊', title: 'Estatísticas e exportações', minLevel: 60, fin: true, steps: [
      '"Estatísticas": escolha o período (ex.: "Este ano") — eventos, horas por departamento, km por viatura, despesas, faturação.',
      'As tabelas "Por pessoa" e "Por departamento" ordenam-se tocando no título da coluna.',
      '"⬇ Estatísticas completas (Excel)" gera um ficheiro com uma folha por tema; os outros botões exportam horas, despesas, km, faturação e eventos.',
      'Todos os Excel vêm formatados, com totais (que acompanham os filtros) e folhas de resumo.',
    ] },
    { id: 'empresa', icon: '🏢', title: 'Definições da empresa', minLevel: 80, steps: [
      '"Definições": carregue o logotipo da empresa (aparece na app e nos emails; o rodapé AVCREW mantém-se).',
      'Edite o email de boas-vindas (texto, cor) e envie um teste para si.',
      'Em "Férias & ausências › Saldos de férias › Regras da empresa" defina as regras de férias.',
      'Em "Utilizadores & acessos" pode gerir também outros Admins.',
    ] },
  ];

  const SUPERADMIN = [
    { icon: '💾', title: 'Cópias de segurança e mudar de máquina', steps: [
      '"Cópias de segurança" › escolha "Todas as empresas" (completa) ou uma empresa, uma password para a cópia (guarde-a!) e a sua password. Fica um ficheiro .avcrew cifrado.',
      '⬇ Descarregar leva a cópia para o seu PC — guarde-a fora do servidor (disco externo, nuvem).',
      'Para mudar de máquina: instale a stack na máquina nova, entre no Super Admin, "Carregar uma cópia" e ↺ Restaurar › "Tudo". Depois entre com a sua conta antiga.',
      'Para testar uma cópia sem mexer em nada: ↺ Restaurar › "Só uma empresa" › "Criar como empresa nova".',
      'Em "Empresas" vê o espaço ocupado por cada empresa (base de dados + ficheiros) e o espaço livre no disco.',
    ] },
    { icon: '🏢', title: 'Criar uma empresa', steps: [
      '"Empresas" › "+ Nova empresa": nome, código (usado no login) e o primeiro Admin.',
      'Cada empresa tem a sua própria base de dados, isolada das outras.',
      'Copie os dados de acesso do Admin ou envie-os por email (precisa do email configurado).',
    ] },
    { icon: '👤', title: 'Contas de uma empresa', steps: [
      'Abra a empresa: "+ Nova conta" cria uma conta com qualquer perfil (pode ligar a uma pessoa já registada).',
      '"Nova password" gera uma password temporária; "Desactivar" corta o acesso e termina as sessões; "Desbloquear" após tentativas falhadas.',
    ] },
    { icon: '🧪', title: 'Dados de demonstração', steps: [
      'Na página da empresa, "🧪 Gerar dados de demonstração" cria clientes, pessoas, viaturas, eventos, horas, despesas e km fictícios.',
      '"Apagar dados de demonstração" remove só o que tem a marca [DEMO].',
    ] },
    { icon: '📜', title: 'Registos (logs)', steps: [
      '"Registos": tudo o que acontece em cada empresa, por dia. São guardados 7 dias e apagados automaticamente.',
      'Na empresa, "Ver registos" filtra só essa empresa.',
    ] },
    { icon: '✉', title: 'Email da plataforma', steps: [
      '"Email & definições": servidor SMTP, utilizador, password (guardada cifrada) e remetente.',
      'Use "Enviar teste" para confirmar. Sem email não há envio de acessos, notificações por email nem código de alteração de password.',
    ] },
    { icon: '⏸', title: 'Suspender, exportar ou apagar uma empresa', steps: [
      'Suspender bloqueia o acesso sem apagar nada.',
      'Exportar descarrega os dados da empresa.',
      'Apagar remove a base de dados e os ficheiros — não tem volta. Exporte antes.',
    ] },
  ];

  return { ROLES, MATRIX, GUIDES, SUPERADMIN, MARK: { yes: '✔', own: 'parcial', no: '—' } };
})();
