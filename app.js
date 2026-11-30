const sb = window.supabase.createClient(window.BALSAM.SUPABASE_URL, window.BALSAM.SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const CORES = ["#22e3f5", "#9b7bff", "#3ef0a1", "#ffc155", "#ff5c8a", "#5b8cff", "#f472b6", "#a3e635"];
const brl = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const int = (v) => Math.round(Number(v) || 0).toLocaleString("pt-BR");
const iso = (d) => d.toLocaleDateString("sv-SE"); // aaaa-mm-dd no horário local
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let graficos = {}, corCanal = {}, timer = null;

Chart.defaults.color = "#8a96b8";
Chart.defaults.font.family = "Inter";
Chart.defaults.borderColor = "rgba(120,160,255,.08)";

function cor(canal) {
  if (!corCanal[canal]) corCanal[canal] = CORES[Object.keys(corCanal).length % CORES.length];
  return corCanal[canal];
}

/* ---------- login ---------- */
async function iniciar() {
  const { data } = await sb.auth.getSession();
  data.session ? abrirPainel() : mostrarLogin();
}
function mostrarLogin(msg = "") {
  $("tela-painel").classList.add("hidden");
  $("tela-login").classList.remove("hidden");
  $("login-erro").textContent = msg;
}
$("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("btn-entrar").disabled = true;
  $("login-erro").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("senha").value });
  $("btn-entrar").disabled = false;
  if (error) return ($("login-erro").textContent = "E-mail ou senha incorretos.");
  abrirPainel();
});
$("btn-sair").addEventListener("click", async () => { await sb.auth.signOut(); clearInterval(timer); mostrarLogin(); });

async function abrirPainel() {
  const { data: perfil, error } = await sb.rpc("meu_perfil");
  if (error || !perfil || !perfil.ativo) {
    await sb.auth.signOut();
    return mostrarLogin("Seu usuário ainda não foi liberado. Fale com o administrador.");
  }
  $("usuario-nome").textContent = perfil.nome || perfil.email || "";
  $("tela-login").classList.add("hidden");
  $("tela-painel").classList.remove("hidden");
  window.EH_ADMIN = perfil.papel === "admin";
  document.body.classList.toggle("leitura", !window.EH_ADMIN);
  trocarAba("painel");
  definirPeriodo("30");
  clearInterval(timer);
  timer = setInterval(carregar, 5 * 60 * 1000);
}

/* ---------- período ---------- */
function definirPeriodo(p) {
  const hoje = new Date(); let de = new Date(hoje), ate = new Date(hoje);
  if (p === "7" || p === "30") de.setDate(hoje.getDate() - (Number(p) - 1));
  if (p === "mes") de = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  if (p === "mes_ant") { de = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1); ate = new Date(hoje.getFullYear(), hoje.getMonth(), 0); }
  $("de").value = iso(de); $("ate").value = iso(ate);
  document.querySelectorAll("#periodos button").forEach((b) => b.classList.toggle("ativo", b.dataset.p === p));
  carregar();
}
document.querySelectorAll("#periodos button").forEach((b) => b.addEventListener("click", () => definirPeriodo(b.dataset.p)));
["de", "ate"].forEach((id) => $(id).addEventListener("change", () => {
  document.querySelectorAll("#periodos button").forEach((b) => b.classList.remove("ativo"));
  carregar();
}));

/* ---------- dados ---------- */
async function carregar() {
  if (window.ABA === "margem") return carregarMargem();
  const { data, error } = await sb.rpc("painel", { p_de: $("de").value, p_ate: $("ate").value });
  if (error) {
    if (/JWT|acesso negado/i.test(error.message)) return mostrarLogin("Sua sessão expirou. Entre novamente.");
    return aviso("Não foi possível carregar os dados: " + error.message);
  }
  render(data);
}
function aviso(txt) { $("aviso").textContent = txt; $("aviso").classList.toggle("hidden", !txt); }

function variacao(el, atual, ant) {
  if (!ant) { el.textContent = "sem período anterior"; el.className = ""; return; }
  const v = ((atual - ant) / ant) * 100;
  el.textContent = `${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(1)}% vs período anterior`;
  el.className = v >= 0 ? "sobe" : "desce";
}

function render(d) {
  const k = d.kpis;
  $("k-fat").textContent = brl(k.faturamento);
  $("k-ped").textContent = int(k.pedidos);
  $("k-tic").textContent = brl(k.ticket);
  $("k-uni").textContent = int(k.unidades);
  $("k-can").textContent = int(k.cancelados);
  const tot = k.pedidos + k.cancelados;
  $("k-can-taxa").textContent = tot ? `${((k.cancelados / tot) * 100).toFixed(1)}% dos pedidos` : "";
  variacao($("k-fat-var"), k.faturamento, k.faturamento_ant);
  variacao($("k-ped-var"), k.pedidos, k.pedidos_ant);

  const a = d.atualizacao || {};
  window._avisoPainel = a.carga_em_andamento
    ? `⏳ Importando o histórico de pedidos (já chegou até ${a.carga_ate ? new Date(a.carga_ate + "T12:00").toLocaleDateString("pt-BR") : "—"}). Períodos antigos podem aparecer incompletos.` : "";
  if (window.ABA === "painel") aviso(window._avisoPainel);

  graficoDia(d.por_dia, d.periodo);
  graficoCanal(d.por_canal);
  tabelaTop(d.top_produtos);
  tabelaEstoque(d.estoque);

  const fmt = (t) => (t ? new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
  $("rodape").textContent = `Pedidos atualizados ${fmt(a.pedidos)} · Estoque ${fmt(a.estoque)} · Histórico de ${a.primeiro_pedido ? new Date(a.primeiro_pedido + "T12:00").toLocaleDateString("pt-BR") : "—"} a ${a.ultimo_pedido ? new Date(a.ultimo_pedido + "T12:00").toLocaleDateString("pt-BR") : "—"}`;
}

function graficoDia(linhas, periodo) {
  const dias = [];
  for (let t = new Date(periodo.de + "T12:00"); iso(t) <= periodo.ate; t.setDate(t.getDate() + 1)) dias.push(iso(t));
  const canais = [...new Set(linhas.map((l) => l.canal))];
  const datasets = canais.map((c) => ({
    label: c, backgroundColor: cor(c), borderRadius: 3, stack: "s",
    data: dias.map((d) => linhas.filter((l) => l.dia === d && l.canal === c).reduce((s, l) => s + Number(l.valor), 0)),
  }));
  graficos.dia?.destroy();
  graficos.dia = new Chart($("g-dia"), {
    type: "bar",
    data: { labels: dias.map((d) => d.slice(8, 10) + "/" + d.slice(5, 7)), datasets },
    options: {
      maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${brl(c.raw)}`,
          footer: (it) => "Total: " + brl(it.reduce((s, i) => s + i.raw, 0)) } } },
      scales: { x: { stacked: true, grid: { display: false } },
                y: { stacked: true, ticks: { callback: (v) => "R$ " + Number(v).toLocaleString("pt-BR") } } },
    },
  });
}

function graficoCanal(linhas) {
  graficos.canal?.destroy();
  graficos.canal = new Chart($("g-canal"), {
    type: "doughnut",
    data: { labels: linhas.map((l) => l.canal), datasets: [{ data: linhas.map((l) => l.valor), backgroundColor: linhas.map((l) => cor(l.canal)), borderColor: "#0b1120", borderWidth: 3 }] },
    options: { maintainAspectRatio: false, cutout: "70%", plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${brl(c.raw)}` } } } },
  });
  const total = linhas.reduce((s, l) => s + Number(l.valor), 0) || 1;
  $("t-canal").innerHTML = `<tr><th>Canal</th><th class="num">Faturamento</th><th class="num">%</th><th class="num">Pedidos</th></tr>` +
    linhas.map((l) => `<tr><td><span class="bola" style="background:${cor(l.canal)};box-shadow:0 0 8px ${cor(l.canal)}"></span>${esc(l.canal)}</td>
      <td class="num">${brl(l.valor)}</td><td class="num">${((l.valor / total) * 100).toFixed(1)}%</td><td class="num">${int(l.pedidos)}</td></tr>`).join("");
}

function tabelaTop(linhas) {
  $("t-top").innerHTML = `<tr><th>Produto</th><th class="num">Unid.</th><th class="num">Faturamento</th></tr>` +
    (linhas.length ? linhas.map((l) => `<tr><td class="prod">${esc(l.descricao)}<small>${esc(l.codigo)} · ${int(l.pedidos)} pedidos</small></td>
      <td class="num">${int(l.qtd)}</td><td class="num">${brl(l.valor)}</td></tr>`).join("")
      : `<tr><td colspan="3">Sem vendas no período.</td></tr>`);
}

function tabelaEstoque(linhas) {
  const selo = (l) => {
    if (Number(l.saldo) <= 0) return `<span class="selo r">sem estoque</span>`;
    if (l.cobertura_dias == null) return `<span class="selo n">sem vendas</span>`;
    const c = Number(l.cobertura_dias);
    return `<span class="selo ${c < 15 ? "r" : c < 45 ? "a" : "v"}">${int(c)} dias</span>`;
  };
  $("t-est").innerHTML = `<tr><th>Produto</th><th class="num">Saldo</th><th class="num">Venda/dia</th><th class="num">Cobertura</th></tr>` +
    (linhas.length ? linhas.map((l) => `<tr><td class="prod">${esc(l.nome)}<small>${esc(l.codigo)}</small></td>
      <td class="num">${int(l.saldo)}</td><td class="num">${Number(l.venda_dia).toLocaleString("pt-BR")}</td><td class="num">${selo(l)}</td></tr>`).join("")
      : `<tr><td colspan="4">Estoque ainda não sincronizado.</td></tr>`);
}

/* ---------- abas ---------- */
function trocarAba(aba) {
  document.querySelectorAll("#abas button").forEach((b) => b.classList.toggle("ativo", b.dataset.aba === aba));
  document.querySelector("main.conteudo:not(#aba-custos):not(#aba-margem)").classList.toggle("hidden", aba !== "painel");
  $("aba-custos").classList.toggle("hidden", aba !== "custos");
  $("aba-margem").classList.toggle("hidden", aba !== "margem");
  $("periodos").classList.toggle("hidden", aba === "custos");
  window.ABA = aba;
  if (aba === "painel") aviso(window._avisoPainel || ""); else aviso("");
  if (aba === "custos") carregarCustos();
  if (aba === "margem") carregarMargem();
}
document.querySelectorAll("#abas button").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.aba)));

/* ---------- custos ---------- */
let CUSTOS = [], NOVOS = 0;
const pct = (v) => (v == null || v === "" ? "" : +(Number(v) * 100).toFixed(2));
const dePct = (s) => (String(s).trim() === "" ? null : Number(String(s).replace(",", ".")) / 100);
const deNum = (s) => (String(s).trim() === "" ? null : Number(String(s).replace(",", ".")));

async function carregarCustos() {
  const [r, p, c] = await Promise.all([
    sb.rpc("custos_resumo"), sb.rpc("skus_sem_custo"),
    sb.from("custos_sku").select("*").order("sku"),
  ]);
  if (c.error) return ($("custos-msg").textContent = "Erro ao carregar: " + c.error.message);
  const res = r.data || {};
  $("c-cad").textContent = int(res.cadastrados);
  $("c-pend").textContent = int(res.pendentes);
  $("c-cob").textContent = res.cobertura != null ? (res.cobertura * 100).toFixed(1).replace(".", ",") + "%" : "—";
  $("c-pend").className = res.pendentes > 0 ? "desce" : "sobe";
  renderPendentes(p.data || []);
  CUSTOS = c.data || []; NOVOS = 0;
  renderCustos();
}

function renderPendentes(lista) {
  $("box-pendentes").classList.toggle("hidden", !lista.length);
  $("t-pend").innerHTML = `<tr><th>SKU</th><th>Produto</th><th class="num">Unid.</th><th class="num">Faturamento</th><th class="num">Última venda</th><th></th></tr>` +
    lista.map((l) => `<tr><td class="sku">${esc(l.sku)}</td><td class="prod">${esc(l.descricao)}</td><td class="num">${int(l.qtd)}</td>
      <td class="num">${brl(l.faturamento)}</td><td class="num">${l.ultima_venda ? new Date(l.ultima_venda + "T12:00").toLocaleDateString("pt-BR") : ""}</td>
      <td class="num">${window.EH_ADMIN ? `<button class="mini" data-cad="${esc(l.sku)}" data-tit="${esc(l.descricao)}">Cadastrar</button>` : ""}</td></tr>`).join("");
  $("t-pend").querySelectorAll("[data-cad]").forEach((b) => b.addEventListener("click", () => novoSku(b.dataset.cad, b.dataset.tit)));
}

function linhaCusto(c, novo = false) {
  const dis = window.EH_ADMIN ? "" : "disabled";
  const s = (v) => esc(v ?? "");
  return `<tr data-sku="${s(c.sku)}" class="${novo ? "novo" : ""}">
    <td>${novo ? `<input data-f="sku" value="${s(c.sku)}" placeholder="SKU">` : `<span class="sku">${s(c.sku)}</span>`}</td>
    <td><input data-f="titulo" value="${s(c.titulo)}" ${dis}></td>
    <td><input class="num" data-f="custo_nf" value="${c.custo_nf ?? ""}" ${dis} placeholder="0,00"></td>
    <td><input class="num" data-f="aliq_icms_nf" value="${pct(c.aliq_icms_nf)}" ${dis} placeholder="18"></td>
    <td><select data-f="origem" ${dis}><option ${c.origem === "NACIONAL" ? "selected" : ""}>NACIONAL</option><option ${c.origem === "IMPORTADO" ? "selected" : ""}>IMPORTADO</option></select></td>
    <td><input data-f="ncm" value="${s(c.ncm)}" ${dis}></td>
    <td><input class="num" data-f="aliq_ipi" value="${pct(c.aliq_ipi)}" ${dis} placeholder="NCM"></td>
    <td style="text-align:center"><input type="checkbox" class="chk" data-f="queima_estoque" ${c.queima_estoque ? "checked" : ""} ${dis} title="Queima de estoque: sai dos alertas de margem negativa"></td>
    <td><input data-f="observacoes" value="${s(c.observacoes)}" ${dis}></td>
    <td class="num">${window.EH_ADMIN ? `<button class="mini salvar hidden">Salvar</button>` : ""}</td>
  </tr>`;
}

function renderCustos() {
  const q = $("busca-sku").value.trim().toLowerCase();
  const lista = CUSTOS.filter((c) => !q || c.sku.toLowerCase().includes(q) || (c.titulo || "").toLowerCase().includes(q));
  $("t-custos").innerHTML = `<tr><th>SKU</th><th>Título</th><th class="num">Custo NF R$</th><th class="num">ICMS NF %</th><th>Origem</th><th>NCM</th><th class="num">IPI %</th><th title="Queima de estoque">Queima</th><th>Observações</th><th></th></tr>` +
    lista.map((c) => linhaCusto(c)).join("");
  ligarLinhas();
}

function ligarLinhas() {
  $("t-custos").querySelectorAll("tr[data-sku]").forEach((tr) => {
    tr.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("input", () => {
      tr.classList.add("sujo"); tr.querySelector(".salvar")?.classList.remove("hidden");
    }));
    tr.querySelector(".salvar")?.addEventListener("click", () => salvarLinha(tr));
  });
}

function novoSku(sku = "", titulo = "") {
  trocarAbaSeNecessario();
  $("busca-sku").value = "";
  renderCustos();
  const tmp = document.createElement("tbody");
  tmp.innerHTML = linhaCusto({ sku, titulo, aliq_icms_nf: 0.18, origem: "NACIONAL" }, true);
  const tr = tmp.firstElementChild;
  $("t-custos").querySelector("tr").after(tr);
  ligarLinhas();
  tr.classList.add("sujo"); tr.querySelector(".salvar").classList.remove("hidden");
  tr.querySelector(sku ? '[data-f="custo_nf"]' : '[data-f="sku"]').focus();
  tr.scrollIntoView({ block: "center" });
}
function trocarAbaSeNecessario() { if ($("aba-custos").classList.contains("hidden")) trocarAba("custos"); }

async function salvarLinha(tr) {
  const v = (f) => tr.querySelector(`[data-f="${f}"]`);
  const sku = (v("sku") ? v("sku").value : tr.dataset.sku).trim();
  if (!sku) return ($("custos-msg").textContent = "Informe o SKU.");
  const custo = deNum(v("custo_nf").value);
  if (custo == null || isNaN(custo) || custo < 0) return ($("custos-msg").textContent = `Custo inválido no SKU ${sku}.`);
  const reg = {
    sku, titulo: v("titulo").value.trim() || null, custo_nf: custo,
    aliq_icms_nf: dePct(v("aliq_icms_nf").value) ?? 0, origem: v("origem").value,
    ncm: v("ncm").value.trim() || null, aliq_ipi: dePct(v("aliq_ipi").value),
    queima_estoque: v("queima_estoque").checked, observacoes: v("observacoes").value.trim() || null,
    atualizado_em: new Date().toISOString(),
  };
  const btn = tr.querySelector(".salvar"); btn.disabled = true; btn.textContent = "Salvando…";
  const { error } = await sb.from("custos_sku").upsert(reg, { onConflict: "sku" });
  btn.disabled = false; btn.textContent = "Salvar";
  if (error) return ($("custos-msg").textContent = `Erro ao salvar ${sku}: ${error.message}`);
  await sb.rpc("recalcular_pendentes");
  $("custos-msg").textContent = `✔ ${sku} salvo. Vendas sem custo desse SKU foram recalculadas.`;
  $("custos-msg").className = "nota ok-flash";
  carregarCustos();
}

$("busca-sku").addEventListener("input", renderCustos);
$("btn-novo").addEventListener("click", () => novoSku());
$("btn-csv").addEventListener("click", () => {
  const cols = ["sku", "titulo", "custo_nf", "aliq_icms_nf", "origem", "ncm", "aliq_ipi", "queima_estoque", "observacoes"];
  const csv = [cols.join(";")].concat(CUSTOS.map((c) => cols.map((k) => {
    let x = c[k] ?? ""; if (typeof x === "number") x = String(x).replace(".", ",");
    return `"${String(x).replace(/"/g, '""')}"`;
  }).join(";"))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "custos_balsam.csv"; a.click();
});

/* ---------- margem por venda ---------- */
let MARGEM = [];
const n2 = (v) => (v == null ? null : Number(v));
const brlOu = (v) => (v == null ? '<span class="pend">—</span>' : brl(v));
const pctFmt = (v) => (v == null ? "—" : (v * 100).toFixed(1).replace(".", ",") + "%");
const classePct = (v) => (v == null ? "pct-n" : v < 0 ? "pct-r" : v < 0.10 ? "pct-a" : v >= 0.15 ? "pct-v" : "pct-n");

async function carregarMargem() {
  $("t-margem").innerHTML = `<tr><td>Carregando…</td></tr>`;
  let todos = [], de = 0;
  while (true) {
    const { data, error } = await sb.from("margem_itens").select("*")
      .gte("data_pedido", $("de").value).lte("data_pedido", $("ate").value)
      .order("data_pedido", { ascending: false }).order("id_pedido", { ascending: false }).order("seq")
      .range(de, de + 999);
    if (error) return ($("t-margem").innerHTML = `<tr><td>Erro: ${esc(error.message)}</td></tr>`);
    todos = todos.concat(data); if (data.length < 1000 || todos.length >= 20000) break; de += 1000;
  }
  MARGEM = todos;
  const canais = [...new Set(todos.map((r) => r.canal))].sort(), ufs = [...new Set(todos.map((r) => r.uf))].sort();
  const keep = (sel, arr, rot) => { const v = $(sel).value; $(sel).innerHTML = `<option value="">${rot}</option>` + arr.map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join(""); };
  keep("mf-canal", canais, "Todos os canais"); keep("mf-uf", ufs, "Todas as UFs");
  renderMargem();
}

function filtrosMargem() {
  const q = $("mf-busca").value.trim().toLowerCase(), c = $("mf-canal").value, u = $("mf-uf").value, neg = $("mf-neg").checked;
  return MARGEM.filter((r) => (!c || r.canal === c) && (!u || r.uf === u) && (!neg || Number(r.margem) < 0) &&
    (!q || [r.sku, r.descricao, r.numero_ecommerce].some((x) => String(x ?? "").toLowerCase().includes(q))));
}

function renderMargem() {
  const L = filtrosMargem();
  const soma = (k) => L.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const fat = soma("faturamento"), mar = soma("margem");
  const neg = L.filter((r) => Number(r.margem) < 0 && !r.sem_custo);
  $("m-fat").textContent = brl(fat); $("m-itens").textContent = `${int(L.length)} itens`;
  $("m-mar").textContent = brl(mar); $("m-pct").textContent = fat ? pctFmt(mar / fat) + " do faturamento (antes de tarifa e frete)" : "";
  $("m-imp").textContent = brl(soma("impostos_liq")); $("m-difal").textContent = "DIFAL " + brl(soma("difal"));
  $("m-neg").textContent = int(neg.length); $("m-neg").className = neg.length ? "desce" : "";
  $("m-preju").textContent = neg.length ? "prejuízo somado " + brl(neg.reduce((s, r) => s + Number(r.margem), 0)) : "nenhuma no período";
  $("m-sc").textContent = int(L.filter((r) => r.sem_custo).length);
  const max = 1500, V = L.slice(0, max);
  $("t-margem").innerHTML = `<tr><th>Data</th><th>Canal</th><th>Logística</th><th>Pedido</th><th>SKU / Produto</th><th>UF</th><th class="num">Qtd</th><th class="num">Faturamento</th><th class="num">Custo</th><th class="num">Impostos</th><th class="num">DIFAL</th><th class="num">Tarifa</th><th class="num">Rebate</th><th class="num">Frete</th><th class="num">Cupom</th><th class="num">Margem R$</th><th class="num">Margem %</th></tr>` +
    (V.length ? V.map((r, i) => `<tr class="lin ${r.sem_custo ? "semcusto" : ""}" data-i="${i}">
      <td>${new Date(r.data_pedido + "T12:00").toLocaleDateString("pt-BR")}</td><td>${esc(r.canal)}</td><td>${esc(r.logistica)}</td>
      <td class="num">${esc(r.numero_ecommerce ?? "")}</td>
      <td class="prod" title="${esc(r.descricao)}"><b>${esc(r.sku)}</b> · ${esc(String(r.descricao ?? "").slice(0, 38))}</td>
      <td>${esc(r.uf)}</td><td class="num">${int(r.qtd)}</td><td class="num">${brl(r.faturamento)}</td>
      <td class="num">${r.sem_custo ? "sem custo" : brl(r.custo)}</td><td class="num">${brl(r.impostos_liq)}</td><td class="num">${brl(r.difal)}</td>
      <td class="num">${brlOu(r.tarifa)}</td><td class="num">${brlOu(r.rebate)}</td><td class="num">${brlOu(r.frete_vendedor)}</td><td class="num">${brlOu(r.cupom)}</td>
      <td class="num ${classePct(n2(r.margem_pct))}">${brl(r.margem)}</td><td class="num ${classePct(n2(r.margem_pct))}">${r.sem_custo ? "—" : pctFmt(n2(r.margem_pct))}</td></tr>`).join("")
      : `<tr><td colspan="17">Nenhuma venda no período/filtro.</td></tr>`);
  $("m-rodape").textContent = L.length > max ? `Mostrando as ${max} mais recentes de ${int(L.length)}. Use os filtros ou exporte o CSV para ver tudo.` : "";
  $("t-margem").querySelectorAll("tr.lin").forEach((tr) => tr.addEventListener("click", () => abrirConta(V[tr.dataset.i])));
}

function abrirConta(r) {
  const lin = (rot, v, cls = "") => `<tr class="${cls}"><td>${rot}</td><td>${v}</td></tr>`;
  const neg = (v) => (v == null ? '<span class="pend">pendente (API ML)</span>' : "− " + brl(v));
  $("modal-corpo").innerHTML = `<h2>Conta da venda</h2>
    <p class="nota">${esc(r.canal)} · pedido ${esc(r.numero_ecommerce ?? r.id_pedido)} · ${new Date(r.data_pedido + "T12:00").toLocaleDateString("pt-BR")} · ${esc(r.uf)} · ${esc(r.origem)} · regime ${esc(r.regime)}</p>
    <p><b>${esc(r.sku)}</b> — ${esc(r.descricao)} · ${int(r.qtd)} un.</p>
    <table class="conta">
      ${lin("Faturamento", brl(r.faturamento))}
      ${lin("(−) Custo do produto", r.sem_custo ? '<span class="pct-r">sem custo cadastrado</span>' : "− " + brl(r.custo) + (r.custo_unit ? ` <small class="pend">(${brl(r.custo_unit)}/un)</small>` : ""))}
      ${lin("(−) Impostos líquidos", "− " + brl(r.impostos_liq))}
      ${lin(`ICMS da venda (${(Number(r.aliq_icms_dest) * 100).toFixed(1)}% ${esc(r.uf)})`, brl(r.icms_venda), "sub")}
      ${lin("· ICMS SP", brl(r.icms_sp), "sub")}
      ${lin("· DIFAL (já dentro do ICMS)", brl(r.difal), "sub")}
      ${lin("(−) Crédito ICMS da compra", "− " + brl(r.cred_icms), "sub")}
      ${Number(r.pis) || Number(r.cofins) ? lin("PIS / COFINS", brl(r.pis) + " / " + brl(r.cofins), "sub") : ""}
      ${Number(r.cbs) || Number(r.ibs) ? lin("CBS / IBS", brl(r.cbs) + " / " + brl(r.ibs), "sub") + lin("(−) Crédito CBS", "− " + brl(r.cred_cbs), "sub") : ""}
      ${Number(r.ipi_deb) ? lin("IPI débito / (−) crédito", brl(r.ipi_deb) + " / − " + brl(r.ipi_cred), "sub") : ""}
      ${lin("(−) Tarifa do marketplace", neg(r.tarifa))}
      ${lin("(+) Rebate", r.rebate == null ? '<span class="pend">pendente (API ML)</span>' : "+ " + brl(r.rebate))}
      ${lin("(−) Frete do vendedor", neg(r.frete_vendedor))}
      ${lin("(−) Cupom do vendedor", neg(r.cupom))}
      ${lin("= Margem de contribuição", `<span class="${classePct(n2(r.margem_pct))}">${brl(r.margem)} · ${pctFmt(n2(r.margem_pct))}</span>`, "tot")}
    </table>`;
  $("modal").classList.remove("hidden");
}
$("modal-x").addEventListener("click", () => $("modal").classList.add("hidden"));
$("modal").addEventListener("click", (e) => { if (e.target.id === "modal") $("modal").classList.add("hidden"); });
["mf-busca", "mf-canal", "mf-uf", "mf-neg"].forEach((id) => $(id).addEventListener(id === "mf-busca" ? "input" : "change", renderMargem));
$("m-csv").addEventListener("click", () => {
  const cols = ["data_pedido","canal","logistica","numero_ecommerce","sku","descricao","uf","origem","regime","qtd","faturamento","custo","icms_venda","icms_sp","difal","cred_icms","pis","cofins","cbs","ibs","ipi_deb","ipi_cred","impostos_liq","tarifa","rebate","frete_vendedor","cupom","margem","margem_pct","sem_custo"];
  const csv = [cols.join(";")].concat(filtrosMargem().map((r) => cols.map((k) => {
    let x = r[k] ?? ""; if (k !== "numero_ecommerce" && k !== "sku" && x !== "" && !isNaN(x)) x = String(x).replace(".", ",");
    return `"${String(x).replace(/"/g, '""')}"`; }).join(";"))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `margem_${$("de").value}_${$("ate").value}.csv`; a.click();
});

sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") mostrarLogin(); });
iniciar();
