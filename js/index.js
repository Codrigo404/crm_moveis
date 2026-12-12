// ==========================================
// 1. COLE A URL DO SEU WEB APP (APPS SCRIPT) AQUI
// ==========================================
const GOOGLE_SHEETS_URL = "https://script.google.com/macros/s/AKfycbxbylqiQ8hE58pKiCbEbfJEighow52a4nrhnV4GP4JcM9FSn7--5d-Vxpq65_jD7cdF/exec";

let todasNotas = [];
let todosClientes = [];
let notaEmEdicaoId = null;

const DIAS_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const CHAVE_PCT_COMISSAO = "pct_comissao_padrao";
const CHAVE_CACHE_LOCAL = "cache_pedidos_crm_sheets";

// ==========================================
// 2. DATA, HORA & PRAZOS DE ENTREGA/MONTAGEM
// ==========================================
function preencherDataHoraAtual() {
  const input = document.getElementById("data_hora_atendimento");
  if (!input) return;
  const agora = new Date();
  const offsetMs = agora.getTimezoneOffset() * 60000;
  const localISO = new Date(agora.getTime() - offsetMs).toISOString().slice(0, 16);
  input.value = localISO;
}

function obterDataNota(nota) {
  if (nota.data_hora_atendimento) {
    const d = new Date(nota.data_hora_atendimento);
    if (!isNaN(d)) return d;
  }
  if (nota.data_venda && typeof nota.data_venda === "string") {
    const [dia, mes, ano] = nota.data_venda.split("/");
    if (dia && mes && ano) {
      const [hh = "12", mm = "00"] = (nota.hora_venda || "12:00").split(":");
      return new Date(Number(ano), Number(mes) - 1, Number(dia), Number(hh), Number(mm));
    }
  }
  return null;
}

function formatarDataBR(isoDate) {
  if (!isoDate) return "";
  if (isoDate.includes("/")) return isoDate;
  if (isoDate.includes("-")) {
    const [ano, mes, dia] = isoDate.split("-");
    if (ano && mes && dia) return `${dia}/${mes}/${ano}`;
  }
  return isoDate;
}

window.alternarPrazoPadrao = function () {
  const entregaPadrao = document.getElementById("entrega_padrao")?.checked ?? true;
  const montagemPadrao = document.getElementById("montagem_padrao")?.checked ?? true;

  const box = document.getElementById("box-agendamento-custom");
  const grpEntrega = document.getElementById("grupo-entrega-custom");
  const grpMontagem = document.getElementById("grupo-montagem-custom");
  const inpEntrega = document.getElementById("data_entrega_agendada");
  const inpMontagem = document.getElementById("data_montagem_agendada");

  if (!box) return;

  if (grpEntrega) grpEntrega.classList.toggle("hidden", entregaPadrao);
  if (grpMontagem) grpMontagem.classList.toggle("hidden", montagemPadrao);
  box.classList.toggle("hidden", entregaPadrao && montagemPadrao);

  if (inpEntrega) inpEntrega.required = !entregaPadrao;
  if (inpMontagem) inpMontagem.required = !montagemPadrao;
};

function salvarCacheLocal() {
  try {
    localStorage.setItem(CHAVE_CACHE_LOCAL, JSON.stringify({
      pedidos: todasNotas,
      clientes: todosClientes
    }));
  } catch (e) {
    console.warn("Cache local indisponível:", e);
  }
}

function lerCacheLocal() {
  try {
    const raw = localStorage.getItem(CHAVE_CACHE_LOCAL);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

async function sincronizarPlanilha(forcar = false) {
  if (!forcar && (todasNotas.length > 0 || todosClientes.length > 0)) {
    return { pedidos: todasNotas, clientes: todosClientes };
  }

  if (!GOOGLE_SHEETS_URL || GOOGLE_SHEETS_URL.includes("COLE_AQUI")) {
    const cache = lerCacheLocal();
    if (cache) {
      todasNotas = cache.pedidos || [];
      todosClientes = cache.clientes || [];
    }
    return { pedidos: todasNotas, clientes: todosClientes };
  }

  try {
    const res = await fetch(`${GOOGLE_SHEETS_URL}?action=listar&t=${Date.now()}`);
    const data = await res.json();
    if (data && data.ok) {
      todasNotas = Array.isArray(data.pedidos) ? data.pedidos.reverse() : [];
      todosClientes = Array.isArray(data.clientes) ? data.clientes : [];
      salvarCacheLocal();
    }
  } catch (err) {
    console.warn("Falha ao consultar planilha, usando cache local:", err);
    const cache = lerCacheLocal();
    if (cache) {
      todasNotas = cache.pedidos || [];
      todosClientes = cache.clientes || [];
    }
  }

  return { pedidos: todasNotas, clientes: todosClientes };
}

async function enviarParaPlanilha(payload) {
  if (!GOOGLE_SHEETS_URL || GOOGLE_SHEETS_URL.includes("COLE_AQUI")) {
    return;
  }

  // text/plain evita preflight CORS bloqueado no Google Apps Script
  const res = await fetch(GOOGLE_SHEETS_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!data || !data.ok) {
    throw new Error(data?.error || "Erro na resposta do Google Sheets");
  }
}

// ==========================================
// 3. NAVEGAÇÃO ENTRE ABAS
// ==========================================
window.openTab = function (tabId, btnElement) {
  document.querySelectorAll(".tab-content").forEach(el => el.classList.remove("active"));
  document.querySelectorAll(".tab-btn").forEach(el => el.classList.remove("active"));
  document.getElementById(tabId).classList.add("active");
  if (btnElement) btnElement.classList.add("active");

  if (tabId === "tab-notas") carregarNotas();
  if (tabId === "tab-crm") carregarCRM();
  if (tabId === "tab-comissao") carregarComissao();
};

// ==========================================
// 4. VIA CEP & BUSCA DE CLIENTE POR TELEFONE
// ==========================================
window.mascaraCep = function (input) {
  let v = input.value.replace(/\D/g, "");
  if (v.length > 5) v = v.replace(/^(\d{5})(\d)/, "$1-$2");
  input.value = v;
};

window.buscarCep = async function () {
  const cep = document.getElementById("cep").value.replace(/\D/g, "");
  if (cep.length !== 8) return;

  try {
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    const data = await res.json();
    if (!data.erro) {
      document.getElementById("endereco").value = `${data.logradouro}, ${data.bairro} - ${data.localidade}/${data.uf}`;
      document.getElementById("numero_casa").focus();
    } else {
      alert("CEP não encontrado.");
    }
  } catch (err) {
    console.error("Erro ViaCEP:", err);
  }
};

window.buscarClientePorTelefone = async function () {
  const tel = document.getElementById("telefone").value.replace(/\D/g, "");
  const statusEl = document.getElementById("status-cliente");
  if (tel.length < 10) return;

  try {
    await sincronizarPlanilha(false);
    const cliente = todosClientes.find(c => String(c.telefone || "").replace(/\D/g, "") === tel);
    if (cliente) {
      document.getElementById("nome_cliente").value = cliente.nome || "";
      document.getElementById("endereco").value = cliente.endereco || "";
      document.getElementById("referencia").value = cliente.ponto_referencia || "";
      statusEl.textContent = "Cliente já existe no CRM! Dados preenchidos.";
    } else {
      statusEl.textContent = "Novo cliente no CRM.";
    }
  } catch (e) {
    console.error(e);
  }
};

// ==========================================
// 5. ITENS, TOTAL & PARCELA AUTOMÁTICA
// ==========================================
window.adicionarItem = function () {
  const container = document.getElementById("lista-itens");
  const div = document.createElement("div");
  div.className = "item-row";
  div.innerHTML = `
    <div class="item-grid">
      <input type="text" class="item-nome" placeholder="Mercadoria (Ex: Box Union Solteirão)" required />
      <select class="item-categoria">
        <option value="Cama/Colchão">Cama / Colchão</option>
        <option value="Armário/Guarda-Roupa">Armário / Guarda-Roupa</option>
        <option value="Kit Cozinha">Kit Cozinha</option>
        <option value="Sofá/Sala">Sofá / Sala</option>
        <option value="Mesa/Cadeiras">Mesa / Cadeiras</option>
        <option value="Outros">Outros</option>
      </select>
      <input type="number" class="item-qtd" value="1" min="1" oninput="recalcularTotal()" required />
      <input type="number" class="item-preco" step="0.01" placeholder="Unitário R$" oninput="recalcularTotal()" required />
    </div>
    <div class="item-footer">
      <label class="checkbox-montagem">
        <input type="checkbox" class="item-montagem" />
        Precisa de montagem
      </label>
      <button type="button" class="btn-remove" onclick="this.closest('.item-row').remove(); recalcularTotal();">Remover</button>
    </div>
  `;
  container.appendChild(div);
};

window.recalcularTotal = function () {
  let total = 0;
  document.querySelectorAll(".item-row").forEach(row => {
    const qtd = parseFloat(row.querySelector(".item-qtd").value) || 0;
    const preco = parseFloat(row.querySelector(".item-preco").value) || 0;
    total += qtd * preco;
  });
  document.getElementById("valor-total-display").textContent = total.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
  calcularParcelaAutomatica(total);
  return total;
};

window.calcularParcelaAutomatica = function (totalAtual = null) {
  const total = totalAtual !== null ? totalAtual : (() => {
    let soma = 0;
    document.querySelectorAll(".item-row").forEach(row => {
      const qtd = parseFloat(row.querySelector(".item-qtd").value) || 0;
      const preco = parseFloat(row.querySelector(".item-preco").value) || 0;
      soma += qtd * preco;
    });
    return soma;
  })();

  const textoParcelas = document.getElementById("parcelas").value;
  const numParcelas = parseInt(textoParcelas.replace(/\D/g, ""), 10);
  const campoParcela = document.getElementById("valor_parcela");

  if (numParcelas > 1 && total > 0) {
    campoParcela.value = (total / numParcelas).toFixed(2);
  } else if (!textoParcelas.trim()) {
    campoParcela.value = "";
  }
};

adicionarItem();
preencherDataHoraAtual();
alternarPrazoPadrao();

// ==========================================
// 6. SALVAR / ATUALIZAR PEDIDO + CRM + COMISSÃO + WHATSAPP
// ==========================================
document.getElementById("form-pedido").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-salvar");
  btn.disabled = true;
  btn.textContent = "Salvando...";

  try {
    const numeroNota = document.getElementById("numero_nota").value.trim();
    const origemSaida = document.getElementById("origem_saida").value;
    const dataHoraInput = document.getElementById("data_hora_atendimento")?.value || "";
    const dataObj = dataHoraInput ? new Date(dataHoraInput) : new Date();
    const dataVendaFormatada = dataObj.toLocaleDateString("pt-BR");
    const horaVendaFormatada = dataObj.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

    const entregaPadrao = document.getElementById("entrega_padrao")?.checked ?? true;
    const montagemPadrao = document.getElementById("montagem_padrao")?.checked ?? true;
    const dataEntregaAgendada = document.getElementById("data_entrega_agendada")?.value || "";
    const dataMontagemAgendada = document.getElementById("data_montagem_agendada")?.value || "";

    const telefoneLimpo = document.getElementById("telefone").value.replace(/\D/g, "");
    const nomeCliente = document.getElementById("nome_cliente").value.trim();
    const cep = document.getElementById("cep")?.value.trim() || "";
    const rua = document.getElementById("endereco").value.trim();
    const numCasa = document.getElementById("numero_casa").value.trim();
    const enderecoCompleto = numCasa ? `${rua}, Nº ${numCasa}` : rua;
    const referencia = document.getElementById("referencia").value.trim();
    const obsEntrega = document.getElementById("obs_entrega").value.trim();
    const pagamento = document.getElementById("pagamento").value;
    const parcelas = document.getElementById("parcelas").value.trim();
    const valorParcelaNum = parseFloat(document.getElementById("valor_parcela").value) || 0;

    const itens = [];
    const categoriasSet = new Set();
    const itensMontagem = [];

    document.querySelectorAll(".item-row").forEach(row => {
      const nome = row.querySelector(".item-nome").value.trim();
      const categoria = row.querySelector(".item-categoria").value;
      const qtd = parseInt(row.querySelector(".item-qtd").value) || 1;
      const precoUnitario = parseFloat(row.querySelector(".item-preco").value) || 0;
      const montagem = row.querySelector(".item-montagem").checked;

      itens.push({
        nome,
        categoria,
        qtd,
        precoUnitario,
        subtotal: qtd * precoUnitario,
        montagem
      });

      categoriasSet.add(categoria);
      if (montagem) itensMontagem.push(`${qtd}x ${nome}`);
    });

    const valorTotal = recalcularTotal();

    const pedidoObj = {
      numero_nota: numeroNota,
      origem_saida: origemSaida,
      data_hora_atendimento: dataHoraInput || new Date().toISOString().slice(0, 16),
      data_venda: dataVendaFormatada,
      hora_venda: horaVendaFormatada,
      entrega_padrao: entregaPadrao,
      montagem_padrao: montagemPadrao,
      data_entrega_agendada: entregaPadrao ? "" : dataEntregaAgendada,
      data_montagem_agendada: montagemPadrao ? "" : dataMontagemAgendada,
      cliente_nome: nomeCliente,
      cliente_telefone: telefoneLimpo,
      cep: cep,
      endereco_completo: enderecoCompleto,
      ponto_referencia: referencia,
      obs_entrega: obsEntrega,
      itens,
      forma_pagamento: pagamento,
      parcelas,
      valor_parcela: valorParcelaNum,
      valor_total: valorTotal
    };

    const notaAntigaIdParaEnvio = notaEmEdicaoId;

    todasNotas = [
      pedidoObj,
      ...todasNotas.filter(
        n => String(n.numero_nota) !== String(numeroNota) &&
             (!notaEmEdicaoId || String(n.numero_nota) !== String(notaEmEdicaoId))
      )
    ];

    if (telefoneLimpo) {
      const existenteIdx = todosClientes.findIndex(c => String(c.telefone) === telefoneLimpo);
      const baseCliente = existenteIdx >= 0 ? todosClientes[existenteIdx] : {};
      const catsUnidas = Array.from(new Set([...(baseCliente.categorias_compradas || []), ...Array.from(categoriasSet)]));
      let notasUnidas = Array.isArray(baseCliente.notas) ? [...baseCliente.notas] : [];
      if (notaEmEdicaoId) {
        notasUnidas = notasUnidas.filter(n => String(n) !== String(notaEmEdicaoId));
      }
      if (!notasUnidas.map(String).includes(String(numeroNota))) {
        notasUnidas.push(String(numeroNota));
      }

      const clienteAtualizado = {
        nome: nomeCliente,
        telefone: telefoneLimpo,
        endereco: enderecoCompleto,
        ponto_referencia: referencia,
        categorias_compradas: catsUnidas,
        notas: notasUnidas,
        ultima_compra: dataVendaFormatada,
        ultima_hora_atendimento: horaVendaFormatada
      };

      if (existenteIdx >= 0) todosClientes[existenteIdx] = clienteAtualizado;
      else todosClientes.unshift(clienteAtualizado);
    }

    salvarCacheLocal();
    renderizarNotas(todasNotas);
    atualizarPainelComissao();
    renderizarPadroesCRM(todasNotas);
    renderizarCRM(todosClientes);

    await enviarParaPlanilha({
      action: "salvar_pedido",
      pedido: pedidoObj,
      notaAntigaId: notaAntigaIdParaEnvio
    });

    prepararModalDespacho(pedidoObj, itensMontagem);

    notaEmEdicaoId = null;
    document.getElementById("form-pedido").reset();
    document.getElementById("lista-itens").innerHTML = "";
    document.getElementById("status-cliente").textContent = "";
    document.getElementById("entrega_padrao").checked = true;
    document.getElementById("montagem_padrao").checked = true;
    alternarPrazoPadrao();
    adicionarItem();
    preencherDataHoraAtual();
    recalcularTotal();

  } catch (error) {
    console.error("Erro ao salvar:", error);
    alert("Erro ao enviar para o Google Sheets. Confira a URL do Web App e a permissão do script.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Salvar Pedido & Atualizar CRM";
  }
});

function prepararModalDespacho(pedido, itensMontagem) {
  const telEntregador = localStorage.getItem("whats_entregador") || "";
  const telGerente = localStorage.getItem("whats_gerente") || "";

  const listaTextoItens = pedido.itens
    .map(i => `- ${String(i.qtd).padStart(2, "0")}x ${i.nome}`)
    .join("\n");

  const temMontagem = itensMontagem.length > 0;
  const textoMontagem = temMontagem ? itensMontagem.join(", ") : "Sem montagem";
  const valorTotalFmt = pedido.valor_total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const parcelaTexto = pedido.valor_parcela > 0
    ? ` (${pedido.parcelas || ""} de R$ ${pedido.valor_parcela.toFixed(2)})`
    : (pedido.parcelas ? ` (${pedido.parcelas})` : "");

  const cepTexto = pedido.cep || "Não informado";
  const refTexto = pedido.ponto_referencia || "Não informado";

  const dataBase = pedido.data_venda || new Date().toLocaleDateString("pt-BR");
  const partesData = dataBase.split("/");
  let amanhaStr = "Dia seguinte";
  if (partesData.length === 3) {
    const dt = new Date(Number(partesData[2]), Number(partesData[1]) - 1, Number(partesData[0]));
    dt.setDate(dt.getDate() + 1);
    amanhaStr = `Dia seguinte (${dt.toLocaleDateString("pt-BR")})`;
  }

  const entregaPadrao = pedido.entrega_padrao !== false;
  const montagemPadrao = pedido.montagem_padrao !== false;

  const linhaEntrega = entregaPadrao
    ? `*Entrega:* Padrão - Hoje (${dataBase})`
    : `*Entrega:* AGENDADA para ${formatarDataBR(pedido.data_entrega_agendada) || "data a confirmar"}`;

  let linhaMontagem = "*Montagem:* Sem montagem";
  if (temMontagem) {
    linhaMontagem = montagemPadrao
      ? `*Montagem:* Padrão - ${amanhaStr}`
      : `*Montagem:* AGENDADA para ${formatarDataBR(pedido.data_montagem_agendada) || "data a confirmar"}`;
  }

  const msgEntregador =
    `*ENTREGA / MONTAGEM - NOTA #${pedido.numero_nota} - ${pedido.origem_saida.toUpperCase()}*\n` +
    `*Atendimento:* ${pedido.data_venda} às ${pedido.hora_venda}\n` +
    `${linhaEntrega}\n` +
    `${linhaMontagem}\n` +
    `*Cliente:* ${pedido.cliente_nome}\n` +
    `*Telefone:* ${pedido.cliente_telefone}\n` +
    `*Endereço:* ${pedido.endereco_completo}\n` +
    `*CEP:* ${cepTexto}\n` +
    `*Ponto de referência:* ${refTexto}\n` +
    (pedido.obs_entrega ? `*Agendamento / Obs.:* ${pedido.obs_entrega}\n` : "") +
    `*Itens:*\n${listaTextoItens}\n` +
    (temMontagem ? `*MONTAGEM PARA:* ${textoMontagem}` : `*Montagem:* Sem montagem`);

  const msgGerente =
    `*VENDA NOTA #${pedido.numero_nota} - ${pedido.origem_saida.toUpperCase()}*\n` +
    `*Atendimento:* ${pedido.data_venda} às ${pedido.hora_venda}\n` +
    `${linhaEntrega}\n` +
    `${linhaMontagem}\n` +
    `*Cliente:* ${pedido.cliente_nome}\n` +
    `*Telefone:* ${pedido.cliente_telefone}\n` +
    `*Endereço:* ${pedido.endereco_completo}\n` +
    `*CEP:* ${cepTexto}\n` +
    `*Ponto de referência:* ${refTexto}\n` +
    `*Itens:*\n${listaTextoItens}\n` +
    `*Pagamento:* ${pedido.forma_pagamento}${parcelaTexto}\n` +
    `*Total:* ${valorTotalFmt}\n` +
    `*Montagem:* ${textoMontagem}` +
    (pedido.obs_entrega ? `\n*Agendamento / Obs.:* ${pedido.obs_entrega}` : "");

  document.getElementById("resumo-modal-nota").textContent = `Nota #${pedido.numero_nota} (${pedido.origem_saida}) salva.`;
  document.getElementById("link-whats-entregador").href = `https://wa.me/55${telEntregador}?text=${encodeURIComponent(msgEntregador)}`;
  document.getElementById("link-whats-gerente").href = `https://wa.me/55${telGerente}?text=${encodeURIComponent(msgGerente)}`;

  document.getElementById("modal-despacho").classList.remove("hidden");
}

window.fecharModalDespacho = function () {
  document.getElementById("modal-despacho").classList.add("hidden");
};

// ==========================================
// 7. CONSULTA, EDIÇÃO & EXCLUSÃO DE NOTAS
// ==========================================
window.carregarNotas = async function () {
  const container = document.getElementById("lista-notas-container");
  container.innerHTML = "<p>Buscando notas...</p>";

  try {
    await sincronizarPlanilha(true);
    renderizarNotas(todasNotas);
  } catch (e) {
    console.error(e);
    container.innerHTML = "<p>Erro ao carregar notas.</p>";
  }
};

function renderizarNotas(lista) {
  const container = document.getElementById("lista-notas-container");
  if (!container) return;

  if (lista.length === 0) {
    container.innerHTML = "<p>Nenhuma nota encontrada.</p>";
    return;
  }

  container.innerHTML = lista.map(n => {
    const itensHtml = (n.itens || []).map(i =>
      `<div>• ${i.qtd}x ${i.nome} <span class="badge">${i.categoria}</span> ${i.montagem ? '<span class="badge badge-montagem">Montagem</span>' : ''}</div>`
    ).join("");

    const parcelaInfo = n.valor_parcela > 0 ? ` (${n.parcelas || ""} x R$ ${Number(n.valor_parcela).toFixed(2)})` : (n.parcelas ? ` (${n.parcelas})` : "");
    const horaInfo = n.hora_venda ? ` às ${n.hora_venda}` : "";
    const cepInfo = n.cep ? ` | CEP: ${n.cep}` : "";
    const prazoEntrega = n.entrega_padrao === false && n.data_entrega_agendada
      ? `Entrega agendada: ${formatarDataBR(n.data_entrega_agendada)}`
      : "Entrega: Padrão (Hoje)";
    const prazoMontagem = n.montagem_padrao === false && n.data_montagem_agendada
      ? `Montagem agendada: ${formatarDataBR(n.data_montagem_agendada)}`
      : "Montagem: Padrão (Amanhã)";

    return `
      <div class="record-card">
        <div class="record-header">
          <div>
            <strong>Nota #${n.numero_nota}</strong>
            <span class="badge badge-origem">${n.origem_saida || ""}</span>
          </div>
          <span>${n.data_venda || ""}${horaInfo}</span>
        </div>
        <div><strong>Cliente:</strong> ${n.cliente_nome} (${n.cliente_telefone})</div>
        <div><strong>Endereço:</strong> ${n.endereco_completo}${cepInfo} (${n.ponto_referencia})</div>
        <div><strong>Prazos:</strong> ${prazoEntrega} | ${prazoMontagem}</div>
        ${n.obs_entrega ? `<div><strong>Obs.:</strong> ${n.obs_entrega}</div>` : ""}
        <div style="margin: 6px 0;">${itensHtml}</div>
        <div><strong>Pagamento:</strong> ${n.forma_pagamento}${parcelaInfo} | <strong>Total:</strong> R$ ${Number(n.valor_total).toFixed(2)}</div>
        <div class="record-actions">
          <button type="button" class="btn-secondary" onclick="editarNota('${n.numero_nota}')">Editar</button>
          <button type="button" class="btn-remove" onclick="excluirNota('${n.numero_nota}')">Excluir</button>
        </div>
      </div>
    `;
  }).join("");
}

window.editarNota = function (numeroNota) {
  const nota = todasNotas.find(n => String(n.numero_nota) === String(numeroNota));
  if (!nota) return;

  notaEmEdicaoId = nota.numero_nota;

  const btnTabPedido = document.querySelector(".tab-btn");
  openTab("tab-pedido", btnTabPedido);

  document.getElementById("numero_nota").value = nota.numero_nota || "";
  document.getElementById("origem_saida").value = nota.origem_saida || "Depósito Central";

  if (nota.data_hora_atendimento) {
    document.getElementById("data_hora_atendimento").value = nota.data_hora_atendimento.slice(0, 16);
  } else {
    preencherDataHoraAtual();
  }

  document.getElementById("telefone").value = nota.cliente_telefone || "";
  document.getElementById("nome_cliente").value = nota.cliente_nome || "";

  const campoCep = document.getElementById("cep");
  if (campoCep) campoCep.value = nota.cep || "";

  const partesEnd = (nota.endereco_completo || "").split(", Nº ");
  document.getElementById("endereco").value = partesEnd[0] || "";
  document.getElementById("numero_casa").value = partesEnd[1] || "";

  document.getElementById("referencia").value = nota.ponto_referencia || "";

  const chkEntrega = document.getElementById("entrega_padrao");
  const chkMontagem = document.getElementById("montagem_padrao");
  if (chkEntrega) chkEntrega.checked = nota.entrega_padrao !== false;
  if (chkMontagem) chkMontagem.checked = nota.montagem_padrao !== false;

  const inpEntrega = document.getElementById("data_entrega_agendada");
  const inpMontagem = document.getElementById("data_montagem_agendada");
  if (inpEntrega) inpEntrega.value = nota.data_entrega_agendada || "";
  if (inpMontagem) inpMontagem.value = nota.data_montagem_agendada || "";
  alternarPrazoPadrao();

  document.getElementById("obs_entrega").value = nota.obs_entrega || "";
  document.getElementById("pagamento").value = nota.forma_pagamento || "Crédito";
  document.getElementById("parcelas").value = nota.parcelas || "";
  document.getElementById("valor_parcela").value = nota.valor_parcela ? Number(nota.valor_parcela).toFixed(2) : "";

  const listaItensEl = document.getElementById("lista-itens");
  listaItensEl.innerHTML = "";

  const itens = Array.isArray(nota.itens) && nota.itens.length > 0 ? nota.itens : [{}];
  itens.forEach(item => {
    adicionarItem();
    const ultimaLinha = listaItensEl.lastElementChild;
    ultimaLinha.querySelector(".item-nome").value = item.nome || "";
    if (item.categoria) ultimaLinha.querySelector(".item-categoria").value = item.categoria;
    ultimaLinha.querySelector(".item-qtd").value = item.qtd || 1;
    ultimaLinha.querySelector(".item-preco").value = item.precoUnitario ?? "";
    ultimaLinha.querySelector(".item-montagem").checked = Boolean(item.montagem);
  });

  recalcularTotal();

  const btnSalvar = document.getElementById("btn-salvar");
  btnSalvar.textContent = `Atualizar Nota #${nota.numero_nota}`;
  window.scrollTo({ top: 0, behavior: "smooth" });
};

window.excluirNota = async function (numeroNota) {
  const nota = todasNotas.find(n => String(n.numero_nota) === String(numeroNota));
  const confirmar = confirm(`Tem certeza que deseja excluir a Nota #${numeroNota}?`);
  if (!confirmar) return;

  try {
    todasNotas = todasNotas.filter(n => String(n.numero_nota) !== String(numeroNota));
    if (nota && nota.cliente_telefone) {
      todosClientes = todosClientes.map(c => {
        if (String(c.telefone) === String(nota.cliente_telefone)) {
          return {
            ...c,
            notas: (c.notas || []).filter(num => String(num) !== String(numeroNota))
          };
        }
        return c;
      });
    }

    salvarCacheLocal();
    renderizarNotas(todasNotas);
    atualizarPainelComissao();
    renderizarPadroesCRM(todasNotas);
    renderizarCRM(todosClientes);

    await enviarParaPlanilha({
      action: "excluir_pedido",
      numero_nota: String(numeroNota),
      cliente_telefone: nota?.cliente_telefone || ""
    });
  } catch (e) {
    console.error("Erro ao excluir nota:", e);
    alert("Erro ao excluir nota na planilha.");
  }
};

window.filtrarNotas = function () {
  const termo = document.getElementById("busca-nota-input").value.toLowerCase();
  const filtradas = todasNotas.filter(n =>
    (n.numero_nota || "").toLowerCase().includes(termo) ||
    (n.cliente_nome || "").toLowerCase().includes(termo)
  );
  renderizarNotas(filtradas);
};

// ==========================================
// 8. CRM DE CLIENTES + PADRÕES & CONTAGENS
// ==========================================
function renderizarPadroesCRM(notas) {
  const container = document.getElementById("painel-padroes-crm");
  if (!container) return;

  if (!notas || notas.length === 0) {
    container.innerHTML = `
      <div class="padrao-card">
        <h3>Padrões de Venda</h3>
        <div class="padrao-lista">Salve notas para ver horários, dias e categorias com mais saída.</div>
      </div>
    `;
    return;
  }

  const contagemDias = {};
  const contagemHoras = {};
  const contagemCategorias = {};
  const contagemItens = {};

  notas.forEach(nota => {
    const data = obterDataNota(nota);
    if (data) {
      const nomeDia = DIAS_SEMANA[data.getDay()];
      contagemDias[nomeDia] = (contagemDias[nomeDia] || 0) + 1;

      const horaFmt = `${String(data.getHours()).padStart(2, "0")}h`;
      contagemHoras[horaFmt] = (contagemHoras[horaFmt] || 0) + 1;
    }

    (nota.itens || []).forEach(item => {
      const qtd = Number(item.qtd) || 1;
      const cat = item.categoria || "Outros";
      contagemCategorias[cat] = (contagemCategorias[cat] || 0) + qtd;

      const nomeItem = (item.nome || "Item").trim();
      contagemItens[nomeItem] = (contagemItens[nomeItem] || 0) + qtd;
    });
  });

  const ordenarDesc = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]);

  const diasOrdenados = ordenarDesc(contagemDias);
  const horasOrdenadas = ordenarDesc(contagemHoras);
  const catsOrdenadas = ordenarDesc(contagemCategorias);
  const itensOrdenados = ordenarDesc(contagemItens);

  const topDia = diasOrdenados[0] ? `${diasOrdenados[0][0]} (${diasOrdenados[0][1]} notas)` : "—";
  const topHora = horasOrdenadas[0] ? `${horasOrdenadas[0][0]} (${horasOrdenadas[0][1]} notas)` : "—";
  const topCat = catsOrdenadas[0] ? `${catsOrdenadas[0][0]} (${catsOrdenadas[0][1]} un.)` : "—";

  const diasHtml = diasOrdenados.map(([dia, total]) => `• ${dia}: <strong>${total}</strong>`).join("<br>");
  const horasHtml = horasOrdenadas.slice(0, 5).map(([hr, total]) => `• ${hr}: <strong>${total}</strong>`).join("<br>");
  const catsHtml = catsOrdenadas.map(([cat, qtd]) => `• ${cat}: <strong>${qtd}</strong>`).join("<br>");
  const itensHtml = itensOrdenados.slice(0, 5).map(([nome, qtd]) => `• ${nome}: <strong>${qtd}</strong>`).join("<br>");

  container.innerHTML = `
    <div class="padrao-card">
      <h3>Horário de Maior Venda</h3>
      <div class="padrao-destaque">${topHora}</div>
      <div class="padrao-lista">${horasHtml || "Sem dados de hora"}</div>
    </div>
    <div class="padrao-card">
      <h3>Dia de Maior Atendimento</h3>
      <div class="padrao-destaque">${topDia}</div>
      <div class="padrao-lista">${diasHtml || "Sem dados de dia"}</div>
    </div>
    <div class="padrao-card">
      <h3>Itens por Categoria (Saídas)</h3>
      <div class="padrao-destaque">${topCat}</div>
      <div class="padrao-lista">${catsHtml || "Sem categorias"}</div>
    </div>
    <div class="padrao-card">
      <h3>Produtos Mais Vendidos</h3>
      <div class="padrao-lista">${itensHtml || "Sem produtos"}</div>
    </div>
  `;
}

window.carregarCRM = async function () {
  const container = document.getElementById("lista-crm-container");
  container.innerHTML = "<p>Carregando clientes e padrões...</p>";

  try {
    await sincronizarPlanilha(true);
    renderizarPadroesCRM(todasNotas);
    renderizarCRM(todosClientes);
  } catch (e) {
    console.error(e);
    container.innerHTML = "<p>Erro ao carregar CRM.</p>";
  }
};

function renderizarCRM(lista) {
  const container = document.getElementById("lista-crm-container");
  if (!container) return;

  if (lista.length === 0) {
    container.innerHTML = "<p>Nenhum cliente encontrado.</p>";
    return;
  }

  container.innerHTML = lista.map(c => {
    const badges = (c.categorias_compradas || []).map(cat => `<span class="badge">${cat}</span>`).join("");
    const notas = (c.notas || []).join(", ");
    const qtdCompras = (c.notas || []).length;
    const ultimaHora = c.ultima_hora_atendimento ? ` às ${c.ultima_hora_atendimento}` : "";
    const msgPosVenda = encodeURIComponent(`Olá ${c.nome}, tudo bem? Passando para saber se deu tudo certo com a sua entrega!`);

    return `
      <div class="record-card">
        <div class="record-header">
          <strong>${c.nome}</strong>
          <small>${qtdCompras} compra(s) | Notas: #${notas}</small>
        </div>
        <div><strong>Tel:</strong> ${c.telefone}</div>
        <div><strong>End:</strong> ${c.endereco} (${c.ponto_referencia || ""})</div>
        <div><strong>Última compra:</strong> ${c.ultima_compra || "—"}${ultimaHora}</div>
        <div style="margin: 6px 0;"><strong>Comprou:</strong> ${badges}</div>
        <a href="https://wa.me/55${c.telefone}?text=${msgPosVenda}" target="_blank" class="btn-whats-mini">
          Chamar no WhatsApp
        </a>
      </div>
    `;
  }).join("");
}

window.filtrarCRM = function () {
  const texto = document.getElementById("filtro-crm-texto").value.toLowerCase();
  const categoria = document.getElementById("filtro-crm-categoria").value;

  const filtrados = todosClientes.filter(c => {
    const bateTexto =
      (c.nome || "").toLowerCase().includes(texto) ||
      (c.telefone || "").includes(texto) ||
      (c.endereco || "").toLowerCase().includes(texto);

    const bateCategoria =
      categoria === "TODAS" || (c.categorias_compradas || []).includes(categoria);

    return bateTexto && bateCategoria;
  });

  renderizarCRM(filtrados);
};

// ==========================================
// 9. COMISSÃO MENSAL AJUSTÁVEL (EM TEMPO REAL)
// ==========================================
function extrairMesDaNota(nota) {
  if (nota.data_venda && typeof nota.data_venda === "string") {
    const partes = nota.data_venda.split("/");
    if (partes.length >= 2) {
      return partes[1].padStart(2, "0");
    }
  }
  const dataObj = obterDataNota(nota);
  if (dataObj) {
    return String(dataObj.getMonth() + 1).padStart(2, "0");
  }
  return null;
}

function obterPercentualComissao() {
  const inputPct = document.getElementById("percentual-comissao");
  if (inputPct && inputPct.value !== "") {
    const val = parseFloat(inputPct.value);
    if (!isNaN(val) && val >= 0) return val;
  }
  const salvo = parseFloat(localStorage.getItem(CHAVE_PCT_COMISSAO));
  return !isNaN(salvo) && salvo >= 0 ? salvo : 1;
}

window.alterarPercentualComissao = function (valor) {
  const parsed = parseFloat(valor);
  if (!isNaN(parsed) && parsed >= 0) {
    localStorage.setItem(CHAVE_PCT_COMISSAO, String(parsed));
  }
  atualizarPainelComissao();
};

window.carregarComissao = async function () {
  const selectMes = document.getElementById("filtro-mes-comissao");
  if (selectMes && !selectMes.dataset.inicializado) {
    const mesAtual = String(new Date().getMonth() + 1).padStart(2, "0");
    selectMes.value = mesAtual;
    selectMes.dataset.inicializado = "true";
  }

  const inputPct = document.getElementById("percentual-comissao");
  if (inputPct && !inputPct.dataset.inicializado) {
    const salvo = localStorage.getItem(CHAVE_PCT_COMISSAO);
    inputPct.value = salvo !== null ? salvo : "1";
    inputPct.dataset.inicializado = "true";
  }

  try {
    await sincronizarPlanilha(true);
    atualizarPainelComissao();
  } catch (e) {
    console.error("Erro ao carregar comissão:", e);
  }
};

window.atualizarPainelComissao = function () {
  const selectMes = document.getElementById("filtro-mes-comissao");
  if (!selectMes) return;

  const mesSelecionado = selectMes.value;
  const pct = obterPercentualComissao();
  const fator = pct / 100;

  const labelPct = document.getElementById("label-pct-comissao");
  if (labelPct) labelPct.textContent = String(pct);

  const notasDoMes = todasNotas.filter(n => extrairMesDaNota(n) === mesSelecionado);

  let totalVendido = 0;
  notasDoMes.forEach(n => {
    totalVendido += Number(n.valor_total) || 0;
  });

  const comissaoCalculada = totalVendido * fator;

  document.getElementById("comissao-qtd-notas").textContent = String(notasDoMes.length);
  document.getElementById("comissao-total-vendas").textContent = totalVendido.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
  document.getElementById("comissao-valor-pct").textContent = comissaoCalculada.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });

  const listaEl = document.getElementById("lista-comissao-notas");
  if (!listaEl) return;

  if (notasDoMes.length === 0) {
    listaEl.innerHTML = "<p>Nenhuma nota registrada neste mês.</p>";
    return;
  }

  listaEl.innerHTML = notasDoMes.map(n => {
    const valorNota = Number(n.valor_total) || 0;
    const comissaoNota = valorNota * fator;
    return `
      <div class="record-card">
        <div class="record-header">
          <strong>Nota #${n.numero_nota}</strong>
          <span>${n.data_venda || ""}${n.hora_venda ? ` às ${n.hora_venda}` : ""}</span>
        </div>
        <div><strong>Cliente:</strong> ${n.cliente_nome || ""}</div>
        <div>
          <strong>Venda:</strong> ${valorNota.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} |
          <strong>${pct}%:</strong> ${comissaoNota.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
        </div>
      </div>
    `;
  }).join("");
};

// ==========================================
// 10. CONFIGURAÇÕES DE CONTATOS WHATSAPP
// ==========================================
window.salvarConfiguracoes = function () {
  const entregador = document.getElementById("whats-entregador").value.replace(/\D/g, "");
  const gerente = document.getElementById("whats-gerente").value.replace(/\D/g, "");
  localStorage.setItem("whats_entregador", entregador);
  localStorage.setItem("whats_gerente", gerente);
  alert("Contatos salvos com sucesso!");
};

(function carregarConfiguracoesSalvas() {
  const elEnt = document.getElementById("whats-entregador");
  const elGer = document.getElementById("whats-gerente");
  if (elEnt) elEnt.value = localStorage.getItem("whats_entregador") || "";
  if (elGer) elGer.value = localStorage.getItem("whats_gerente") || "";
})();

// ==========================================
// 11. CALCULADORA FLUTUANTE
// ==========================================
window.toggleCalculadora = function () {
  document.getElementById("calc-popup").classList.toggle("hidden");
};

window.calcInput = function (val) {
  const disp = document.getElementById("calc-display");
  disp.value += val;
};

window.calcLimpar = function () {
  document.getElementById("calc-display").value = "";
};

window.calcApagar = function () {
  const disp = document.getElementById("calc-display");
  disp.value = disp.value.slice(0, -1);
};

window.calcCalcular = function () {
  const disp = document.getElementById("calc-display");
  try {
    const expressao = disp.value.replace(/[^0-9+\-*/.]/g, "");
    if (!expressao) return;
    const resultado = Function(`"use strict"; return (${expressao})`)();
    disp.value = Number.isFinite(resultado) ? String(resultado) : "Erro";
  } catch (e) {
    disp.value = "Erro";
  }
};