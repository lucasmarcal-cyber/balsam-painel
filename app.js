// Link de recuperação de senha chega com #...type=recovery (ou erro, se expirou)
const VEIO_RECUPERAR = /type=recovery/.test(location.hash);
// Volta da autorização da Amazon Ads: ?code=...&state=balsam_ads (vale ~5 min; guardado até o login)
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get("state") === "balsam_ads" && (q.get("code") || q.get("error"))) {
    try { sessionStorage.setItem("ads_retorno", JSON.stringify({ code: q.get("code"), erro: q.get("error_description") || q.get("error") })); } catch (e) {}
    history.replaceState(null, "", location.pathname);
  }
})();
// Volta da autorização da Shopee: ?state=balsam_shopee&code=...&shop_id=...
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get("state") === "balsam_shopee" && q.get("code")) {
    try { sessionStorage.setItem("shopee_retorno", JSON.stringify({ code: q.get("code"), shop_id: q.get("shop_id") })); } catch (e) {}
    history.replaceState(null, "", location.pathname);
  }
})();
const ERRO_LINK = /error_code=otp_expired|error=access_denied/.test(location.hash);
const sb = window.supabase.createClient(window.BALSAM.SUPABASE_URL, window.BALSAM.SUPABASE_KEY);
// O banco é pequeno: no máximo 2 consultas por vez (as outras esperam) e nova tentativa se uma passar do tempo.
// Repetir é seguro: quando estoura o tempo, o banco desfaz tudo o que a consulta fez.
(() => {
  const chamar = sb.rpc.bind(sb), fila = []; let ativas = 0;
  const liberar = () => { ativas--; fila.shift()?.(); };
  const vez = () => new Promise((ok) => { const ir = () => { ativas++; ok(); }; ativas < 2 ? ir() : fila.push(ir); });
  sb.rpcDireto = chamar; // para quem precisa de .range() (CSV em páginas)
  sb.rpc = async (...a) => {
    for (let t = 1; ; t++) {
      await vez();
      let r;
      try { r = await chamar(...a); } finally { liberar(); }
      if (r.error?.code !== "57014") return r;
      if (t >= 3) return { ...r, error: { ...r.error, message: "o banco está ocupado agora. Espere um minuto e recarregue a página." } };
      await new Promise((ok) => setTimeout(ok, 1500 * t));
    }
  };
})();
const $ = (id) => document.getElementById(id);
const CORES = ["#22e3f5", "#9b7bff", "#3ef0a1", "#ffc155", "#ff5c8a", "#5b8cff", "#f472b6", "#a3e635"];
const brl = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const int = (v) => Math.round(Number(v) || 0).toLocaleString("pt-BR");
const iso = (d) => d.toLocaleDateString("sv-SE"); // aaaa-mm-dd no horário local
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let graficos = {}, corCanal = {}, timer = null;

Chart.defaults.color = "#8a96b8";
Chart.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue("--fonte").trim() || "Inter, sans-serif";
Chart.defaults.borderColor = "rgba(120,160,255,.08)";

// cor fixa por canal (pedido do Lucas, 16/12); o ML fora do Full usa um amarelo mais claro para separar no gráfico
const COR_CANAL = [
  [/mercado livre/i, "#ffb800"], [/^ML[_ ]/i, "#ffe08a"], [/amazon/i, "#2f7bff"], [/shopee/i, "#ff3b3b"], [/tik ?tok/i, "#2ee6c8"],
  [/sem canal|outros/i, "#8a96b8"],
];
function cor(canal) {
  const fixa = COR_CANAL.find(([re]) => re.test(canal || ""));
  if (fixa) return fixa[1];
  if (!corCanal[canal]) corCanal[canal] = CORES[Object.keys(corCanal).length % CORES.length];
  return corCanal[canal];
}

/* ---------- login ---------- */
async function iniciar() {
  const { data } = await sb.auth.getSession();
  if (VEIO_RECUPERAR && data.session) return mostrarNovaSenha();
  if (ERRO_LINK) { history.replaceState(null, "", location.pathname); return mostrarLogin("O link de recuperação expirou ou já foi usado. Peça um novo em \"Esqueci minha senha\"."); }
  data.session ? abrirPainel() : mostrarLogin();
}
function telaLogin(qual) {
  ["form-login", "form-esqueci", "form-nova"].forEach((id) => $(id).classList.toggle("hidden", id !== qual));
}
function mostrarLogin(msg = "") {
  $("tela-painel").classList.add("hidden");
  $("tela-login").classList.remove("hidden");
  telaLogin("form-login");
  $("login-erro").textContent = msg;
}
function mostrarNovaSenha() {
  window.EM_RECUPERACAO = true;
  history.replaceState(null, "", location.pathname);
  $("tela-painel").classList.add("hidden");
  $("tela-login").classList.remove("hidden");
  telaLogin("form-nova");
  $("nova-msg").textContent = "";
  $("nova1").focus();
}
$("link-esqueci").addEventListener("click", (e) => {
  e.preventDefault(); telaLogin("form-esqueci");
  $("esq-email").value = $("email").value.trim(); $("esq-msg").textContent = ""; $("esq-msg").className = "erro";
  $("esq-email").focus();
});
$("link-voltar").addEventListener("click", (e) => { e.preventDefault(); telaLogin("form-login"); });
$("form-esqueci").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("esq-email").value.trim();
  $("btn-esqueci").disabled = true; $("esq-msg").className = "erro"; $("esq-msg").textContent = "";
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/" });
  $("btn-esqueci").disabled = false;
  if (error && /rate|seconds|limit/i.test(error.message))
    return ($("esq-msg").textContent = "Muitos pedidos seguidos. Espere alguns minutos e tente de novo.");
  if (error) return ($("esq-msg").textContent = "Não foi possível enviar: " + error.message);
  // mesma mensagem exista ou não o e-mail (não revela quem tem conta)
  $("esq-msg").className = "erro ok";
  $("esq-msg").textContent = "Se esse e-mail tiver acesso, o link chega em alguns minutos. Olhe também o spam. O link vale por 1 hora.";
});
$("form-nova").addEventListener("submit", async (e) => {
  e.preventDefault();
  const s1 = $("nova1").value, s2 = $("nova2").value;
  if (s1.length < 8) return ($("nova-msg").textContent = "A senha precisa ter pelo menos 8 caracteres.");
  if (s1 !== s2) return ($("nova-msg").textContent = "As duas senhas não são iguais.");
  $("btn-nova").disabled = true;
  const { error } = await sb.auth.updateUser({ password: s1 });
  $("btn-nova").disabled = false;
  if (error && /different from the old|same/i.test(error.message)) return ($("nova-msg").textContent = "A senha nova precisa ser diferente da antiga.");
  if (error && /weak|short/i.test(error.message)) return ($("nova-msg").textContent = "Senha fraca. Use letras e números, com 8 caracteres ou mais.");
  if (error) return ($("nova-msg").textContent = "Não foi possível salvar: " + error.message);
  window.EM_RECUPERACAO = false;
  $("nova1").value = $("nova2").value = "";
  abrirPainel();
});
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
  window.EH_ATIVO = true; // funcionários também registram recebimento e conferência de devoluções
  document.body.classList.toggle("leitura", !window.EH_ADMIN);
  if (await processarRetornoShopee()) { /* abriu a aba Shopee */ }
  else if (!(await processarRetornoAds())) {
    trocarAba("painel");
    definirPeriodo("30");
  }
  clearInterval(timer);
  timer = setInterval(carregar, 5 * 60 * 1000);
  carregarStatus(true);
  clearInterval(window._stTimer);
  window._stTimer = setInterval(() => carregarStatus(window.ABA !== "status"), 5 * 60 * 1000);
}

/* ---------- período ---------- */
function definirPeriodo(p) {
  const hoje = new Date(); let de = new Date(hoje), ate = new Date(hoje);
  if (p === "ontem") { de.setDate(hoje.getDate() - 1); ate = new Date(de); }
  if (p === "7" || p === "30") de.setDate(hoje.getDate() - (Number(p) - 1));
  if (p === "mes") de = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  if (p === "mes_ant") { de = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1); ate = new Date(hoje.getFullYear(), hoje.getMonth(), 0); }
  aplicarPeriodo(iso(de), iso(ate), p);
}
function aplicarPeriodo(de, ate, p) {
  $("de").value = de; $("ate").value = ate;
  document.querySelectorAll("#periodos > button").forEach((b) => b.classList.toggle("ativo", b.dataset.p === p));
  $("cal-btn").classList.toggle("ativo", p === "personalizado");
  const f = (d) => d.slice(8, 10) + "/" + d.slice(5, 7) + (d.slice(0, 4) !== String(new Date().getFullYear()) ? "/" + d.slice(2, 4) : "");
  $("cal-rotulo").textContent = de === ate ? f(de) : f(de) + " – " + f(ate);
  carregar();
}
document.querySelectorAll("#periodos > button").forEach((b) => b.addEventListener("click", () => definirPeriodo(b.dataset.p)));

/* ---------- calendário (período personalizado) ---------- */
const CAL = { mes: null, ini: null, fim: null };
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
// Os quadros (.card) têm desfoque de fundo, que cria uma camada própria: um calendário aberto dentro de um quadro
// ficaria atrás dos quadros seguintes. Enquanto ele está aberto, todos os elementos acima dele sobem de camada.
function popCamada(pop, aberto) {
  (pop._camadas || []).forEach((e) => e.classList.remove("pop-aberto"));
  pop._camadas = [];
  if (!aberto) return;
  for (let e = pop.parentElement; e && e !== document.body; e = e.parentElement) { e.classList.add("pop-aberto"); pop._camadas.push(e); }
}
function abrirCalendario() {
  CAL.ini = $("de").value || null; CAL.fim = $("ate").value || null;
  const base = new Date((CAL.fim || iso(new Date())) + "T12:00");
  CAL.mes = new Date(base.getFullYear(), base.getMonth() - 1, 1); // mostra o mês do fim e o anterior
  const pop = $("cal-pop");
  pop.style.left = "0"; pop.style.right = "auto";
  pop.classList.remove("hidden"); popCamada(pop, true); $("cal-btn").setAttribute("aria-expanded", "true");
  renderCalendario();
  if (innerWidth > 640 && pop.getBoundingClientRect().right > innerWidth - 12) { pop.style.left = "auto"; pop.style.right = "0"; }
}
function fecharCalendario() { $("cal-pop").classList.add("hidden"); popCamada($("cal-pop"), false); $("cal-btn").setAttribute("aria-expanded", "false"); }
function renderCalendario() {
  const hojeIso = iso(new Date());
  const mes = (ref) => {
    const y = ref.getFullYear(), m = ref.getMonth(), primeiro = new Date(y, m, 1).getDay(), dias = new Date(y, m + 1, 0).getDate();
    let g = ["D", "S", "T", "Q", "Q", "S", "S"].map((s) => `<span class="sem">${s}</span>`).join("") + "<span></span>".repeat(primeiro);
    for (let d = 1; d <= dias; d++) {
      const di = iso(new Date(y, m, d));
      const cls = [di === hojeIso && "hoje", di === CAL.ini && "ini", (di === CAL.fim || (di === CAL.ini && !CAL.fim)) && "fim",
        CAL.ini && CAL.fim && di > CAL.ini && di < CAL.fim && "entre"].filter(Boolean).join(" ");
      g += `<button type="button" data-d="${di}" class="${cls}" ${di > hojeIso ? "disabled" : ""}>${d}</button>`;
    }
    return `<div class="cal-mes"><h4>${MESES_LONGOS[m]} ${y}</h4><div class="cal-grade">${g}</div></div>`;
  };
  $("cal-meses").innerHTML = mes(CAL.mes) + mes(new Date(CAL.mes.getFullYear(), CAL.mes.getMonth() + 1, 1));
  $("cal-prox").disabled = new Date(CAL.mes.getFullYear(), CAL.mes.getMonth() + 1, 1) >= new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  $("cal-prox").style.visibility = $("cal-prox").disabled ? "hidden" : "visible";
  const br = (d) => new Date(d + "T12:00").toLocaleDateString("pt-BR");
  $("cal-sel").textContent = !CAL.ini ? "Clique no dia inicial e depois no final"
    : !CAL.fim ? `De ${br(CAL.ini)} — agora clique no dia final (ou em Aplicar para só esse dia)`
    : CAL.ini === CAL.fim ? `Dia ${br(CAL.ini)}` : `De ${br(CAL.ini)} até ${br(CAL.fim)}`;
  $("cal-aplicar").disabled = !CAL.ini;
  $("cal-meses").querySelectorAll("button[data-d]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const d = b.dataset.d;
    if (!CAL.ini || CAL.fim) { CAL.ini = d; CAL.fim = null; }
    else if (d < CAL.ini) { CAL.fim = CAL.ini; CAL.ini = d; }
    else CAL.fim = d;
    renderCalendario();
  }));
}
$("cal-btn").addEventListener("click", (e) => { e.stopPropagation(); $("cal-pop").classList.contains("hidden") ? abrirCalendario() : fecharCalendario(); });
$("cal-pop").addEventListener("click", (e) => e.stopPropagation());
$("cal-ant").addEventListener("click", () => { CAL.mes = new Date(CAL.mes.getFullYear(), CAL.mes.getMonth() - 1, 1); renderCalendario(); });
$("cal-prox").addEventListener("click", () => { CAL.mes = new Date(CAL.mes.getFullYear(), CAL.mes.getMonth() + 1, 1); renderCalendario(); });
$("cal-cancelar").addEventListener("click", fecharCalendario);
$("cal-aplicar").addEventListener("click", () => {
  if (!CAL.ini) return;
  fecharCalendario();
  aplicarPeriodo(CAL.ini, CAL.fim || CAL.ini, "personalizado");
});
document.addEventListener("click", () => { if (!$("cal-pop").classList.contains("hidden")) fecharCalendario(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharCalendario(); });

/* ---------- dados ---------- */
let REQ_ID = 0; // cada carregamento novo invalida as respostas antigas ainda em trânsito
async function carregar() {
  if (window.ABA === "margem") return carregarMargem();
  if (window.ABA === "repasses") return carregarRepasses();
  if (window.ABA === "canal") return carregarCanal();
  if (window.ABA === "produto") return carregarProduto();
  const meu = ++REQ_ID;
  abcCarregar("painel", null, () => meu === REQ_ID);
  tacosCarregar(() => meu === REQ_ID);
  const { data, error } = await sb.rpc("painel", { p_de: $("de").value, p_ate: $("ate").value });
  if (meu !== REQ_ID) return;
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
function trocarAba(aba, canal) {
  if (aba === "canal") CN.canal = canal || CN.canal || "Mercado Livre";
  const menu = aba === "custos" ? "produto" : aba;
  document.querySelectorAll("#abas button").forEach((b) => b.classList.toggle("ativo", b.dataset.aba === menu && (aba !== "canal" || b.dataset.canal === CN.canal)));
  $("menu-status").classList.toggle("ativo", aba === "status");
  ["painel", "margem", "produto", "dre", "repasses", "canal", "difal", "vc", "simul", "lanc", "custos", "dev", "status"].forEach((x) => $("aba-" + x).classList.toggle("hidden", x !== aba));
  $("periodos").classList.toggle("hidden", !["painel", "margem", "produto", "repasses", "canal"].includes(aba));
  window.ABA = aba;
  if (aba === "painel") aviso(window._avisoPainel || ""); else aviso("");
  if (aba === "custos") carregarCustos();
  if (aba === "margem") carregarMargem();
  if (aba === "dre") carregarDre();
  if (aba === "lanc") carregarLanc();
  if (aba === "repasses") carregarRepasses();
  if (aba === "difal") carregarDifal();
  if (aba === "vc") { carregarVc(); if (!VA.dados) carregarVa(); }
  if (aba === "simul") carregarSimul();
  if (aba === "canal") carregarCanal();
  if (aba === "produto") carregarProduto();
  if (aba === "dev") carregarDev();
  if (aba === "status") carregarStatus();
}
document.querySelectorAll("#abas button").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.aba, b.dataset.canal)));
$("menu-status").addEventListener("click", () => trocarAba("status"));
document.querySelectorAll(".pr-subabas [data-ir]").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.ir)));

/* ---------- custos ---------- */
let CUSTOS = [], NOVOS = 0, TAGS = {}, TAGS_LISTA = [];
const tagsDe = (sku) => TAGS[sku] || [];
const lerTags = (txt) => [...new Set(String(txt || "").split(",").map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean))];
async function carregarTags() {
  const [t, l] = await Promise.all([sb.from("sku_tags").select("sku,tag"), sb.rpc("tags_listar")]);
  TAGS = {}; (t.data || []).forEach((x) => (TAGS[x.sku] = TAGS[x.sku] || []).push(x.tag));
  Object.values(TAGS).forEach((a) => a.sort((x, y) => x.localeCompare(y, "pt-BR")));
  TAGS_LISTA = l.data || [];
  let dl = $("dl-tags"); if (!dl) { dl = document.createElement("datalist"); dl.id = "dl-tags"; document.body.appendChild(dl); }
  dl.innerHTML = TAGS_LISTA.map((x) => `<option value="${esc(x.tag)}">`).join("");
  renderTagsProduto();
}
const pct = (v) => (v == null || v === "" ? "" : +(Number(v) * 100).toFixed(2));
const dePct = (s) => (String(s).trim() === "" ? null : Number(String(s).replace(",", ".")) / 100);
const deNum = (s) => (String(s).trim() === "" ? null : Number(String(s).replace(",", ".")));

async function carregarCustos() {
  const [r, p, c] = await Promise.all([
    sb.rpc("custos_resumo"), sb.rpc("skus_sem_custo"),
    sb.from("custos_sku").select("*").order("sku"), carregarTags(),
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
  carregarKits();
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
    <td><input data-f="tags" class="in-tags" value="${s(tagsDe(c.sku).join(", "))}" ${dis} placeholder="ex.: 2026, EBA PET" title="Tags separadas por vírgula" list="dl-tags" data-orig="${s(tagsDe(c.sku).join(", "))}"></td>
    <td class="num" style="white-space:nowrap">${window.EH_ADMIN ? `<button class="mini salvar hidden">Salvar</button>${novo ? "" : ` <button class="mini sec perigo" data-del title="Tirar este SKU do cadastro">Excluir</button>`}` : ""}</td>
  </tr>`;
}

function renderCustos() {
  const q = $("busca-sku").value.trim().toLowerCase();
  const lista = CUSTOS.filter((c) => !q || c.sku.toLowerCase().includes(q) || (c.titulo || "").toLowerCase().includes(q)
    || tagsDe(c.sku).some((t) => t.toLowerCase().includes(q)));
  $("t-custos").innerHTML = `<tr><th>SKU</th><th>Título</th><th class="num">Custo NF R$</th><th class="num">ICMS NF %</th><th>Origem</th><th>NCM</th><th class="num">IPI %</th><th title="Queima de estoque">Queima</th><th>Observações</th><th>Tags</th><th></th></tr>` +
    lista.map((c) => linhaCusto(c)).join("");
  ligarLinhas();
}

function ligarLinhas() {
  $("t-custos").querySelectorAll("tr[data-sku]").forEach((tr) => {
    tr.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("input", () => {
      tr.classList.add("sujo"); tr.querySelector(".salvar")?.classList.remove("hidden");
    }));
    tr.querySelector(".salvar")?.addEventListener("click", () => salvarLinha(tr));
    tr.querySelector("[data-del]")?.addEventListener("click", () => excluirSku(tr.dataset.sku));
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
  const tags = lerTags(v("tags").value);
  if (tags.join(", ") !== lerTags(v("tags").dataset.orig || "").join(", ")) {
    const t = await sb.rpc("sku_tags_salvar", { p_sku: sku, p_tags: tags });
    if (t.error) return ($("custos-msg").textContent = `Custo de ${sku} salvo, mas as tags deram erro: ${t.error.message}`);
  }
  await sb.rpc("recalcular_pendentes");
  carregarKits();
  $("custos-msg").textContent = `✔ ${sku} salvo. Vendas sem custo desse SKU foram recalculadas.`;
  $("custos-msg").className = "nota ok-flash";
  carregarCustos();
}

async function excluirSku(sku) {
  if (!confirm(`Tirar o SKU ${sku} do cadastro?\n\nO custo e as tags dele são apagados. Vendas já calculadas mantêm o custo; vendas novas desse SKU passam a aparecer "sem custo". Fica registrado no histórico.`)) return;
  const { error } = await sb.rpc("custo_excluir", { p_sku: sku });
  if (error) { $("custos-msg").textContent = `Não excluí ${sku}: ${error.message}`; $("custos-msg").className = "nota desce"; return; }
  $("custos-msg").textContent = `✔ ${sku} saiu do cadastro.`; $("custos-msg").className = "nota ok-flash";
  await carregarTags(); carregarCustos();
}

$("busca-sku").addEventListener("input", renderCustos);
$("btn-novo").addEventListener("click", () => novoSku());
$("btn-csv").addEventListener("click", () => {
  const cols = ["sku", "titulo", "custo_nf", "aliq_icms_nf", "origem", "ncm", "aliq_ipi", "queima_estoque", "observacoes", "tags"];
  const csv = [cols.join(";")].concat(CUSTOS.map((c) => cols.map((k) => {
    let x = k === "tags" ? tagsDe(c.sku).join(", ") : c[k] ?? ""; if (typeof x === "number") x = String(x).replace(".", ",");
    return `"${String(x).replace(/"/g, '""')}"`;
  }).join(";"))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "custos_balsam.csv"; a.click();
});

/* ---------- kits ---------- */
let KITS = [];
const qtdFmt = (v) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
function msgKit(t, ok = false) { $("kits-msg").innerHTML = t; $("kits-msg").className = "nota " + (ok ? "ok-flash" : "desce"); }

async function carregarKits() {
  const [k, s] = await Promise.all([sb.rpc("kits_listar"), sb.rpc("kits_sugestoes")]);
  if (k.error) return msgKit("Erro ao carregar kits: " + esc(k.error.message));
  KITS = k.data || [];
  renderKits();
  const sug = s.data || [];
  $("box-kit-sug").classList.toggle("hidden", !sug.length || !window.EH_ADMIN);
  $("t-kit-sug").innerHTML = `<tr><th>SKU vendido sem custo</th><th class="num">Faturamento</th><th>Provável componente</th><th class="num">Custo</th><th></th></tr>` +
    sug.map((x) => `<tr><td><span class="sku">${esc(x.sku)}</span><br><small>${esc(x.descricao)}</small></td><td class="num">${brl(x.faturamento)}</td>
      <td><span class="sku">${esc(x.sugestao)}</span><br><small>${esc(x.sugestao_titulo)}</small></td><td class="num">${brl(x.sugestao_custo)}</td>
      <td class="num"><button class="mini" data-sk="${esc(x.sku)}" data-sb="${esc(x.sugestao)}">Criar kit</button></td></tr>`).join("");
  $("t-kit-sug").querySelectorAll("[data-sk]").forEach((b) => b.addEventListener("click", () => editarKit({ sku_kit: b.dataset.sk, componentes: [{ sku_base: b.dataset.sb, qtd: 1 }] }, true)));
}

function renderKits() {
  const q = $("busca-kit").value.trim().toLowerCase();
  const lista = KITS.filter((k) => !q || k.sku_kit.toLowerCase().includes(q) || (k.titulo || "").toLowerCase().includes(q)
    || k.componentes.some((c) => c.sku_base.toLowerCase().includes(q) || (c.titulo || "").toLowerCase().includes(q)));
  $("t-kits").innerHTML = `<tr><th>Kit</th><th>Componentes</th><th class="num">Custo do kit</th><th class="num">Vendas 90 dias</th><th></th></tr>` +
    (lista.length ? lista.map((k) => {
      const comps = k.componentes.map((c) => `<div>${qtdFmt(c.qtd)} × <span class="sku">${esc(c.sku_base)}</span> ${esc(c.titulo || "")}
        ${c.custo_unit == null ? '<span class="selo r">sem custo</span>' : `<small>(${brl(c.custo_unit)})</small>`}${c.observacao ? `<br><small>${esc(c.observacao)}</small>` : ""}</div>`).join("");
      const custo = k.tem_custo_proprio ? `${brl(k.custo_kit)}<br><small>cadastro próprio</small>`
        : k.custo_kit == null ? '<span class="selo r">falta custo</span>' : brl(k.custo_kit);
      return `<tr><td><span class="sku">${esc(k.sku_kit)}</span> ${k.confirmado ? "" : '<span class="selo a">a confirmar</span>'}<br><small>${esc(k.titulo || "")}</small></td>
        <td>${comps}</td><td class="num">${custo}</td>
        <td class="num">${k.fat_90d ? `${brl(k.fat_90d)}<br><small>${int(k.un_90d)} un.</small>` : "—"}</td>
        <td class="num">${window.EH_ADMIN ? `${k.confirmado ? "" : `<button class="mini" data-conf="${esc(k.sku_kit)}">Confirmar</button> `}<button class="mini sec" data-ed="${esc(k.sku_kit)}">Editar</button>` : ""}</td></tr>`;
    }).join("") : `<tr><td colspan="5">Nenhum kit${q ? " encontrado" : " cadastrado"}.</td></tr>`);
  $("t-kits").querySelectorAll("[data-ed]").forEach((b) => b.addEventListener("click", () => editarKit(KITS.find((k) => k.sku_kit === b.dataset.ed))));
  $("t-kits").querySelectorAll("[data-conf]").forEach((b) => b.addEventListener("click", () => {
    const k = KITS.find((x) => x.sku_kit === b.dataset.conf);
    salvarKit(k.sku_kit, k.componentes.map((c) => ({ sku_base: c.sku_base, qtd: c.qtd, observacao: c.observacao })), b);
  }));
}

function editarKit(k, novo = false) {
  k = k || { sku_kit: "", componentes: [{ sku_base: "", qtd: 1 }] };
  const linhaComp = (c) => `<div class="kit-comp"><input data-k="sku_base" placeholder="SKU componente" value="${esc(c.sku_base || "")}" list="dl-skus">
    <input data-k="qtd" class="num" inputmode="decimal" value="${c.qtd != null ? String(c.qtd).replace(".", ",") : "1"}" title="Quantidade">
    <input data-k="observacao" placeholder="Observação" value="${esc(c.observacao || "")}"><button class="mini sec" data-rm>✕</button></div>`;
  const tr = document.createElement("tr"); tr.className = "novo sujo";
  tr.innerHTML = `<td>${novo || !k.sku_kit ? `<input data-kit value="${esc(k.sku_kit)}" placeholder="SKU do kit">` : `<span class="sku">${esc(k.sku_kit)}</span>`}</td>
    <td colspan="3"><div class="kit-comps">${k.componentes.map(linhaComp).join("")}</div><button class="mini sec" data-add>+ componente</button></td>
    <td class="num"><button class="mini salvar">Salvar</button> <button class="mini sec" data-cancel>Cancelar</button>${!novo && k.sku_kit ? ` <button class="mini sec" data-del>Excluir</button>` : ""}</td>`;
  if (!$("dl-skus")) {
    const dl = document.createElement("datalist"); dl.id = "dl-skus";
    dl.innerHTML = CUSTOS.filter((c) => c.custo_nf != null).map((c) => `<option value="${esc(c.sku)}">${esc(c.titulo || "")}</option>`).join("");
    document.body.appendChild(dl);
  }
  const atual = k.sku_kit && !novo ? [...$("t-kits").querySelectorAll("[data-ed]")].find((b) => b.dataset.ed === k.sku_kit)?.closest("tr") : null;
  if (atual) atual.replaceWith(tr); else $("t-kits").querySelector("tr").after(tr);
  const ligar = () => tr.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { if (tr.querySelectorAll(".kit-comp").length > 1) b.parentElement.remove(); }));
  ligar();
  tr.querySelector("[data-add]").onclick = () => { tr.querySelector(".kit-comps").insertAdjacentHTML("beforeend", linhaComp({ qtd: 1 })); ligar(); };
  tr.querySelector("[data-cancel]").onclick = () => { msgKit(""); renderKits(); };
  tr.querySelector("[data-del]")?.addEventListener("click", async () => {
    if (!confirm(`Excluir a composição do kit ${k.sku_kit}? As vendas dele voltam a aparecer sem custo, a menos que ele tenha custo próprio.`)) return;
    const { data, error } = await sb.rpc("kit_excluir", { p_sku_kit: k.sku_kit });
    if (error) return msgKit("Erro ao excluir: " + esc(error.message));
    msgKit(`✔ Kit ${esc(k.sku_kit)} excluído. ${int(data?.recalculados)} itens de venda recalculados.`, true); carregarCustos();
  });
  tr.querySelector(".salvar").onclick = (ev) => {
    const sku = (tr.querySelector("[data-kit]")?.value ?? k.sku_kit).trim();
    const comps = [...tr.querySelectorAll(".kit-comp")].map((d) => ({
      sku_base: d.querySelector('[data-k="sku_base"]').value.trim(),
      qtd: deNum(d.querySelector('[data-k="qtd"]').value),
      observacao: d.querySelector('[data-k="observacao"]').value.trim(),
    })).filter((c) => c.sku_base);
    if (!sku) return msgKit("Informe o SKU do kit.");
    if (!comps.length) return msgKit("Informe ao menos um componente.");
    if (comps.some((c) => !(c.qtd > 0))) return msgKit("Quantidade inválida em algum componente.");
    salvarKit(sku, comps, ev.target);
  };
  (tr.querySelector("[data-kit]") || tr.querySelector('[data-k="sku_base"]')).focus();
  tr.scrollIntoView({ block: "center" });
}

async function salvarKit(sku, comps, btn) {
  if (btn) { btn.disabled = true; btn.textContent = "Salvando…"; }
  const { data, error } = await sb.rpc("kit_salvar", { p_sku_kit: sku, p_componentes: comps, p_confirmado: true });
  if (btn) { btn.disabled = false; btn.textContent = "Salvar"; }
  if (error) return msgKit(`Erro ao salvar ${esc(sku)}: ${esc(error.message)}`);
  msgKit(`✔ Kit ${esc(sku)} salvo. ${int(data?.recalculados)} itens de venda recalculados com o custo atual dos componentes.`, true);
  carregarCustos();
}
$("busca-kit").addEventListener("input", renderKits);
$("btn-novo-kit").addEventListener("click", () => editarKit(null, true));

/* ---------- abas por marketplace (dashboard + sub-abas) ---------- */
// O que cada canal já tem integrado. "ok" = dado real; "parcial" = só pelo Tiny; "espera" = aguardando integração.
const CANAIS = {
  "Mercado Livre": { curto: "ml", integ: { Pedidos: "ok", Taxas: "ok", "Estoque Full": "ok", Devoluções: "ok", Publicidade: "ok", Perguntas: "ok" },
    subs: ["geral", "abc", "ads", "nf", "acoes", "estoque", "devolucoes", "perguntas", "qualidade"] },
  Amazon: { curto: "amazon", integ: { Pedidos: "ok", Taxas: "ok", "Estoque FBA": "ok", Reembolsos: "ok", Publicidade: "ok", Perguntas: "sem API" },
    subs: ["geral", "abc", "ads", "nf", "acoes", "estoque", "devolucoes", "perguntas"] },
  Shopee: { curto: "shopee", integ: { Pedidos: "ok", Taxas: "ok", Estoque: "parcial", Devoluções: "ok", Publicidade: "ok", Perguntas: "espera" },
    subs: ["geral", "abc", "ads", "nf", "acoes", "estoque", "devolucoes", "perguntas"],
    aviso: "Shopee conectada em 07/12. A margem usa o repasse real da Shopee (comissão, taxas, cupom e frete) assim que o repasse do pedido é lido; antes disso o pedido aparece com o valor do Tiny." },
  "TikTok Shop": { curto: "tiktok", integ: { Pedidos: "parcial", Taxas: "espera", Estoque: "parcial", Devoluções: "espera", Publicidade: "manual", Perguntas: "espera" },
    subs: ["geral", "abc", "ads", "nf", "acoes", "estoque", "devolucoes", "perguntas"],
    aviso: "Integração com o TikTok Shop em andamento (aguardando o gerente de contas e o app no Partner Center). Pedidos e estoque vêm do Tiny; a margem ainda não desconta as taxas do TikTok, por isso aparece alta." },
};
const SUB_NOME = { geral: "Visão geral", abc: "Curva ABC", ads: "Publicidade", nf: "NF a regularizar", acoes: "Ações do dia", estoque: "Estoque", devolucoes: "Devoluções e reclamações", perguntas: "Perguntas", qualidade: "Qualidade do Full" };
const CN = { canal: "Mercado Livre", sub: {}, dados: null, req: 0 };
const ROT_INDISP = { damaged: "avaria", lost: "extraviado", withdrawal: "em retirada", internal_process: "processo interno",
  transfer: "em transferência", noFiscalCoverage: "sem cobertura fiscal", not_supported: "não suportado", in_transit: "em trânsito",
  expired: "vencido", returning: "em devolução", not_available: "indisponível" };
const ROT_CLAIM = { mediations: "Mediação", returns: "Devolução", cancel_purchase: "Cancelamento", cancel_sale: "Cancelamento", fulfillment: "Full", change: "Troca" };
const ROT_DEV = { delivered: "entregue de volta", shipped: "a caminho", label_generated: "etiqueta gerada", pending: "pendente", expired: "expirada",
  cancelled: "cancelada", closed: "encerrada", not_delivered: "não entregue", "sem status": "sem status" };
const ROT_ACAO = { send_message_to_complainant: "responder ao comprador", refund: "reembolsar", allow_return: "aceitar devolução",
  open_dispute: "pedir mediação", send_potential_shipping: "informar envio", add_shipping_evidence: "enviar comprovante de envio",
  return_review_ok: "revisar devolução (ok)", return_review_fail: "revisar devolução (problema)", send_message_to_mediator: "responder ao mediador",
  allow_partial_refund: "oferecer reembolso parcial", send_tracking_number: "informar rastreio" };
const dataBr = (d) => (d ? new Date(d).toLocaleDateString("pt-BR") : "");
const dataHoraBr = (d) => (d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const linkMl = (id) => (id ? `https://produto.mercadolivre.com.br/${String(id).replace(/^MLB/, "MLB-")}` : "#");
const linkMlVenda = (id) => `https://www.mercadolivre.com.br/vendas/${encodeURIComponent(id)}/detalhe`;
const linkShpDev = (sn) => `https://seller.shopee.com.br/portal/sale/returnrefundcancel${sn ? "?keyword=" + encodeURIComponent(sn) : ""}`;
const abrirLink = (url, txt) => `<a class="mini-link" href="${url}" target="_blank" rel="noopener">${txt} ↗</a>`;
const emAndamento = (o) => `<div class="em-andamento"><b>Em andamento</b><span>${o}</span></div>`;

function cnSub() { return CN.sub[CN.canal] || "geral"; }
function cnTrocarSub(sub) {
  CN.sub[CN.canal] = sub;
  document.querySelectorAll("#cn-subabas button").forEach((b) => b.classList.toggle("ativo", b.dataset.sub === sub));
  document.querySelectorAll("#aba-canal .cn-sec").forEach((s) => s.classList.toggle("hidden", s.dataset.sec !== sub));
  if (sub === "geral" && CN.dados) cnGrafico();
  if (sub === "ads" && ADS.dados) adsGrafico();
}

async function carregarCanal() {
  const cfg = CANAIS[CN.canal], req = ++CN.req;
  $("cn-titulo").textContent = CN.canal === "TikTok Shop" ? "TikTok Shop" : CN.canal;
  $("cn-integ").innerHTML = Object.entries(cfg.integ).map(([k, v]) =>
    `<span class="integ ${v === "ok" ? "ok" : v === "parcial" || v === "manual" ? "parcial" : "espera"}" title="${v === "ok" ? "integrado" : v === "manual" ? "lançado à mão em Lançamentos" : v === "parcial" ? "só pelo Tiny" : v === "sem API" ? "o canal não oferece pela API" : "aguardando integração"}">${esc(k)}${v === "ok" ? "" : v === "manual" ? " · manual" : v === "parcial" ? " · Tiny" : v === "sem API" ? " · sem API" : " · em andamento"}</span>`).join("");
  $("cn-aviso").textContent = cfg.aviso || ""; $("cn-aviso").classList.toggle("hidden", !cfg.aviso);
  $("cn-subabas").innerHTML = cfg.subs.map((s) => `<button data-sub="${s}" role="tab"><span>${SUB_NOME[s]}</span><b class="contador hidden" data-cont="${s}"></b></button>`).join("");
  $("cn-subabas").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => cnTrocarSub(b.dataset.sub)));
  statusShopee();
  if (!cfg.subs.includes(cnSub())) CN.sub[CN.canal] = "geral";
  cnTrocarSub(cnSub());
  $("cn-kpis").innerHTML = `<div class="card kpi"><span class="rot">Carregando…</span><b>—</b></div>`;
  abcCarregar("canal", CN.canal, () => req === CN.req);
  adsCarregar(() => req === CN.req);
  tacosCarregar(() => req === CN.req);
  nfCarregar(() => req === CN.req);
  const { data, error } = await sb.rpc("canal_painel", { p_canal: CN.canal, p_de: $("de").value || null, p_ate: $("ate").value || null });
  if (req !== CN.req) return; // outra carga mais nova já começou
  if (error) {
    if (/JWT|acesso negado/i.test(error.message)) return mostrarLogin("Sua sessão expirou. Entre novamente.");
    return ($("cn-kpis").innerHTML = `<div class="card kpi"><span class="rot">Erro</span><small>${esc(error.message)}</small></div>`);
  }
  CN.dados = data; renderCanal();
}

function cnAcoes() {
  const d = CN.dados, A = [];
  const add = (nivel, titulo, detalhe, sub) => A.push({ nivel, titulo, detalhe, sub });
  if (CN.canal === "Mercado Livre") {
    const P = d.perguntas || [];
    const velhas = P.filter((p) => p.horas >= 24).length;
    if (P.length) add(velhas ? "r" : "a", `${int(P.length)} pergunta${P.length > 1 ? "s" : ""} sem resposta`,
      velhas ? `${int(velhas)} há mais de 24 h — responder primeiro (o tempo de resposta pesa na reputação)` : "responda o quanto antes", "perguntas");
    const R = d.acoes || [], agora = Date.now();
    const vencendo = R.filter((r) => r.prazo && new Date(r.prazo) - agora < 24 * 3600e3).length;
    if (R.length) add(vencendo ? "r" : "a", `${int(R.length)} ${R.length > 1 ? "reclamações abertas" : "reclamação aberta"}`,
      vencendo ? `${int(vencendo)} com prazo vencendo em até 24 h` : "acompanhe os prazos do Mercado Livre", "devolucoes");
    const E = d.ml?.estoque || [];
    const rup = E.filter((e) => e.cobertura_dias != null && e.cobertura_dias <= 7 && Number(e.venda_dia) > 0);
    if (rup.length) add("r", `${int(rup.length)} SKU${rup.length > 1 ? "s" : ""} acabando no Full (até 7 dias)`, rup.slice(0, 4).map((e) => e.sku).join(", ") + (rup.length > 4 ? "…" : ""), "estoque");
    const ind = E.reduce((s, e) => s + Number(e.indisponivel || 0), 0);
    if (ind) add("a", `${int(ind)} unidades indisponíveis no Full`, "avaria, extravio ou em devolução: veja o motivo", "qualidade");
    const div = (d.ml?.divergentes || []).length;
    if (div) add("a", `${int(div)} pedido${div > 1 ? "s" : ""} cancelado${div > 1 ? "s" : ""} no ML e ativo${div > 1 ? "s" : ""} no Tiny`, "conferir a nota no Tiny", "devolucoes");
  }
  if (CN.canal === "Amazon") {
    const F = d.fba || [];
    const rup = F.filter((e) => e.cobertura_dias != null && e.cobertura_dias <= 15 && Number(e.venda_dia) > 0);
    if (rup.length) add("r", `${int(rup.length)} SKU${rup.length > 1 ? "s" : ""} acabando no FBA (até 15 dias)`, rup.slice(0, 4).map((e) => e.sku).join(", ") + (rup.length > 4 ? "…" : ""), "estoque");
    const ind = F.reduce((s, e) => s + Number(e.indisponivel || 0), 0);
    if (ind) add("a", `${int(ind)} unidades indisponíveis no FBA`, "avariadas ou com problema: avaliar remoção", "estoque");
    const R = d.reembolsos || [];
    if (R.length) add("n", `${int(R.length)} reembolso${R.length > 1 ? "s" : ""} no período`, brl(R.reduce((s, r) => s + Number(r.receita || 0), 0)) + " estornados", "devolucoes");
  }
  if (CN.canal === "Shopee") {
    const R = d.acoes_shopee || [], agora = Date.now();
    const vencendo = R.filter((r) => r.prazo && new Date(r.prazo) - agora < 24 * 3600e3).length;
    if (R.length) add(vencendo ? "r" : "a", `${int(R.length)} ${R.length > 1 ? "devoluções abertas" : "devolução aberta"} na Shopee`,
      vencendo ? `${int(vencendo)} com prazo vencendo em até 24 h` : "responda dentro do prazo da Shopee", "devolucoes");
  }
  const T = (d.estoque_tiny || []).filter((e) => e.cobertura_dias != null && e.cobertura_dias <= 7 && Number(e.venda_dia) > 0);
  if (T.length && CN.canal !== "Mercado Livre" && CN.canal !== "Amazon")
    add("r", `${int(T.length)} SKU${T.length > 1 ? "s" : ""} acabando no estoque próprio (até 7 dias)`, T.slice(0, 4).map((e) => e.sku).join(", ") + (T.length > 4 ? "…" : ""), "estoque");
  const neg = (d.negativos || []).length;
  if (neg) add("a", `${int(neg)} SKU${neg > 1 ? "s" : ""} com margem negativa no período`, "rever preço, custo ou anúncio", "geral");
  if (d.pendencias?.sem_custo) add("a", `${int(d.pendencias.sem_custo)} SKU${d.pendencias.sem_custo > 1 ? "s" : ""} vendido${d.pendencias.sem_custo > 1 ? "s" : ""} sem custo (30 dias)`, "cadastre em Produto → Cadastro para a margem ficar certa", "custos");
  if (CANAIS[CN.canal].integ.Perguntas !== "ok") add("n", "Perguntas e reclamações deste canal", CANAIS[CN.canal].integ.Perguntas === "sem API" ? "a Amazon não libera as mensagens dos compradores pela API: responda no Seller Central" : "entram aqui quando a integração terminar", null);
  const ordem = { r: 0, a: 1, n: 2 };
  return A.sort((x, y) => ordem[x.nivel] - ordem[y.nivel]);
}

function renderAcoes(alvo, lista) {
  $(alvo).innerHTML = lista.length ? lista.map((a) => `<button class="acao ${a.nivel}" ${a.sub ? `data-ir="${a.sub}"` : "disabled"}>
      <span class="ponto"></span><span><b>${esc(a.titulo)}</b><small>${esc(a.detalhe || "")}</small></span>${a.sub ? "<i>›</i>" : ""}</button>`).join("")
    : `<p class="nota">Nada pendente agora. 👍</p>`;
  $(alvo).querySelectorAll("[data-ir]").forEach((b) => b.addEventListener("click", () => b.dataset.ir === "custos" ? trocarAba("custos") : cnTrocarSub(b.dataset.ir)));
}

function renderCanal() {
  const d = CN.dados, K = d.kpis || {}, cfg = CANAIS[CN.canal];
  // ---- visão geral
  const var_ = (a, b) => (b ? (a - b) / b : null);
  const seta = (v) => (v == null ? "" : `<em class="${v >= 0 ? "sobe" : "desce"}">${v >= 0 ? "▲" : "▼"} ${pctFmt(Math.abs(v))}</em>`);
  const card = (rot, k, cmp, dest) => `<div class="card kpi${dest ? " destaque" : ""}"><span class="rot">${rot}</span><b>${brl(k?.fat || 0)}</b>
    <small>${int(k?.pedidos || 0)} pedidos · ticket ${k?.ticket ? brl(k.ticket) : "—"}</small>
    <small>margem ${k?.mc != null ? pctFmt(k.mc) : "—"} ${cmp || ""}</small></div>`;
  $("cn-kpis").innerHTML = card("Hoje", K.hoje, "<span class='vs'>· parcial do dia</span>", true) + card("Ontem", K.ontem)
    + card("Últimos 7 dias", K["7d"], seta(var_(K["7d"]?.fat, K["7d_ant"]?.fat)) + "<span class='vs'> vs 7 anteriores</span>")
    + card("Últimos 30 dias", K["30d"], seta(var_(K["30d"]?.fat, K["30d_ant"]?.fat)) + "<span class='vs'> vs 30 anteriores</span>")
    + card("Mês atual", K.mes);
  const tabProd = (L, vazio) => `<tr><th>Produto</th><th class="num">Unid.</th><th class="num">Faturamento</th><th class="num">Margem</th></tr>` +
    (L.length ? L.map((t) => `<tr><td class="prod">${esc(t.descricao || "")}<small>${esc(t.sku)}${t.sem_custo ? ' · <span class="selo r">sem custo</span>' : ""}</small></td>
      <td class="num">${int(t.qtd)}</td><td class="num">${brl(t.fat)}</td>
      <td class="num">${t.mc == null ? "—" : `<span class="${t.mc < 0 ? "desce" : t.mc < 0.08 ? "alerta" : "sobe"}">${pctFmt(t.mc)}</span><br><small>${brl(t.margem)}</small>`}</td></tr>`).join("")
      : `<tr><td colspan="4">${vazio}</td></tr>`);
  $("t-cn-top").innerHTML = tabProd(d.top || [], "Sem vendas no período.");
  $("t-cn-neg").innerHTML = tabProd(d.negativos || [], "Nenhum SKU com margem negativa no período. 👍");
  const acoes = cnAcoes();
  renderAcoes("cn-acoes-resumo", acoes.slice(0, 6)); renderAcoes("cn-acoes", acoes);
  const urg = acoes.filter((a) => a.nivel === "r").length;
  const cont = (sub, n, vermelho) => { const el = document.querySelector(`#cn-subabas [data-cont="${sub}"]`); if (!el) return;
    el.textContent = n > 99 ? "99+" : n; el.classList.toggle("hidden", !n); el.classList.toggle("r", !!vermelho); };
  cont("acoes", acoes.filter((a) => a.nivel !== "n").length, urg);
  cnGrafico();
  // ---- estoque, devoluções, perguntas, qualidade
  renderCnEstoque(); renderCnDev(); renderCnPerg(); if (cfg.subs.includes("qualidade")) renderCnQual();
  if (CN.canal === "Mercado Livre") {
    cont("perguntas", (d.perguntas || []).length, (d.perguntas || []).some((p) => p.horas >= 24));
    cont("devolucoes", (d.acoes || []).length, (d.acoes || []).some((r) => r.prazo && new Date(r.prazo) - Date.now() < 24 * 3600e3));
  }
  if (CN.canal === "Shopee") cont("devolucoes", (d.acoes_shopee || []).length, (d.acoes_shopee || []).some((r) => r.prazo && new Date(r.prazo) - Date.now() < 24 * 3600e3));
}

function cnGrafico() {
  const S = CN.dados?.serie || [];
  if ($("aba-canal").classList.contains("hidden") || cnSub() !== "geral") return;
  graficos.cn?.destroy();
  graficos.cn = new Chart($("g-cn"), {
    type: "bar",
    data: { labels: S.map((x) => x.dia.slice(8, 10) + "/" + x.dia.slice(5, 7)),
      datasets: [{ label: "Faturamento", data: S.map((x) => Number(x.fat)), backgroundColor: cor(CN.canal), borderRadius: 3 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` ${brl(c.raw)} · ${int(S[c.dataIndex].pedidos)} pedidos` } } },
      scales: { x: { grid: { display: false } }, y: { ticks: { callback: (v) => "R$ " + Number(v).toLocaleString("pt-BR") } } } },
  });
}

/* ---------- PUBLICIDADE (Amazon, Mercado Livre, Shopee; TikTok lançado à mão) ---------- */
const ADS = { dados: null, filtro: "", busca: "", canal: "" };
const ADS_FILTROS = { "": "Todos", prejuizo: "Dando prejuízo", acima: "ACoS acima do máximo", semvenda: "Gasto sem venda", bons: "Dando lucro" };
const SHOPEE_LOJA = "349820099";
const ADS_CFG = {
  Amazon: { nome: "Amazon", titulo: "Publicidade na Amazon · Sponsored Products", onde: "no Amazon Ads (Campaign Manager)",
    atrib: "vendas que a Amazon atribui ao anúncio até 7 dias depois do clique (por isso os últimos 7 dias ainda podem subir)",
    link: (x) => [`https://www.amazon.com.br/dp/${encodeURIComponent(x.asin || "")}`, x.asin] },
  "Mercado Livre": { nome: "ML", titulo: "Publicidade no Mercado Livre · Product Ads", onde: "no Mercado Livre (Publicidade → Product Ads)",
    atrib: "vendas diretas (do próprio anúncio) e indiretas (outro produto seu) que o Mercado Livre atribui ao clique; os últimos dias ainda podem subir",
    extra: " Cada linha é um anúncio (MLB). Os Ads de seguidores ficam fora daqui e entram só na DRE.",
    link: (x) => [linkMl(x.item_id), x.item_id] },
  Shopee: { nome: "Shopee", titulo: "Publicidade na Shopee · Shopee Ads", onde: "no Seller Center (Central de Marketing → Shopee Ads)",
    atrib: "vendas que a Shopee atribui ao clique, incluindo outros produtos da loja e pedidos depois cancelados (por isso podem passar do faturamento do produto)",
    extra: " Campanha automática com vários produtos aparece como uma linha só, sem margem: a Shopee não separa por produto.",
    link: (x) => (String(x.item_id).startsWith("camp:") ? null : [`https://shopee.com.br/product/${SHOPEE_LOJA}/${x.item_id}`, x.item_id]) },
};
const ADS_STATUS = { active: "ativa", ongoing: "ativa", paused: "pausada", closed: "encerrada", ended: "encerrada", deleted: "excluída", scheduled: "agendada" };
const adsCfg = () => ADS_CFG[CN.canal] || ADS_CFG.Amazon;
const adsLink = (x) => { const l = adsCfg().link(x); return l && l[1] ? `<a class="mini-link" href="${l[0]}" target="_blank" rel="noopener">${esc(l[1])} ↗</a> · ` : ""; };

// a consulta da Amazon usa nomes próprios; aqui tudo fica com o mesmo nome dos outros canais
function adsPadronizar(d) {
  const K = d.kpis || {};
  if (K.fat_amazon !== undefined) {
    Object.assign(K, { fat_canal: K.fat_amazon, margem_canal: K.margem_amazon, mc_canal: K.mc_amazon });
    (d.serie || []).forEach((x) => { x.fat_canal = x.fat_amazon; });
  }
  return d;
}

async function adsCarregar(atual) {
  const canal = CN.canal, c = ADS_CFG[canal];
  if (ADS.canal !== canal) { ADS.filtro = ""; ADS.busca = ""; $("ads-busca").value = ""; ADS.canal = canal; }
  ADS.dados = null; ADS.termos = null;
  document.querySelectorAll("#aba-canal [data-ads-so]").forEach((el) => el.classList.toggle("hidden", !el.dataset.adsSo.split("|").includes(canal)));
  if (!c) return; // TikTok: só o gasto lançado à mão (quadro de TACoS)
  $("ads-titulo").textContent = c.titulo;
  $("ads-nota").innerHTML = `Segue o período da barra do topo. <b>Vendas pelos anúncios</b> = ${c.atrib}. <b>ACoS</b> = investimento ÷ vendas dos anúncios. <b>TACoS</b> = investimento ÷ todo o faturamento do canal no período. <b>ACoS máximo</b> = margem do produto antes da publicidade (últimos 90 dias): acima dele o anúncio dá prejuízo. <b>Lucro do anúncio</b> = vendas dos anúncios × essa margem − investimento (estimativa).${c.extra || ""}`;
  $("ads-onde").textContent = `Pelos números do período. Ajuste ${c.onde}.`;
  ["ads-kpis2", "ads-acoes", "t-ads-camp", "t-ads-sku", "ads-filtro"].forEach((id) => { $(id).innerHTML = ""; });
  graficos.ads?.destroy(); graficos.ads = null;
  $("ads-atual").textContent = "";
  $("ads-kpis").innerHTML = `<div class="card kpi"><span class="rot">Carregando…</span><b>—</b></div>`;
  const per = { p_de: $("de").value || null, p_ate: $("ate").value || null };
  const { data, error } = canal === "Amazon" ? await sb.rpc("amz_ads_painel", per) : await sb.rpc("ads_painel", { p_canal: canal, ...per });
  if (!atual()) return;
  if (error) return ($("ads-kpis").innerHTML = `<div class="card kpi"><span class="rot">Erro</span><small>${esc(error.message)}</small></div>`);
  ADS.dados = adsPadronizar(data); renderAds();
  if (canal !== "Amazon") return;
  await gerCarregar(atual);
  if (!atual()) return;
  const t = await sb.rpc("amz_ads_termos_painel", per);
  if (!atual()) return;
  ADS.termos = t.error ? { erro: t.error.message } : t.data; renderTermos();
}

/* ---------- GERENCIAR ANÚNCIOS DA AMAZON (aprovar, aplicar, desfazer) ---------- */
const GER = { dados: null, aba: "campanhas", espera: null };
const GER_ABAS = { campanhas: "Campanhas e orçamento", lances: "Lances", negativas: "Negativas", historico: "Histórico" };
const GER_ST = { proposta: ["aguardando você", "a"], aprovada: ["na fila", "a"], aplicando: ["aplicando", "a"], aplicada: ["aplicada", "v"], recusada: ["recusada", "n"], erro: ["não aplicada", "r"] };
const roasF = (v) => (v == null ? "—" : Number(v).toFixed(1).replace(".", ","));
const gerHora = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
// uso do orçamento pelo contador da Amazon (/sp/campaigns/budget/usage). ATENÇÃO: conferido em 28/12 com a tela da Amazon,
// esse contador fica bem abaixo do gasto real (ex.: TESTE 21/12 ~124 x real 258,72). O gasto real vem do relatório (amz_ads): "ontem" e "bateu no limite".
function gerUso(x) {
  const u = GER.dados.uso?.[x.id];
  if (!u?.lido_em) return '<span class="pend">sem leitura</span>';
  const p = Number(u.pct), cls = p >= 99 ? "r" : p >= 80 ? "a" : "v";
  return `<span title="Contador de orçamento da Amazon: fica abaixo do gasto real. O gasto real de cada dia sai no relatório (linha ontem).">${brl(u.gasto)} <span class="vs">${Math.round(p)}%</span></span><span class="ger-barra ${cls}"><i style="width:${Math.min(100, p)}%"></i></span>`
    + `<small>${u.acabou_em ? `<span class="desce">acabou às ${gerHora(u.acabou_em)}</span>` : `lido às ${gerHora(u.lido_em)}`}</small>`
    + `<small>gasto real ontem <b>${u.ontem != null ? brl(u.ontem) : "—"}</b>${u.cheios ? ` · <span class="alerta">bateu no limite em ${int(u.cheios)} de 14 dias</span>` : ""}</small>`;
}
const gerAtivo = (x) => x.estado === "ENABLED";
const gerItens = (...tipos) => (GER.dados?.itens || []).filter((x) => tipos.includes(x.tipo));
const gerAndando = () => (GER.dados?.mudancas || []).some((m) => m.status === "aprovada" || m.status === "aplicando");
const gerNome = (x) => x.tipo === "grupo" ? "Lance padrão do grupo" : x.tipo === "palavra" ? `"${x.nome}"` : x.nome;

async function gerCarregar(atual = () => CN.canal === "Amazon") {
  const { data, error } = await sb.rpc("amz_ads_gestao", { p_de: $("de").value || null, p_ate: $("ate").value || null });
  if (!atual()) return;
  if (error) { GER.dados = null; $("ads-ger-abas").innerHTML = ""; $("t-ads-ger").innerHTML = `<tr><td>Erro: ${esc(error.message)}</td></tr>`; return; }
  GER.dados = data; renderGer();
  if (ADS.dados) renderAdsSkus();
  if (ADS.termos) renderTermos();
}
// enquanto houver mudança na fila, confere a cada 5 s (até 5 min)
function gerAcompanhar(vezes = 60) {
  clearTimeout(GER.espera);
  if (vezes <= 0 || CN.canal !== "Amazon") return;
  GER.espera = setTimeout(async () => { await gerCarregar(); if (gerAndando()) gerAcompanhar(vezes - 1); }, 5000);
}
function gerMsg(txt, erro) { $("ads-ger-msg").innerHTML = txt ? `<p class="nota ${erro ? "desce" : "sobe"}">${esc(txt)}</p>` : ""; }

function renderGer() {
  const d = GER.dados; if (!d) return;
  const adm = window.EH_ADMIN, M = d.mudancas || [], P = M.filter((m) => m.status === "proposta");
  $("ads-ger-lido").textContent = d.lido_em ? "lido da Amazon em " + dataHoraBr(d.lido_em) : "ainda não lido da Amazon";
  $("ads-ger-prop").innerHTML = P.length ? `<h3>Aguardando a sua aprovação · ${int(P.length)}</h3><div class="rolagem"><table class="tabela">` + P.map((m) =>
    `<tr data-id="${m.id}"><td class="prod">${esc(m.descricao)}<small>${esc(m.motivo || "")}</small></td>
      <td class="num">${adm ? `<button class="mini" data-sim>Aprovar</button> <button class="mini sec" data-nao>Recusar</button>` : ""}</td></tr>`).join("") + "</table></div>" : "";
  $("ads-ger-prop").querySelectorAll("tr[data-id]").forEach((tr) => {
    tr.querySelector("[data-sim]")?.addEventListener("click", () => gerDecidir(tr, true));
    tr.querySelector("[data-nao]")?.addEventListener("click", () => gerDecidir(tr, false));
  });
  $("ads-ger-abas").innerHTML = Object.entries(GER_ABAS).map(([k, v]) => `<button class="chip${GER.aba === k ? " ativo" : ""}" data-k="${k}">${v}</button>`).join("");
  $("ads-ger-abas").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { GER.aba = b.dataset.k; renderGer(); }));

  const est = (x) => `<span class="selo ${gerAtivo(x) ? "v" : "n"}">${gerAtivo(x) ? "ativo" : "pausado"}</span>`;
  const bt = (x, acao, rot, sec) => `<button class="mini ${sec ? "sec" : ""}" data-acao="${acao}" data-tipo="${x.tipo}" data-id="${esc(x.id)}">${rot}</button>`;
  const liga = (x) => bt(x, gerAtivo(x) ? "pausar" : "ativar", gerAtivo(x) ? "Pausar" : "Ativar", true);
  let html = "";
  if (GER.aba === "campanhas") {
    const C = gerItens("campanha"), tot = C.filter(gerAtivo).reduce((s, x) => s + Number(x.valor || 0), 0);
    html = `<tr><th>Campanha</th><th>Tipo</th><th>Situação</th><th class="num">Orçamento por dia</th><th class="num">Uso do orçamento hoje<br><small>contador da Amazon desde as ${esc(d.orcamento_zera || "5h")} · aproximado, fica abaixo do real</small></th><th class="num">ROAS objetivo</th><th class="num">ROAS real<br><small>no período</small></th><th class="num">Mínimo sem<br>prejuízo</th><th></th></tr>` + C.map((x) => {
      const k = d.campanhas?.[x.id] || {}, alvo = x.dados?.roas_alvo, real = Number(k.gasto) ? k.vendas / k.gasto : null, min = k.mc > 0 ? 1 / k.mc : null, prot = d.limites.protegidas?.includes(x.id);
      const caiu = gerAtivo(x) && k.cliques_dia_ant >= 5 && k.cliques_dia_3d < k.cliques_dia_ant * 0.4;
      return `<tr><td><b>${esc(x.nome)}</b>${prot ? ' <span class="selo n">protegida</span>' : ""}${caiu ? `<small class="desce">entrega caiu: ${roasF(k.cliques_dia_ant)} → ${roasF(k.cliques_dia_3d)} cliques por dia</small>` : ""}<small>${int(gerItens("anuncio").filter((a) => a.campanha_id === x.id && gerAtivo(a)).length)} anúncio(s) ativo(s)</small></td>
        <td>${x.dados?.segmentacao === "AUTO" ? "Automática" : "Manual"}</td><td>${est(x)}</td><td class="num"><b>${brl(x.valor)}</b></td><td class="num">${gerUso(x)}</td>
        <td class="num">${alvo ? `<b class="${min && alvo < min ? "alerta" : ""}">${roasF(alvo)}</b>${x.dados.regra_estado === "DISABLED" ? '<small class="desce">desligado pela Amazon</small>' : ""}` : '<span class="pend">sem objetivo</span>'}</td>
        <td class="num">${real != null ? `<span class="${min ? (real < min ? "desce" : "sobe") : ""}">${roasF(real)}</span><small>${int(k.pedidos)} pedidos</small>` : "—"}</td><td class="num">${min ? roasF(min) : "—"}</td>
        <td class="num">${adm ? bt(x, "roas", "ROAS") + " " + bt(x, "orcamento", "Orçamento") + " " + liga(x) : ""}</td></tr>`; }).join("")
      + `<tr class="total"><td colspan="3"><b>Total das ativas</b><small>teto da trava: ${brl(d.limites.orcamento_total_dia)} por dia</small></td><td class="num"><b>${brl(tot)}</b></td>
        <td class="num">${brl(C.reduce((s, x) => s + Number(d.uso?.[x.id]?.gasto || 0), 0))}<small>todas · aproximado</small></td><td colspan="4"></td></tr>`;
  } else if (GER.aba === "lances") {
    const L = [...gerItens("grupo"), ...gerItens("palavra", "segmento")].filter((x) => x.campanha_estado === "ENABLED");
    html = `<tr><th>Onde o lance vale</th><th>Situação</th><th class="num">Lance</th><th class="num">Investimento</th><th class="num">Vendas ads</th><th class="num">ACoS</th><th class="num">Cliques</th><th></th></tr>` + L.map((x) => {
      const n = x.tipo === "grupo" ? gerItens("anuncio").filter((a) => a.grupo_id === x.id && gerAtivo(a)).length : 0;
      return `<tr><td class="prod">${esc(gerNome(x))}<small>${esc(x.campanha || "")}${x.tipo === "grupo" ? ` · vale para ${int(n)} anúncio(s) e para quem não tem lance próprio` : ""}</small></td>
        <td>${est(x)}</td><td class="num"><b>${brl(x.valor)}</b>${x.do_grupo ? "<small>usa o do grupo</small>" : ""}</td>
        <td class="num">${x.gasto != null ? brl(x.gasto) : "—"}</td><td class="num">${x.vendas != null ? brl(x.vendas) : "—"}</td>
        <td class="num">${adsAcos(Number(x.vendas) ? x.gasto / x.vendas : null, ADS.dados?.kpis?.mc_canal)}</td><td class="num">${x.cliques != null ? int(x.cliques) : "—"}</td>
        <td class="num">${adm ? bt(x, "lance", "Mudar lance") + (x.tipo === "grupo" ? "" : " " + liga(x)) : ""}</td></tr>`; }).join("");
  } else if (GER.aba === "negativas") {
    const N = gerItens("neg_camp_palavra", "neg_camp_produto", "neg_grupo_palavra", "neg_grupo_produto");
    html = `<tr><th>Termo ou produto bloqueado</th><th>Campanha</th><th>Tipo</th></tr>` + (N.length ? N.map((x) =>
      `<tr><td><b>${esc(String(x.nome || "").replace("ASIN_SAME_AS: ", "página do produto "))}</b></td><td>${esc(x.campanha || "")}</td><td>${x.dados?.correspondencia === "NEGATIVE_PHRASE" ? "frase" : "exata"}</td></tr>`).join("")
      : `<tr><td colspan="3">Nenhum termo negativado. Para negativar, use o botão na tabela "Termos de busca", mais abaixo.</td></tr>`);
  } else {
    const H = M.filter((m) => m.status !== "proposta");
    html = `<tr><th>Mudança</th><th>Situação</th><th>Quando</th><th></th></tr>` + (H.length ? H.map((m) => `<tr><td class="prod">${esc(m.descricao)}<small>${esc(m.motivo || "")}</small>${m.erro ? `<small class="desce">${esc(m.erro)}</small>` : ""}</td>
      <td><span class="selo ${GER_ST[m.status][1]}">${GER_ST[m.status][0]}</span>${m.desfeita ? "<small>desfeita</small>" : ""}</td>
      <td>${dataHoraBr(m.aplicado_em || m.decidido_em || m.criado_em)}<small>${esc(m.decidido_por || m.criado_por || "")}</small></td>
      <td class="num">${adm && m.status === "aplicada" && !m.desfeita && m.acao !== "remover_negativa" ? `<button class="mini sec" data-desf="${m.id}">Desfazer</button>` : ""}</td></tr>`).join("")
      : `<tr><td colspan="4">Nenhuma mudança feita por aqui ainda.</td></tr>`);
  }
  $("t-ads-ger").innerHTML = html;
  $("t-ads-ger").querySelectorAll("[data-acao]").forEach((b) => b.addEventListener("click", () => gerModal(b.dataset.acao, gerItens(b.dataset.tipo).find((x) => x.id === b.dataset.id))));
  $("t-ads-ger").querySelectorAll("[data-desf]").forEach((b) => b.addEventListener("click", () => gerDesfazer(b, M.find((m) => m.id === Number(b.dataset.desf)))));
  if (gerAndando() && !GER.vigiando) { GER.vigiando = true; gerAcompanhar(); }
  if (!gerAndando()) GER.vigiando = false;
}

const gerFechar = () => $("modal").classList.add("hidden");
function gerAbrir(html) { $("modal-corpo").innerHTML = html; $("modal").classList.remove("hidden"); $("modal-corpo").querySelector("[data-cancel]")?.addEventListener("click", gerFechar); }
async function gerEnviar(botao, pedidos, funcao = "amz_ads_propor") {
  botao.disabled = true; botao.textContent = "Enviando…";
  const erros = [];
  for (const p of pedidos) { const { error } = await sb.rpc(funcao, { ...p, p_aprovar: true }); if (error) erros.push(error.message); }
  if (erros.length === pedidos.length) { botao.disabled = false; botao.textContent = "Tentar de novo"; $("ger-erro").textContent = erros.join(" · "); await gerCarregar(); return; }
  gerFechar(); GER.aba = "historico"; await gerCarregar();
  gerMsg(erros.length ? "Parte foi enviada. Não entrou: " + erros.join(" · ") : "Enviado. Acompanhe no histórico: leva cerca de 1 minuto.", erros.length);
}
function gerModalRoas(x) {
  const k = GER.dados.campanhas?.[x.id] || {}, min = k.mc > 0 ? 1 / k.mc : null, real = Number(k.gasto) ? k.vendas / k.gasto : null, alvo = x.dados?.roas_alvo;
  gerAbrir(`<h2>ROAS objetivo</h2><p><b>${esc(x.nome)}</b></p>
    <label>ROAS objetivo<input id="ger-valor" inputmode="decimal" value="${alvo ? roasF(alvo) : min ? roasF(Math.ceil(min * 2.4) / 2) : ""}"></label>
    <p class="nota">Hoje: <b>${alvo ? roasF(alvo) : "sem objetivo"}</b>. ROAS real no período: <b>${roasF(real)}</b>. Mínimo sem prejuízo, pela margem: <b>${roasF(min)}</b>.<br>A Amazon ajusta os lances para buscar esse número. Muito acima do ROAS real, ela para de mostrar o anúncio.</p>
    <p class="alerta" id="ger-alerta"></p><label>Motivo (opcional)<input id="ger-motivo" maxlength="200"></label><p class="desce" id="ger-erro"></p>
    <div class="acoes"><button data-ok>Aplicar na Amazon</button><button class="sec" data-cancel>Cancelar</button></div>`);
  const avisar = () => gerAlertaRoas(parseBR($("ger-valor").value), min, real);
  $("ger-valor").addEventListener("input", avisar); avisar();
  $("modal-corpo").querySelector("[data-ok]").addEventListener("click", (e) => {
    const v = parseBR($("ger-valor").value);
    if (!(v > 0)) return ($("ger-erro").textContent = "Informe um ROAS válido.");
    gerEnviar(e.target, [{ p_id: x.id, p_roas: v, p_motivo: $("ger-motivo").value || null }], "amz_ads_propor_roas");
  });
}
function gerAlertaRoas(v, min, real) {
  $("ger-alerta").textContent = !(v > 0) ? "" : min && v < min ? `Abaixo do mínimo: com ROAS ${roasF(v)} o anúncio dá prejuízo (mínimo ${roasF(min)}).`
    : real && v > real * 1.5 ? `Bem acima do ROAS real (${roasF(real)}): a entrega pode cair muito.` : "";
}
function gerModalNova() {
  const d = GER.dados; if (!d) return;
  const P = d.produtos || [], l = d.limites, usado = gerItens("campanha").filter(gerAtivo).reduce((s, x) => s + Number(x.valor || 0), 0), livre = Math.max(0, l.orcamento_total_dia - usado);
  gerAbrir(`<h2>Nova campanha individual</h2><p class="nota">Campanha automática com um produto só: a Amazon escolhe os termos e ajusta os lances para buscar o seu ROAS. Ela nasce pausada e só é ativada depois que o ROAS objetivo entrar.</p>
    <label>Produto (com estoque no FBA)<select id="nv-sku"><option value="">Escolha…</option>${P.map((p) => `<option value="${esc(p.sku)}">${esc(p.sku)} · ${esc(String(p.nome || "").slice(0, 60))} · ${int(p.disponivel)} un.</option>`).join("")}</select></label>
    <p class="nota" id="nv-info"></p>
    <label>Nome da campanha<input id="nv-nome" maxlength="100"></label>
    <label>ROAS objetivo<input id="ger-valor" inputmode="decimal"></label><p class="alerta" id="ger-alerta"></p>
    <label>Orçamento por dia (R$)<input id="nv-orc" inputmode="decimal" value="${livre >= 40 ? "40,00" : livre >= 5 ? livre.toFixed(2).replace(".", ",") : ""}"></label>
    <p class="nota">Pela trava, ainda cabem <b>${brl(livre)}</b> por dia. Para usar mais, aumente o teto em Travas.</p>
    <label>Lance inicial (R$)<input id="nv-lance" inputmode="decimal" value="0,45"></label>
    <div id="nv-pausar"></div><p class="desce" id="ger-erro"></p>
    <div class="acoes"><button data-ok>Criar na Amazon</button><button class="sec" data-cancel>Cancelar</button></div>`);
  let min = null, real = null;
  $("nv-sku").addEventListener("change", () => {
    const sku = $("nv-sku").value, p = P.find((x) => x.sku === sku); if (!p) return;
    const s = (ADS.dados?.skus || []).find((x) => x.sku === sku);
    min = p.mc > 0 ? 1 / p.mc : null; real = s?.roas ?? null;
    $("nv-info").innerHTML = `${min ? `Margem antes de anúncio: <b>${pctFmt(p.mc)}</b>. ROAS mínimo sem prejuízo: <b>${roasF(min)}</b>.` : p.mc != null ? '<span class="desce">Este produto já dá prejuízo antes do anúncio.</span>' : "Sem margem calculada nos últimos 90 dias: não sei o ROAS mínimo."}${real != null ? ` ROAS dele hoje: <b>${roasF(real)}</b>.` : " Ele ainda não teve anúncio no período."}`;
    $("nv-nome").value = `${sku} individual`;
    $("ger-valor").value = min ? roasF(Math.ceil(min * 2.4) / 2) : "";
    const A = gerItens("anuncio").filter((a) => a.nome === sku && gerAtivo(a) && a.campanha_estado === "ENABLED");
    $("nv-pausar").innerHTML = A.length ? `<p class="nota">Este produto já está em outra campanha. Se quiser mover em vez de só adicionar, marque:</p>` + A.map((a) => `<label class="linha-check"><input type="checkbox" value="${esc(a.id)}"> Pausar só este produto na campanha ${esc(a.campanha)}</label>`).join("") : "";
    gerAlertaRoas(parseBR($("ger-valor").value), min, real);
  });
  $("ger-valor").addEventListener("input", () => gerAlertaRoas(parseBR($("ger-valor").value), min, real));
  $("modal-corpo").querySelector("[data-ok]").addEventListener("click", (e) => {
    const sku = $("nv-sku").value; if (!sku) return ($("ger-erro").textContent = "Escolha o produto.");
    gerEnviar(e.target, [{ p_sku: sku, p_nome: $("nv-nome").value, p_orcamento: parseBR($("nv-orc").value), p_lance: parseBR($("nv-lance").value), p_roas: parseBR($("ger-valor").value),
      p_pausar: [...$("nv-pausar").querySelectorAll("input:checked")].map((i) => i.value) }], "amz_ads_propor_campanha");
  });
}
$("ads-ger-nova").addEventListener("click", gerModalNova);
function gerModal(acao, x) {
  if (!x) return;
  if (acao === "roas") return gerModalRoas(x);
  const l = GER.dados.limites, onde = x.tipo === "campanha" ? "" : ` · campanha ${x.campanha || "?"}`;
  const pctL = acao === "orcamento" ? l.orcamento_pct : l.lance_pct, v = Number(x.valor || 0), num = (n) => n.toFixed(2).replace(".", ",");
  const tit = { pausar: "Pausar", ativar: "Ativar", orcamento: "Mudar orçamento diário", lance: "Mudar lance" }[acao];
  const campo = acao === "orcamento" || acao === "lance"
    ? `<label>Novo valor (R$)<input id="ger-valor" inputmode="decimal" value="${num(v)}"></label>
       <p class="nota">Hoje: <b>${brl(v)}</b>. A trava permite de ${brl(v * (1 - pctL / 100))} a ${brl(v * (1 + pctL / 100))} por vez.${acao === "lance" ? ` Lance máximo: ${brl(l.lance_max)}.` : ` Teto somando as campanhas ativas: ${brl(l.orcamento_total_dia)} por dia.`}</p>` : "";
  gerAbrir(`<h2>${tit}</h2><p><b>${esc(gerNome(x))}</b><small class="nota">${esc(onde)}</small></p>${campo}
    <label>Motivo (opcional)<input id="ger-motivo" maxlength="200"></label><p class="desce" id="ger-erro"></p>
    <div class="acoes"><button data-ok>Aplicar na Amazon</button><button class="sec" data-cancel>Cancelar</button></div>`);
  $("modal-corpo").querySelector("[data-ok]").addEventListener("click", (e) => {
    const valor = campo ? parseBR($("ger-valor").value) : null;
    if (campo && !(valor > 0)) return ($("ger-erro").textContent = "Informe um valor válido.");
    gerEnviar(e.target, [{ p_acao: acao, p_tipo: x.tipo, p_id: x.id, p_valor: valor, p_motivo: $("ger-motivo").value || null }]);
  });
}
// link dentro da tabela de anúncios
function gerSku(s) {
  if (CN.canal !== "Amazon" || !GER.dados || !s.sku) return "";
  const A = gerItens("anuncio").filter((a) => a.nome === s.sku); if (!A.length) return "";
  return `${A.some(gerAtivo) ? "" : ` · <span class="alerta">pausado</span>`} · <a href="#" class="mini-link" data-ger-sku="${esc(s.sku)}">${window.EH_ADMIN ? "pausar ou ativar" : "ver campanhas"} ›</a>`;
}
function gerModalSku(sku) {
  const A = gerItens("anuncio").filter((a) => a.nome === sku);
  gerAbrir(`<h2>Anúncios do ${esc(sku)}</h2><p class="nota">Pausar aqui para só este produto; o resto da campanha continua.</p><table class="tabela">` + A.map((a) =>
    `<tr><td><b>${esc(a.campanha || "")}</b><small>${a.campanha_estado === "ENABLED" ? "" : "campanha pausada"}</small></td><td><span class="selo ${gerAtivo(a) ? "v" : "n"}">${gerAtivo(a) ? "ativo" : "pausado"}</span></td>
      <td class="num">${window.EH_ADMIN ? `<button class="mini" data-a="${esc(a.id)}">${gerAtivo(a) ? "Pausar" : "Ativar"}</button>` : ""}</td></tr>`).join("") + `</table><div class="acoes"><button class="sec" data-cancel>Fechar</button></div>`);
  $("modal-corpo").querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => { const a = A.find((y) => y.id === b.dataset.a); gerModal(gerAtivo(a) ? "pausar" : "ativar", a); }));
}
// botão na tabela de termos: só para termo sem venda no período
function gerTermo(x) {
  if (!GER.dados || !window.EH_ADMIN || Number(x.pedidos)) return "";
  const feito = gerItens("neg_camp_palavra", "neg_camp_produto").some((n) => String(n.nome || "").toLowerCase().replace("asin_same_as: ", "") === x.termo);
  return feito ? ` <small>já negativado</small>` : ` <button class="mini sec" data-neg="${esc(x.termo)}">Negativar</button>`;
}
function gerModalNegativar(x) {
  if (!x) return;
  const nomes = String(x.campanhas || "").split(" · "), C = gerItens("campanha").filter((c) => nomes.includes(c.nome));
  if (!C.length) return gerMsg("A campanha desse termo não está mais ativa nem pausada na Amazon.", true);
  gerAbrir(`<h2>Negativar termo</h2><p><b>${esc(x.asin ? "página do produto " + x.termo.toUpperCase() : x.termo)}</b></p>
    <p class="nota">Gastou ${brl(x.gasto)} em ${int(x.cliques)} cliques, sem venda no período. Seus anúncios deixam de aparecer ${x.asin ? "nessa página" : "quando pesquisarem exatamente isso"}.</p>
    ${C.map((c) => `<label class="linha-check"><input type="checkbox" value="${esc(c.id)}" checked> Campanha ${esc(c.nome)}</label>`).join("")}
    <p class="desce" id="ger-erro"></p><div class="acoes"><button data-ok>Aplicar na Amazon</button><button class="sec" data-cancel>Cancelar</button></div>`);
  $("modal-corpo").querySelector("[data-ok]").addEventListener("click", (e) => {
    const ids = [...$("modal-corpo").querySelectorAll("input:checked")].map((i) => i.value);
    if (!ids.length) return ($("ger-erro").textContent = "Escolha ao menos uma campanha.");
    gerEnviar(e.target, ids.map((id) => ({ p_acao: "negativar", p_tipo: "campanha", p_id: id, p_texto: x.termo, p_motivo: `${brl(x.gasto)} em ${x.cliques} cliques sem venda` })));
  });
}
async function gerDecidir(tr, sim) {
  tr.querySelectorAll("button").forEach((b) => { b.disabled = true; });
  const { error } = await sb.rpc("amz_ads_decidir", { p_id: Number(tr.dataset.id), p_aprovar: sim });
  await gerCarregar(); gerMsg(error ? error.message : sim ? "Aprovada. Leva cerca de 1 minuto para entrar na Amazon." : "Proposta recusada.", error);
}
async function gerDesfazer(b, m) {
  if (!m || !confirm(`Desfazer esta mudança na Amazon?\n\n${m.descricao}`)) return;
  b.disabled = true;
  const { error } = await sb.rpc("amz_ads_desfazer", { p_id: m.id });
  await gerCarregar(); gerMsg(error ? error.message : "Desfazendo na Amazon. Leva cerca de 1 minuto.", error);
}
$("ads-ger-atualizar").addEventListener("click", async () => {
  const antes = GER.dados?.lido_em, { error } = await sb.rpc("amz_ads_atualizar");
  if (error) return gerMsg(error.message, true);
  gerMsg("Lendo as campanhas na Amazon…");
  for (let i = 0; i < 24 && CN.canal === "Amazon"; i++) {
    await new Promise((ok) => setTimeout(ok, 5000)); await gerCarregar();
    if (GER.dados?.lido_em !== antes) return gerMsg("Atualizado.");
  }
  gerMsg("A leitura ainda não terminou. Tente de novo em alguns minutos.", true);
});
$("ads-ger-travas").addEventListener("click", () => {
  const l = GER.dados?.limites; if (!l) return;
  const c = (id, rot, v) => `<label>${rot}<input id="${id}" inputmode="decimal" value="${String(v).replace(".", ",")}"></label>`;
  gerAbrir(`<h2>Travas de segurança</h2><p class="nota">Uma mudança que passa destes limites é recusada antes de chegar na Amazon.</p>
    ${c("tr-lp", "Mudança máxima de lance por vez (%)", l.lance_pct)}${c("tr-lm", "Lance máximo (R$)", l.lance_max)}${c("tr-op", "Mudança máxima de orçamento por vez (%)", l.orcamento_pct)}${c("tr-ot", "Teto dos orçamentos ativos somados (R$ por dia)", l.orcamento_total_dia)}
    <p class="desce" id="ger-erro"></p><div class="acoes"><button data-ok>Salvar</button><button class="sec" data-cancel>Cancelar</button></div>`);
  $("modal-corpo").querySelector("[data-ok]").addEventListener("click", async () => {
    const v = (id) => parseBR($(id).value);
    const { error } = await sb.rpc("amz_ads_limites_salvar", { p_lance_pct: v("tr-lp"), p_lance_max: v("tr-lm"), p_orcamento_pct: v("tr-op"), p_orcamento_total: v("tr-ot") });
    if (error) return ($("ger-erro").textContent = error.message);
    gerFechar(); await gerCarregar(); gerMsg("Travas salvas.");
  });
});

/* ---------- TACoS de todos os canais (Painel e abas de canal) ---------- */
const TACOS = { dados: null };
async function tacosCarregar(atual) {
  const { data, error } = await sb.rpc("tacos_canais", { p_de: $("de").value || null, p_ate: $("ate").value || null });
  if (!atual()) return;
  if (error) {
    const msg = `<tr><td>Erro ao carregar o TACoS: ${esc(error.message)}</td></tr>`;
    ["t-tacos", "t-tacos-mes", "t-ads-tacos"].forEach((id) => { $(id).innerHTML = msg; });
    $("cn-ads-kpis").innerHTML = "";
    return;
  }
  TACOS.dados = data;
  if (window.ABA === "canal") renderTacosCanal(); else renderTacosPainel();
}
const tacosVar = (a, b) => {
  if (a == null || b == null) return "";
  const d = (a - b) * 100;
  if (Math.abs(d) < 0.05) return '<span class="vs">igual ao período anterior</span>';
  return `<em class="${d > 0 ? "desce" : "sobe"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1).replace(".", ",")} p.p.</em><span class="vs"> vs anterior</span>`;
};
const LANCAR_TT = '<a href="#" class="mini-link" data-lancar-tt>lançar ›</a>';
function ligarLancarTt(raiz) {
  raiz.querySelectorAll("[data-lancar-tt]").forEach((x) => x.addEventListener("click", (e) => { e.preventDefault(); trocarAba("lanc"); $("tt-mes").scrollIntoView({ behavior: "smooth", block: "center" }); }));
}
function tacosNota(d) {
  const est = (d.canais || []).filter((c) => c.estimado).map((c) => c.canal);
  return `${(d.total?.sem_gasto || []).length ? ` <b>${esc(d.total.sem_gasto.join(", "))}</b> está fora do total porque não tem gasto lançado neste período.` : ""}`
    + `${est.length ? ` Em ${esc(est.join(" e "))}, parte do gasto é o valor do mês dividido pelos dias (estimativa).` : ""}`;
}
function renderTacosPainel() {
  const d = TACOS.dados, T = d.total || {}, C = d.canais || [];
  $("tacos-nota").innerHTML = `TACoS = investimento em anúncios ÷ todo o faturamento do canal. Quanto menor, menos a venda depende de anúncio.${tacosNota(d)}`;
  $("t-tacos").innerHTML = `<tr><th>Canal</th><th class="num">Investimento</th><th class="num">Faturamento</th><th class="num">ACoS</th><th class="num">TACoS</th></tr>` + C.map((c) =>
    `<tr><td><span class="bola" style="background:${cor(c.canal)};box-shadow:0 0 8px ${cor(c.canal)}"></span><a href="#" class="mini-link" data-ads-ir="${esc(c.canal)}">${esc(c.canal)}</a></td>
      <td class="num">${c.gasto == null ? (c.canal === "TikTok Shop" ? LANCAR_TT : "—") : brl(c.gasto)}</td><td class="num">${brl(c.fat)}</td><td class="num">${pctFmt(c.acos)}</td>
      <td class="num"><b>${pctFmt(c.tacos)}</b><small>${tacosVar(c.tacos, c.tacos_ant)}</small></td></tr>`).join("")
    + `<tr class="total"><td><b>Total</b></td><td class="num"><b>${brl(T.gasto)}</b></td><td class="num"><b>${brl(T.fat)}</b></td><td></td><td class="num"><b>${pctFmt(T.tacos)}</b><small>${tacosVar(T.tacos, T.tacos_ant)}</small></td></tr>`;
  $("t-tacos").querySelectorAll("[data-ads-ir]").forEach((x) => x.addEventListener("click", (e) => { e.preventDefault(); CN.sub[x.dataset.adsIr] = "ads"; trocarAba("canal", x.dataset.adsIr); }));
  $("t-tacos-mes").innerHTML = `<tr><th>Mês</th>${C.map((c) => `<th class="num">${esc(c.canal.replace("Mercado Livre", "ML").replace(" Shop", ""))}</th>`).join("")}<th class="num">Total</th></tr>`
    + (d.meses || []).slice().reverse().map((m) => `<tr><td>${mesRot(m.mes)}</td>${C.map((c) => `<td class="num">${pctFmt(m.canais[c.canal]?.tacos)}</td>`).join("")}
      <td class="num"><b>${pctFmt(m.tacos)}</b><small>${brl(m.gasto)}</small></td></tr>`).join("");
  ligarLancarTt($("t-tacos"));
}
function renderTacosCanal() {
  const d = TACOS.dados, T = d.total || {}, c = (d.canais || []).find((x) => x.canal === CN.canal) || {}, tt = CN.canal === "TikTok Shop";
  const kpi = (rot, val, sub) => `<div class="card kpi"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  const semGasto = c.gasto == null;
  $("cn-ads-kpis").innerHTML =
      kpi("Investimento em Ads no período", semGasto ? "—" : brl(c.gasto), semGasto ? (tt ? `sem gasto lançado · ${LANCAR_TT}` : "sem dados no período") : c.estimado ? "parte estimada pelo valor do mês" : `${adsVar(c.gasto, c.gasto_ant, true)} <span class="vs">vs período anterior</span>`)
    + kpi("TACoS do canal", pctFmt(c.tacos), tacosVar(c.tacos, c.tacos_ant) || "investimento ÷ faturamento do canal")
    + kpi("ACoS", pctFmt(c.acos), c.acos == null ? "sem vendas por anúncio informadas" : `${brl(c.vendas)} vendidos pelos anúncios`)
    + kpi("TACoS de todos os canais", pctFmt(T.tacos), tacosVar(T.tacos, T.tacos_ant) || `${brl(T.gasto)} investidos`);
  $("ads-tacos-nota").innerHTML = tt ? `O TikTok ainda não tem integração. Lance o gasto de cada mês em <b>Lançamentos → Ads do TikTok por mês</b> e o TACoS aparece aqui. ${LANCAR_TT}`
    : `Investimento do mês ÷ faturamento do mês neste canal.${c.estimado ? " Parte do gasto é o valor do mês dividido pelos dias (estimativa)." : ""}`;
  $("t-ads-tacos").innerHTML = `<tr><th>Mês</th><th class="num">Investimento</th><th class="num">Faturamento do canal</th><th class="num">TACoS do canal</th><th class="num">TACoS de todos os canais</th></tr>`
    + (d.meses || []).slice().reverse().map((m) => { const x = m.canais[CN.canal] || {}; return `<tr><td>${mesRot(m.mes)}</td><td class="num">${x.gasto == null ? '<span class="pend">sem lançamento</span>' : brl(x.gasto)}</td>
      <td class="num">${brl(x.fat)}</td><td class="num"><b>${pctFmt(x.tacos)}</b></td><td class="num">${pctFmt(m.tacos)}</td></tr>`; }).join("");
  ligarLancarTt($("aba-canal"));
}

const TERMO_FILTROS = { "": "Todos", negativar: "Negativar", baixar: "Baixar lance", promover: "Promover", palavra: "Palavras", asin: "Páginas de produto (ASIN)" };
const TERMO_ACAO = { negativar: ["Negativar", "r"], baixar: ["Baixar lance", "a"], promover: ["Promover", "v"] };
function renderTermos() {
  const d = ADS.termos;
  if (!d) return;
  if (d.erro) { $("t-ads-termos").innerHTML = `<tr><td>Erro: ${esc(d.erro)}</td></tr>`; return; }
  if (!d.tem_dados) {
    $("ads-termos-kpis").innerHTML = ""; $("ads-termos-filtro").innerHTML = "";
    $("t-ads-termos").innerHTML = `<tr><td>Os termos de busca ainda estão sendo carregados da Amazon (últimos 90 dias). Volte em algumas horas.</td></tr>`;
    return;
  }
  const T = d.totais || {}, L0 = d.termos || [];
  const kpi = (rot, val, sub, cls = "") => `<div class="card kpi ${cls}"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  $("ads-termos-kpis").innerHTML =
      kpi("Termos com gasto", int(T.termos), `${brl(T.gasto)} investidos · ${brl(T.vendas)} vendidos`)
    + kpi("Gasto sem venda", brl(T.gasto_sem_venda), `${int(T.termos_sem_venda)} termos não venderam nada · ${pctFmt(T.gasto ? T.gasto_sem_venda / T.gasto : null)} do gasto`, "destaque")
    + kpi("Para negativar", int(T.negativar), `economia de até ${brl(T.gasto_negativar)} no período`)
    + kpi("Para promover", int(T.promover), `vendem com ACoS bem abaixo da margem (${pctFmt(d.mc_amazon)})`)
    + kpi("Páginas de produto (ASIN)", brl(T.gasto_asin), `gasto quando o anúncio aparece em produtos · ${brl(T.vendas_asin)} vendidos`);
  $("ads-acoes").querySelector("[data-termos]")?.remove();
  if (T.negativar) {
    $("ads-acoes").querySelector("p.nota")?.remove();
    $("ads-acoes").insertAdjacentHTML("afterbegin", `<button class="acao r" data-termos><span class="ponto"></span><span><b>${int(T.negativar)} termo${T.negativar > 1 ? "s" : ""} de busca para negativar (${brl(T.gasto_negativar)} sem venda)</b><small>${esc((d.termos || []).filter((x) => x.acao === "negativar").slice(0, 4).map((x) => x.termo).join(" · "))} — adicionar como negativa na campanha</small></span><i>›</i></button>`);
    $("ads-acoes").querySelector("[data-termos]").addEventListener("click", () => { ADS.termosFiltro = "negativar"; renderTermos(); $("ads-termos-card").scrollIntoView({ behavior: "smooth", block: "start" }); });
  }
  const q = (ADS.termosBusca || "").trim().toLowerCase(), f = ADS.termosFiltro || "";
  const passa = (x, k) => !k ? true : k === "asin" ? x.asin : k === "palavra" ? !x.asin : x.acao === k;
  const cont = Object.fromEntries(Object.keys(TERMO_FILTROS).map((k) => [k, L0.filter((x) => passa(x, k)).length]));
  $("ads-termos-filtro").innerHTML = Object.entries(TERMO_FILTROS).map(([k, v]) =>
    `<button class="chip${f === k ? " ativo" : ""}" data-k="${k}">${v} <small>${int(cont[k])}</small></button>`).join("");
  $("ads-termos-filtro").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { ADS.termosFiltro = b.dataset.k; renderTermos(); }));
  const L = L0.filter((x) => passa(x, f) && (!q || [x.termo, x.alvos, x.campanhas].some((s) => String(s || "").toLowerCase().includes(q))));
  $("ads-termos-tit").textContent = `Termos de busca · ${int(L.length)} de ${int(L0.length)}`;
  const mostra = L.slice(0, 300);
  $("t-ads-termos").innerHTML = `<tr><th>Termo pesquisado</th><th>O que fazer</th><th class="num">Investimento</th><th class="num">Vendas ads</th><th class="num">ACoS</th>
      <th class="num">Impressões</th><th class="num">Cliques</th><th class="num">CPC</th><th class="num">Conversão</th><th class="num">Pedidos</th></tr>` +
    (mostra.length ? mostra.map((x) => `<tr><td class="prod">${x.asin
        ? `página do produto <a class="mini-link" href="https://www.amazon.com.br/dp/${encodeURIComponent(x.termo.toUpperCase())}" target="_blank" rel="noopener">${esc(x.termo.toUpperCase())} ↗</a>`
        : `<b>${esc(x.termo)}</b>`}<small>${esc(x.campanhas || "")}${x.alvos ? " · alvo: " + esc(x.alvos) : ""}${x.corresp ? " · " + esc(x.corresp.toLowerCase()) : ""}</small></td>
      <td>${x.acao ? `<span class="selo ${TERMO_ACAO[x.acao][1]}">${TERMO_ACAO[x.acao][0]}</span>` : ""}${gerTermo(x)}</td>
      <td class="num">${brl(x.gasto)}</td><td class="num">${brl(x.vendas)}</td><td class="num">${adsAcos(x.acos, d.mc_amazon)}</td>
      <td class="num">${int(x.impressoes)}</td><td class="num">${int(x.cliques)}<small>CTR ${pctFmt(x.ctr)}</small></td>
      <td class="num">${x.cpc != null ? brl(x.cpc) : "—"}</td><td class="num">${pctFmt(x.conv)}</td><td class="num">${int(x.pedidos)}</td></tr>`).join("")
      + (L.length > mostra.length ? `<tr><td colspan="10" class="nota">Mostrando os 300 de maior gasto. Use a busca, os filtros ou o CSV para ver todos.</td></tr>` : "")
      : `<tr><td colspan="10">Nenhum termo neste filtro.</td></tr>`);
  $("t-ads-termos").querySelectorAll("[data-neg]").forEach((b) => b.addEventListener("click", () => gerModalNegativar(mostra.find((x) => x.termo === b.dataset.neg))));
}
$("ads-termos-busca").addEventListener("input", (e) => { ADS.termosBusca = e.target.value; renderTermos(); });
$("ads-termos-csv").addEventListener("click", () => {
  const d = ADS.termos; if (!d || !d.termos) return;
  const f = (v) => (v == null ? "" : String(Math.round(Number(v) * 10000) / 10000).replace(".", ","));
  const linhas = [["Termo", "Pagina de produto (ASIN)", "O que fazer", "Campanhas", "Alvo", "Correspondencia", "Investimento", "Vendas ads", "ACoS", "Impressoes", "Cliques", "CTR", "CPC", "Conversao", "Pedidos", "Unidades"].join(";")]
    .concat(d.termos.map((x) => [x.termo.replace(/;/g, ","), x.asin ? "sim" : "", x.acao ? TERMO_ACAO[x.acao][0] : "", (x.campanhas || "").replace(/;/g, ","), (x.alvos || "").replace(/;/g, ","), x.corresp || "",
      f(x.gasto), f(x.vendas), f(x.acos), x.impressoes, x.cliques, f(x.ctr), f(x.cpc), f(x.conv), x.pedidos, x.unidades].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `amazon_ads_termos_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
});

const adsAcos = (acos, mc) => (acos == null ? "—"
  : `<span class="${mc != null && acos > mc ? "desce" : mc != null && acos > mc * 0.7 ? "alerta" : "sobe"}">${pctFmt(acos)}</span>`);
const adsLucro = (v) => (v == null ? '<span class="pend">—</span>' : `<span class="${v < 0 ? "desce" : "sobe"}">${brl(v)}</span>`);
const adsVar = (a, b, inverso) => {
  if (a == null || !b) return "";
  const v = (a - b) / b, bom = inverso ? v <= 0 : v >= 0;
  return `<em class="${bom ? "sobe" : "desce"}">${v >= 0 ? "▲" : "▼"} ${pctFmt(Math.abs(v))}</em>`;
};
function adsFiltrar(L) {
  const f = ADS.filtro, q = ADS.busca.trim().toLowerCase();
  return L.filter((s) => {
    if (q && ![s.sku, s.asin, s.item_id, s.nome, s.campanhas].some((x) => String(x || "").toLowerCase().includes(q))) return false;
    if (f === "prejuizo") return s.lucro != null && s.lucro < 0;
    if (f === "acima") return s.acos != null && s.mc != null && s.acos > s.mc;
    if (f === "semvenda") return Number(s.gasto) > 0 && !Number(s.vendas);
    if (f === "bons") return s.lucro != null && s.lucro > 0;
    return true;
  });
}

const adsRot = (s) => s.sku || s.nome || s.item_id;
function renderAds() {
  const d = ADS.dados; if (!d) return;
  const K = d.kpis || {}, A = K.ant || {}, nome = adsCfg().nome;
  const kpi = (rot, val, sub, cls = "") => `<div class="card kpi ${cls}"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  const vsAnt = "<span class='vs'> vs período anterior</span>";
  $("ads-kpis").innerHTML =
      kpi("Investimento", brl(K.gasto), `${adsVar(K.gasto, A.gasto, true)}${A.gasto ? vsAnt : ""}`, "destaque")
    + kpi("Vendas pelos anúncios", brl(K.vendas), `ROAS ${K.roas != null ? String(K.roas).replace(".", ",") : "—"} · ${int(K.pedidos)} pedidos ${adsVar(K.vendas, A.vendas)}`)
    + kpi("ACoS", adsAcos(K.acos, K.mc_canal), `máximo ${pctFmt(K.mc_canal)} (margem antes de Ads) ${A.acos != null ? `· antes ${pctFmt(A.acos)}` : ""}`)
    + kpi("TACoS", pctFmt(K.tacos), `${pctFmt(K.pct_vendas_ads)} das vendas ${nome} vieram de anúncio ${A.tacos != null ? `· antes ${pctFmt(A.tacos)}` : ""}`)
    + kpi(`Margem ${nome} depois dos Ads`, `<span class="${Number(K.margem_apos_ads) < 0 ? "desce" : "sobe"}">${pctFmt(K.mc_apos_ads)}</span>`,
        `${brl(K.margem_apos_ads)} · antes dos Ads ${pctFmt(K.mc_canal)} (${brl(K.margem_canal)}) sobre ${brl(K.fat_canal)}`);
  $("ads-kpis2").innerHTML =
      kpi("Impressões", int(K.impressoes), `${adsVar(K.impressoes, A.impressoes)}${A.impressoes ? vsAnt : ""}`)
    + kpi("Cliques", int(K.cliques), `CTR ${pctFmt(K.ctr)} ${adsVar(K.cliques, A.cliques)}`)
    + kpi("Custo por clique (CPC)", K.cpc != null ? brl(K.cpc) : "—", `${A.cpc != null ? `antes ${brl(A.cpc)} ` : ""}${adsVar(K.cpc, A.cpc, true)}`)
    + kpi("Conversão", pctFmt(K.conv), "pedidos ÷ cliques")
    + kpi("Unidades pelos anúncios", int(K.unidades), `${int(K.pedidos)} pedidos`);
  $("ads-atual").textContent = d.ultimo_dia ? `dados até ${dataBr(d.ultimo_dia + "T12:00")}${d.atualizado_em ? " · lido " + dataHoraBr(d.atualizado_em) : ""}` : "sem dados de publicidade";

  // o que fazer
  const S = d.skus || [], acoes = [];
  const prej = S.filter((s) => s.lucro != null && s.lucro < -10).sort((a, b) => a.lucro - b.lucro);
  if (prej.length) acoes.push({ nivel: "r", titulo: `${int(prej.length)} anúncio${prej.length > 1 ? "s" : ""} dando prejuízo (${brl(prej.reduce((s, x) => s + Number(x.lucro), 0))})`,
    detalhe: prej.slice(0, 4).map((s) => s.acos == null ? `${adsRot(s)} sem venda` : `${adsRot(s)} ACoS ${pctFmt(s.acos)} × máx. ${pctFmt(s.mc)}`).join(" · ") + " — baixar lance ou pausar", f: "prejuizo" });
  const sem = S.filter((s) => Number(s.gasto) >= 20 && !Number(s.vendas));
  if (sem.length) acoes.push({ nivel: "r", titulo: `${int(sem.length)} anúncio${sem.length > 1 ? "s" : ""} gastando sem vender (${brl(sem.reduce((s, x) => s + Number(x.gasto), 0))})`,
    detalhe: sem.slice(0, 5).map(adsRot).join(", ") + " — pausar ou rever página/preço", f: "semvenda" });
  const caro = S.filter((s) => Number(s.cliques) >= 50 && s.conv != null && s.conv < 0.05 && Number(s.vendas));
  if (caro.length) acoes.push({ nivel: "a", titulo: `${int(caro.length)} anúncio${caro.length > 1 ? "s" : ""} com muitos cliques e pouca conversão (abaixo de 5%)`,
    detalhe: caro.slice(0, 4).map((s) => `${adsRot(s)} ${pctFmt(s.conv)}`).join(" · ") + " — conferir preço, fotos e avaliações", f: "" });
  const bons = S.filter((s) => s.lucro != null && s.lucro > 30 && s.mc != null && s.acos != null && s.acos < s.mc * 0.5).sort((a, b) => b.lucro - a.lucro);
  if (bons.length) acoes.push({ nivel: "n", titulo: `${int(bons.length)} anúncio${bons.length > 1 ? "s" : ""} com folga para investir mais`,
    detalhe: bons.slice(0, 4).map((s) => `${adsRot(s)} ACoS ${pctFmt(s.acos)} × máx. ${pctFmt(s.mc)}`).join(" · ") + " — subir orçamento/lance", f: "bons" });
  const semMc = S.filter((s) => s.mc == null && Number(s.gasto) > 0);
  if (semMc.length) acoes.push({ nivel: "n", titulo: `${int(semMc.length)} anúncio${semMc.length > 1 ? "s" : ""} sem margem calculada`, detalhe: "sem vendas com custo e taxas completos nos últimos 90 dias: o lucro não pode ser estimado", f: "" });
  $("ads-acoes").innerHTML = acoes.length ? acoes.map((a, i) => `<button class="acao ${a.nivel}" data-i="${i}"><span class="ponto"></span><span><b>${esc(a.titulo)}</b><small>${esc(a.detalhe)}</small></span><i>›</i></button>`).join("")
    : `<p class="nota">Nenhum alerta nos anúncios deste período. 👍</p>`;
  $("ads-acoes").querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
    ADS.filtro = acoes[b.dataset.i].f; renderAdsSkus(); $("ads-sku-tit").scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  const cont = document.querySelector(`#cn-subabas [data-cont="ads"]`);
  if (cont) { const n = new Set([...prej, ...sem]).size; cont.textContent = n; cont.classList.toggle("hidden", !n); cont.classList.add("r"); }

  // campanhas e grupos
  const cab = (prim, extra = "") => `<tr><th>${prim}</th>${extra}<th class="num">Investimento</th><th class="num">Vendas ads</th><th class="num">ACoS</th><th class="num">ROAS</th>
    <th class="num">Impressões</th><th class="num">Cliques</th><th class="num">CPC</th><th class="num">Conversão</th><th class="num">Pedidos</th><th class="num">Lucro est.</th></tr>`;
  const cels = (x) => `<td class="num">${brl(x.gasto)}</td><td class="num">${brl(x.vendas)}</td><td class="num">${adsAcos(x.acos, x.mc != null ? x.mc : K.mc_canal)}</td>
    <td class="num">${x.roas != null ? String(x.roas).replace(".", ",") : "—"}</td><td class="num">${int(x.impressoes)}</td>
    <td class="num">${int(x.cliques)}<small>CTR ${pctFmt(x.ctr)}</small></td><td class="num">${x.cpc != null ? brl(x.cpc) : "—"}</td>
    <td class="num">${pctFmt(x.conv)}</td><td class="num">${int(x.pedidos)}</td><td class="num">${adsLucro(x.lucro)}</td>`;
  const C = d.campanhas || [];
  $("t-ads-camp").innerHTML = cab("Campanha", '<th class="num">Anúncios</th>') + (C.length ? C.map((c) =>
    `<tr><td><b>${esc(c.campanha)}</b><small>${c.grupos != null ? `${int(c.grupos)} grupo${c.grupos > 1 ? "s" : ""}` : `${ADS_STATUS[c.status] || esc(c.status || "")}${c.acos_alvo ? ` · ACoS alvo ${String(c.acos_alvo).replace(".", ",")}%` : ""}`}</small></td><td class="num">${int(c.skus)}</td>${cels(c)}</tr>`).join("")
    : `<tr><td colspan="12">Sem campanhas com gasto no período.</td></tr>`);
  const G = d.grupos || [];
  $("t-ads-grupo").innerHTML = cab("Grupo", '<th>Campanha</th><th class="num">Anúncios</th>') + (G.length ? G.map((g) =>
    `<tr><td>${esc(g.grupo)}</td><td>${esc(g.campanha)}</td><td class="num">${int(g.skus)}</td>${cels(g)}</tr>`).join("")
    : `<tr><td colspan="13">Sem grupos com gasto no período.</td></tr>`);
  renderAdsSkus(); adsGrafico();
}

function renderAdsSkus() {
  const S = ADS.dados?.skus || [];
  const atual = ADS.filtro, busca = ADS.busca;
  ADS.busca = "";
  const contagem = Object.fromEntries(Object.keys(ADS_FILTROS).map((k) => { ADS.filtro = k; return [k, adsFiltrar(S).length]; }));
  ADS.filtro = atual; ADS.busca = busca;
  $("ads-filtro").innerHTML = Object.entries(ADS_FILTROS).map(([k, v]) =>
    `<button class="chip${ADS.filtro === k ? " ativo" : ""}" data-k="${k}">${v} <small>${int(contagem[k])}</small></button>`).join("");
  $("ads-filtro").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { ADS.filtro = b.dataset.k; renderAdsSkus(); }));
  const L = adsFiltrar(S);
  $("ads-sku-tit").textContent = `Anúncios${CN.canal === "Amazon" ? " (por SKU)" : ""} · ${int(L.length)} de ${int(S.length)}`;
  $("t-ads-sku").innerHTML = `<tr><th>Anúncio</th><th class="num">Investimento</th><th class="num">Vendas ads</th><th class="num">ACoS<br><small>máximo</small></th><th class="num">ROAS</th>
      <th class="num">Cliques</th><th class="num">CPC</th><th class="num">Conversão</th><th class="num">Pedidos</th><th class="num">Lucro est.</th><th class="num">TACoS<br><small>${CN.canal === "Amazon" ? "do SKU" : "do anúncio"}</small></th></tr>` +
    (L.length ? L.map((s) => `<tr><td class="prod">${esc(s.nome || s.sku)}<small>${s.sku ? esc(s.sku) + " · " : ""}${adsLink(s)}${esc(s.campanhas || "")}${gerSku(s)}</small></td>
      <td class="num">${brl(s.gasto)}</td><td class="num">${brl(s.vendas)}</td>
      <td class="num">${adsAcos(s.acos, s.mc)}<small>${s.mc != null ? pctFmt(s.mc) : "sem margem"}</small></td>
      <td class="num">${s.roas != null ? String(s.roas).replace(".", ",") : "—"}</td>
      <td class="num">${int(s.cliques)}<small>CTR ${pctFmt(s.ctr)}</small></td><td class="num">${s.cpc != null ? brl(s.cpc) : "—"}</td>
      <td class="num">${pctFmt(s.conv)}</td><td class="num">${int(s.pedidos)}</td><td class="num">${adsLucro(s.lucro)}</td>
      <td class="num">${pctFmt(s.tacos)}<small>${s.fat_total != null ? brl(s.fat_total) + " vend." : ""}</small></td></tr>`).join("")
    : `<tr><td colspan="11">Nenhum anúncio neste filtro.</td></tr>`);
  $("t-ads-sku").querySelectorAll("[data-ger-sku]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); gerModalSku(b.dataset.gerSku); }));
}
$("ads-busca").addEventListener("input", (e) => { ADS.busca = e.target.value; renderAdsSkus(); });

function adsGrafico() {
  const S = ADS.dados?.serie || [];
  if ($("aba-canal").classList.contains("hidden") || cnSub() !== "ads") return;
  graficos.ads?.destroy();
  graficos.ads = new Chart($("g-ads"), {
    data: { labels: S.map((x) => x.dia.slice(8, 10) + "/" + x.dia.slice(5, 7)), datasets: [
      { type: "bar", label: "Investimento", data: S.map((x) => Number(x.gasto)), backgroundColor: "#f59e0b", borderRadius: 3, yAxisID: "y1", order: 2 },
      { type: "line", label: "Vendas pelos anúncios", data: S.map((x) => Number(x.vendas)), borderColor: "#38bdf8", backgroundColor: "#38bdf8", tension: 0.25, yAxisID: "y", order: 1 },
      { type: "line", label: `Faturamento ${adsCfg().nome} (total)`, data: S.map((x) => Number(x.fat_canal)), borderColor: "#a78bfa", backgroundColor: "#a78bfa", borderDash: [5, 4], tension: 0.25, yAxisID: "y", order: 1 },
    ] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: { callbacks: {
          label: (c) => ` ${c.dataset.label}: ${brl(c.raw)}`,
          afterBody: (it) => { const x = S[it[0].dataIndex]; return Number(x.vendas) ? `ACoS ${pctFmt(x.gasto / x.vendas)} · ${int(x.cliques)} cliques · ${int(x.pedidos)} pedidos` : `${int(x.cliques)} cliques`; } } } },
      scales: { x: { grid: { display: false } },
        y: { beginAtZero: true, position: "left", ticks: { callback: (v) => "R$ " + Number(v).toLocaleString("pt-BR") }, title: { display: true, text: "vendas" } },
        y1: { beginAtZero: true, position: "right", grid: { display: false }, ticks: { callback: (v) => "R$ " + Number(v).toLocaleString("pt-BR") }, title: { display: true, text: "investimento" } } } },
  });
}

$("ads-csv").addEventListener("click", () => {
  const d = ADS.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(Math.round(Number(v) * 10000) / 10000).replace(".", ","));
  const linhas = [["SKU", CN.canal === "Amazon" ? "ASIN" : "Anuncio", "Produto", "Campanhas", "Investimento", "Vendas ads", "ACoS", "ACoS maximo (margem antes de Ads)", "ROAS", "Impressoes", "Cliques", "CTR", "CPC", "Conversao", "Pedidos", "Unidades", "Lucro estimado", "Faturamento total do SKU", "TACoS do SKU"].join(";")]
    .concat((d.skus || []).map((s) => [s.sku, s.asin || s.item_id, (s.nome || "").replace(/;/g, ","), (s.campanhas || "").replace(/;/g, ","), f(s.gasto), f(s.vendas), f(s.acos), f(s.mc), f(s.roas),
      s.impressoes, s.cliques, f(s.ctr), f(s.cpc), f(s.conv), s.pedidos, s.unidades, f(s.lucro), f(s.fat_total), f(s.tacos)].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `${CANAIS[CN.canal].curto}_ads_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
});

/* ---------- NF A REGULARIZAR (cancelados com NF e não entregues) ---------- */
const NF = { dados: null, status: "pendentes", tipo: "", busca: "" };
const NF_ST = {
  cancelar_nf: ["Cancelar a NF (dentro das 24 h)", "r"], emitir_entrada: ["Emitir NF de entrada", "r"],
  aguardando_retorno: ["Não entregue · aguardando voltar", "a"], sem_nota: ["NF fora do alcance do Tiny (set/26) · conferir no Tiny", "n"],
  ml_auto: ["ML fez a NF de devolução (provável)", "v"], nf_cancelada: ["NF cancelada", "v"], nf_entrada: ["NF de entrada emitida", "v"], manual: ["Marcado como resolvido", "v"],
};
const NF_PEND = ["cancelar_nf", "emitir_entrada", "aguardando_retorno", "sem_nota"];
const NF_TIPO = { cancelado: "Cancelado depois da NF", nao_entregue: "Não entregue (voltando)", devolucao: "Devolução do comprador" };
const NF_MANUAL = { nf_cancelada: "NF cancelada", nf_entrada: "NF de entrada emitida", ml_automatica: "Devolução feita pelo ML", nao_precisa: "Não precisa (outro motivo)" };

async function nfCarregar(atual) {
  $("nf-kpis").innerHTML = `<div class="card kpi"><span class="rot">Carregando…</span><b>—</b></div>`;
  const { data, error } = await sb.rpc("nf_regularizar_painel", { p_canal: CN.canal, p_de: $("de").value || null, p_ate: $("ate").value || null });
  if (!atual()) return;
  if (error) { NF.dados = null; $("nf-kpis").innerHTML = `<div class="card kpi"><span class="rot">Erro</span><small>${esc(error.message)}</small></div>`; return; }
  NF.dados = data; renderNf();
}

function nfFiltrar(L, st, tp) {
  const q = NF.busca.trim().toLowerCase();
  return L.filter((x) => (st === "pendentes" ? NF_PEND.includes(x.status) : !st || x.status === st)
    && (!tp || x.tipo === tp)
    && (!q || [x.numero, x.pedido_canal, x.nf, x.cliente, x.motivo, x.entrada, x.manual_nf].some((v) => String(v || "").toLowerCase().includes(q))));
}

function renderNf() {
  const d = NF.dados; if (!d) return;
  const L = d.itens || [];
  const soma = (f) => L.filter(f).reduce((a, x) => a + Number(x.valor || 0), 0);
  const kpi = (rot, val, sub, cls = "") => `<div class="card kpi ${cls}"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  const pend = L.filter((x) => NF_PEND.includes(x.status));
  $("nf-kpis").innerHTML =
      kpi("Pendentes de regularizar", int(pend.length), `${brl(soma((x) => NF_PEND.includes(x.status)))} em notas ainda valendo`, "destaque")
    + kpi("Cancelar a NF (até 24 h)", int(L.filter((x) => x.status === "cancelar_nf").length), "dá para cancelar a nota em vez de emitir NF de entrada")
    + kpi("Emitir NF de entrada", int(L.filter((x) => x.status === "emitir_entrada").length), brl(soma((x) => x.status === "emitir_entrada")))
    + kpi("Não entregues voltando", int(L.filter((x) => x.status === "aguardando_retorno").length), "NF de entrada quando o produto chegar")
    + kpi("Já resolvidos", int(L.filter((x) => !NF_PEND.includes(x.status)).length), "NF cancelada, NF de entrada, ML ou marcado");
  const fonte = d.notas_lidas_ate ? `Notas fiscais do Tiny lidas de ${dataBr(d.notas_lidas_desde + "T12:00")} até ${dataBr(d.notas_lidas_ate + "T12:00")}.`
    : "As notas fiscais do Tiny ainda estão sendo carregadas: enquanto isso a situação da NF aparece como “NF ainda não lida”.";
  $("nf-fonte").textContent = fonte + " A NF de entrada (inclusive a de devolução emitida pelo ML) é procurada nas notas de entrada do Tiny pela chave da NF de venda ou pelo nº do pedido citados na observação. A API do Tiny só alcança notas dos últimos ~75 dias: as de setembro/2026 não vêm (conferir no próprio Tiny).";
  // filtros
  const cSt = { pendentes: pend.length, "": L.length };
  Object.keys(NF_ST).forEach((k) => (cSt[k] = L.filter((x) => x.status === k).length));
  const opSt = [["pendentes", "Pendentes"], ["", "Todos"], ...Object.entries(NF_ST).map(([k, v]) => [k, v[0]])].filter(([k]) => k === "pendentes" || k === "" || cSt[k]);
  $("nf-filtro-status").innerHTML = opSt.map(([k, v]) => `<button class="chip${NF.status === k ? " ativo" : ""}" data-k="${k}">${v} <small>${int(cSt[k])}</small></button>`).join("");
  $("nf-filtro-status").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { NF.status = b.dataset.k; renderNf(); }));
  const base = nfFiltrar(L, NF.status, "");
  $("nf-filtro-tipo").innerHTML = [["", "Todos os tipos"], ...Object.entries(NF_TIPO)].map(([k, v]) => {
    const n = k ? base.filter((x) => x.tipo === k).length : base.length;
    return (k && !n) ? "" : `<button class="chip${NF.tipo === k ? " ativo" : ""}" data-t="${k}">${v} <small>${int(n)}</small></button>`; }).join("");
  $("nf-filtro-tipo").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { NF.tipo = b.dataset.t; renderNf(); }));
  const V = nfFiltrar(L, NF.status, NF.tipo);
  $("nf-titulo").textContent = `NF a regularizar · ${int(V.length)} pedido${V.length === 1 ? "" : "s"} · ${brl(V.reduce((a, x) => a + Number(x.valor || 0), 0))}`;
  const cont = document.querySelector(`#cn-subabas [data-cont="nf"]`);
  if (cont) { cont.textContent = pend.length > 99 ? "99+" : pend.length; cont.classList.toggle("hidden", !pend.length); cont.classList.toggle("r", L.some((x) => x.status === "cancelar_nf")); }
  const linkPed = (x) => x.grupo === "Mercado Livre" && x.pedido_canal ? abrirLink(linkMlVenda(x.pedido_canal), "ML")
    : "";
  const mostra = V.slice(0, 400);
  $("t-nf").innerHTML = `<tr><th>Pedido</th><th>Tipo</th><th>Nota fiscal</th><th>Cancelado / motivo</th><th class="num">Valor</th><th>Situação</th><th></th></tr>` +
    (mostra.length ? mostra.map((x) => `<tr data-id="${x.id_tiny}">
      <td class="prod">Tiny ${esc(x.numero || "")}<small>${esc(x.pedido_canal || "")} ${linkPed(x)}<br>${dataBr(x.data_pedido + "T12:00")} · ${esc(x.cliente || "")}${x.uf ? " · " + esc(x.uf) : ""}</small></td>
      <td>${esc(NF_TIPO[x.tipo] || x.tipo)}<small>Tiny: ${esc(x.situacao_tiny || "")}${x.canal_status ? " · canal: " + esc(x.canal_status) : ""}</small></td>
      <td>${x.nf ? `NF ${esc(x.nf)}${x.nf_serie ? "-" + esc(x.nf_serie) : ""}<small>${x.nf_data ? dataBr(x.nf_data + "T12:00") : ""}${x.nf_situacao ? " · " + esc(x.nf_situacao) : ""}</small>` : '<span class="pend">não lida</span>'}
        ${x.entrada ? `<small>entrada NF ${esc(x.entrada)} em ${dataBr(x.entrada_data + "T12:00")}</small>` : ""}</td>
      <td>${x.cancelado_em ? dataHoraBr(x.cancelado_em) : "—"}<small>${esc(x.motivo || "")}${x.quem_cancelou ? " · por " + esc(String(x.quem_cancelou).toLowerCase()) : ""}</small></td>
      <td class="num">${brl(x.valor)}</td>
      <td><span class="selo ${(NF_ST[x.status] || ["", "n"])[1]}">${esc((NF_ST[x.status] || [x.status])[0])}</span>
        ${x.manual ? `<small>${esc(NF_MANUAL[x.manual] || x.manual)}${x.manual_nf ? " · NF " + esc(x.manual_nf) : ""}${x.marcado_por ? " · " + esc(x.marcado_por) : ""}${x.manual_obs ? " · " + esc(x.manual_obs) : ""}</small>` : ""}</td>
      <td class="num">${x.manual ? `<button class="mini sec" data-desfazer>Desfazer</button>` : `<button class="mini" data-marcar>Marcar</button>`}</td></tr>`).join("")
      + (V.length > mostra.length ? `<tr><td colspan="7" class="nota">Mostrando 400 de ${int(V.length)}. Use a busca, os filtros ou o CSV.</td></tr>` : "")
      : `<tr><td colspan="7">Nada neste filtro. 👍</td></tr>`);
  $("t-nf").querySelectorAll("[data-marcar]").forEach((b) => b.addEventListener("click", () => nfForm(b.closest("tr"))));
  $("t-nf").querySelectorAll("[data-desfazer]").forEach((b) => b.addEventListener("click", () => nfMarcar(Number(b.closest("tr").dataset.id), "pendente")));
}

function nfForm(tr) {
  const id = Number(tr.dataset.id);
  const x = (NF.dados?.itens || []).find((i) => i.id_tiny === id); if (!x) return;
  tr.querySelector("td:last-child").innerHTML = `<div class="nf-form">
    <select data-sit>${Object.entries(NF_MANUAL).map(([k, v]) => `<option value="${k}"${(x.grupo === "Mercado Livre" && k === "ml_automatica" && x.status === "ml_auto") || (k === "nf_entrada" && x.status !== "ml_auto") ? " selected" : ""}>${v}</option>`).join("")}</select>
    <input data-nfe placeholder="Nº NF de entrada" value="${esc(x.entrada || "")}">
    <input data-obs placeholder="Observação">
    <button class="mini" data-ok>Salvar</button> <button class="mini sec" data-cancel>Cancelar</button></div>`;
  tr.querySelector("[data-cancel]").onclick = renderNf;
  tr.querySelector("[data-ok]").onclick = () => nfMarcar(id, tr.querySelector("[data-sit]").value, tr.querySelector("[data-nfe]").value, tr.querySelector("[data-obs]").value);
}

async function nfMarcar(id, sit, nfe, obs) {
  const { error } = await sb.rpc("nf_regularizar_marcar", { p_id_tiny: id, p_situacao: sit, p_nf_entrada: nfe || null, p_obs: obs || null });
  if (error) return alert("Erro ao salvar: " + error.message);
  const req = CN.req; nfCarregar(() => req === CN.req);
}
$("nf-busca").addEventListener("input", (e) => { NF.busca = e.target.value; renderNf(); });
$("nf-csv").addEventListener("click", () => {
  const d = NF.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(v).replace(/;/g, ",").replace(/\n/g, " "));
  const V = nfFiltrar(d.itens || [], NF.status, NF.tipo);
  const linhas = [["Pedido Tiny", "Pedido no canal", "Canal", "Data do pedido", "Cliente", "UF", "Tipo", "Situacao Tiny", "Status no canal", "NF", "Serie", "Data NF", "Situacao NF", "Cancelado em", "Motivo", "Quem cancelou", "Valor", "Situacao", "NF de entrada", "Data entrada", "Marcado", "NF entrada (manual)", "Observacao"].join(";")]
    .concat(V.map((x) => [x.numero, x.pedido_canal, x.canal, x.data_pedido, f(x.cliente), x.uf, NF_TIPO[x.tipo] || x.tipo, x.situacao_tiny, x.canal_status, x.nf, x.nf_serie, x.nf_data, f(x.nf_situacao),
      x.cancelado_em, f(x.motivo), f(x.quem_cancelou), String(x.valor ?? "").replace(".", ","), (NF_ST[x.status] || [x.status])[0], x.entrada, x.entrada_data,
      x.manual ? NF_MANUAL[x.manual] || x.manual : "", f(x.manual_nf), f(x.manual_obs)].map((v) => v ?? "").join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `nf_a_regularizar_${(d.canal || "").replace(/\s+/g, "_")}_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
});

const seloCob = (c, venda) => (c == null ? (Number(venda) > 0 ? "—" : '<span class="selo n">sem vendas</span>')
  : `<span class="selo ${c <= 15 ? "r" : c <= 45 ? "a" : "v"}">${int(c)} dias</span>`);
function cnLinhasEstoque() {
  const d = CN.dados;
  if (CN.canal === "Mercado Livre") return (d.ml?.estoque || []).map((e) => ({ sku: e.sku, nome: e.titulo, extra: e.anuncios, ativo: e.ativo,
    disponivel: e.disponivel, indisponivel: e.indisponivel, motivo: e.detalhe, venda_dia: e.venda_dia, cobertura_dias: e.cobertura_dias }));
  if (CN.canal === "Amazon") return (d.fba || []).map((e) => ({ sku: e.sku, nome: e.produto, extra: e.asin, disponivel: e.disponivel,
    indisponivel: e.indisponivel, entrada: e.entrada, reservado: e.reservado, venda_dia: e.venda_dia, cobertura_dias: e.cobertura_dias }));
  return [];
}
function renderCnEstoque() {
  const d = CN.dados, q = $("cn-busca").value.trim().toLowerCase();
  const filtra = (L) => L.filter((e) => !q || String(e.sku || "").toLowerCase().includes(q) || String(e.nome || "").toLowerCase().includes(q));
  const det = (m) => Object.entries(m || {}).map(([k, v]) => `${ROT_INDISP[k] || k} ${v}`).join(", ");
  const temCanal = CN.canal === "Mercado Livre" || CN.canal === "Amazon";
  $("cn-est-canal").classList.toggle("sem-dados", !temCanal);
  const fba = !!FBA_CANAL[CN.canal]; // Amazon (FBA) e Mercado Livre (Full) têm quadro próprio: estoque + envio
  $("cn-est-canal").classList.toggle("hidden", fba); $("fba-card").classList.toggle("hidden", !fba);
  if (fba) fbaAbrir(CN.canal);
  if (temCanal) {
    const ml = CN.canal === "Mercado Livre", L = filtra(cnLinhasEstoque());
    $("cn-est-titulo").textContent = ml ? "Estoque no Full" : "Estoque no FBA";
    const at = ml ? d.ml?.estoque_atualizado : d.fba_atualizado;
    $("cn-est-nota").textContent = (ml ? "Estoque no centro de distribuição do Mercado Livre, por SKU." : "Estoque nos centros da Amazon, por SKU.")
      + " Venda/dia = vendas do canal nos últimos 30 dias." + (at ? ` Atualizado em ${dataHoraBr(at)}.` : "");
    $("t-cn-est").innerHTML = `<tr><th>SKU</th><th>Produto</th><th class="num">Disponível</th>${ml ? "" : '<th class="num">A caminho</th>'}<th class="num">Indisponível</th><th class="num">Venda/dia</th><th class="num">Cobertura</th></tr>` +
      (L.length ? L.map((e) => `<tr><td class="sku">${esc(e.sku || "—")}${e.ativo === false ? ' <span class="selo n">pausado</span>' : ""}</td>
        <td class="prod">${esc(e.nome || "")}<small>${esc(e.extra || "")}</small></td><td class="num">${int(e.disponivel)}</td>
        ${ml ? "" : `<td class="num">${e.entrada ? int(e.entrada) : "—"}</td>`}
        <td class="num">${e.indisponivel ? `${int(e.indisponivel)}${e.motivo ? `<br><small>${esc(det(e.motivo))}</small>` : ""}` : "—"}</td>
        <td class="num">${Number(e.venda_dia || 0).toLocaleString("pt-BR")}</td><td class="num">${seloCob(e.cobertura_dias, e.venda_dia)}</td></tr>`).join("")
        : `<tr><td colspan="7">${q ? "Nada encontrado." : "Sem leitura do estoque ainda."}</td></tr>`);
  } else {
    $("cn-est-titulo").textContent = "Estoque no canal";
    $("cn-est-nota").innerHTML = "";
    $("t-cn-est").innerHTML = `<tr><td>${emAndamento(`${esc(CN.canal)} envia do seu depósito: o estoque é o do Tiny (abaixo). O estoque anunciado no canal entra quando a integração terminar.`)}</td></tr>`;
  }
  const T = filtra((d.estoque_tiny || []).map((e) => ({ ...e, nome: e.nome })));
  $("t-cn-tiny").innerHTML = `<tr><th>SKU</th><th>Produto</th><th class="num">Saldo</th><th class="num">Reservado</th><th class="num">Venda/dia</th><th class="num">Cobertura</th></tr>` +
    (T.length ? T.map((e) => `<tr><td class="sku">${esc(e.sku)}</td><td class="prod">${esc(e.nome || "")}</td><td class="num">${int(e.saldo)}</td>
      <td class="num">${e.reservado ? int(e.reservado) : "—"}</td><td class="num">${Number(e.venda_dia || 0).toLocaleString("pt-BR")}</td>
      <td class="num">${seloCob(e.cobertura_dias, e.venda_dia)}</td></tr>`).join("") : `<tr><td colspan="6">Sem dados.</td></tr>`);
}

/* ---------- Amazon: estoque no FBA + envio para a expedição ---------- */
// Mesma tela para os dois canais; FBA aponta para o estado do canal aberto.
const FBA_CANAL = {
  Amazon: { nome: "FBA", titulo: "Estoque no FBA e envio", rpc: "fba_envio_painel", guarda: "balsam_fba_envio", arq: "amazon",
    det: { criado: "ainda não enviadas", enviado: "em trânsito", recebendo: "em recebimento" }, nota: "" },
  "Mercado Livre": { nome: "Full", titulo: "Estoque no Full e envio", rpc: "full_envio_painel", guarda: "balsam_full_envio", arq: "mercado_livre", anota: true,
    det: { viagem: "em viagem", transferencia: "em transferência", interno: "em processamento" },
    nota: " A caminho = em transferência entre centros + os envios que você anotar aqui, porque o Mercado Livre não informa o que ainda está em viagem." },
};
Object.values(FBA_CANAL).forEach((c) => {
  c.est = { cfg: c, dados: null, lido: 0, filtro: "atencao", ordem: null, media: 30, dias: 30, sel: {}, qtd: {}, zer: {}, topo: null, t: 0 }; // topo = marcados que ficam em cima; zer = zerados um a um: "Marcar sugeridos" não traz de volta
  try { const g = JSON.parse(localStorage.getItem(c.guarda) || "{}"); ["media", "dias", "sel", "qtd", "zer", "topo", "t"].forEach((k) => { if (g[k] != null) c.est[k] = g[k]; }); } catch { /* sem rascunho salvo */ }
});
let FBA = FBA_CANAL.Amazon.est;
// O envio em preparo fica só neste navegador e some 2 dias depois da última alteração.
const FBA_VALE = 2 * 864e5;
function fbaExpirar(E) { if (E.t && Date.now() - E.t > FBA_VALE) { E.sel = {}; E.qtd = {}; E.zer = {}; E.topo = null; E.t = 0; if (E.filtro === "marcados") E.filtro = "atencao"; } }
const fbaSalvar = () => { FBA.t = Date.now(); try { localStorage.setItem(FBA.cfg.guarda, JSON.stringify({ media: FBA.media, dias: FBA.dias, sel: FBA.sel, qtd: FBA.qtd, zer: FBA.zer, topo: FBA.topo, t: FBA.t })); } catch { /* navegador sem espaço */ } };
function fbaAbrir(canal) {
  const E = FBA_CANAL[canal].est; fbaExpirar(E);
  if (E !== FBA) { FBA = E; $("fba-busca").value = ""; $("fba-dias-n").value = E.dias; }
  $("fba-titulo").textContent = E.cfg.titulo; $("fba-anotar").classList.toggle("hidden", !E.cfg.anota);
  fbaCarregar();
}
async function fbaCarregar(forcar) {
  const E = FBA; // o canal pode mudar durante a leitura
  if (!forcar && E.dados && Date.now() - E.lido < 5 * 60e3) return renderFba();
  if (!E.dados) { $("t-fba").innerHTML = "<tr><td>Carregando…</td></tr>"; $("fba-filtros").innerHTML = $("fba-nota").textContent = $("fba-resumo").innerHTML = ""; } else renderFba();
  if (E.lendo) return;
  E.lendo = true;
  const { data, error } = await sb.rpc(E.cfg.rpc);
  E.lendo = false;
  if (!error) { E.dados = data; E.lido = Date.now(); }
  if (E !== FBA) return;
  if (error) { if (!E.dados) $("t-fba").innerHTML = `<tr><td>Não foi possível ler o estoque: ${esc(error.message)}</td></tr>`; return; }
  renderFba();
}
const fbaMedia = (e) => Number(e["m" + FBA.media] || 0);
const fbaCob = (un, m) => (m > 0 ? Math.floor(un / m) : null);
const fbaSugestao = (e) => fbaAntigo(e) ? 0 : Math.max(0, Math.ceil(Math.round(fbaMedia(e) * FBA.dias * 100) / 100 - e.disponivel - e.entrada));
const fbaQtd = (e) => (FBA.qtd[e.sku] != null ? Number(FBA.qtd[e.sku]) : fbaSugestao(e));
// SKU trocado: o mesmo anúncio (ASIN) tem outro SKU com venda mais recente ou com estoque, e este já zerou.
function fbaAntigo(e) {
  if (e.disponivel + e.entrada > 0) return false;
  return FBA.dados.itens.some((o) => o.sku !== e.sku && o.asin && o.asin === e.asin && (o.disponivel + o.entrada > 0 || String(o.ult_venda || "") > String(e.ult_venda || "")));
}
function fbaSituacao(e) {
  const m = fbaMedia(e), c = fbaCob(e.disponivel, m);
  if (fbaAntigo(e)) return ["antigo", "SKU antigo", "n"];
  if (!(m > 0)) return ["parado", e.disponivel > 0 ? "sem vendas" : "sem estoque", "n"];
  if (e.disponivel <= 0) return ["ruptura", "Ruptura", "r"];
  if (c <= 15) return ["acabando", "Acabando", c <= 7 ? "r" : "a"];
  return ["ok", c > 90 ? "Excesso" : "Ok", c > 90 ? "n" : "v"];
}
const FBA_FILTROS = {
  atencao: ["Ruptura e acabando", (e) => ["ruptura", "acabando"].includes(e._s[0])], ruptura: ["Ruptura", (e) => e._s[0] === "ruptura"],
  acabando: ["Acabando (até 15 dias)", (e) => e._s[0] === "acabando"], caminho: ["A caminho", (e) => e.entrada > 0],
  enviar: ["Com sugestão de envio", (e) => e._s[0] !== "antigo" && fbaSugestao(e) > 0], marcados: ["Marcados", (e) => FBA.sel[e.sku]], todos: ["Todos", () => true],
};
// Clique no título ordena: 1º do maior para o menor, 2º do menor para o maior, 3º volta à ordem normal (mais urgente primeiro).
const FBA_ORD = { disponivel: ["Disponível", (e) => e.disponivel], entrada: ["A caminho", (e) => e.entrada], venda: ["Venda/dia", (e) => fbaMedia(e)],
  cobertura: ["Cobertura", (e) => fbaCob(e.disponivel, fbaMedia(e))], total: ["Com o que chega", (e) => fbaCob(e.disponivel + e.entrada, fbaMedia(e))],
  deposito: ["No depósito", (e) => (e.deposito == null ? null : Number(e.deposito))], enviar: ["Enviar", (e) => fbaQtd(e)], dura: ["Envio cobre", (e) => fbaCob(fbaQtd(e), fbaMedia(e))] };
const fbaTh = (k) => { const tot = k === "enviar" ? '<span class="fba-total"></span>' : ""; const o = FBA.ordem?.k === k ? FBA.ordem.d : 0;
  return `<th class="num" aria-sort="${o < 0 ? "descending" : o > 0 ? "ascending" : "none"}">${tot}<button class="fba-ord${o ? " ativo" : ""}" data-ord="${k}" title="Ordenar">${FBA_ORD[k][0]} <i>${o < 0 ? "▼" : o > 0 ? "▲" : "↕"}</i></button></th>`; };
function fbaOrdenar(a, b) {
  if (!FBA.ordem) return 0;
  const f = FBA_ORD[FBA.ordem.k][1], x = f(a), y = f(b);
  return x == null || y == null ? (x == null) - (y == null) : (x - y) * FBA.ordem.d; // sem valor fica sempre no fim
}
// Depois de "Marcar sugeridos", os marcados ficam em cima. A lista é a daquele clique: zerar um produto não tira ele do lugar.
const fbaTopo = (e) => (FBA.topo?.[e.sku] ? 1 : 0);
function fbaLinhas() {
  const q = $("fba-busca").value.trim().toLowerCase();
  return FBA.dados.itens.map((e) => ({ ...e, _s: fbaSituacao(e) }))
    .filter((e) => (q ? `${e.sku} ${e.produto} ${e.asin || ""} ${e.inventory_id || ""} ${e.anuncios || ""}`.toLowerCase().includes(q) : FBA_FILTROS[FBA.filtro][1](e)))
    .sort((a, b) => fbaTopo(b) - fbaTopo(a) || fbaOrdenar(a, b) || (a._s[0] === "antigo") - (b._s[0] === "antigo") || (fbaCob(a.disponivel, fbaMedia(a)) ?? 1e6) - (fbaCob(b.disponivel, fbaMedia(b)) ?? 1e6) || fbaMedia(b) - fbaMedia(a));
}
const fbaMarcados = () => FBA.dados.itens.filter((e) => FBA.sel[e.sku]).sort((a, b) => a.sku.localeCompare(b.sku, "pt-BR", { numeric: true }));
const fbaDet = (d, rot) => Object.entries(rot).filter(([k]) => Number(d?.[k]) > 0).map(([k, r]) => `${int(d[k])} ${r}`).join(" · ");
function fbaResumo() {
  const M = fbaMarcados(), acima = M.filter((e) => e.deposito != null && fbaQtd(e) > Number(e.deposito)).length, zero = M.filter((e) => !(fbaQtd(e) > 0)).length;
  $("fba-resumo").innerHTML = M.length ? `<b>${int(M.length)}</b> produto${M.length > 1 ? "s" : ""} marcado${M.length > 1 ? "s" : ""} · <b>${int(M.reduce((s, e) => s + fbaQtd(e), 0))}</b> unidades`
    + (acima ? ` · <span class="alerta">${int(acima)} acima do saldo do depósito</span>` : "") + (zero ? ` · <span class="alerta">${int(zero)} com quantidade zero</span>` : "") + `<small class="vs"> · guardado neste navegador por 2 dias</small>`
    : `<span class="vs">Marque os produtos do envio e ajuste as quantidades.</span>`;
  const tot = $("t-fba").querySelector(".fba-total"); if (tot) tot.innerHTML = `Total: <b>${int(M.reduce((s, e) => s + fbaQtd(e), 0))} un.</b>`;
  $("fba-planilha").disabled = $("fba-anotar").disabled = !M.length;
}
const fbaTempo = (d) => (d < 60 ? `${int(d)} dia${d === 1 ? "" : "s"}` : `${(d / 30).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} meses`);
// Quanto dura só o que está sendo enviado e, embaixo, tudo junto (disponível + a caminho + envio).
function fbaDura(e) {
  const m = fbaMedia(e), q = fbaQtd(e); if (!(m > 0)) return '<span class="vs">sem vendas</span>';
  return `<b>${q > 0 ? fbaTempo(fbaCob(q, m)) : "—"}</b><small>${fbaTempo(fbaCob(e.disponivel + e.entrada + q, m))} no total</small>`;
}
// Ritmo dos últimos 7 dias com estoque bem diferente da média de 30: vale abrir o produto antes de decidir.
function fbaTendencia(e) {
  const c = Number(e.m7 || 0), l = Number(e.m30 || 0); if (!(l > 0) || Math.max(c, l) * 7 < 4) return "";
  const v = c / l; if (v > 0.7 && v < 1.3) return "";
  return `<small><a href="#" class="mini-link ${v >= 1.3 ? "sobe" : "desce"}" data-ver title="Média dos últimos 7 dias com estoque, comparada com a de 30">${v >= 1.3 ? "▲" : "▼"} ${c.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} nos últimos 7</a></small>`;
}
function fbaAvisoDep(e) {
  if (e.deposito == null) return "";
  const dep = Math.max(0, Number(e.deposito));
  return fbaQtd(e) > dep ? `<small class="alerta">só ${int(dep)} no depósito · <a href="#" class="mini-link" data-usar="${dep}">usar ${int(dep)}</a></small>` : "";
}
const fbaInfo = (e) => (FBA.qtd[e.sku] != null && fbaQtd(e) !== fbaSugestao(e) ? `<small>sugerido ${int(fbaSugestao(e))} · <a href="#" class="mini-link" data-voltar>voltar</a></small>` : "") + fbaAvisoDep(e);
function renderFba() {
  const d = FBA.dados; if (!d) return;
  const todos = d.itens.map((e) => ({ ...e, _s: fbaSituacao(e) }));
  $("fba-nota").textContent = "Sugestão de envio = venda por dia × dias de cobertura − disponível − a caminho. A média só conta os dias em que o produto tinha estoque no " + FBA.cfg.nome + "." + FBA.cfg.nota
    + (d.estoque_em ? ` Estoque lido em ${dataHoraBr(d.estoque_em)}.` : "") + (d.vendas_em ? ` Vendas lidas em ${dataHoraBr(d.vendas_em)}.` : "");
  $("fba-filtros").innerHTML = Object.entries(FBA_FILTROS).map(([k, [rot, f]]) => `<button class="chip${FBA.filtro === k ? " ativo" : ""}" data-f="${k}">${rot} <b>${int(todos.filter(f).length)}</b></button>`).join("");
  $("fba-media").innerHTML = [7, 15, 30].map((n) => `<button class="chip${FBA.media === n ? " ativo" : ""}" data-n="${n}">${n} dias</button>`).join("");
  $("fba-dias").innerHTML = [7, 15, 30].map((n) => `<button class="chip${FBA.dias === n ? " ativo" : ""}" data-n="${n}">${n} dias</button>`).join("");
  if (document.activeElement !== $("fba-dias-n")) $("fba-dias-n").value = FBA.dias;
  const L = fbaLinhas();
  $("t-fba").innerHTML = `<tr><th></th><th>Produto</th><th>Situação</th>${Object.keys(FBA_ORD).map(fbaTh).join("")}</tr>`
    + (L.length ? L.map((e, i) => {
      const sep = i > 0 && fbaTopo(L[i - 1]) && !fbaTopo(e) ? `<tr class="fba-sep"><td colspan="11">Restante do estoque · digite a quantidade ou marque a caixinha para incluir no envio</td></tr>` : "";
      const m = fbaMedia(e), base = Number(e["d" + FBA.media] || 0), c2 = fbaCob(e.disponivel + e.entrada, m);
      return `${sep}<tr data-sku="${esc(e.sku)}"${FBA.sel[e.sku] ? ' class="fba-sel"' : ""}><td><input type="checkbox" data-sel aria-label="Marcar ${esc(e.sku)}"${FBA.sel[e.sku] ? " checked" : ""}></td>
        <td class="prod">${esc(e.produto || "")}<small><a href="#" class="mini-link" data-ver title="Ver as vendas dia a dia">${esc(e.sku)} · ${esc(e.asin || e.inventory_id || "")}</a>${e.pausado ? ' · <span class="alerta">anúncio pausado</span>' : ""}</small></td>
        <td><span class="selo ${e._s[2]}">${e._s[1]}</span></td>
        <td class="num">${int(e.disponivel)}${e.reservado ? `<small title="${esc(fbaDet(e.reservado_det, { pedidos: "em pedidos de clientes", transferencia: "em transferência entre centros", processando: "em processamento" }))}">+${int(e.reservado)} reservadas</small>` : ""}${e.indisponivel ? `<small>${int(e.indisponivel)} com problema</small>` : ""}</td>
        <td class="num">${e.entrada ? int(e.entrada) : "—"}${e.entrada ? `<small>${esc(fbaDet(e.entrada_det, FBA.cfg.det))}</small>` : ""}${e.viagem_em ? `<small>anotado ${esc(dataHoraBr(e.viagem_em))} · <a href="#" class="mini-link" data-tirar="${esc(e.inventory_id)}">limpar</a></small>` : ""}</td>
        <td class="num">${m.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}${m > 0 && base < FBA.media ? `<small${base < 5 ? ' class="alerta"' : ""}>${int(base)} dia${base === 1 ? "" : "s"} com estoque</small>` : ""}${fbaTendencia(e)}</td>
        <td class="num">${m > 0 ? `<span class="selo ${e.disponivel <= 0 ? "r" : e._s[2]}">${int(fbaCob(e.disponivel, m))} dias</span>` : "—"}</td>
        <td class="num">${c2 == null ? "—" : `${int(c2)} dias`}</td>
        <td class="num">${e.deposito == null ? '<span class="vs" title="Este SKU não existe no Tiny nem em Kits e variações">sem vínculo</span>' : int(e.deposito)}</td>
        <td class="num"><input class="fba-qtd" data-qtd type="number" min="0" step="1" inputmode="numeric" aria-label="Quantidade a enviar de ${esc(e.sku)}" value="${fbaQtd(e)}"><button class="mini sec fba-zero" data-zerar title="Não enviar este produto"${fbaQtd(e) > 0 ? "" : " disabled"}>Zerar</button>
          <span data-info>${fbaInfo(e)}</span></td>
        <td class="num" data-dura>${fbaDura(e)}</td></tr>`;
    }).join("") : `<tr><td colspan="11">${$("fba-busca").value ? "Nada encontrado." : "Nenhum produto neste filtro."}</td></tr>`);
  fbaResumo();
}
// Janela do produto: venda e estoque dia a dia, resumo do período e quanto enviar em cada ritmo.
let FBA_VER = null;
async function fbaVer(sku, porAsin) {
  const E = FBA, e = E.dados.itens.find((x) => x.sku === sku), canal = Object.keys(FBA_CANAL).find((c) => FBA_CANAL[c].est === E); if (!e) return;
  const V = FBA_VER = { E, e, dias: null, n: 30, k: "un", ant: false, ano: false, asin: !!porAsin };
  gerAbrir(`<div class="fba-det"><h2>${esc(e.sku)}</h2><p>${esc(e.produto || "")}</p><p class="nota">Carregando as vendas…</p></div>`);
  const { data, error } = await sb.rpc("envio_produto_dias", { p_canal: canal, p_chave: E.cfg.anota ? e.inventory_id : porAsin ? "asin:" + e.asin : e.sku });
  if (V !== FBA_VER || $("modal").classList.contains("hidden")) return;
  if (error) { $("modal-corpo").querySelector(".nota").textContent = "Não foi possível ler as vendas: " + error.message; return; }
  V.dias = data.dias.map((x) => ({ ...x, lido: x.un != null, un: Number(x.un || 0), valor: Number(x.valor || 0) })); V.skus = data.skus || []; V.hoje = V.dias.pop(); // hoje é parcial: fica fora das médias
  fbaVerTela();
}
function fbaVerTela() {
  const V = FBA_VER, e = V.e, D = V.dias, n = V.n, soma = (L, k) => L.reduce((s, x) => s + x[k], 0), num = (v) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  // n dias terminando `atras` dias antes de ontem; nulo se algum dia desse período ainda não foi lido
  const janela = (k, atras) => { const L = D.slice(Math.max(0, D.length - atras - k), D.length - atras); return D.length - atras >= k && L.every((x) => x.lido) ? L : null; };
  const P = janela(n, 0) || D.slice(-n), A = janela(n, n), Y = janela(n, 365);
  const cols = [7, 30, 90].map((k) => [k, janela(k, 0)]).filter(([, L]) => L);
  const lin = (rot, f) => `<tr><td>${rot}</td>${cols.map(([k, L]) => `<td class="num">${f(L, k)}</td>`).join("")}</tr>`;
  const resumo = `<table class="tabela"><tr><th></th>${cols.map(([k]) => `<th class="num">Últimos ${k} dias</th>`).join("")}</tr>
    ${lin("Unidades vendidas", (L) => `<b>${int(soma(L, "un"))}</b>`)}${lin("Vendas", (L) => brl(soma(L, "valor")))}${lin("Preço médio", (L) => (soma(L, "un") ? brl(soma(L, "valor") / soma(L, "un")) : "—"))}
    ${lin("Média por dia corrido", (L, k) => num(soma(L, "un") / k))}${lin("Dias que terminaram sem estoque", (L) => { const c = L.filter((x) => x.est != null); return c.length ? int(c.filter((x) => x.est <= 0).length) + (c.length < L.length ? `<small>estoque conhecido em ${int(c.length)} dias</small>` : "") : "—"; })}</table>`;
  const perLeg = (id, rot, L, on) => (L ? `<label class="fba-comp${on ? " ativo" : ""}"><input type="checkbox" data-comp="${id}"${on ? " checked" : ""}> ${rot}<small>${int(soma(L, "un"))} un. · ${brl(soma(L, "valor"))}</small></label>` : "");
  // ritmos: os mesmos da tabela e, para produto novo, só a partir da primeira venda
  const V90 = D.slice(-90), i1 = V90.findIndex((x) => x.un > 0), R = [7, 15, 30].map((k) => [`Últimos ${k} dias com estoque`, Number(e["m" + k] || 0), Number(e["d" + k] || 0), k]).filter(([, , d, k], i) => d > 0 && (i === 0 || d > [7, 15, 30][i - 1]));
  if (i1 >= 15 && V90.length - i1 <= 45) { const L = V90.slice(i1).filter((x) => x.un > 0 || x.est == null || x.est > 0); R.push([`Desde a 1ª venda (${V90[i1].d.slice(8, 10) + "/" + V90[i1].d.slice(5, 7)}), nos dias com estoque`, soma(L, "un") / L.length, L.length, 0]); }
  const cobre = V.E.dias, qt = (m) => Math.max(0, Math.ceil(Math.round(m * cobre * 100) / 100 - e.disponivel - e.entrada));
  const link = V.E.cfg.anota ? `https://produto.mercadolivre.com.br/${String(e.anuncios || "").split(",")[0].trim().replace("MLB", "MLB-")}` : `https://www.amazon.com.br/dp/${encodeURIComponent(e.asin || "")}`;
  $("modal-corpo").innerHTML = `<div class="fba-det"><h2>${esc(e.sku)} ${abrirLink(link, "abrir anúncio")}</h2><p>${esc(e.produto || "")}</p>
    ${V.skus.length > 1 ? `<div class="chips" id="fba-ver-asin"><button class="chip${V.asin ? "" : " ativo"}" data-asin="">Só o SKU ${esc(e.sku)}</button><button class="chip${V.asin ? " ativo" : ""}" data-asin="1">Anúncio inteiro (${V.skus.map(esc).join(" + ")})</button></div>` : ""}
    <div class="rolagem">${resumo}</div>
    <div class="fba-ver-ctl"><div class="chips" id="fba-ver-k">${[["un", "Unidades"], ["valor", "Vendas (R$)"]].map(([k, t]) => `<button class="chip${V.k === k ? " ativo" : ""}" data-k="${k}">${t}</button>`).join("")}</div>
      <div class="chips" id="fba-ver-n">${[7, 15, 30, 60, 90].filter((k) => janela(k, 0)).map((k) => `<button class="chip${n === k ? " ativo" : ""}" data-n="${k}">${k} dias</button>`).join("")}</div></div>
    <div class="fba-graf"><canvas id="g-fba"></canvas></div>
    <div class="fba-ver-ctl"><span class="fba-comp ativo">Últimos ${n} dias<small>${int(soma(P, "un"))} un. · ${brl(soma(P, "valor"))}</small></span>${perLeg("ant", `${n} dias anteriores`, A, V.ant)}${perLeg("ano", "Mesmos dias no ano passado", Y, V.ano)}</div>
    <p class="nota">Faixa vermelha = dia que terminou sem estoque. ${V.E.cfg.anota ? "Só vendas enviadas pelo Full." : "Vendas pela data do pedido, no preço que o cliente pagou (o Seller Central mostra sem os impostos, por isso o valor lá é menor)."} Hoje (${int(V.hoje.un)} un. até agora) fica de fora porque o dia não terminou.</p>
    <table class="tabela"><tr><th>Ritmo de venda</th><th class="num">Por dia</th><th class="num">Enviar para ${int(cobre)} dias</th><th></th></tr>
      ${R.length ? R.map(([rot, m, d, k]) => `<tr><td>${rot}<small>${int(d)} dia${d === 1 ? "" : "s"} contado${d === 1 ? "" : "s"}${k === V.E.media ? " · é o da tabela" : ""}</small></td><td class="num">${num(m)}</td><td class="num"><b>${int(qt(m))}</b></td><td class="num"><button class="mini" data-usa="${qt(m)}">Usar ${int(qt(m))}</button></td></tr>`).join("") : `<tr><td colspan="4">Sem vendas para calcular o ritmo.</td></tr>`}</table>
    <p class="nota">Já desconta ${int(e.disponivel)} disponíveis e ${int(e.entrada)} a caminho.${e.deposito != null ? ` No depósito: ${int(e.deposito)}.` : ""}</p></div>`;
  $("fba-ver-n").addEventListener("click", (ev) => { const b = ev.target.closest("[data-n]"); if (b) { V.n = Number(b.dataset.n); fbaVerTela(); } });
  $("fba-ver-asin")?.addEventListener("click", (ev) => { const b = ev.target.closest("[data-asin]"); if (b) fbaVer(e.sku, !!b.dataset.asin); });
  $("fba-ver-k").addEventListener("click", (ev) => { const b = ev.target.closest("[data-k]"); if (b) { V.k = b.dataset.k; fbaVerTela(); } });
  $("modal-corpo").querySelectorAll("[data-comp]").forEach((c) => c.addEventListener("change", () => { V[c.dataset.comp] = c.checked; fbaVerTela(); }));
  $("modal-corpo").querySelectorAll("[data-usa]").forEach((b) => b.addEventListener("click", () => {
    const q = Number(b.dataset.usa); V.E.qtd[e.sku] = q; delete V.E.zer[e.sku]; if (q > 0) V.E.sel[e.sku] = true; gerFechar(); if (V.E === FBA) fbaMudou();
  }));
  const falta = { id: "falta", beforeDatasetsDraw(c) { const { ctx, chartArea: a, scales: { x } } = c, w = x.width / P.length; ctx.save(); ctx.fillStyle = "rgba(255,92,138,.13)"; P.forEach((d, i) => { if (d.est != null && d.est <= 0) ctx.fillRect(x.getPixelForValue(i) - w / 2, a.top, w, a.height); }); ctx.restore(); } };
  graficos.fba?.destroy();
  graficos.fba = new Chart($("g-fba"), { plugins: [falta],
    data: { labels: P.map((x) => x.d.slice(8, 10) + "/" + x.d.slice(5, 7)), datasets: [
      { type: "bar", label: V.k === "un" ? "Unidades vendidas" : "Vendas", data: P.map((x) => x[V.k]), backgroundColor: cor(V.E.cfg.anota ? "Mercado Livre" : "Amazon"), borderRadius: 3, yAxisID: "y", order: 2 },
      { type: "line", label: "Estoque no fim do dia", data: P.map((x) => x.est), borderColor: "#3ef0a1", backgroundColor: "#3ef0a1", borderDash: [5, 4], pointRadius: 0, tension: 0.2, yAxisID: "y1", order: 1 },
      ...(V.ant && A ? [{ type: "line", label: `${n} dias anteriores`, data: A.map((x) => x[V.k]), borderColor: "#c084fc", backgroundColor: "#c084fc", pointRadius: 0, tension: 0.2, yAxisID: "y", order: 1 }] : []),
      ...(V.ano && Y ? [{ type: "line", label: "Ano passado", data: Y.map((x) => x[V.k]), borderColor: "#e6ecff", backgroundColor: "#e6ecff", pointRadius: 0, tension: 0.2, yAxisID: "y", order: 1 }] : [])] },
    options: { animation: false, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
      tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${c.dataset.yAxisID === "y" && V.k === "valor" ? brl(c.raw) : int(c.raw)}`, afterBody: (it) => (V.k === "un" ? brl(P[it[0].dataIndex].valor) : `${int(P[it[0].dataIndex].un)} un.`) } } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: V.k === "un" ? "unidades" : "R$" } }, y1: { beginAtZero: true, position: "right", grid: { display: false }, ticks: { precision: 0 }, title: { display: true, text: "estoque" } } } } });
}
const fbaMudou = () => { fbaSalvar(); renderFba(); };
$("fba-busca").addEventListener("input", () => renderFba());
$("fba-filtros").addEventListener("click", (ev) => { const b = ev.target.closest("[data-f]"); if (b) { FBA.filtro = b.dataset.f; renderFba(); } });
$("fba-media").addEventListener("click", (ev) => { const b = ev.target.closest("[data-n]"); if (b) { FBA.media = Number(b.dataset.n); fbaMudou(); } });
$("fba-dias").addEventListener("click", (ev) => { const b = ev.target.closest("[data-n]"); if (b) { FBA.dias = Number(b.dataset.n); $("fba-dias-n").value = FBA.dias; fbaMudou(); } });
$("fba-dias-n").addEventListener("input", (ev) => { const n = Math.round(Number(ev.target.value)); if (n >= 1 && n <= 180) { FBA.dias = n; fbaMudou(); } });
$("fba-sugeridos").addEventListener("click", () => {
  if (!FBA.dados) return;
  FBA.dados.itens.forEach((e) => { // todos do canal, seja qual for o filtro
    if (FBA.zer[e.sku] || !(fbaSugestao(e) > 0 || fbaQtd(e) > 0)) return;
    if (!(fbaQtd(e) > 0)) delete FBA.qtd[e.sku]; // estava em 0 pelo "Zerar todos": volta a quantidade sugerida
    FBA.sel[e.sku] = true;
  });
  if (fbaMarcados().length) { FBA.topo = { ...FBA.sel }; FBA.filtro = "todos"; $("fba-busca").value = ""; }
  fbaMudou();
});
$("fba-zerar").addEventListener("click", () => { if (!FBA.dados) return; FBA.sel = {}; FBA.zer = {}; FBA.topo = null; if (FBA.filtro === "marcados") FBA.filtro = "atencao"; FBA.dados.itens.forEach((e) => { FBA.qtd[e.sku] = 0; }); fbaMudou(); });
$("fba-limpar").addEventListener("click", () => { if (!FBA.dados) return; FBA.sel = {}; FBA.qtd = {}; FBA.zer = {}; FBA.topo = null; if (FBA.filtro === "marcados") FBA.filtro = "atencao"; fbaMudou(); });
// Atualiza só a linha: refazer a tabela tiraria o cursor do campo e mudaria os produtos de lugar.
function fbaAtualizar(tr, e) {
  const q = fbaQtd(e), on = !!FBA.sel[e.sku], c = tr.querySelector("[data-qtd]");
  if (document.activeElement !== c) c.value = q;
  tr.querySelector("[data-sel]").checked = on; tr.classList.toggle("fba-sel", on);
  tr.querySelector("[data-info]").innerHTML = fbaInfo(e);
  tr.querySelector("[data-dura]").innerHTML = fbaDura(e); tr.querySelector("[data-zerar]").disabled = !(q > 0);
  fbaSalvar(); fbaResumo();
}
const fbaDaLinha = (tr) => FBA.dados.itens.find((x) => x.sku === tr?.dataset.sku);
$("t-fba").addEventListener("change", (ev) => {
  if (!ev.target.matches("[data-sel]")) return;
  const tr = ev.target.closest("tr"), e = fbaDaLinha(tr); if (!e) return;
  if (ev.target.checked) { FBA.sel[e.sku] = true; if (!(fbaQtd(e) > 0)) { delete FBA.qtd[e.sku]; delete FBA.zer[e.sku]; } } // estava zerado: volta a sugestão
  else delete FBA.sel[e.sku];
  fbaAtualizar(tr, e);
});
// Digitar a quantidade marca o produto.
$("t-fba").addEventListener("input", (ev) => {
  if (!ev.target.matches("[data-qtd]")) return;
  const tr = ev.target.closest("tr"), e = fbaDaLinha(tr); if (!e) return;
  FBA.qtd[e.sku] = Math.max(0, Math.round(Number(ev.target.value) || 0));
  if (FBA.qtd[e.sku] > 0) { FBA.sel[e.sku] = true; delete FBA.zer[e.sku]; } else FBA.zer[e.sku] = true;
  fbaAtualizar(tr, e);
});
$("t-fba").addEventListener("click", (ev) => {
  const o = ev.target.closest("[data-ord]");
  if (o) { const k = o.dataset.ord, d = FBA.ordem?.k === k ? FBA.ordem.d : 0; FBA.ordem = d < 0 ? { k, d: 1 } : d > 0 ? null : { k, d: -1 }; renderFba(); return; }
  const z = ev.target.closest("[data-zerar]");
  if (z) { const tr = z.closest("tr"), e = fbaDaLinha(tr); FBA.qtd[e.sku] = 0; FBA.zer[e.sku] = true; delete FBA.sel[e.sku]; fbaAtualizar(tr, e); return; }
  const ver = ev.target.closest("[data-ver]");
  if (ver) { ev.preventDefault(); fbaVer(ver.closest("tr").dataset.sku); return; }
  const t = ev.target.closest("[data-tirar]");
  if (t) { ev.preventDefault(); sb.rpc("full_envio_limpar", { p_inventory_id: t.dataset.tirar }).then(({ error }) => { if (error) aviso("Não foi possível limpar: " + error.message); else fbaCarregar(true); }); return; }
  const a = ev.target.closest("[data-usar],[data-voltar]"); if (!a) return;
  ev.preventDefault(); const tr = a.closest("tr"), e = fbaDaLinha(tr);
  if (a.dataset.usar != null) FBA.qtd[e.sku] = Number(a.dataset.usar); else delete FBA.qtd[e.sku];
  delete FBA.zer[e.sku]; if (a.dataset.voltar != null && fbaQtd(e) > 0) FBA.sel[e.sku] = true; // "voltar" devolve o produto ao envio
  fbaAtualizar(tr, e);
});
$("fba-csv").addEventListener("click", () => {
  if (!FBA.dados) return;
  const f = (v) => String(v ?? "").replace(/[;\n]/g, " "), n = (v) => String(v ?? "").replace(".", ",");
  const linhas = [["SKU", FBA.cfg.anota ? "Codigo Full" : "ASIN", "Produto", "Situacao", "Disponivel", "Reservado", "Indisponivel", "A caminho", "Venda/dia 7", "Venda/dia 15", "Venda/dia 30", "Cobertura (dias)", "No deposito", "Enviar", "Marcado"].join(";")]
    .concat(fbaLinhas().map((e) => ['="' + f(e.sku) + '"', e.asin || e.inventory_id, f(e.produto), e._s[1], e.disponivel, e.reservado, e.indisponivel, e.entrada, n(e.m7), n(e.m15), n(e.m30), fbaCob(e.disponivel, fbaMedia(e)) ?? "", n(e.deposito), fbaQtd(e), FBA.sel[e.sku] ? "sim" : ""].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\n")], { type: "text/csv;charset=utf-8" })); a.download = `estoque_${FBA.cfg.nome.toLowerCase()}_${iso(new Date())}.csv`; a.click();
});
// Preenche o modelo da expedição (modelo-envio-fba.xlsx): SKU, produto e quantidade. O resto fica em branco.
function fbaPreencher(ws, itens) {
  const INI = 3, CABEM = 19, extra = Math.max(0, itens.length - CABEM);
  if (extra) ws.duplicateRow(20, extra, true);
  const fim = INI + CABEM + extra - 1, estilo = ws.getCell("A4").style, estiloB = ws.getCell("B4").style;
  for (let r = INI; r <= fim; r++) {
    const it = itens[r - INI], [a, b, c] = ["A", "B", "C"].map((x) => ws.getCell(x + r));
    // SKU sempre como texto: "2289-1" como número o Excel transforma em data
    a.style = { ...estilo, numFmt: "@", alignment: { horizontal: "center", vertical: "middle" } };
    b.style = { ...estiloB, alignment: { wrapText: true, vertical: "middle" } };
    c.style = { ...c.style, alignment: { horizontal: "center", vertical: "middle" } };
    a.value = it ? it.sku : null; b.value = it ? it.nome : null; c.value = it ? it.qtd : null;
    ws.getRow(r).height = it && it.nome.length > 44 ? 30 : 20;
  }
  ws.getCell("C" + (fim + 1)).value = { formula: `SUM(C${INI}:C${fim})`, result: itens.reduce((s, i) => s + i.qtd, 0) };
  ws.getColumn(1).width = 19; ws.getColumn(2).width = 46;
  // sem isto o ExcelJS grava pageSetUpPr antes de outlinePr, e o Excel recusa o arquivo
  delete ws.properties.outlineProperties;
  ws.pageSetup = { ...ws.pageSetup, paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };
}
const fbaNome = (p) => { const n = String(p || "").split(" | ")[0].trim(); return n.length > 88 ? n.slice(0, 87).replace(/\s+\S*$/, "") + "…" : n; };
async function fbaBaixar() {
  const M = fbaMarcados().map((e) => ({ sku: e.sku, nome: fbaNome(e.produto), qtd: fbaQtd(e) })); if (!M.length) return;
  const cfg = FBA.cfg;
  const bt = $("fba-planilha"), rot = bt.textContent; bt.disabled = true; bt.textContent = "Gerando…";
  try {
    if (!window.ExcelJS) await new Promise((ok, erro) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js"; s.onload = ok; s.onerror = () => { s.remove(); erro(new Error("sem conexão com a biblioteca de planilhas")); }; document.head.append(s); });
    const r = await fetch("modelo-envio-fba.xlsx?v=1"); if (!r.ok) throw new Error("modelo da planilha não encontrado");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await r.arrayBuffer());
    fbaPreencher(wb.worksheets[0], M);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `envio_full_${cfg.arq}_${iso(new Date())}.xlsx`; a.click(); aviso("");
  } catch (e) { aviso("Não foi possível gerar a planilha: " + e.message); }
  bt.disabled = false; bt.textContent = rot;
}
$("fba-planilha").addEventListener("click", fbaBaixar);
// Mercado Livre: guarda o que saiu para o Full; baixa sozinho conforme o ML recebe (função full_em_viagem no banco).
$("fba-anotar").addEventListener("click", async () => {
  const E = FBA, itens = fbaMarcados().map((e) => ({ inventory_id: e.inventory_id, qtd: fbaQtd(e) })).filter((e) => e.qtd > 0); if (!itens.length || !E.cfg.anota) return;
  const bt = $("fba-anotar"), rot = bt.textContent; bt.disabled = true; bt.textContent = "Anotando…";
  const { error } = await sb.rpc("full_envio_anotar", { p_itens: itens });
  bt.textContent = rot; bt.disabled = false;
  if (error) return aviso("Não foi possível anotar o envio: " + error.message);
  aviso(""); E.sel = {}; E.qtd = {}; E.zer = {}; E.topo = null; if (E === FBA) { E.filtro = "caminho"; fbaSalvar(); fbaCarregar(true); } else E.lido = 0;
});

function renderCnDev() {
  const d = CN.dados;
  $("box-cn-div").classList.add("hidden"); $("cn-dev-status").innerHTML = "";
  if (CN.canal === "Mercado Livre") {
    const A = d.acoes || [], C = d.ml?.claims || [], D = d.ml?.divergentes || [];
    $("cn-dev-titulo").innerHTML = `Reclamações abertas e devoluções ${abrirLink("https://www.mercadolivre.com.br/vendas/omni/lista", "abrir vendas no Mercado Livre")}`;
    $("cn-dev-nota").textContent = "Primeiro as abertas (o que o Mercado Livre espera de você e até quando); depois todas as do período da barra no topo." +
      (d.ml?.claims_atualizado ? ` Atualizado em ${dataHoraBr(d.ml.claims_atualizado)}.` : "");
    $("cn-dev-status").innerHTML = Object.entries(d.devolucoes_status || {}).sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `<span class="chip">${esc(ROT_DEV[k] || k)} <b>${int(v)}</b></span>`).join("");
    const prazoTxt = (p) => { if (!p) return "—"; const h = (new Date(p) - Date.now()) / 3600e3;
      return `<span class="selo ${h < 24 ? "r" : h < 72 ? "a" : "v"}">${h < 0 ? "vencido" : h < 48 ? `${Math.max(0, Math.round(h))} h` : `${Math.round(h / 24)} dias`}</span><br><small>${dataHoraBr(p)}</small>`; };
    const abertas = A.map((c) => `<tr class="destaque-linha"><td>${dataBr(c.criado_em)}</td><td class="sku">${esc(c.order_id || "")}${c.order_id ? `<small>${abrirLink(linkMlVenda(c.order_id), "abrir no ML")}</small>` : ""}</td>
      <td>${esc(ROT_CLAIM[c.tipo] || c.tipo || "")}<small>${esc(c.estagio === "dispute" ? "em mediação" : c.motivo || "")}</small></td><td class="prod">${esc(c.itens || "")}</td>
      <td class="num">${c.total != null ? brl(c.total) : "—"}</td><td><span class="selo a">aberta</span>${c.acao ? `<br><small>${esc(ROT_ACAO[c.acao] || c.acao)}</small>` : ""}</td>
      <td class="num">${prazoTxt(c.prazo)}</td><td>${esc(ROT_DEV[c.devolucao_status] || c.devolucao_status || "—")}</td></tr>`).join("");
    const ids = new Set(A.map((c) => c.claim_id));
    const outras = C.filter((c) => !ids.has(c.claim_id)).map((c) => `<tr><td>${dataBr(c.criado_em)}</td><td class="sku">${esc(c.order_id || "")}${c.order_id ? `<small>${abrirLink(linkMlVenda(c.order_id), "abrir no ML")}</small>` : ""}</td>
      <td>${esc(ROT_CLAIM[c.tipo] || c.tipo || "")}<small>${esc(c.motivo || "")}</small></td><td class="prod">${esc(c.itens || "")}</td>
      <td class="num">${c.total != null ? brl(c.total) : "—"}</td>
      <td>${c.status === "opened" ? '<span class="selo a">aberta</span>' : '<span class="selo n">encerrada</span>'}${c.resolucao ? `<br><small>${esc(c.resolucao)}${c.beneficiado ? " · " + (c.beneficiado.includes("complainant") ? "a favor do comprador" : c.beneficiado.includes("respondent") ? "a seu favor" : esc(c.beneficiado)) : ""}</small>` : ""}</td>
      <td class="num">—</td><td>${esc(ROT_DEV[c.devolucao_status] || c.devolucao_status || "—")}${c.numero_tiny ? `<br><small>Tiny nº ${esc(c.numero_tiny)} · ${esc(c.situacao_tiny || "")}</small>` : ""}</td></tr>`).join("");
    $("t-cn-dev").innerHTML = `<tr><th>Aberta em</th><th>Pedido ML</th><th>Tipo</th><th>Itens</th><th class="num">Valor</th><th>Situação</th><th class="num">Prazo</th><th>Devolução</th></tr>` +
      (abertas + outras || `<tr><td colspan="8">Nenhuma reclamação no período.</td></tr>`);
    $("box-cn-div").classList.toggle("hidden", !D.length);
    $("t-cn-div").innerHTML = `<tr><th>Data</th><th>Pedido ML</th><th class="num">Valor</th><th>Tiny</th><th>Reclamação</th></tr>` +
      D.map((x) => `<tr><td>${dataBr(x.data)}</td><td class="sku">${esc(x.order_id)}<small>${abrirLink(linkMlVenda(x.order_id), "abrir no ML")}</small></td><td class="num">${brl(x.total)}</td>
        <td>nº ${esc(x.numero_tiny || "")}<br><small>${esc(x.situacao_tiny || "")}</small></td><td>${esc(x.claim || "—")}</td></tr>`).join("");
  } else if (CN.canal === "Amazon") {
    const R = d.reembolsos || [];
    $("cn-dev-titulo").textContent = "Reembolsos da Amazon";
    $("cn-dev-nota").textContent = "Reembolsos lançados pela Amazon no período da barra no topo (do relatório financeiro). As mensagens e reclamações dos compradores ficam no Seller Central: a Amazon não libera pela API.";
    $("t-cn-dev").innerHTML = `<tr><th>Data</th><th>Pedido</th><th>SKU</th><th class="num">Qtd</th><th class="num">Valor estornado</th><th class="num">Efeito no repasse</th></tr>` +
      (R.length ? R.map((r) => `<tr><td>${dataBr(r.data)}</td><td class="sku">${esc(r.pedido || "")}</td><td class="sku">${esc(r.sku || "")}</td>
        <td class="num">${r.qtd != null ? int(Math.abs(r.qtd)) : "—"}</td><td class="num">${brl(Math.abs(r.receita || 0))}</td><td class="num">${brl(r.liquido)}</td></tr>`).join("")
        : `<tr><td colspan="6">Nenhum reembolso no período.</td></tr>`);
  } else if (CN.canal === "Shopee" && d.shopee?.conectado) {
    const S = d.shopee, L = S.devolucoes || [];
    const ROT_SHP = { REQUESTED: "pedida pelo comprador", PROCESSING: "em andamento", JUDGING: "em análise da Shopee", SELLER_DISPUTE: "contestada por você",
      ACCEPTED: "aceita", CANCELLED: "cancelada", CLOSED: "encerrada" };
    const MOT_SHP = { NOT_RECEIPT: "não recebeu", WRONG_ITEM: "item errado", ITEM_WRONGDAMAGED: "errado/avariado", ITEM_DAMAGED: "avariado", DAMAGED: "avariado",
      PHYSICAL_DMG: "avaria física", FUNCTIONAL_DMG: "não funciona", DIFFERENT_DESCRIPTION: "diferente do anúncio", DIFF_DESC: "diferente do anúncio",
      ITEM_MISSING: "faltando item", INCOMPLETE: "incompleto", ITEM_FAKE: "falsificado", EXPECTATION_FAILED: "não atendeu à expectativa",
      CHANGE_MIND: "desistiu", MUTUAL_AGREE: "acordo com o vendedor", USED: "usado", OTHER: "outro", NONE: "—" };
    $("cn-dev-titulo").innerHTML = `Devoluções e reembolsos da Shopee ${abrirLink(linkShpDev(), "abrir no Seller Center")}`;
    $("cn-dev-nota").textContent = "Primeiro as abertas (com o prazo da Shopee para responder); depois as do período da barra no topo." + (S.atualizado ? ` Atualizado em ${dataHoraBr(S.atualizado)}.` : "");
    $("cn-dev-status").innerHTML = Object.entries(S.status || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="chip">${esc(ROT_SHP[k] || k)} <b>${int(v)}</b></span>`).join("");
    const prazoTxt = (p) => { if (!p) return "—"; const h = (new Date(p) - Date.now()) / 3600e3;
      return `<span class="selo ${h < 24 ? "r" : h < 72 ? "a" : "v"}">${h < 0 ? "vencido" : h < 48 ? `${Math.max(0, Math.round(h))} h` : `${Math.round(h / 24)} dias`}</span><br><small>${dataHoraBr(p)}</small>`; };
    $("t-cn-dev").innerHTML = `<tr><th>Aberta em</th><th>Pedido Shopee</th><th>Motivo</th><th>Itens</th><th class="num">Reembolso</th><th>Situação</th><th class="num">Prazo</th></tr>` +
      (L.length ? L.map((x) => `<tr${x.aberta ? ' class="destaque-linha"' : ""}><td>${dataBr(x.criado_em)}</td><td class="sku">${esc(x.order_sn || "")}${x.numero_tiny ? `<small>Tiny nº ${esc(x.numero_tiny)}</small>` : ""}${x.order_sn ? `<small>${abrirLink(linkShpDev(x.order_sn), "abrir no Seller Center")}</small>` : ""}</td>
        <td>${esc(MOT_SHP[x.motivo] || x.motivo || "")}${x.texto ? `<small>${esc(String(x.texto).slice(0, 120))}</small>` : ""}</td><td class="prod">${esc(x.itens || "")}</td>
        <td class="num">${x.valor != null ? brl(x.valor) : "—"}</td><td>${x.aberta ? '<span class="selo a">aberta</span>' : '<span class="selo n">encerrada</span>'}<br><small>${esc(ROT_SHP[x.status] || x.status || "")}</small></td>
        <td class="num">${x.aberta ? prazoTxt(x.prazo) : "—"}</td></tr>`).join("") : `<tr><td colspan="7">Nenhuma devolução no período.</td></tr>`);
  } else {
    $("cn-dev-titulo").textContent = "Devoluções e reclamações";
    $("cn-dev-nota").textContent = "";
    $("t-cn-dev").innerHTML = `<tr><td>${emAndamento(`Devoluções, reclamações e prazos de resposta de ${esc(CN.canal)} entram aqui quando a integração terminar.`)}</td></tr>`;
  }
}

function renderCnPerg() {
  const d = CN.dados;
  if (CN.canal !== "Mercado Livre") {
    $("cn-perg-nota").textContent = "";
    $("t-cn-perg").innerHTML = `<tr><td>${emAndamento(CN.canal === "Amazon"
      ? "A Amazon não libera as mensagens dos compradores pela API. Responda pelo Seller Central (Mensagens do comprador), no prazo de 24 h."
      : `As perguntas e o chat de ${esc(CN.canal)} entram aqui quando a integração terminar.`)}</td></tr>`;
    return;
  }
  const P = d.perguntas || [], R = d.perguntas_resp || {};
  $("cn-perg-nota").textContent = `Mais antigas primeiro. Quanto mais rápido responder, melhor para a conversão e a reputação.` +
    (R.qtd ? ` Últimos 7 dias: ${int(R.qtd)} respondidas, tempo médio de ${String(R.horas_media).replace(".", ",")} h.` : "") +
    (d.perguntas_atualizado ? ` Atualizado em ${dataHoraBr(d.perguntas_atualizado)}.` : " Aguardando a primeira leitura.");
  $("t-cn-perg").innerHTML = `<tr><th>Recebida</th><th class="num">Esperando</th><th>Anúncio</th><th>Pergunta</th><th></th></tr>` +
    (P.length ? P.map((p) => `<tr><td>${dataHoraBr(p.criada_em)}</td>
      <td class="num"><span class="selo ${p.horas >= 24 ? "r" : p.horas >= 6 ? "a" : "v"}">${p.horas >= 48 ? Math.round(p.horas / 24) + " dias" : String(Math.round(p.horas)) + " h"}</span></td>
      <td class="prod">${esc(p.titulo || "")}<small>${esc(p.item_id || "")}</small></td><td class="pergunta">${esc(p.texto || "")}</td>
      <td class="num"><a class="mini-link" href="${linkMl(p.item_id)}" target="_blank" rel="noopener">abrir anúncio ↗</a></td></tr>`).join("")
      : `<tr><td colspan="5">Nenhuma pergunta sem resposta. 👍</td></tr>`);
}

function renderCnQual() {
  const E = CN.dados.ml?.estoque || [];
  const disp = E.reduce((s, e) => s + Number(e.disponivel || 0), 0), ind = E.reduce((s, e) => s + Number(e.indisponivel || 0), 0);
  const parados = E.filter((e) => Number(e.disponivel) > 0 && !(Number(e.venda_dia) > 0));
  const excesso = E.filter((e) => e.cobertura_dias != null && e.cobertura_dias > 90);
  const rup = E.filter((e) => e.cobertura_dias != null && e.cobertura_dias <= 15 && Number(e.venda_dia) > 0);
  const pausados = E.filter((e) => e.ativo === false && Number(e.disponivel) > 0);
  const kpi = (rot, v, s, cls) => `<div class="card kpi"><span class="rot">${rot}</span><b class="${cls || ""}">${v}</b><small>${s}</small></div>`;
  $("cn-q-kpis").innerHTML = kpi("Unidades vendáveis", int(disp), `${E.filter((e) => e.disponivel > 0).length} SKUs`)
    + kpi("Indisponíveis", int(ind), disp + ind ? `${pctFmt(ind / (disp + ind))} do estoque no Full` : "", ind ? "desce" : "")
    + kpi("Parados (sem venda 30 d)", int(parados.length), `${int(parados.reduce((s, e) => s + Number(e.disponivel), 0))} unidades`, parados.length ? "alerta" : "")
    + kpi("Pausados com estoque", int(pausados.length), "anúncio pausado com unidades no Full", pausados.length ? "alerta" : "");
  const mot = {};
  E.forEach((e) => Object.entries(e.detalhe || {}).forEach(([k, v]) => { (mot[k] ||= { qtd: 0, skus: [] }); mot[k].qtd += Number(v); mot[k].skus.push(e.sku); }));
  $("t-cn-q-mot").innerHTML = `<tr><th>Motivo</th><th class="num">Unidades</th><th>SKUs</th></tr>` +
    (Object.keys(mot).length ? Object.entries(mot).sort((a, b) => b[1].qtd - a[1].qtd).map(([k, v]) => `<tr><td>${esc(ROT_INDISP[k] || k)}</td>
      <td class="num">${int(v.qtd)}</td><td class="sku">${esc(v.skus.slice(0, 8).join(", "))}${v.skus.length > 8 ? "…" : ""}</td></tr>`).join("")
      : `<tr><td colspan="3">Nenhuma unidade indisponível. 👍</td></tr>`);
  const tab = (L, vazio, col) => `<tr><th>SKU</th><th>Produto</th><th class="num">Disponível</th><th class="num">${col}</th></tr>` +
    (L.length ? L.map((e) => `<tr><td class="sku">${esc(e.sku || "—")}${e.ativo === false ? ' <span class="selo n">pausado</span>' : ""}</td><td class="prod">${esc(e.titulo || "")}</td>
      <td class="num">${int(e.disponivel)}</td><td class="num">${col === "Cobertura" ? seloCob(e.cobertura_dias, e.venda_dia) : Number(e.venda_dia || 0).toLocaleString("pt-BR")}</td></tr>`).join("")
      : `<tr><td colspan="4">${vazio}</td></tr>`);
  $("t-cn-q-rup").innerHTML = tab(rup, "Nenhum SKU perto de acabar. 👍", "Cobertura");
  $("t-cn-q-par").innerHTML = tab(parados.sort((a, b) => b.disponivel - a.disponivel), "Nenhum SKU parado. 👍", "Venda/dia");
  $("t-cn-q-exc").innerHTML = tab(excesso.sort((a, b) => b.cobertura_dias - a.cobertura_dias), "Nenhum excesso. 👍", "Cobertura");
}

$("cn-busca").addEventListener("input", () => CN.dados && renderCnEstoque());
$("cn-csv").addEventListener("click", () => {
  if (!CN.dados) return;
  const L = cnLinhasEstoque().length ? cnLinhasEstoque() : (CN.dados.estoque_tiny || []).map((e) => ({ ...e, disponivel: e.saldo }));
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const linhas = [["SKU", "Produto", "Disponivel", "Indisponivel", "Venda dia", "Cobertura dias"].join(";")]
    .concat(L.map((e) => [e.sku, `"${String(e.nome || "").replace(/"/g, '""')}"`, e.disponivel ?? "", e.indisponivel ?? "", f(e.venda_dia), e.cobertura_dias ?? ""].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `estoque_${CANAIS[CN.canal].curto}.csv`; a.click();
});

/* ---------- Simulação de precificação ---------- */
// Mesmas fórmulas de calcular_margem (por unidade): ICMS = preço × alíq. interna da UF; crédito ICMS = custo × ICMS da NF;
// PIS/COFINS sobre o preço; CBS/IBS sobre o preço sem ICMS e sem CBS/IBS; crédito CBS sobre o custo (se a regra tiver); IPI débito/crédito só importado com IPI ativo.
// Cada canal tem seus próprios preço (opcional), comissão %, taxa fixa, frete e Ads % (simulacoes.canais).
const PC = { lista: [], atual: null, par: null, sujo: false, canal: "Mercado Livre" };
const PC_CANAIS = ["Mercado Livre", "Amazon", "Shopee", "TikTok Shop"];
const PC_CAMPOS = [["preco", "n", "Preço R$"], ["comissao_pct", "p", "Comissão %"], ["taxa_fixa", "n", "Taxa fixa R$"], ["frete", "n", "Frete R$"], ["ads_pct", "p", "Ads %"], ["nota27_pct", "p", "Nota 2027 %"]];
// Nota 2027: frete por fora + juros do comprador (% do preço) que passam a entrar na nota. Vazio = média real do canal na faixa de preço.
const PC_FAIXA = (p) => (p < 30 ? "1" : p < 50 ? "2" : p < 79 ? "3" : p < 150 ? "4" : "5");
const PC_FAIXA_ROT = { 1: "até R$ 30", 2: "R$ 30–50", 3: "R$ 50–79", 4: "R$ 79–150", 5: "R$ 150+" };
function pcAcrMedia(canal, preco) {
  if (canal === "TikTok Shop") return null; // sem integração: o Tiny não traz frete/juros do comprador
  const a = PC.par?.acrescimos?.[canal]; if (!a) return null;
  const fx = PC_FAIXA(Number(preco) || 0), b = a.faixas?.[fx];
  const usa = b && b.pedidos >= 30 ? b : a.total;
  if (!usa || !usa.pedidos) return null;
  // Shopee (regra da NF-e 2027): descontos pagos pela Shopee (cupom, Pix, rebate) reduzem a nota, até o limite da comissão + taxa de serviço
  return { pct: (Number(usa.frete_pct) || 0) + (Number(usa.juros_pct) || 0) - (Number(usa.desc_pct) || 0), frete: Number(usa.frete_pct) || 0, juros: Number(usa.juros_pct) || 0, desc: Number(usa.desc_pct) || 0,
           rot: usa === b ? PC_FAIXA_ROT[fx] : "todas as faixas", pedidos: usa.pedidos };
}
const UFS = ["AC","AL","AM","AP","BA","CE","DF","ES","GO","MA","MG","MS","MT","PA","PB","PE","PI","PR","RJ","RN","RO","RR","RS","SC","SE","SP","TO"];
const pcNum = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return isFinite(v) ? v : null; };
const pcFmtN = (v) => (v == null ? "" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 }));
const pcFmtP = (v) => (v == null ? "" : (Number(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }));
const pcCls = (mc) => (mc == null ? "" : mc < 0 ? "desce" : mc < 0.08 ? "alerta" : mc >= 0.15 ? "sobe" : "");

async function carregarSimul() {
  const [p, l] = await Promise.all([PC.par ? { data: PC.par } : sb.rpc("sim_parametros"),
    sb.from("simulacoes").select("*").order("atualizado_em", { ascending: false })]);
  if (p.error) return ($("pc-msg").textContent = "Erro ao carregar parâmetros: " + p.error.message);
  if (l.error) return ($("pc-msg").textContent = "Erro ao carregar simulações: " + l.error.message);
  PC.par = p.data; PC.lista = l.data || [];
  if (!$("pc-form-pronto")) pcMontar();
  if (PC.atual?.id) PC.atual = PC.lista.find((s) => s.id === PC.atual.id) || null;
  if (!PC.atual) pcAbrir(PC.lista[0] || pcVazia());
  pcListar();
}

// médias reais do canal (90 dias) para preencher os campos
function pcMedias(canal) {
  const m = PC.par?.canais?.[canal];
  return m ? { comissao_pct: m.comissao_pct, frete: m.frete_pedido, ads_pct: m.ads_pct ?? 0 } : {};
}
function pcVazia() {
  const canais = {}; PC_CANAIS.forEach((c) => (canais[c] = pcMedias(c)));
  return { nome: "", origem: "NACIONAL", canal: "Mercado Livre", uf: "MEDIA", aliq_icms_nf: 0.18, mc_alvo: 0.15, canais };
}
function pcCampo(c) { return document.querySelector(`#aba-simul [data-c="${c}"]`); }

function pcMontar() {
  const marca = document.createElement("i"); marca.id = "pc-form-pronto"; marca.hidden = true; $("aba-simul").append(marca);
  pcCampo("uf").innerHTML = `<option value="MEDIA">Média do canal</option>` + UFS.map((u) => `<option>${u}</option>`).join("");
  $("pc-ncms").innerHTML = Object.entries(PC.par.ipi || {}).map(([n, a]) => `<option value="${n}">IPI ${pcFmtP(a)}%</option>`).join("");
  document.querySelectorAll("#aba-simul [data-c]").forEach((el) => el.addEventListener("input", () => { PC.sujo = true; pcCalcular(); }));
  // tabela de canais: linhas fixas com campos editáveis; os resultados são reescritos a cada digitação
  $("pc-canais").innerHTML = `<tr><th>Canal</th>${PC_CAMPOS.map(([, , r]) => `<th class="num">${r}</th>`).join("")}<th class="num">Margem hoje</th><th class="num">Margem 2027</th><th class="num" data-alvo-tit>Preço p/ alvo</th></tr>` +
    PC_CANAIS.map((c) => `<tr data-canal="${esc(c)}"><td><button class="pc-cn" data-ver="${esc(c)}"><span class="bola" style="background:${cor(c)}"></span>${esc(c === "TikTok Shop" ? "TikTok" : c)}</button></td>
      ${PC_CAMPOS.map(([k, t]) => `<td class="num"><input data-cn="${esc(c)}" data-k="${k}" data-t="${t}" inputmode="decimal"><small data-media="${k}"></small></td>`).join("")}
      <td class="num" data-r="h"></td><td class="num" data-r="n"></td><td class="num" data-r="a"></td></tr>`).join("");
  $("pc-canais").querySelectorAll("[data-cn]").forEach((el) => el.addEventListener("input", () => { PC.sujo = true; pcCalcular(); }));
  $("pc-canais").querySelectorAll("[data-ver]").forEach((b) => b.addEventListener("click", () => { PC.canal = b.dataset.ver; PC.sujo = PC.sujo || (PC.atual?.canal !== PC.canal); pcCalcular(); }));
  $("pc-nova").addEventListener("click", () => { if (pcDescartar()) { pcAbrir(pcVazia()); pcCampo("nome").focus(); } });
  $("pc-salvar").addEventListener("click", pcSalvar);
  $("pc-dup").addEventListener("click", () => { const s = pcLer(); delete s.id; s.nome = (s.nome || "Simulação") + " (cópia)"; pcAbrir(s); PC.sujo = true; $("pc-msg").textContent = "Cópia criada: ajuste e clique em Salvar."; });
  $("pc-del").addEventListener("click", pcExcluir);
  $("pc-medias").addEventListener("click", () => {
    PC_CANAIS.forEach((c) => { const m = pcMedias(c);
      ["comissao_pct", "frete", "ads_pct"].forEach((k) => { const el = pcInp(c, k); if (el && el.value.trim() === "" && m[k] != null) el.value = k.endsWith("pct") ? pcFmtP(m[k]) : pcFmtN(m[k]); }); });
    PC.sujo = true; pcCalcular();
  });
  $("pc-busca").addEventListener("input", pcListar);
  window.EH_ADMIN || document.querySelectorAll("#aba-simul input, #aba-simul select").forEach((el) => { if (el.id !== "pc-busca") el.disabled = true; });
}
const pcInp = (c, k) => $("pc-canais").querySelector(`[data-cn="${CSS.escape(c)}"][data-k="${k}"]`);

function pcDescartar() { return !PC.sujo || confirm("Há alterações não salvas nesta simulação. Descartar?"); }

function pcAbrir(s) {
  s = { ...s, canais: { ...(s.canais || {}) } };
  // simulações antigas (antes da tabela por canal): campos soltos viram o canal delas
  if (!Object.keys(s.canais).length && (s.comissao_pct != null || s.frete != null || s.ads_pct != null || s.taxa_fixa != null))
    s.canais[s.canal || "Mercado Livre"] = { comissao_pct: s.comissao_pct, taxa_fixa: s.taxa_fixa, frete: s.frete, ads_pct: s.ads_pct };
  PC_CANAIS.forEach((c) => { if (!(c in s.canais)) s.canais[c] = pcMedias(c); }); // canal nunca preenchido: começa pelas médias reais
  PC.atual = s; PC.sujo = false; PC.canal = PC_CANAIS.includes(s.canal) ? s.canal : "Mercado Livre";
  document.querySelectorAll("#aba-simul [data-c]").forEach((el) => {
    const v = s[el.dataset.c];
    el.value = el.dataset.t === "p" ? pcFmtP(v) : el.dataset.t === "n" ? pcFmtN(v) : (v ?? (el.tagName === "SELECT" ? el.options[0].value : ""));
  });
  PC_CANAIS.forEach((c) => PC_CAMPOS.forEach(([k, t]) => { const v = s.canais[c]?.[k]; pcInp(c, k).value = t === "p" ? pcFmtP(v) : pcFmtN(v); }));
  $("pc-tit").textContent = s.id ? s.nome : "Nova simulação";
  $("pc-del").classList.toggle("hidden", !s.id); $("pc-dup").classList.toggle("hidden", !s.id);
  $("pc-msg").textContent = ""; pcListar(); pcCalcular();
}

function pcLer() {
  const s = { ...(PC.atual?.id ? { id: PC.atual.id } : {}) };
  const ler = (el) => (el.dataset.t === "n" ? pcNum(el.value) : el.dataset.t === "p" ? (pcNum(el.value) == null ? null : pcNum(el.value) / 100) : (el.value.trim() || null));
  document.querySelectorAll("#aba-simul [data-c]").forEach((el) => (s[el.dataset.c] = ler(el)));
  s.origem ||= "NACIONAL"; s.uf ||= "MEDIA"; s.canal = PC.canal;
  s.canais = {};
  PC_CANAIS.forEach((c) => { const o = {}; PC_CAMPOS.forEach(([k]) => { const v = ler(pcInp(c, k)); if (v != null) o[k] = v; }); s.canais[c] = o; });
  // colunas antigas espelham o canal em destaque (compatibilidade)
  const d = s.canais[s.canal] || {};
  Object.assign(s, { comissao_pct: d.comissao_pct ?? null, taxa_fixa: d.taxa_fixa ?? null, frete: d.frete ?? null, ads_pct: d.ads_pct ?? null });
  return s;
}

function pcFiscal(ano) { // "hoje" = vigência atual; "2027" = a primeira vigência de 2027 em diante
  const F = PC.par.fiscal || [], hoje = PC.par.hoje;
  if (ano === "hoje") return F.filter((f) => f.vigencia_inicio <= hoje).slice(-1)[0] || F[0];
  return F.find((f) => f.vigencia_inicio >= "2027-01-01") || null;
}

// conta de uma unidade num canal; o preço pode ser passado à parte (para achar o preço da margem alvo)
function pcConta(s, f, canal, preco) {
  const m = PC.par.canais?.[canal] || {}, k = s.canais?.[canal] || {};
  const P = Number(preco ?? (k.preco ?? s.preco)) || 0, custo = Number(s.custo_nf) || 0;
  const aliqIpi = s.aliq_ipi ?? PC.par.ipi?.[String(s.ncm || "").replace(/\D/g, "")] ?? 0;
  const aliqDest = s.uf && s.uf !== "MEDIA" ? (PC.par.uf?.[s.uf] ?? 0.18) : (m.icms_ef ?? 0.18);
  const imp = s.origem === "IMPORTADO" && f.ipi_ativo;
  const c = {
    preco: P, custo,
    icms: P * aliqDest, cred_icms: custo * (s.aliq_icms_nf ?? 0),
    pis: P * f.pis, cofins: P * f.cofins,
    // CBS/IBS por fora: o preço já contém os dois e o ICMS sai da base (LC 214, art. 12)
    cbs: P * (1 - aliqDest) * f.cbs / (1 + f.cbs + f.ibs), ibs: P * (1 - aliqDest) * f.ibs / (1 + f.cbs + f.ibs),
    cred_cbs: f.credito_cbs_custo ? custo * (1 - (s.aliq_icms_nf ?? 0)) * (f.cbs + f.ibs) / (1 + f.cbs + f.ibs) : 0,
    ipi_deb: imp ? P * aliqIpi : 0, ipi_cred: imp ? custo * aliqIpi : 0,
    comissao: P * (k.comissao_pct ?? 0) + (Number(k.taxa_fixa) || 0),
    frete: Number(k.frete) || 0, ads: P * (k.ads_pct ?? 0),
    outros: Number(s.outros) || 0, aliqDest, aliqIpi,
  };
  // 2027: frete por fora + juros do comprador entram na nota → imposto da venda também sobre eles (faixa pelo preço da simulação, não pelo P de teste)
  const e27 = f && f.vigencia_inicio >= "2027-01-01";
  c.acr_pct = e27 ? (k.nota27_pct ?? pcAcrMedia(canal, Number(k.preco ?? s.preco) || P)?.pct ?? 0) : 0;
  c.nota27 = P * c.acr_pct * (aliqDest + f.pis + f.cofins + (1 - aliqDest) * (f.cbs + f.ibs) / (1 + f.cbs + f.ibs) + (imp ? aliqIpi : 0));
  c.impostos = c.icms - c.cred_icms + c.pis + c.cofins + c.cbs + c.ibs - c.cred_cbs + c.ipi_deb - c.ipi_cred + c.nota27;
  // Lucro Real 2027: crédito de CBS/IBS sobre tarifas, frete e Ads (o valor cobrado já contém a CBS)
  c.cred_canal = f.credito_cbs_custo ? (c.comissao + c.frete + c.ads) * (f.cbs + f.ibs) / (1 + f.cbs + f.ibs) : 0;
  c.margem = P - custo - c.impostos - c.comissao - c.frete - c.ads - c.outros + c.cred_canal;
  c.mc = P > 0 ? c.margem / P : null;
  return c;
}
// margem é linear no preço: margem(P) = a·P − b → preço para margem alvo m = b / (a − m)
function pcPrecoPara(s, f, alvo, canal) {
  const m0 = pcConta(s, f, canal, 0).margem, m1 = pcConta(s, f, canal, 100).margem;
  const a = (m1 - m0) / 100, b = -m0;
  return a - alvo > 0.0001 ? b / (a - alvo) : null;
}

function pcDicas(s) {
  const h = (k, t) => { const el = document.querySelector(`#aba-simul [data-h="${k}"]`); if (el) el.textContent = t || ""; };
  h("uf", s.uf === "MEDIA" ? "ICMS médio de cada canal" : `ICMS interno ${s.uf}: ${pcFmtP(PC.par.uf?.[s.uf] ?? 0.18)}%`);
  const ipiNcm = PC.par.ipi?.[String(s.ncm || "").replace(/\D/g, "")];
  h("ipi", s.origem !== "IMPORTADO" ? "só para importado" : s.aliq_ipi == null ? (ipiNcm != null ? `pelo NCM: ${pcFmtP(ipiNcm)}%` : "NCM sem IPI cadastrado: 0%") : "");
  PC_CANAIS.forEach((c) => {
    const m = PC.par.canais?.[c], tr = $("pc-canais").querySelector(`tr[data-canal="${CSS.escape(c)}"]`);
    const set = (k, t) => (tr.querySelector(`[data-media="${k}"]`).textContent = t);
    set("preco", ""); set("taxa_fixa", "");
    set("comissao_pct", m?.comissao_pct != null ? `média ${pcFmtP(m.comissao_pct)}%` : "sem média");
    set("frete", m?.frete_pedido != null ? `média R$ ${pcFmtN(m.frete_pedido)}` : "sem média");
    set("ads_pct", m?.ads_pct != null ? `média ${pcFmtP(m.ads_pct)}%` : "sem média");
    const am = pcAcrMedia(c, Number(s.canais?.[c]?.preco ?? s.preco) || 0);
    set("nota27_pct", am ? `média ${pcFmtP(am.pct)}% (${am.rot})` : "sem dados (preencha)");
    const ni = pcInp(c, "nota27_pct"); ni.placeholder = am ? pcFmtP(am.pct) : "0";
    ni.title = am ? `Frete por fora ${pcFmtP(am.frete)}% + juros/taxa ${pcFmtP(am.juros)}% do preço, média dos últimos 90 dias em ${am.pedidos} pedidos (${am.rot}). Vazio = usa essa média.` : "Sem pedidos do canal nos últimos 90 dias.";
    const pi = pcInp(c, "preco"); pi.placeholder = s.preco ? pcFmtN(s.preco) : "0,00";
  });
}

function pcCalcular() {
  if (!PC.par) return;
  const s = pcLer(), fh = pcFiscal("hoje"), f27 = pcFiscal("2027"), alvo = s.mc_alvo ?? 0.15, cn = PC.canal;
  pcDicas(s);
  const temCusto = Number(s.custo_nf) > 0;
  // tabela de canais
  $("pc-canais").querySelector("[data-alvo-tit]").textContent = `Preço p/ ${pctFmt(alvo)}`;
  PC_CANAIS.forEach((c) => {
    const tr = $("pc-canais").querySelector(`tr[data-canal="${CSS.escape(c)}"]`);
    tr.classList.toggle("destaque-linha", c === cn);
    const h = pcConta(s, fh, c), n = f27 ? pcConta(s, f27, c) : null, pa = temCusto ? pcPrecoPara(s, fh, alvo, c) : null;
    const ok = temCusto && h.preco > 0;
    tr.querySelector('[data-r="h"]').innerHTML = ok ? `<span class="${pcCls(h.mc)}">${pctFmt(h.mc)}</span><small>${brl(h.margem)}</small>` : "—";
    tr.querySelector('[data-r="n"]').innerHTML = ok && n ? `<span class="${pcCls(n.mc)}">${pctFmt(n.mc)}</span><small>${brl(n.margem)}</small>` : "—";
    tr.querySelector('[data-r="a"]').textContent = pa ? brl(pa) : "—";
  });
  // resultado detalhado do canal em destaque
  const H = pcConta(s, fh, cn), N = f27 ? pcConta(s, f27, cn) : null;
  const pMinH = temCusto ? pcPrecoPara(s, fh, 0, cn) : null, pAlvoH = temCusto ? pcPrecoPara(s, fh, alvo, cn) : null;
  const pAlvoN = temCusto && f27 ? pcPrecoPara(s, f27, alvo, cn) : null;
  const temPreco = H.preco > 0 && temCusto;
  $("pc-res-tit").textContent = `Resultado por unidade · ${cn === "TikTok Shop" ? "TikTok" : cn}`;
  $("pc-kpis").innerHTML =
      `<div class="card kpi destaque"><span class="rot">Margem hoje</span><b class="${pcCls(H.mc)}">${temPreco ? pctFmt(H.mc) : "—"}</b><small>${temPreco ? brl(H.margem) + " por unidade" : "informe custo e preço"}</small></div>`
    + `<div class="card kpi"><span class="rot">Margem em 2027</span><b class="${pcCls(N?.mc)}">${temPreco && N ? pctFmt(N.mc) : "—"}</b><small>${temPreco && N ? brl(N.margem) + " por unidade" : ""}</small></div>`
    + `<div class="card kpi"><span class="rot">Preço p/ margem ${pctFmt(alvo)}</span><b>${pAlvoH ? brl(pAlvoH) : "—"}</b><small>hoje · em 2027: ${pAlvoN ? brl(pAlvoN) : "—"}</small></div>`
    + `<div class="card kpi"><span class="rot">Preço mínimo (margem 0)</span><b>${pMinH ? brl(pMinH) : "—"}</b><small>${pAlvoH && temCusto ? "markup " + (pAlvoH / Number(s.custo_nf)).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "× o custo p/ o alvo" : ""}</small></div>`;
  const val = (c, k) => (typeof k === "function" ? k(c) : c[k]);
  const lin = (rot, k, neg = true, sub = false) => {
    const cel = (c) => { if (!temPreco || !c) return "—"; const v = val(c, k); return (neg && v ? "− " : "") + brl(Math.abs(v)); };
    return `<tr class="${sub ? "sub" : ""}"><td>${rot}</td><td class="num">${cel(H)}</td><td class="num">${cel(N)}</td></tr>`;
  };
  const cred = (rot, k) => { const cel = (c) => (temPreco && c && c[k] ? "+ " + brl(c[k]) : "—");
    return `<tr class="sub"><td>${rot}</td><td class="num">${cel(H)}</td><td class="num">${cel(N)}</td></tr>`; };
  $("pc-conta").innerHTML = `<tr><th></th><th class="num">Hoje (${esc(fh?.regime || "")})</th><th class="num">2027 (${esc(f27?.regime || "—")})</th></tr>`
    + `<tr><td><b>Preço de venda</b></td><td class="num"><b>${temPreco ? brl(H.preco) : "—"}</b></td><td class="num"><b>${temPreco && N ? brl(N.preco) : "—"}</b></td></tr>`
    + lin("Custo do produto", "custo")
    + lin("Impostos líquidos", "impostos")
    + lin(`&nbsp;&nbsp;ICMS da venda (${pcFmtP(H.aliqDest)}%)`, "icms", true, true)
    + cred("&nbsp;&nbsp;Crédito de ICMS da compra", "cred_icms")
    + lin("&nbsp;&nbsp;PIS + COFINS", (c) => c.pis + c.cofins, true, true)
    + lin("&nbsp;&nbsp;CBS + IBS", (c) => c.cbs + c.ibs, true, true)
    + cred("&nbsp;&nbsp;Crédito de CBS da compra", "cred_cbs")
    + (s.origem === "IMPORTADO" ? lin(`&nbsp;&nbsp;IPI na venda (${pcFmtP(H.aliqIpi)}%)`, "ipi_deb", true, true) + cred("&nbsp;&nbsp;Crédito de IPI da compra", "ipi_cred") : "")
    + `<tr class="sub"><td>&nbsp;&nbsp;Imposto sobre frete/juros do comprador${cn === "Shopee" ? " menos descontos da Shopee" : ""} (nota 2027${N && N.acr_pct ? ": " + pcFmtP(N.acr_pct) + "% do preço" : ""})</td><td class="num">—</td><td class="num">${temPreco && N && N.nota27 ? (N.nota27 > 0 ? "− " + brl(N.nota27) : "+ " + brl(-N.nota27)) : "—"}</td></tr>`
    + lin("Comissão e tarifas do canal", "comissao")
    + lin("Frete", "frete") + lin("Ads", "ads") + lin("Outros custos", "outros")
    + cred("Crédito de CBS sobre tarifas, frete e Ads", "cred_canal")
    + `<tr class="total"><td><b>Margem de contribuição</b></td><td class="num"><b class="${pcCls(H.mc)}">${temPreco ? brl(H.margem) + " · " + pctFmt(H.mc) : "—"}</b></td><td class="num"><b class="${pcCls(N?.mc)}">${temPreco && N ? brl(N.margem) + " · " + pctFmt(N.mc) : "—"}</b></td></tr>`;
}

function pcListar() {
  const q = $("pc-busca").value.trim().toLowerCase(), fh = PC.par && pcFiscal("hoje");
  const L = PC.lista.filter((s) => !q || (s.nome + " " + (s.fornecedor || "")).toLowerCase().includes(q));
  $("pc-itens").innerHTML = L.length ? L.map((s) => {
    const cn = s.canal || "Mercado Livre", k = s.canais?.[cn] || { comissao_pct: s.comissao_pct, taxa_fixa: s.taxa_fixa, frete: s.frete, ads_pct: s.ads_pct };
    const preco = k.preco ?? s.preco;
    const c = fh && Number(preco) > 0 && Number(s.custo_nf) > 0 ? pcConta({ ...s, canais: { [cn]: k } }, fh, cn) : null;
    return `<button class="pc-item${PC.atual?.id === s.id ? " ativo" : ""}" data-id="${s.id}"><b>${esc(s.nome)}</b>
      <small>${esc(cn === "TikTok Shop" ? "TikTok" : cn)}${preco ? " · " + brl(preco) : ""}${s.fornecedor ? " · " + esc(s.fornecedor) : ""}</small>
      <span class="${c ? pcCls(c.mc) : ""}">${c ? pctFmt(c.mc) : "—"}</span></button>`;
  }).join("") : `<p class="nota">${PC.lista.length ? "Nada encontrado." : "Nenhuma simulação salva ainda."}</p>`;
  $("pc-itens").querySelectorAll("[data-id]").forEach((b) => b.addEventListener("click", () => {
    if (pcDescartar()) pcAbrir(PC.lista.find((s) => String(s.id) === b.dataset.id));
  }));
}

async function pcSalvar() {
  const s = pcLer();
  if (!s.nome) return ($("pc-msg").textContent = "Dê um nome à simulação.");
  s.atualizado_em = new Date().toISOString();
  const b = $("pc-salvar"); b.disabled = true; b.textContent = "Salvando…";
  const r = s.id ? await sb.from("simulacoes").update(s).eq("id", s.id).select().single() : await sb.from("simulacoes").insert(s).select().single();
  b.disabled = false; b.textContent = "Salvar";
  if (r.error) return ($("pc-msg").textContent = "Erro ao salvar: " + r.error.message);
  PC.atual = r.data; PC.sujo = false; $("pc-tit").textContent = r.data.nome;
  $("pc-msg").textContent = "✔ Simulação salva."; $("pc-msg").className = "nota ok-flash";
  carregarSimul();
}

async function pcExcluir() {
  if (!PC.atual?.id || !confirm(`Excluir a simulação "${PC.atual.nome}"?`)) return;
  const { error } = await sb.from("simulacoes").delete().eq("id", PC.atual.id);
  if (error) return ($("pc-msg").textContent = "Erro ao excluir: " + error.message);
  PC.atual = null; PC.sujo = false; carregarSimul();
}

/* ---------- Curva ABC (Painel geral e abas de canal) ---------- */
// A = SKUs que somam os primeiros 80% · B = até 95% · C = últimos 5%. Margem: N = negativa, S = sem custo.
const ABC = { painel: { curva: "fat", classe: "", busca: "", dados: null }, canal: { curva: "fat", classe: "", busca: "", dados: null } };
// "Por produto-base": kits cadastrados são desmontados nos componentes e espelhos do Tiny somam no produto real. Lembrado no navegador.
let ABC_BASE = false;
try { ABC_BASE = localStorage.getItem("balsam_abc_base") === "1"; } catch (e) { /* sem storage */ }
const ABC_CURVAS = { fat: "Faturamento", qtd: "Unidades", margem: "Margem" };
const ABC_CHAVE = { fat: "abc_fat", qtd: "abc_qtd", margem: "abc_margem" };
const ABC_SELO = { A: "v", B: "a", C: "n", N: "r", S: "n" };
const ABC_ROT = { A: "A", B: "B", C: "C", N: "Neg.", S: "s/ custo" };
const abcSelo = (c) => `<span class="selo ${ABC_SELO[c] || "n"} abc-l">${ABC_ROT[c] || c}</span>`;

function abcEsqueleto(id) {
  const geral = id === "painel";
  $("abc-" + id).innerHTML = `
    <div class="card">
      <div class="linha-titulo"><h2>Curva ABC${geral ? " · todos os canais" : ""}</h2>
        <div class="acoes">
          <div class="seg" data-abc-modo title="Por produto-base: kits e variações somam no produto real que vai dentro deles"><button data-m="0">Por SKU vendido</button><button data-m="1">Por produto-base</button></div>
          <div class="seg" data-abc-curva>${Object.entries(ABC_CURVAS).map(([k, v]) => `<button data-c="${k}">${v}</button>`).join("")}</div>
          <input data-abc-busca placeholder="Buscar SKU ou produto…"><button data-abc-csv class="sec">Exportar CSV</button></div></div>
      <p class="nota" data-abc-nota></p>
      <div class="abc-res" data-abc-res></div>
      <div class="kpis abc-kpis" data-abc-kpis></div>
    </div>
    <div class="card">
      <div class="linha-titulo"><h2 data-abc-tit>SKUs</h2><div class="chips" data-abc-filtro></div></div>
      <div class="rolagem alta"><table class="tabela" data-abc-tab></table></div>
    </div>
    <div class="grid-2 cn-grid">
      <div class="card"><h2>Vende muito, lucra pouco</h2><p class="nota">Curva A em faturamento e C ou negativa em margem: revisar preço, custo, frete ou anúncio.</p><div class="rolagem"><table class="tabela" data-abc-alerta></table></div></div>
      <div class="card"><h2>Pararam de vender</h2><p class="nota">Venderam no período anterior (mesmo nº de dias) e nada neste${geral ? "" : " canal"}. Ver estoque, anúncio pausado ou preço.</p><div class="rolagem"><table class="tabela" data-abc-parou></table></div></div>
    </div>
    <div class="card hidden" data-abc-nd-card>
      <div class="linha-titulo"><h2>Kits que não foram desmontados</h2><button class="sec" data-abc-ir-kits>Abrir Kits e variações</button></div>
      <p class="nota">Vendidos no período, mas sem composição em Produto → Cadastro, custos e tags → Kits e variações. Por isso aparecem como SKU próprio na visão por produto-base. Cadastre a composição para somarem no produto certo.</p>
      <div class="rolagem"><table class="tabela" data-abc-nd></table></div>
    </div>
    ${geral ? `<div class="card" data-abc-par-card>
      <div class="linha-titulo"><h2 data-abc-par-tit>Estoque parado</h2><button class="sec" data-abc-par-csv>Exportar CSV</button></div>
      <p class="nota">Só produtos com estoque físico no Tiny e nenhuma venda no período em nenhum canal, nem direta, nem dentro de kit. Kits e variações de quantidade ficam de fora porque o saldo deles é calculado pelo Tiny a partir do produto real.</p>
      <div class="rolagem alta"><table class="tabela" data-abc-par></table></div>
    </div>` : ""}`;
  const q = (s) => $("abc-" + id).querySelector(s);
  q("[data-abc-curva]").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { ABC[id].curva = b.dataset.c; ABC[id].classe = ""; abcRender(id); }));
  q("[data-abc-busca]").addEventListener("input", (e) => { ABC[id].busca = e.target.value; abcTabela(id); });
  q("[data-abc-csv]").addEventListener("click", () => abcCsv(id));
  q("[data-abc-modo]").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    const novo = b.dataset.m === "1"; if (novo === ABC_BASE) return;
    ABC_BASE = novo; try { localStorage.setItem("balsam_abc_base", novo ? "1" : "0"); } catch (e) { /* sem storage */ }
    ABC[id].classe = "";
    ["painel", "canal"].forEach((k) => { if (ABC[k].carregado) abcCarregar(k, ABC[k].canalAtual, () => true); });
  }));
  q("[data-abc-ir-kits]").addEventListener("click", () => trocarAba("custos"));
  if (geral) q("[data-abc-par-csv]").addEventListener("click", () => abcParadosCsv());
}

async function abcCarregar(id, canal, valido) {
  if (!$("abc-" + id).firstElementChild) abcEsqueleto(id);
  ABC[id].canalAtual = canal; ABC[id].carregado = true;
  $("abc-" + id).querySelectorAll("[data-abc-modo] button").forEach((b) => b.classList.toggle("ativo", (b.dataset.m === "1") === ABC_BASE));
  const { data, error } = await sb.rpc("curva_abc", { p_de: $("de").value || null, p_ate: $("ate").value || null, p_canal: canal, p_base: ABC_BASE });
  if (!valido()) return;
  if (error) { $("abc-" + id).querySelector("[data-abc-nota]").innerHTML = `<span class="desce">Erro na curva ABC: ${esc(error.message)}</span>`; return; }
  ABC[id].dados = data; abcRender(id);
}

function abcRender(id) {
  const st = ABC[id], d = st.dados, raiz = $("abc-" + id), q = (s) => raiz.querySelector(s);
  if (!d) return;
  const T = d.totais || {}, R = d.resumo || {}, C = d.concentracao || {}, I = d.itens || [];
  q("[data-abc-curva]").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.c === st.curva));
  const f = (x) => new Date(x + "T12:00").toLocaleDateString("pt-BR");
  q("[data-abc-modo]").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", (b.dataset.m === "1") === !!d.base));
  q("[data-abc-nota]").innerHTML = `${f(d.periodo.de)} a ${f(d.periodo.ate)} · <b>A</b> = SKUs que somam os primeiros 80% · <b>B</b> = até 95% · <b>C</b> = últimos 5%. ` +
    (d.base ? `<b>Por produto-base:</b> cada kit cadastrado é desmontado nos componentes (unidades × quantidade no kit; faturamento e margem divididos pelo custo de cada componente) e variações com o mesmo estoque somam no produto real. ${brl(T.fat_via_kit || 0)} do faturamento veio de kits. Total igual ao da visão por SKU.`
            : "Kits e variações contam como SKU próprio (troque para <b>Por produto-base</b> para somar no produto que vai dentro).") + " Margem sem os SKUs sem custo.";
  // resumo das 3 curvas
  const totCurva = { fat: Number(T.fat) || 0, qtd: Number(T.qtd) || 0, margem: (R.margem ? ["A", "B", "C"].reduce((s, k) => s + Number(R.margem[k]?.valor || 0), 0) : 0) };
  const fmtV = (c, v) => (c === "qtd" ? int(v) + " un." : brl(v));
  q("[data-abc-res]").innerHTML = Object.keys(ABC_CURVAS).map((c) => {
    const r = R[c] || {}, classes = c === "margem" ? ["A", "B", "C", "N", "S"] : ["A", "B", "C"];
    const barra = ["A", "B", "C"].map((k) => { const p = totCurva[c] ? Number(r[k]?.valor || 0) / totCurva[c] * 100 : 0;
      return p > 0 ? `<i class="abc-b ${k}" style="width:${p}%"></i>` : ""; }).join("");
    const linhas = classes.filter((k) => r[k]).map((k) => {
      const v = Number(r[k].valor || 0), p = ["A", "B", "C"].includes(k) && totCurva[c] ? ` · ${pctFmt(v / totCurva[c])}` : "";
      return `<button class="abc-lin${st.curva === c && st.classe === k ? " ativo" : ""}" data-c="${c}" data-k="${k}">${abcSelo(k)}<span>${int(r[k].skus)} SKU${r[k].skus > 1 ? "s" : ""} · ${pctFmt(r[k].skus / (T.skus || 1))}</span><b>${fmtV(c, v)}${p}</b></button>`;
    }).join("");
    return `<div class="abc-curva${st.curva === c ? " ativo" : ""}"><h3>${ABC_CURVAS[c]}</h3><div class="abc-barra">${barra}</div>${linhas || '<small class="nota">sem dados</small>'}</div>`;
  }).join("");
  q("[data-abc-res]").querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => {
    const mesmo = st.curva === b.dataset.c && st.classe === b.dataset.k;
    st.curva = b.dataset.c; st.classe = mesmo ? "" : b.dataset.k; abcRender(id);
  }));
  // KPIs extras
  const alerta = I.filter((x) => x.abc_fat === "A" && (x.abc_margem === "C" || x.abc_margem === "N"));
  const semCusto = I.filter((x) => x.abc_margem === "S");
  const semCustoFat = semCusto.reduce((s, x) => s + Number(x.fat || 0), 0);
  const kpi = (rot, val, sub, cls = "") => `<div class="card kpi ${cls}"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  q("[data-abc-kpis]").innerHTML =
      kpi("SKUs vendidos", int(T.skus), `${int(C.skus_80)} fazem 80% do faturamento`)
    + kpi("Concentração", C.top1 != null ? pctFmt(C.top1) : "—", `no SKU nº 1 · top 10 = ${C.top10 != null ? pctFmt(C.top10) : "—"}`, C.top1 > 0.3 ? "alerta-k" : "")
    + kpi("Margem do período", T.mc != null ? pctFmt(T.mc) : "—", `${brl(T.margem)} · fat. ${T.var_fat != null ? (T.var_fat >= 0 ? "▲ " : "▼ ") + pctFmt(Math.abs(T.var_fat)) : "—"} vs anterior`)
    + kpi("Vende muito, lucra pouco", int(alerta.length), alerta.length ? "SKUs curva A com margem C ou negativa · clique para ver" : "SKUs curva A com margem C ou negativa", (alerta.length ? "alerta-k " : "") + "clicavel\" data-abc-ir=\"alerta")
    + kpi("Sem custo", int(semCusto.length), semCusto.length ? `${brl(semCustoFat)} (${pctFmt(semCustoFat / (T.fat || 1))} do fat.) fora da margem` : "todos com custo 👍", semCusto.length ? "alerta-k" : "");
  q("[data-abc-kpis]").querySelectorAll('[data-abc-ir="alerta"]').forEach((k) => k.addEventListener("click", () => {
    const card = q("[data-abc-alerta]").closest(".card");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("realce-flash"); void card.offsetWidth; card.classList.add("realce-flash");
  }));
  // listas de alerta
  q("[data-abc-alerta]").innerHTML = `<tr><th>Produto</th><th class="num">Faturamento</th><th class="num">Margem</th></tr>` +
    (alerta.length ? alerta.map((x) => `<tr><td class="prod">${esc(x.descricao || "")}<small>${esc(x.sku)} · ${abcSelo(x.abc_fat)} fat. · ${abcSelo(x.abc_margem)} margem</small></td>
      <td class="num">${brl(x.fat)}</td><td class="num"><span class="${x.mc < 0 ? "desce" : "alerta"}">${pctFmt(x.mc)}</span><br><small>${brl(x.margem)}</small></td></tr>`).join("")
      : `<tr><td colspan="3">Nenhum. 👍</td></tr>`);
  const P = d.pararam || [];
  q("[data-abc-parou]").innerHTML = `<tr><th>Produto</th><th class="num">Unid. antes</th><th class="num">Fat. antes</th></tr>` +
    (P.length ? P.map((x) => `<tr><td class="prod">${esc(x.descricao || "")}<small>${esc(x.sku)}</small></td><td class="num">${int(x.qtd_ant)}</td><td class="num">${brl(x.fat_ant)}</td></tr>`).join("")
      : `<tr><td colspan="3">Nenhum. 👍</td></tr>`);
  const ND = d.nao_desmontados || [];
  q("[data-abc-nd-card]").classList.toggle("hidden", !d.base || !ND.length);
  q("[data-abc-nd]").innerHTML = `<tr><th>Kit vendido</th><th class="num">Unid.</th><th class="num">Faturamento</th><th>Provável produto-base</th></tr>` +
    ND.map((x) => `<tr><td class="prod">${esc(x.descricao || "")}<small>${esc(x.sku)}</small></td><td class="num">${int(x.qtd)}</td><td class="num">${brl(x.fat)}</td>
      <td>${x.sugestao ? esc(x.sugestao) : "—"}<br><small class="nota">${esc(x.motivo || "")}</small></td></tr>`).join("");
  if (id === "painel") abcParados(d);
  abcTabela(id);
}

function abcParados(d) {
  const raiz = $("abc-painel"), q = (s) => raiz.querySelector(s), P = d.parados || [];
  const valor = P.reduce((s, x) => s + (Number(x.valor) || 0), 0), semCusto = P.filter((x) => x.custo == null).length;
  q("[data-abc-par-tit]").textContent = `Estoque parado · ${int(P.length)} produto${P.length === 1 ? "" : "s"} · ${brl(valor)} em custo` + (semCusto ? ` (+${semCusto} sem custo cadastrado)` : "");
  const f = (x) => new Date(x + "T12:00").toLocaleDateString("pt-BR");
  q("[data-abc-par]").innerHTML = `<tr><th>Produto</th><th class="num">Estoque</th><th class="num">Custo un.</th><th class="num">Valor parado</th><th>Última venda</th></tr>` +
    (P.length ? P.map((x) => `<tr><td class="prod">${esc(x.nome || "")}<small>${esc(x.sku)}</small></td><td class="num">${int(x.saldo)}</td>
      <td class="num">${x.custo == null ? '<span class="selo n">sem custo</span>' : brl(x.custo)}</td><td class="num">${x.valor == null ? "—" : brl(x.valor)}</td>
      <td>${x.ultima_venda ? `${f(x.ultima_venda)}<br><small class="nota">há ${int(x.dias_sem_venda)} dias</small>` : '<span class="nota">sem venda desde 01/09/2026</span>'}</td></tr>`).join("")
      : `<tr><td colspan="5">Nenhum produto parado no período. 👍</td></tr>`);
}

function abcParadosCsv() {
  const d = ABC.painel.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const linhas = [["SKU", "Produto", "Estoque", "Custo unitario", "Valor parado", "Ultima venda", "Dias sem venda"].join(";")]
    .concat((d.parados || []).map((x) => [x.sku, `"${String(x.nome || "").replace(/"/g, '""')}"`, f(x.saldo), f(x.custo), f(x.valor), x.ultima_venda || "", x.dias_sem_venda ?? ""].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `estoque_parado_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
}

function abcLinhas(id) {
  const st = ABC[id], I = st.dados?.itens || [], ch = ABC_CHAVE[st.curva];
  const b = st.busca.trim().toLowerCase();
  let L = I.filter((x) => (!st.classe || x[ch] === st.classe) && (!b || (x.sku + " " + (x.descricao || "")).toLowerCase().includes(b)));
  const ordem = { fat: (x) => Number(x.fat), qtd: (x) => Number(x.qtd), margem: (x) => (x.margem == null ? -1e12 : Number(x.margem)) }[st.curva];
  return L.sort((a, z) => ordem(z) - ordem(a));
}

function abcTabela(id) {
  const st = ABC[id], raiz = $("abc-" + id), q = (s) => raiz.querySelector(s), d = st.dados;
  if (!d) return;
  const geral = id === "painel", L = abcLinhas(id), ch = ABC_CHAVE[st.curva];
  const tot = { fat: Number(d.totais.fat) || 1, qtd: Number(d.totais.qtd) || 1 };
  const totMg = (d.itens || []).reduce((s, x) => s + (Number(x.margem) > 0 ? Number(x.margem) : 0), 0) || 1;
  q("[data-abc-tit]").textContent = `${d.base ? "Produtos-base" : "SKUs"} por ${ABC_CURVAS[st.curva].toLowerCase()}` + (st.classe ? ` · curva ${ABC_ROT[st.classe]}` : "") + ` (${int(L.length)})`;
  const classes = st.curva === "margem" ? ["A", "B", "C", "N", "S"] : ["A", "B", "C"];
  q("[data-abc-filtro]").innerHTML = `<button class="chip${!st.classe ? " ativo" : ""}" data-k="">Todos</button>` +
    classes.map((k) => `<button class="chip${st.classe === k ? " ativo" : ""}" data-k="${k}">${ABC_ROT[k]}</button>`).join("");
  q("[data-abc-filtro]").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { st.classe = b.dataset.k; abcRender(id); }));
  let acum = 0;
  const base = st.curva === "qtd" ? tot.qtd : st.curva === "margem" ? totMg : tot.fat;
  const valor = (x) => Number(st.curva === "qtd" ? x.qtd : st.curva === "margem" ? Math.max(0, Number(x.margem) || 0) : x.fat);
  const canais = (pc) => Object.entries(pc || {}).sort((a, b) => b[1] - a[1]).map(([c, v]) =>
    `<span class="abc-cn" title="${esc(c)}: ${brl(v)}"><span class="bola" style="background:${cor(c)}"></span>${esc(c.replace("Mercado Livre", "ML").replace("TikTok Shop", "TikTok"))} ${pctFmt(v / (Object.values(pc).reduce((s, y) => s + y, 0) || 1))}</span>`).join(" ");
  q("[data-abc-tab]").innerHTML = `<tr><th class="num">#</th><th>Produto</th><th title="Curva por faturamento · unidades · margem">Fat · Un · Mg</th>
      <th class="num">Unid.</th><th class="num">Faturamento</th><th class="num">% ${ABC_CURVAS[st.curva].toLowerCase()}</th><th class="num">% acum.</th>
      <th class="num">Margem</th><th class="num">vs anterior</th>${geral ? "<th>Canais</th>" : ""}</tr>` +
    (L.length ? L.map((x, i) => {
      const p = valor(x) / base; acum += p;
      return `<tr><td class="num">${i + 1}</td><td class="prod">${esc(x.descricao || "")}<small>${esc(x.sku)} · ${int(x.pedidos)} pedidos</small></td>
        <td class="abc-3">${abcSelo(x.abc_fat)}${abcSelo(x.abc_qtd)}${abcSelo(x.abc_margem)}</td>
        <td class="num">${int(x.qtd)}${Number(x.qtd_via_kit) > 0 ? `<br><small>${int(x.qtd_via_kit)} em kits</small>` : ""}</td><td class="num">${brl(x.fat)}${Number(x.fat_via_kit) > 0 ? `<br><small>${pctFmt(x.fat_via_kit / (x.fat || 1))} via kit</small>` : ""}</td>
        <td class="num">${pctFmt(p)}</td><td class="num">${st.classe || st.busca ? "—" : pctFmt(Math.min(acum, 1))}</td>
        <td class="num">${x.mc == null ? '<span class="selo r">sem custo</span>' : `<span class="${x.mc < 0 ? "desce" : x.mc < 0.08 ? "alerta" : "sobe"}">${pctFmt(x.mc)}</span><br><small>${brl(x.margem)}</small>`}</td>
        <td class="num">${x.var_fat == null ? '<span class="selo v">novo</span>' : `<span class="${x.var_fat >= 0 ? "sobe" : "desce"}">${x.var_fat >= 0 ? "▲" : "▼"} ${pctFmt(Math.abs(x.var_fat))}</span>`}</td>
        ${geral ? `<td class="abc-cns">${canais(x.por_canal)}</td>` : ""}</tr>`;
    }).join("") : `<tr><td colspan="${geral ? 10 : 9}">Nenhum SKU.</td></tr>`);
}

function abcCsv(id) {
  const st = ABC[id], d = st.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const canaisCols = id === "painel" ? ["Mercado Livre", "Amazon", "Shopee", "TikTok Shop", "Outros"] : [];
  const linhas = [["SKU", "Produto", "Curva faturamento", "Curva unidades", "Curva margem", "Unidades", "Pedidos", "Faturamento", "% faturamento", "% acum. faturamento",
      "Margem", "MC", "Faturamento periodo anterior", "Variacao", "Fat. via kit", "Unid. via kit", ...canaisCols.map((c) => "Fat. " + c)].join(";")]
    .concat(abcLinhas(id).map((x) => [x.sku, `"${String(x.descricao || "").replace(/"/g, '""')}"`, x.abc_fat, x.abc_qtd, x.abc_margem, f(x.qtd), x.pedidos, f(x.fat),
      f(x.pct_fat), f(x.acum_fat), f(x.margem), f(x.mc), f(x.fat_ant), f(x.var_fat), f(x.fat_via_kit), f(x.qtd_via_kit), ...canaisCols.map((c) => f(x.por_canal?.[c]))].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `curva_abc_${d.base ? "base_" : ""}${id === "painel" ? "todos" : CANAIS[CN.canal].curto}_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
}

/* ---------- Shopee: conexão da loja ---------- */
async function processarRetornoShopee() {
  let ret = null;
  try { ret = JSON.parse(sessionStorage.getItem("shopee_retorno") || "null"); sessionStorage.removeItem("shopee_retorno"); } catch (e) {}
  if (!ret) return false;
  definirPeriodo("30"); trocarAba("canal", "Shopee");
  if (!window.EH_ADMIN) { aviso("Só o administrador pode conectar a Shopee."); return true; }
  const { error } = await sb.rpc("shopee_receber_codigo", { p_code: ret.code, p_shop_id: String(ret.shop_id || "") });
  aviso(error ? "Não foi possível registrar a autorização da Shopee: " + error.message
              : "✔ Loja da Shopee autorizada. Em alguns minutos o sistema conecta e começa a trazer pedidos, taxas e devoluções desde setembro.");
  return true;
}
async function statusShopee() {
  const box = $("cn-conectar");
  if (CN.canal !== "Shopee" || !window.EH_ADMIN) return box.classList.add("hidden");
  const { data } = await sb.rpc("shopee_link_autorizacao", { p_redirect: location.origin + "/" });
  if (!data) return box.classList.add("hidden");
  box.classList.remove("hidden");
  if (data.status === "sem_app") {
    box.innerHTML = `<div class="shp-passo1"><span><b>Shopee — passo 1 de 2:</b> quando a Shopee aprovar o app "Balsam" (chega por e-mail), abra o app no Open Platform, copie o <b>Live Partner_id</b> e a <b>Live API Partner Key</b> e cole aqui. Depois aparece o botão "Conectar Shopee".</span>
      <div class="shp-cred"><input id="shp-pid" inputmode="numeric" placeholder="Live Partner_id (só números)" autocomplete="off">
      <input id="shp-key" type="password" placeholder="Live API Partner Key" autocomplete="off">
      <button id="shp-salvar">Salvar</button></div><small id="shp-msg"></small></div>`;
    $("shp-salvar").addEventListener("click", async () => {
      const pid = $("shp-pid").value.trim(), key = $("shp-key").value.trim();
      if (!pid || !key) return ($("shp-msg").textContent = "Preencha os dois campos.");
      $("shp-salvar").disabled = true; $("shp-msg").textContent = "Salvando…";
      const { error } = await sb.rpc("shopee_salvar_credenciais", { p_partner_id: pid, p_partner_key: key });
      $("shp-salvar").disabled = false;
      if (error) return ($("shp-msg").textContent = error.message);
      statusShopee();
    });
  } else if (data.status === "desconectado") {
    box.innerHTML = `<b>Shopee — passo 2 de 2:</b> credenciais salvas. Clique para autorizar a loja (entre com a conta da loja e confirme). ${data.erro ? `<br><small>Última tentativa: ${esc(data.erro)}</small>` : ""}
      <a class="botao-link" href="${esc(data.url)}">Conectar Shopee</a>`;
  } else {
    box.innerHTML = `<b>Shopee conectada</b> (loja ${esc(data.shop_id || "")}). <a class="mini-link" href="${esc(data.url)}">reautorizar</a>`;
  }
}

/* ---------- produto: vendas de um SKU no período ---------- */
const PR = { sku: null, tag: null, dados: null, req: 0, tBusca: null };
async function carregarProduto() {
  if (!TAGS_LISTA.length && !PR._tagsLidas) { PR._tagsLidas = true; carregarTags(); }
  if (!PR.sku && !PR.tag) return;
  const req = ++PR.req;
  $("pr-nota").textContent = "Carregando…";
  const par = { p_de: $("de").value, p_ate: $("ate").value, p_kits: $("pr-kits").checked };
  const { data, error } = PR.tag ? await sb.rpc("tag_vendas", { p_tag: PR.tag, ...par }) : await sb.rpc("produto_vendas", { p_sku: PR.sku, ...par });
  if (req !== PR.req) return;
  if (error) return ($("pr-nota").textContent = "Erro ao carregar: " + error.message);
  PR.dados = data; renderProduto();
}
function escolherProduto(sku) {
  PR.sku = sku; PR.tag = null; $("pr-busca").value = sku; $("pr-sug").classList.add("hidden");
  try { localStorage.setItem("balsam_produto", sku); } catch (e) {}
  renderTagsProduto(); carregarProduto();
}
function escolherTag(tag) {
  PR.tag = tag; PR.sku = null; $("pr-busca").value = ""; $("pr-sug").classList.add("hidden");
  try { localStorage.setItem("balsam_produto", "tag:" + tag); } catch (e) {}
  renderTagsProduto(); carregarProduto();
}
function renderTagsProduto() {
  if (!$("pr-tags")) return;
  $("pr-tags-linha").classList.toggle("hidden", !TAGS_LISTA.length);
  $("pr-tags").innerHTML = TAGS_LISTA.map((t) => `<button class="chip tag${PR.tag && PR.tag.toLowerCase() === t.tag.toLowerCase() ? " ativo" : ""}" data-tag="${esc(t.tag)}">${esc(t.tag)} <small>${int(t.skus)}</small></button>`).join("");
  $("pr-tags").querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => escolherTag(b.dataset.tag)));
}
async function editarCadastro(sku) {
  $("busca-sku").value = sku;
  trocarAba("custos");
  await carregarCustos();
  if (!CUSTOS.some((c) => c.sku === sku) && window.EH_ADMIN) novoSku(sku, PR.dados?.produto?.nome || "");
}
function renderProduto() {
  const d = PR.dados, K = d.kpis || {}, P = d.produto || {};
  $("pr-conteudo").classList.remove("hidden"); $("pr-csv").disabled = !(d.vendas || []).length;
  const per = `${new Date(d.periodo.de + "T12:00").toLocaleDateString("pt-BR")} a ${new Date(d.periodo.ate + "T12:00").toLocaleDateString("pt-BR")}`;
  $("pr-nota").textContent = `Período: ${per}. Contam só vendas válidas (sem canceladas; na Shopee, só aprovadas).`;
  const kits = (d.kits || []).map((k) => `${k.sku}${Number(k.fator) !== 1 ? ` (×${qtdFmt(k.fator)})` : ""}`).join(", ");
  const incKits = $("pr-kits").checked && kits ? `inclui vendas dos kits ${esc(kits)}` : "";
  if (d.tag) {
    const S = d.skus || [];
    $("pr-titulo").innerHTML = `<span class="chip tag ativo">${esc(d.tag)}</span> ${int(S.length)} SKU${S.length > 1 ? "s" : ""} com esta tag`;
    $("pr-sub").innerHTML = [S.map((x) => esc(x.sku)).join(", "), incKits].filter(Boolean).join(" · ");
    $("pr-cad").innerHTML = "";
  } else {
    $("pr-titulo").textContent = `${d.sku} · ${P.nome || ""}`;
    $("pr-sub").innerHTML = [P.kit ? `kit de ${(P.componentes || []).map((c) => `${qtdFmt(c.qtd)}× ${esc(c.sku)}`).join(" + ")}` : "", incKits].filter(Boolean).join(" · ");
    const C = P.cadastro, tags = P.tags || [];
    const item = (rot, v) => `<span><small>${rot}</small>${v}</span>`;
    $("pr-cad").innerHTML = (P.custo != null ? item("Custo NF", brl(P.custo) + (!C ? " <small>(soma do kit)</small>" : "")) : item("Custo NF", '<span class="selo r">sem custo</span>'))
      + (C ? item("ICMS NF", pctFmt(C.aliq_icms_nf || 0)) + item("Origem", esc(C.origem || "—")) + item("NCM", esc(C.ncm || "—"))
        + (C.aliq_ipi != null ? item("IPI", pctFmt(C.aliq_ipi)) : "") + (C.observacoes ? item("Obs.", esc(C.observacoes)) : "") : "")
      + item("Tags", tags.length ? tags.map((t) => `<button class="chip tag" data-tag="${esc(t)}">${esc(t)}</button>`).join(" ") : "<small>nenhuma</small>")
      + `<button class="mini sec" id="pr-editar">${window.EH_ADMIN ? "Editar cadastro" : "Ver cadastro"}</button>`;
    $("pr-cad").querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => escolherTag(b.dataset.tag)));
    $("pr-editar").addEventListener("click", () => editarCadastro(d.sku));
  }
  const E = d.estoque || {};
  const est = (rot, v, extra) => `<div><span>${rot}</span><b>${v == null ? "—" : int(v)}</b>${extra ? `<small>${extra}</small>` : ""}</div>`;
  $("pr-estoque").innerHTML = est("Estoque Tiny", E.tiny?.saldo, E.tiny?.reservado ? `${int(E.tiny.reservado)} reservado` : "")
    + (E.full ? est("Full ML", E.full.disponivel, E.full.indisponivel ? `${int(E.full.indisponivel)} indisponível` : "") : "")
    + (E.fba ? est("FBA Amazon", E.fba.disponivel, E.fba.entrada ? `${int(E.fba.entrada)} a caminho` : "") : "");
  const varia = (a, b) => (b ? (a - b) / b : null);
  const seta = (v) => (v == null ? "" : `<em class="${v >= 0 ? "sobe" : "desce"}">${v >= 0 ? "▲" : "▼"} ${pctFmt(Math.abs(v))}</em> <span class="vs">vs período anterior</span>`);
  const kpi = (rot, v, s, dest) => `<div class="card kpi${dest ? " destaque" : ""}"><span class="rot">${rot}</span><b>${v}</b><small>${s || ""}</small></div>`;
  $("pr-kpis").innerHTML = kpi("Unidades vendidas", int(K.unidades), seta(varia(Number(K.unidades), Number(K.unid_ant))) + (Number(K.unid_via_kit) ? `<br>${int(K.unid_via_kit)} dentro de kits` : ""), true)
    + kpi("Faturamento", brl(K.faturamento), seta(varia(Number(K.faturamento), Number(K.fat_ant))))
    + kpi("Pedidos", int(K.pedidos), `${String(K.venda_dia ?? 0).replace(".", ",")} unid./dia`)
    + kpi("Preço médio", K.preco_medio ? brl(K.preco_medio) : "—", "por unidade")
    + kpi("Margem", brl(K.margem), K.mc != null ? `${pctFmt(K.mc)} de margem de contribuição${K.sem_custo ? " · parte sem custo" : ""}` : "sem custo cadastrado");
  const mc = (v) => (v == null ? "—" : `<span class="${v < 0 ? "desce" : v < 0.08 ? "alerta" : "sobe"}">${pctFmt(v)}</span>`);
  $("t-pr-canal").innerHTML = `<tr><th>Canal</th><th class="num">Unid.</th><th class="num">Faturamento</th><th class="num">Preço médio</th><th class="num">Margem</th></tr>` +
    ((d.por_canal || []).length ? d.por_canal.map((c) => `<tr><td><span class="bola" style="background:${cor(c.canal)}"></span>${esc(c.canal)}<small>${int(c.pedidos)} pedidos</small></td>
      <td class="num">${int(c.unidades)}</td><td class="num">${brl(c.faturamento)}</td><td class="num">${c.preco_medio ? brl(c.preco_medio) : "—"}</td>
      <td class="num">${mc(c.mc)}${c.margem != null ? `<br><small>${brl(c.margem)}</small>` : ""}</td></tr>`).join("") : `<tr><td colspan="5">Sem vendas no período.</td></tr>`);
  $("t-pr-uf").innerHTML = `<tr><th>UF</th><th class="num">Unid.</th><th class="num">Faturamento</th></tr>` +
    (d.por_uf || []).map((u) => `<tr><td>${esc(u.uf)}</td><td class="num">${int(u.unidades)}</td><td class="num">${brl(u.faturamento)}</td></tr>`).join("");
  const PS = d.por_sku || [];
  $("box-pr-sku").classList.toggle("hidden", !(d.tag || PS.length > 1));
  $("pr-sku-nota").textContent = d.tag ? "vendas de cada SKU com a tag (e dos kits que os contêm)" : "o próprio SKU e os kits que o contêm";
  $("t-pr-sku").innerHTML = `<tr><th>SKU</th><th class="num">Unid.</th><th class="num">Pedidos</th><th class="num">Faturamento</th><th class="num">% do fat.</th><th class="num">Margem</th></tr>` +
    (PS.length ? PS.map((x) => `<tr><td class="prod"><span class="sku">${esc(x.sku)}</span>${x.via_kit ? ' <span class="selo n">kit</span>' : ""}<small>${esc(x.nome || "")}</small></td>
      <td class="num">${int(x.unidades)}</td><td class="num">${int(x.pedidos)}</td><td class="num">${brl(x.faturamento)}</td>
      <td class="num">${K.faturamento ? pctFmt(x.faturamento / K.faturamento) : "—"}</td>
      <td class="num">${mc(x.mc)}${x.margem != null ? `<br><small>${brl(x.margem)}</small>` : ""}</td></tr>`).join("") : `<tr><td colspan="6">Sem vendas no período.</td></tr>`);
  const V = d.vendas || [];
  $("pr-qtd-vendas").textContent = V.length >= 3000 ? "mostrando as 3.000 mais recentes (o CSV traz as mesmas)" : `${int(V.length)} itens vendidos`;
  $("t-pr-vendas").innerHTML = `<tr><th>Data</th><th>Canal</th><th>Pedido</th><th>SKU vendido</th><th class="num">Unid.</th><th>UF</th><th class="num">Faturamento</th><th class="num">Custo</th><th class="num">Impostos</th><th class="num">Custos canal</th><th class="num">Margem</th></tr>` +
    (V.length ? V.slice(0, 500).map((v) => `<tr><td>${new Date(v.data + "T12:00").toLocaleDateString("pt-BR")}</td><td>${esc(v.canal)}</td>
      <td class="sku">${esc(v.pedido || "")}<small>Tiny nº ${esc(v.numero_tiny || "")}</small></td>
      <td class="sku">${esc(v.sku)}${v.via_kit ? ' <span class="selo n">kit</span>' : ""}</td><td class="num">${int(v.unidades)}</td><td>${esc(v.uf || "")}</td>
      <td class="num">${brl(v.faturamento)}</td><td class="num">${brl(v.custo)}</td><td class="num">${brl(v.impostos)}</td><td class="num">${brl(v.custos_canal)}</td>
      <td class="num">${v.margem == null ? "—" : `${brl(v.margem)}<br><small>${mc(v.mc)}</small>`}</td></tr>`).join("")
      + (V.length > 500 ? `<tr><td colspan="11" class="nota">… mais ${int(V.length - 500)} itens no CSV.</td></tr>` : "")
      : `<tr><td colspan="11">Nenhuma venda no período.</td></tr>`);
  const S = d.por_dia || [];
  graficos.pr?.destroy();
  graficos.pr = new Chart($("g-pr"), {
    type: "bar",
    data: { labels: S.map((x) => x.dia.slice(8, 10) + "/" + x.dia.slice(5, 7)), datasets: [{ label: "Unidades", data: S.map((x) => Number(x.unidades)), backgroundColor: "#22e3f5", borderRadius: 3 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${int(c.raw)} unid. · ${brl(S[c.dataIndex].faturamento)}` } } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
  });
}
$("pr-busca").addEventListener("input", () => {
  clearTimeout(PR.tBusca);
  const q = $("pr-busca").value.trim();
  if (q.length < 2) return $("pr-sug").classList.add("hidden");
  PR.tBusca = setTimeout(async () => {
    const { data } = await sb.rpc("produto_busca", { p_q: q });
    const L = data || [];
    $("pr-sug").innerHTML = L.length ? L.map((p) => p.tag ? `<button data-tag="${esc(p.tag)}"><span class="chip tag">${esc(p.tag)}</span><small>tag · ${int(p.skus)} SKU${p.skus > 1 ? "s" : ""}</small></button>`
      : `<button data-sku="${esc(p.sku)}"><b>${esc(p.sku)}</b>${p.kit ? ' <span class="selo n">kit</span>' : ""}<small>${esc(p.nome || "")}</small></button>`).join("")
      : `<p class="nota">Nenhum produto encontrado.</p>`;
    $("pr-sug").classList.remove("hidden");
    $("pr-sug").querySelectorAll("[data-sku]").forEach((b) => b.addEventListener("click", () => escolherProduto(b.dataset.sku)));
    $("pr-sug").querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => escolherTag(b.dataset.tag)));
  }, 250);
});
$("pr-busca").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const aberto = !$("pr-sug").classList.contains("hidden"), prim = aberto && $("pr-sug").querySelector("[data-sku]");
    if (prim) return escolherProduto(prim.dataset.sku);
    const tg = aberto && $("pr-sug").querySelector("[data-tag]");
    if (tg) return escolherTag(tg.dataset.tag);
    if ($("pr-busca").value.trim()) escolherProduto($("pr-busca").value.trim());
  }
  if (e.key === "Escape") $("pr-sug").classList.add("hidden");
});
document.addEventListener("click", (e) => { if (!e.target.closest(".busca-prod")) $("pr-sug").classList.add("hidden"); });
$("pr-kits").addEventListener("change", carregarProduto);
$("pr-csv").addEventListener("click", () => {
  const d = PR.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const cols = ["data", "canal", "pedido", "numero_tiny", "sku", "via_kit", "qtd", "unidades", "uf", "faturamento", "custo", "impostos", "custos_canal", "margem", "mc"];
  const linhas = [cols.join(";")].concat((d.vendas || []).map((v) => cols.map((k) => k === "via_kit" ? (v[k] ? "sim" : "não")
    : ["faturamento", "custo", "impostos", "custos_canal", "margem", "mc", "qtd", "unidades"].includes(k) ? f(v[k]) : `"${String(v[k] ?? "").replace(/"/g, '""')}"`).join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `vendas_${d.tag ? "tag_" + d.tag.replace(/[^\w-]+/g, "_") : d.sku}_${d.periodo.de}_${d.periodo.ate}.csv`; a.click();
});
try { const s = localStorage.getItem("balsam_produto"); if (s && s.startsWith("tag:")) PR.tag = s.slice(4); else if (s) { PR.sku = s; $("pr-busca").value = s; } } catch (e) {}

/* ---------- DIFAL ---------- */
let DIFAL = null, DF_CANAL = "";
const mesCurto = (m) => new Date(m + "T12:00").toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(". de ", "/").replace(".", "");
function dfInit() {
  if ($("df-de").value) return;
  const atual = iso(new Date()).slice(0, 7), seis = somaMes(atual, -5);
  definirPeriodoDf(seis < "2026-09" ? "2026-09" : seis, atual, "int", false);
}
// mesma estrutura de período da DRE: "atual" · "mes" · "int"
function definirPeriodoDf(de, ate, modo, recarregar = true) {
  if (de > ate) [de, ate] = [ate, de];
  $("df-de").value = de; $("df-ate").value = ate;
  const rot = (m) => mesRot(m + "-01");
  $("df-periodos").querySelector('[data-dp="atual"]').classList.toggle("ativo", modo === "atual");
  $("df-btn-mes").classList.toggle("ativo", modo === "mes");
  $("df-btn-int").classList.toggle("ativo", modo === "int");
  $("df-rot-mes").textContent = modo === "mes" ? rot(de) : "";
  $("df-rot-int").textContent = modo === "int" ? (de === ate ? rot(de) : rot(de) + " – " + rot(ate)) : "";
  if (recarregar) carregarDifal();
}
$("df-periodos").querySelector('[data-dp="atual"]').addEventListener("click", () => {
  fecharMeses(); const m = iso(new Date()).slice(0, 7); definirPeriodoDf(m, m, "atual");
});
$("df-btn-mes").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("mes", $("df-btn-mes"), "df"); });
$("df-btn-int").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("int", $("df-btn-int"), "df"); });
async function carregarDifal() {
  dfInit();
  const de = $("df-de").value + "-01";
  const a = $("df-ate").value.split("-").map(Number), ate = iso(new Date(a[0], a[1], 0));
  const { data, error } = await sb.rpc("difal_uf", { p_de: de, p_ate: ate, p_canal: DF_CANAL || null });
  if (error) return ($("df-rodape").textContent = "Erro ao carregar: " + error.message);
  DIFAL = data; renderDifal();
}
function renderDifal() {
  const d = DIFAL, meses = d.meses || [], L = d.linhas || [];
  const canais = Object.entries(d.por_canal || {}).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
  const totCanais = canais.reduce((s, [, v]) => s + v, 0);
  const botao = (v, nome, val) => `<button data-c="${esc(v)}" class="${DF_CANAL === v ? "ativo" : ""}" role="tab" aria-selected="${DF_CANAL === v}"><b>${esc(nome)}</b><small>${brl(val)}</small></button>`;
  $("df-canais").innerHTML = botao("", "Todos os canais", totCanais) + canais.map(([g, v]) => botao(g, g, v)).join("");
  $("df-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { if (DF_CANAL !== b.dataset.c) { DF_CANAL = b.dataset.c; carregarDifal(); } }));
  const soma = (k) => L.reduce((s, l) => s + Number(l[k] || 0), 0);
  const tot = soma("total"), fat = soma("faturamento"), imp = soma("importado"), nac = soma("nacional");
  const ret = Object.values(d.retido_ml || {}).reduce((s, v) => s + Number(v || 0), 0);
  $("df-total").textContent = brl(tot); $("df-total-s").textContent = fat ? `${pctFmt(tot / fat)} do faturamento fora de SP` : "";
  $("df-ret").textContent = !DF_CANAL || DF_CANAL === "Mercado Livre" ? brl(ret) : "—";
  $("df-fat").textContent = brl(fat); $("df-fat-s").textContent = `${L.length} estados`;
  $("df-imp").textContent = `${brl(imp)}`; $("df-imp-s").textContent = `nacional ${brl(nac)}${tot ? ` · importado ${pctFmt(imp / tot)}` : ""}`;
  const cab = `<tr><th>UF</th><th class="num">Alíq. interna</th>${meses.map((m) => `<th class="num">${mesCurto(m)}</th>`).join("")}<th class="num">Total DIFAL</th><th class="num">% do total</th><th class="num">Faturamento</th><th class="num">DIFAL % fat.</th><th class="num">Nacional</th><th class="num">Importado</th></tr>`;
  const linhaTot = `<tr class="total"><td><b>TOTAL</b></td><td></td>${meses.map((m) => `<td class="num"><b>${brl(d.por_mes?.[m])}</b></td>`).join("")}<td class="num"><b>${brl(tot)}</b></td><td class="num">100%</td><td class="num">${brl(fat)}</td><td class="num">${fat ? pctFmt(tot / fat) : "—"}</td><td class="num">${brl(nac)}</td><td class="num">${brl(imp)}</td></tr>`;
  const linhaRet = (!DF_CANAL || DF_CANAL === "Mercado Livre") && ret ? `<tr><td colspan="2"><small>(−) retido pelo ML</small></td>${meses.map((m) => `<td class="num"><small>${d.retido_ml?.[m] != null ? brl(d.retido_ml[m]) : "—"}</small></td>`).join("")}<td class="num"><small>${brl(ret)}</small></td><td colspan="6"></td></tr>` : "";
  $("t-difal").innerHTML = cab + linhaTot + linhaRet + L.map((l) => `<tr><td><b>${esc(l.uf)}</b></td><td class="num">${pctFmt(l.aliq)}</td>
    ${meses.map((m) => `<td class="num">${l.por_mes?.[m] != null ? brl(l.por_mes[m]) : "—"}</td>`).join("")}
    <td class="num"><b>${brl(l.total)}</b></td><td class="num">${tot ? pctFmt(l.total / tot) : "—"}</td><td class="num">${brl(l.faturamento)}</td>
    <td class="num">${l.faturamento ? pctFmt(l.total / l.faturamento) : "—"}</td><td class="num">${brl(l.nacional)}</td><td class="num">${brl(l.importado)}</td></tr>`).join("");
  $("df-rodape").innerHTML = (d.sem_uf ? `${int(d.sem_uf)} pedidos do período estão sem UF no Tiny e foram tratados como SP (sem DIFAL). ` : "") +
    `O "retido pelo ML" é o DIFAL que o Mercado Livre já cobrou na fatura (por mês da cobrança); a parte que ele não retém fica com você.`;
}
$("df-csv").addEventListener("click", () => {
  if (!DIFAL) return;
  const meses = DIFAL.meses || [], f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const linhas = [["UF", "Aliq interna", ...meses.map(mesCurto), "Total", "Faturamento", "Nacional", "Importado"].join(";")]
    .concat((DIFAL.linhas || []).map((l) => [l.uf, f(l.aliq), ...meses.map((m) => f(l.por_mes?.[m])), f(l.total), f(l.faturamento), f(l.nacional), f(l.importado)].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `difal_${$("df-de").value}_${$("df-ate").value}${DF_CANAL ? "_" + DF_CANAL.replace(/\s+/g, "_") : ""}.csv`; a.click();
});

/* ---------- VALOR CHEIO (nota 2027) ---------- */
let VC = null, VC_CANAL = "", VC_ALIQ = null;
function vcInit() {
  if ($("vc-de").value) return;
  const atual = iso(new Date()).slice(0, 7), seis = somaMes(atual, -5);
  definirPeriodoVc(seis < "2026-09" ? "2026-09" : seis, atual, "int", false);
}
function definirPeriodoVc(de, ate, modo, recarregar = true) {
  if (de > ate) [de, ate] = [ate, de];
  $("vc-de").value = de; $("vc-ate").value = ate;
  const rot = (m) => mesRot(m + "-01");
  $("vc-periodos").querySelector('[data-dp="atual"]').classList.toggle("ativo", modo === "atual");
  $("vc-btn-mes").classList.toggle("ativo", modo === "mes");
  $("vc-btn-int").classList.toggle("ativo", modo === "int");
  $("vc-rot-mes").textContent = modo === "mes" ? rot(de) : "";
  $("vc-rot-int").textContent = modo === "int" ? (de === ate ? rot(de) : rot(de) + " – " + rot(ate)) : "";
  if (recarregar) carregarVc();
}
$("vc-periodos").querySelector('[data-dp="atual"]').addEventListener("click", () => {
  fecharMeses(); const m = iso(new Date()).slice(0, 7); definirPeriodoVc(m, m, "atual");
});
$("vc-btn-mes").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("mes", $("vc-btn-mes"), "vc"); });
$("vc-btn-int").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("int", $("vc-btn-int"), "vc"); });
const vcDatas = () => {
  const a = $("vc-ate").value.split("-").map(Number);
  return { de: $("vc-de").value + "-01", ate: iso(new Date(a[0], a[1], 0)) };
};
async function carregarVc() {
  vcInit();
  const { de, ate } = vcDatas();
  $("vc-rodape").textContent = "Carregando…";
  const { data, error } = await sb.rpc("valor_cheio", { p_de: de, p_ate: ate, p_canal: null });
  if (error) return ($("vc-rodape").textContent = "Erro ao carregar: " + error.message);
  VC = data; VC_ALIQ = null; renderVc();
}
function renderVc() {
  const todas = VC.linhas || [];
  const porCanal = {};
  todas.forEach((l) => { porCanal[l.canal] = (porCanal[l.canal] || 0) + Number(l.nf_atual || 0); });
  const canais = Object.entries(porCanal).sort((x, y) => y[1] - x[1]);
  const botao = (v, nome, val) => `<button data-c="${esc(v)}" class="${VC_CANAL === v ? "ativo" : ""}" role="tab" aria-selected="${VC_CANAL === v}"><b>${esc(nome)}</b><small>${brl(val)}</small></button>`;
  $("vc-canais").innerHTML = botao("", "Todos os canais", canais.reduce((s, [, v]) => s + v, 0)) + canais.map(([g, v]) => botao(g, g, v)).join("");
  $("vc-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { if (VC_CANAL !== b.dataset.c) { VC_CANAL = b.dataset.c; VC_ALIQ = null; renderVc(); } }));
  const L = todas.filter((l) => !VC_CANAL || l.canal === VC_CANAL);
  const soma = (k, arr = L) => arr.reduce((s, l) => s + Number(l[k] || 0), 0);
  const nf = soma("nf_atual"), cheio = soma("cheio"), acr = soma("acrescimo"), ia = soma("imp_atual"), is = soma("imp_sim");
  const fr = soma("frete"), ju = soma("juros"), dp = soma("desc_plat");
  const aliqAtual = nf ? ia / nf : 0;
  $("vc-nf").textContent = brl(nf); $("vc-nf-s").textContent = `${int(soma("pedidos"))} pedidos · imposto ${brl(ia)}`;
  $("vc-cheio").textContent = brl(cheio); $("vc-cheio-s").textContent = nf ? `+${pctFmt(acr / nf)} sobre a nota de hoje` : "";
  $("vc-acr").textContent = brl(acr); $("vc-acr-s").textContent = `frete ${brl(fr)} · juros ${brl(ju)} · desc. plataforma ${brl(dp)}`;
  $("vc-imp").textContent = brl(is - ia); $("vc-imp-s").textContent = nf ? `+${pctFmt((is - ia) / nf)} do faturamento · imposto ${pctFmt(ia / nf)} → ${pctFmt(is / nf)}` : "";
  if (VC_ALIQ == null) VC_ALIQ = Math.round(aliqAtual * 1000) / 10;
  $("vc-aliq").value = VC_ALIQ;
  const simular = () => {
    const al = (Number($("vc-aliq").value) || 0) / 100; VC_ALIQ = Number($("vc-aliq").value) || 0;
    const extra = acr * al;
    $("vc-sim").textContent = brl(extra);
    $("vc-sim-nota").innerHTML = `Alíquota efetiva atual: <b>${pctFmt(aliqAtual)}</b>. Com ${pctFmt(al)} sobre ${brl(acr)} a mais de base, o imposto sobe ${brl(extra)} (${nf ? pctFmt(extra / nf) : "—"} do faturamento de hoje).`;
  };
  $("vc-aliq").oninput = simular; simular();
  const cel = (v) => `<td class="num">${brl(v)}</td>`;
  const cab = `<tr><th>Mês</th><th>Canal</th><th class="num">Pedidos</th><th class="num">Nota hoje</th><th class="num">Desc. plataforma</th><th class="num">Frete comprador</th><th class="num">Juros comprador</th><th class="num">Valor cheio</th><th class="num">A mais</th><th class="num">% a mais</th><th class="num">Imposto hoje</th><th class="num">Imposto simulado</th><th class="num">Diferença</th></tr>`;
  const linha = (l, tot) => `<tr${tot ? ' class="total"' : ""}><td>${tot ? "<b>TOTAL</b>" : mesCurto(l.mes)}</td><td>${tot ? "" : esc(l.canal)}${!tot && l.sem_dados_completos ? `<small title="pedidos sem dados completos do canal">${int(l.sem_dados_completos)} ${l.canal === "Mercado Livre" ? "sem juros (ainda não lidos)" : l.canal === "Shopee" ? "sem repasse lido" : "só com valor do Tiny"}</small>` : ""}</td>
    <td class="num">${int(l.pedidos)}</td>${cel(l.nf_atual)}${cel(l.desc_plat)}${cel(l.frete)}${cel(l.juros)}${cel(l.cheio)}${cel(l.acrescimo)}
    <td class="num">${l.nf_atual ? pctFmt(l.acrescimo / l.nf_atual) : "—"}</td>${cel(l.imp_atual)}${cel(l.imp_sim)}<td class="num"><b>${brl(l.imp_sim - l.imp_atual)}</b></td></tr>`;
  const T = { pedidos: soma("pedidos"), nf_atual: nf, desc_plat: dp, frete: fr, juros: ju, cheio, acrescimo: acr, imp_atual: ia, imp_sim: is };
  $("t-vc").innerHTML = cab + linha(T, true) + L.map((l) => linha(l)).join("");
  $("vc-rodape").innerHTML = `<b>Mercado Livre</b>: frete pago pelo comprador + juros pagos ao Mercado Pago (cartão parcelado com juros e Mercado Crédito), lidos dos pagamentos do pedido. <b>Shopee</b>: pelo repasse; pedidos sem repasse lido ficam com o valor do Tiny. <b>Amazon</b>: frete = o que o comprador pagou além do preço dos itens. <b>TikTok</b>: ainda sem integração (só o valor do Tiny). Confirme com o contador o que entra na base (principalmente descontos pagos pela plataforma).`;
}
$("vc-csv").addEventListener("click", async () => {
  if (!VC) return;
  const { de, ate } = vcDatas(), rows = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.rpcDireto("valor_cheio_pedidos", { p_de: de, p_ate: ate, p_canal: VC_CANAL || null }).range(i, i + 999);
    if (error) return alert("Erro: " + error.message);
    rows.push(...data); if (data.length < 1000) break;
  }
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const cols = ["data_pedido", "canal", "numero", "numero_ecommerce", "valor_nf_atual", "preco_venda", "desc_plataforma", "frete_comprador", "juros_comprador", "valor_cheio", "acrescimo", "imposto_atual", "imposto_simulado", "fonte"];
  const linhas = [cols.join(";")].concat(rows.map((r) => cols.map((c) => (["canal", "numero", "numero_ecommerce", "fonte", "data_pedido"].includes(c) ? String(r[c] ?? "") : f(r[c]))).join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `valor_cheio_${$("vc-de").value}_${$("vc-ate").value}${VC_CANAL ? "_" + VC_CANAL.replace(/\s+/g, "_") : ""}.csv`; a.click();
});

/* ---------- histórico: frete por fora e juros do comprador (aba Nota cheia) ---------- */
const VA = { dados: null, canal: "", per: "90", ag: "semana", req: 0 };
const VA_FAIXAS = { 1: "até R$ 30", 2: "R$ 30 a 50", 3: "R$ 50 a 79", 4: "R$ 79 a 150", 5: "R$ 150 ou mais" };
function vaPeriodo() {
  const hoje = new Date();
  if (VA.per === "pers") return { de: $("va-de").value, ate: $("va-ate").value };
  const d = new Date(hoje); d.setDate(d.getDate() - Number(VA.per) + 1);
  return { de: iso(d), ate: iso(hoje) };
}
function vaBotoes() {
  $("va-per").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.p === VA.per));
  $("va-ag").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.a === VA.ag));
  $("va-datas").classList.toggle("hidden", VA.per !== "pers");
}
$("va-per").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
  VA.per = b.dataset.p;
  if (VA.per === "pers") { const p = { de: $("va-de").value, ate: $("va-ate").value }; if (!p.de || !p.ate) { const d = new Date(); $("va-ate").value = iso(d); d.setDate(d.getDate() - 89); $("va-de").value = iso(d); } }
  else VA.ag = VA.per === "365" ? "mes" : VA.per === "90" ? "semana" : "dia";
  vaBotoes(); carregarVa();
}));
$("va-ag").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { VA.ag = b.dataset.a; vaBotoes(); carregarVa(); }));
["va-de", "va-ate"].forEach((id) => $(id).addEventListener("change", () => { if ($("va-de").value && $("va-ate").value) carregarVa(); }));

async function carregarVa() {
  vaBotoes();
  const { de, ate } = vaPeriodo(), meu = ++VA.req;
  if (!de || !ate) return;
  $("va-rodape").textContent = "Carregando…";
  const { data, error } = await sb.rpc("acrescimos_comprador", { p_de: de > ate ? ate : de, p_ate: de > ate ? de : ate, p_canal: null, p_agrupar: VA.ag });
  if (meu !== VA.req) return;
  if (error) return ($("va-rodape").textContent = "Erro ao carregar: " + error.message);
  VA.dados = data; renderVa();
}

function vaSoma(arr) {
  const o = { pedidos: 0, preco: 0, ped_frete: 0, frete: 0, ped_juros: 0, juros: 0, descp: 0, frete_gratis: 0, imp_extra: 0 };
  arr.forEach((x) => Object.keys(o).forEach((k) => (o[k] += Number(x[k]) || 0)));
  return o;
}
function vaRotPer(p) {
  if (VA.ag === "mes") return mesCurto(p);
  const d = new Date(p + "T12:00"), f = (x) => x.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  if (VA.ag === "dia") return f(d);
  const fim = new Date(d); fim.setDate(fim.getDate() + 6); return `${f(d)}–${f(fim)}`;
}

function renderVa() {
  const d = VA.dados, S = d.serie || [];
  // botões de canal
  const porCanal = {}; S.forEach((x) => (porCanal[x.canal] = (porCanal[x.canal] || 0) + Number(x.preco || 0)));
  const canais = Object.entries(porCanal).filter(([c]) => c !== "Outros").sort((a, b) => b[1] - a[1]);
  if (VA.canal && !porCanal[VA.canal]) VA.canal = "";
  const bt = (v, nome, val) => `<button data-c="${esc(v)}" class="${VA.canal === v ? "ativo" : ""}" role="tab" aria-selected="${VA.canal === v}"><b>${esc(nome)}</b><small>${brl(val)}</small></button>`;
  $("va-canais").innerHTML = bt("", "Todos os canais", canais.reduce((s, [, v]) => s + v, 0)) + canais.map(([c, v]) => bt(c, c, v)).join("");
  $("va-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { VA.canal = b.dataset.c; renderVa(); }));
  const L = S.filter((x) => !VA.canal || x.canal === VA.canal);
  const T = vaSoma(L), F = T.preco || 1, P = T.pedidos || 1;
  const kpi = (rot, val, sub, cls = "") => `<div class="card kpi ${cls}"><span class="rot">${rot}</span><b>${val}</b><small>${sub}</small></div>`;
  $("va-kpis").innerHTML =
      kpi("Frete por fora", pctFmt(T.frete / F), `${brl(T.frete)} · em ${pctFmt(T.ped_frete / P)} dos pedidos (${int(T.ped_frete)})`)
    + kpi("Juros / taxa do parcelamento", pctFmt(T.juros / F), `${brl(T.juros)} · em ${pctFmt(T.ped_juros / P)} dos pedidos (${int(T.ped_juros)})`)
    + (T.descp ? kpi("Descontos da plataforma (saem da nota)", pctFmt(-T.descp / F), `− ${brl(T.descp)} · cupom, Pix e rebate pagos pela Shopee, até a comissão + taxa`) : "")
    + kpi("Total a mais na nota 2027", pctFmt((T.frete + T.juros - T.descp) / F), `${brl(T.frete + T.juros - T.descp)} sobre ${brl(T.preco)} de faturamento`)
    + kpi("Imposto 2027 sobre isso", pctFmt(T.imp_extra / F), `${brl(T.imp_extra)} · na alíquota efetiva de cada pedido`, "destaque")
    + kpi("Frete grátis (já no preço)", pctFmt(T.frete_gratis / F), `${brl(T.frete_gratis)} pago por você · só referência`);
  // série por período (soma dos canais filtrados)
  const per = [...new Set(L.map((x) => x.periodo))].sort();
  const linhas = per.map((p) => ({ periodo: p, ...vaSoma(L.filter((x) => x.periodo === p)) }));
  const pc = (v, b) => (b ? v / b : null);
  graficos.va?.destroy();
  graficos.va = new Chart($("g-va"), {
    type: "line",
    data: { labels: linhas.map((l) => vaRotPer(l.periodo)), datasets: [
      { label: "Frete por fora", data: linhas.map((l) => pc(l.frete, l.preco) * 100), borderColor: "#38bdf8", backgroundColor: "#38bdf8", tension: 0.25 },
      { label: "Juros / taxa", data: linhas.map((l) => pc(l.juros, l.preco) * 100), borderColor: "#f59e0b", backgroundColor: "#f59e0b", tension: 0.25 },
      { label: "Imposto 2027 sobre eles", data: linhas.map((l) => pc(l.imp_extra, l.preco) * 100), borderColor: "#f87171", backgroundColor: "#f87171", borderDash: [5, 4], tension: 0.25 },
    ] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${c.raw == null ? "—" : c.raw.toFixed(2).replace(".", ",") + "%"}` } } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: (v) => Number(v).toLocaleString("pt-BR") + "%" } } } },
  });
  const cab = (prim) => `<tr><th>${prim}</th><th class="num">Pedidos</th><th class="num">Faturamento</th><th class="num">Frete por fora</th><th class="num">Juros / taxa</th><th class="num">Desc. plataforma</th><th class="num">Total a mais</th><th class="num">Imposto 2027</th><th class="num">Frete grátis (no preço)</th></tr>`;
  const cel = (v, base, ped, n) => `<td class="num">${brl(v)}<small>${base ? pctFmt(v / base) : "—"}${ped != null ? ` · ${pctFmt(n / (ped || 1))} ped.` : ""}</small></td>`;
  const lin = (rot, l, tot) => `<tr${tot ? ' class="total"' : ""}><td>${tot ? "<b>" + rot + "</b>" : rot}</td><td class="num">${int(l.pedidos)}</td><td class="num">${brl(l.preco)}</td>
    ${cel(l.frete, l.preco, l.pedidos, l.ped_frete)}${cel(l.juros, l.preco, l.pedidos, l.ped_juros)}${cel(-l.descp, l.preco)}${cel(l.frete + l.juros - l.descp, l.preco)}${cel(l.imp_extra, l.preco)}${cel(l.frete_gratis, l.preco)}</tr>`;
  $("t-va").innerHTML = cab(VA.ag === "mes" ? "Mês" : VA.ag === "semana" ? "Semana" : "Dia") + lin("TOTAL", T, true) + linhas.slice().reverse().map((l) => lin(vaRotPer(l.periodo), l)).join("");
  // faixas de preço
  const FX = (d.faixas || []).filter((x) => !VA.canal || x.canal === VA.canal);
  const fx = [1, 2, 3, 4, 5].map((k) => ({ k, ...vaSoma(FX.filter((x) => Number(x.faixa) === k)) })).filter((x) => x.pedidos);
  $("t-va-faixa").innerHTML = cab("Preço do pedido") + fx.map((l) => lin(VA_FAIXAS[l.k], l)).join("");
  $("va-rodape").innerHTML = `${new Date(d.de + "T12:00").toLocaleDateString("pt-BR")} a ${new Date(d.ate + "T12:00").toLocaleDateString("pt-BR")} · dados desde 01/09/2026 (antes disso o histórico ainda não existe). <b>Mercado Livre</b>: frete e juros lidos dos pagamentos do pedido (o que o comprador pagou de fato; frete subsidiado pelo ML não conta). <b>Shopee</b>: frete e taxa do comprador pelo repasse; pela regra da Shopee para a NF-e de 2027, os descontos pagos pela Shopee (cupom, Pix e rebate) saem da nota, até o valor da comissão + taxa de serviço (moedas e promoção do cartão não saem). <b>Amazon</b>: frete = o que o comprador pagou além do preço dos itens. <b>TikTok</b>: ainda sem integração. Abaixo de R$ 79 no ML o comprador costuma pagar frete por fora; acima, o frete é grátis e só sobram os juros.`;
}
$("va-csv").addEventListener("click", () => {
  const d = VA.dados; if (!d) return;
  const f = (v) => (v == null ? "" : String(Math.round(Number(v) * 10000) / 10000).replace(".", ","));
  const L = (d.serie || []).filter((x) => !VA.canal || x.canal === VA.canal);
  const linhas = [["Periodo", "Canal", "Pedidos", "Faturamento", "Pedidos com frete por fora", "Frete por fora", "% frete", "Pedidos com juros", "Juros/taxa", "% juros", "Desconto plataforma", "Imposto 2027", "% imposto", "Frete gratis (no preco)", "% frete gratis"].join(";")]
    .concat(L.map((x) => [x.periodo, x.canal, x.pedidos, f(x.preco), x.ped_frete, f(x.frete), f(x.frete / (x.preco || 1)), x.ped_juros, f(x.juros), f(x.juros / (x.preco || 1)), f(x.descp), f(x.imp_extra), f(x.imp_extra / (x.preco || 1)), f(x.frete_gratis), f(x.frete_gratis / (x.preco || 1))].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `frete_juros_comprador_${d.de}_${d.ate}_${VA.ag}${VA.canal ? "_" + VA.canal.replace(/\s+/g, "_") : ""}.csv`; a.click();
});

/* ---------- DEVOLUÇÕES (acompanhamento) ---------- */
const DV = { dados: null, per: "90", canal: "", sit: "abertas", busca: "", form: null };
const DV_SIT = {
  a_caminho: ["A caminho", "a"], chegou: ["Chegou · conferir", "r"], confirmar: ["Confirmar se voltou", "a"],
  sem_retorno: ["Não volta · perda", "r"], conferida: ["Conferida", "v"], canal: ["Voltou ao Full/FBA", "n"],
  andamento: ["Em andamento no canal", "n"], cancelada: ["Cancelada", "n"],
};
const DV_MOTIVO = { NOT_RECEIPT: "não recebeu", CHANGE_MIND: "desistiu", DAMAGED_OTHERS: "chegou danificado", ITEM_DAMAGED: "chegou danificado",
  WRONG_ITEM: "item errado", ITEM_MISSING: "faltando item", DIFFERENT_DESCRIPTION: "diferente do anúncio", FUNCTIONAL_DAMAGE: "com defeito",
  NON_RECEIPT: "não recebeu", ITEM_WRONGDAMAGED: "errado ou danificado", PHYSICAL_DMG: "danificado" };
const DV_PERDAS = ["Quebrado / danificado", "Faltando peça", "Usado / sujo", "Não é o nosso produto", "Vencido", "Outro"];
const dvData = (x) => (x ? new Date(String(x).length <= 10 ? x + "T12:00" : x).toLocaleDateString("pt-BR") : "—");

$("dv-per").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { DV.per = b.dataset.p; carregarDev(); }));
$("dv-busca").addEventListener("input", (e) => { DV.busca = e.target.value; renderDev(); });

async function carregarDev() {
  $("dv-per").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.p === DV.per));
  const hoje = new Date(), de = new Date(hoje); de.setDate(de.getDate() - Number(DV.per) + 1);
  $("dv-msg").textContent = "Carregando…";
  const { data, error } = await sb.rpc("devolucoes_painel", { p_de: iso(de), p_ate: iso(hoje) });
  if (error) return ($("dv-msg").innerHTML = `<span class="desce">Erro ao carregar: ${esc(error.message)}</span>`);
  DV.dados = data; $("dv-msg").textContent = ""; renderDev();
}

function dvLinhaBase() {
  const b = DV.busca.trim().toLowerCase();
  return (DV.dados?.itens || []).filter((x) => (!DV.canal || x.canal === DV.canal)
    && (!b || [x.numero_tiny, x.numero_ecommerce, x.ref, ...(x.itens || []).map((i) => i.sku + " " + i.descricao)].join(" ").toLowerCase().includes(b)));
}
function dvFiltroSit(x) {
  const s = DV.sit;
  if (s === "abertas") return ["a_caminho", "chegou", "confirmar"].includes(x.situacao);
  if (s === "nf") return x.nf_pendente && x.situacao !== "andamento";
  if (s === "todas") return x.situacao !== "cancelada";
  return x.situacao === s;
}

function renderDev() {
  const L0 = dvLinhaBase();
  // canais
  const cont = {}; (DV.dados?.itens || []).forEach((x) => { if (x.situacao !== "cancelada") cont[x.canal] = (cont[x.canal] || 0) + 1; });
  const bt = (v, nome, n) => `<button data-c="${esc(v)}" class="${DV.canal === v ? "ativo" : ""}" role="tab"><b>${esc(nome)}</b><small>${int(n)} devoluções</small></button>`;
  $("dv-canais").innerHTML = bt("", "Todos os canais", Object.values(cont).reduce((s, v) => s + v, 0)) + Object.entries(cont).sort((a, b) => b[1] - a[1]).map(([c, n]) => bt(c, c, n)).join("");
  $("dv-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { DV.canal = b.dataset.c; renderDev(); }));
  // quadros de situação
  const soma = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const grupo = (k) => L0.filter((x) => (k === "abertas" ? ["a_caminho", "chegou", "confirmar"].includes(x.situacao) : k === "nf" ? x.nf_pendente && x.situacao !== "andamento" : x.situacao === k));
  const quadros = [
    ["abertas", "Em aberto", (g) => `${brl(soma(g, (x) => x.custo_itens))} em produto`, ""],
    ["a_caminho", "A caminho", (g) => `${brl(soma(g, (x) => x.custo_itens))} em produto`, ""],
    ["chegou", "Chegou · conferir", () => "receber, conferir e dar destino", "alerta"],
    ["confirmar", "Confirmar se voltou", () => "o canal não diz se o produto volta", "alerta"],
    ["nf", "NF de entrada pendente", (g) => `${brl(soma(g, (x) => x.impostos_venda))} de imposto a recuperar`, "alerta"],
    ["sem_retorno", "Não volta · perda", (g) => `${brl(soma(g, (x) => x.custo_itens))} em produto`, "perigo"],
    ["conferida", "Conferidas", (g) => `${int(g.filter((x) => x.destino === "estoque").length)} no estoque · ${int(g.filter((x) => x.destino === "perda").length)} perda`, ""],
    ["canal", "Voltou ao Full/FBA", () => "estoque do canal", ""],
    ["andamento", "Em andamento no canal", () => "ainda sem reembolso", ""],
    ["todas", "Todas", (g) => `${brl(soma(g, (x) => x.efeito_margem))} na margem`, ""],
  ];
  $("dv-status").innerHTML = quadros.map(([k, rot, sub, cls]) => {
    const g = k === "todas" ? L0.filter((x) => x.situacao !== "cancelada") : grupo(k);
    return `<button data-s="${k}" class="${cls} ${DV.sit === k ? "ativo" : ""}"><span>${rot}</span><b>${int(g.length)}</b><small>${sub(g)}</small></button>`;
  }).join("");
  $("dv-status").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { DV.sit = b.dataset.s; DV.form = null; renderDev(); }));
  // tabela
  const L = L0.filter(dvFiltroSit);
  const rotSit = quadros.find((q) => q[0] === DV.sit)?.[1] || "";
  $("dv-tit").textContent = `${rotSit} (${int(L.length)})`;
  const link = (x) => x.canal === "Mercado Livre" ? abrirLink(linkMlVenda(x.numero_ecommerce), "abrir no ML")
    : x.canal === "Shopee" ? abrirLink(linkShpDev(x.numero_ecommerce), "abrir no Seller Center")
    : x.canal === "Amazon" ? abrirLink(`https://sellercentral.amazon.com.br/orders-v3/order/${encodeURIComponent(x.numero_ecommerce)}`, "abrir na Amazon") : "";
  const tipo = (x) => { const t = String(x.status_canal || ""); return t.startsWith("returns") ? "Devolução" : t.startsWith("mediations") ? "Mediação" : x.canal === "Amazon" ? "Reembolso" : "Devolução"; };
  const motivo = (x) => DV_MOTIVO[x.motivo] || (x.motivo && !/^PDD/.test(x.motivo) ? x.motivo : "");
  const prod = (x) => (x.itens || []).map((i) => `${esc(i.descricao || i.sku)} <small>${esc(i.sku)} · ${int(i.qtd)} un.${i.custo_unit != null ? " · custo " + brl(i.custo_unit) : ""}</small>`).join("") || "<small>itens não encontrados no Tiny</small>";
  const ret = (x) => ({ volta: "volta para você", nao_volta: "não volta", confirmar: "sem informação", full: "volta ao Full", fba: "volta ao FBA" }[x.retorno] || "") + (x.retorno_status ? ` · ${esc(x.retorno_status)}` : "");
  const acoes = (x) => {
    if (!window.EH_ADMIN && !window.EH_ATIVO) return "";
    const b = [];
    if (["a_caminho", "confirmar"].includes(x.situacao) && !x.recebido_em) b.push(`<button class="sec mini" data-dv="recebido" data-id="${x.id}">Recebido</button>`);
    if (x.situacao !== "cancelada" && x.situacao !== "andamento") b.push(`<button class="mini" data-dv="form" data-id="${x.id}">${x.conferido_em ? "Editar" : "Conferir"}</button>`);
    if (x.conferido_em || x.recebido_em) b.push(`<button class="sec mini" data-dv="desfazer" data-id="${x.id}">Desfazer</button>`);
    return b.join(" ");
  };
  const form = (x) => `<tr class="dv-form"><td colspan="8"><div class="dv-form-grid">
      <label>Recebido em<input type="date" data-f="recebido" value="${x.recebido_em || iso(new Date())}"></label>
      <label>NF de entrada (nº)<input data-f="nf" value="${esc(x.nf_entrada || "")}" placeholder="ex.: 12345"></label>
      <label>Destino<select data-f="destino"><option value="">— escolha —</option><option value="estoque"${x.destino === "estoque" ? " selected" : ""}>Volta para o estoque</option><option value="perda"${x.destino === "perda" ? " selected" : ""}>Perda (não volta ao estoque)</option></select></label>
      <label data-f-perda class="${x.destino === "perda" ? "" : "hidden"}">Motivo da perda<select data-f="motivo">${DV_PERDAS.map((m) => `<option${x.motivo_perda === m ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label class="dv-obs">Observação<input data-f="obs" value="${esc(x.observacao || "")}" placeholder="opcional"></label>
      <button data-dv="salvar" data-id="${x.id}">Salvar conferência</button><button class="sec" data-dv="cancelar">Cancelar</button>
    </div><small>Sem NF de entrada o imposto da venda continua como custo. Pode salvar agora e informar a NF depois (clique em Editar).</small></td></tr>`;
  $("t-dv").innerHTML = `<tr><th>Pedido</th><th>Produto</th><th>Tipo / motivo</th><th>Datas</th><th class="num">Valor</th><th>Situação</th><th>Conferência</th><th></th></tr>` +
    (L.length ? L.map((x) => {
      const [rot, cor] = DV_SIT[x.situacao] || [x.situacao, "n"];
      const conf = x.conferido_em ? `${x.destino === "estoque" ? '<span class="selo v">estoque</span>' : '<span class="selo r">perda</span>'}${x.motivo_perda ? " <small>" + esc(x.motivo_perda) + "</small>" : ""}
          <small>NF entrada: ${x.nf_entrada ? esc(x.nf_entrada) : '<span class="alerta">pendente</span>'}</small><small>${dvData(x.conferido_em)}${x.conferido_por ? " · " + esc(x.conferido_por) : ""}</small>`
        : x.recebido_em ? `<small>recebido em ${dvData(x.recebido_em)}</small>` : (x.nf_pendente && x.situacao !== "andamento" ? '<small class="alerta">NF de entrada pendente</small>' : "—");
      const linha = `<tr><td class="prod"><b>${esc(x.canal)}</b><small>Tiny ${esc(x.numero_tiny || "—")} · ${esc(x.numero_ecommerce || x.ref)}</small>${link(x)}</td>
        <td class="prod">${prod(x)}</td>
        <td>${tipo(x)}<small>${esc(motivo(x))}</small></td>
        <td><small>venda ${dvData(x.data_venda)}</small><small>aberta ${dvData(x.aberta_em)}</small><small>reembolso ${x.reembolso_em ? dvData(x.reembolso_em) : "—"}</small></td>
        <td class="num">${brl(x.valor)}<small>margem ${brl(x.efeito_margem)}</small></td>
        <td><span class="selo ${cor}">${rot}</span><small>${ret(x)}</small>${x.observacao ? `<small>${esc(x.observacao)}</small>` : ""}</td>
        <td>${conf}</td><td class="dv-acoes">${acoes(x)}</td></tr>`;
      return linha + (DV.form === x.id ? form(x) : "");
    }).join("") : `<tr><td colspan="8">Nada aqui. 👍</td></tr>`);
  const tab = $("t-dv");
  tab.querySelectorAll('[data-f="destino"]').forEach((s) => s.addEventListener("change", () => s.closest("tr").querySelector("[data-f-perda]").classList.toggle("hidden", s.value !== "perda")));
  tab.querySelectorAll("[data-dv]").forEach((b) => b.addEventListener("click", () => dvAcao(b.dataset.dv, Number(b.dataset.id), b)));
}

async function dvAcao(acao, id, botao) {
  if (acao === "form") { DV.form = DV.form === id ? null : id; return renderDev(); }
  if (acao === "cancelar") { DV.form = null; return renderDev(); }
  let args = { p_id: id, p_acao: acao };
  if (acao === "desfazer" && !confirm("Desfazer o recebimento/conferência desta devolução?")) return;
  if (acao === "salvar") {
    const tr = botao.closest("tr"), v = (k) => tr.querySelector(`[data-f="${k}"]`)?.value || null;
    if (!v("destino")) return alert("Escolha o destino: volta para o estoque ou perda.");
    args = { p_id: id, p_acao: "conferir", p_recebido: v("recebido"), p_nf: v("nf"), p_destino: v("destino"), p_motivo_perda: v("destino") === "perda" ? v("motivo") : null, p_obs: v("obs") };
  }
  botao.disabled = true;
  const { error } = await sb.rpc("devolucao_registrar", args);
  if (error) { botao.disabled = false; return alert("Erro: " + error.message); }
  DV.form = null;
  $("dv-msg").innerHTML = `<span class="ok-flash">✔ ${acao === "recebido" ? "Recebimento registrado" : acao === "desfazer" ? "Desfeito" : "Conferência salva"}. A margem já foi atualizada.</span>`;
  carregarDev();
}

$("dv-csv").addEventListener("click", () => {
  const L = dvLinhaBase().filter(dvFiltroSit); if (!L.length) return;
  const f = (v) => (v == null ? "" : String(v).replace(".", ","));
  const q = (t) => `"${String(t ?? "").replace(/"/g, '""')}"`;
  const linhas = [["Canal", "Pedido Tiny", "Pedido canal", "Produtos", "Situacao", "Retorno", "Venda", "Aberta", "Reembolso", "Valor", "Custo produtos", "Imposto da venda", "Efeito na margem", "Recebido em", "NF entrada", "Destino", "Motivo perda", "Observacao", "Conferido em", "Conferido por"].join(";")]
    .concat(L.map((x) => [x.canal, x.numero_tiny, x.numero_ecommerce, q((x.itens || []).map((i) => `${i.sku} x${i.qtd}`).join(", ")), (DV_SIT[x.situacao] || [x.situacao])[0], x.retorno,
      x.data_venda || "", (x.aberta_em || "").slice(0, 10), (x.reembolso_em || "").slice(0, 10), f(x.valor), f(x.custo_itens), f(x.impostos_venda), f(x.efeito_margem),
      x.recebido_em || "", q(x.nf_entrada), x.destino || "", q(x.motivo_perda), q(x.observacao), (x.conferido_em || "").slice(0, 10), x.conferido_por || ""].join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `devolucoes_${DV.sit}_${iso(new Date())}.csv`; a.click();
});

/* ---------- margem por venda ---------- */
let MARGEM = [], CANAL_MARGEM = ""; // "" = todos os canais (padrão)
const CANAL_AMZ_MARGEM = "Amazon FBA Classic"; // nome do canal da Amazon no Tiny
const n2 = (v) => (v == null ? null : Number(v));
const brlOu = (v) => (v == null ? '<span class="pend">—</span>' : brl(v));
const pctFmt = (v) => (v == null ? "—" : (v * 100).toFixed(1).replace(".", ",") + "%");
const classePct = (v) => (v == null ? "pct-n" : v < 0 ? "pct-r" : v < 0.10 ? "pct-a" : v >= 0.15 ? "pct-v" : "pct-n");

async function carregarMargem() {
  const meu = ++REQ_ID, pDe = $("de").value, pAte = $("ate").value;
  $("t-margem").innerHTML = `<tr><td>Carregando…</td></tr>`;
  let todos = [], de = 0;
  while (true) {
    const { data, error } = await sb.from("margem_itens").select("*")
      .gte("data_pedido", pDe).lte("data_pedido", pAte)
      .order("data_pedido", { ascending: false }).order("id_pedido", { ascending: false }).order("seq")
      .range(de, de + 999);
    if (meu !== REQ_ID) return; // o período mudou enquanto carregava
    if (error) return ($("t-margem").innerHTML = `<tr><td>Erro: ${esc(error.message)}</td></tr>`);
    todos = todos.concat(data); if (data.length < 1000 || todos.length >= 20000) break; de += 1000;
  }
  MARGEM = todos;
  const ufs = [...new Set(todos.map((r) => r.uf))].sort();
  const keep = (sel, arr, rot) => { const v = $(sel).value; $(sel).innerHTML = `<option value="">${rot}</option>` + arr.map((x) => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join(""); };
  keep("mf-uf", ufs, "Todas as UFs");
  renderCanaisMargem();
  renderMargem();
}

function renderCanaisMargem() {
  const tot = {};
  MARGEM.forEach((r) => { const t = (tot[r.canal] ||= { fat: 0, n: 0 }); t.fat += Number(r.faturamento) || 0; t.n++; });
  // A Amazon entra no Tiny ~1 dia depois da venda: o botão aparece sempre, mesmo sem vendas no período.
  if (!Object.keys(tot).some((c) => /amazon/i.test(c))) tot[CANAL_AMZ_MARGEM] = { fat: 0, n: 0 };
  const canais = Object.keys(tot).sort((a, b) => tot[b].fat - tot[a].fat);
  if (CANAL_MARGEM && !tot[CANAL_MARGEM]) CANAL_MARGEM = ""; // canal sem vendas no período: volta para todos
  const fatTodos = canais.reduce((s, c) => s + tot[c].fat, 0);
  const botao = (valor, nome, t) => `<button data-canal="${esc(valor)}" class="${CANAL_MARGEM === valor ? "ativo" : ""}" role="tab" aria-selected="${CANAL_MARGEM === valor}"
      ${!t.n && /amazon/i.test(valor) ? 'title="A Amazon entra no Tiny cerca de 1 dia depois da venda"' : ""}>
      <b>${esc(nome)}</b><small>${t.n ? `${brl(t.fat)} · ${int(t.n)} itens` : /amazon/i.test(valor) ? "entra no Tiny ~1 dia depois" : "sem vendas"}</small></button>`;
  $("mf-canais").innerHTML = botao("", "Todos os canais", { fat: fatTodos, n: MARGEM.length }) + canais.map((c) => botao(c, c, tot[c])).join("");
  $("mf-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    CANAL_MARGEM = b.dataset.canal;
    renderCanaisMargem(); renderMargem();
  }));
}

function filtrosMargem() {
  const q = $("mf-busca").value.trim().toLowerCase(), c = CANAL_MARGEM, u = $("mf-uf").value, neg = $("mf-neg").checked;
  return MARGEM.filter((r) => (!c || r.canal === c) && (!u || r.uf === u) && (!neg || Number(r.margem) < 0) &&
    (!q || [r.sku, r.descricao, r.numero_ecommerce].some((x) => String(x ?? "").toLowerCase().includes(q))));
}

function renderMargem() {
  const L = filtrosMargem();
  const pend = L.filter((r) => r.pendente_canal), canaisPend = [...new Set(pend.map((r) => r.canal))];
  const ehAmz = (c) => /amazon/i.test(c), ehMl = (c) => /mercado livre|^ml_/i.test(c);
  const integrado = (c) => ehAmz(c) || ehMl(c);
  const pendAmz = pend.filter((r) => ehAmz(r.canal)).length, pendMl = pend.filter((r) => ehMl(r.canal)).length;
  const semInt = canaisPend.filter((c) => !integrado(c));
  const partes = [];
  if (semInt.length) partes.push(`${int(pend.length - pendAmz - pendMl)} itens de ${semInt.map(esc).join(", ")} ainda sem tarifa, frete e cupom: a integração desses canais ainda não foi feita, então a margem deles aparece <b>antes desses custos</b>.`);
  if (pendMl) partes.push(`${int(pendMl)} itens do Mercado Livre aguardando dados do ML (tarifa, frete, cupom ou rebate): entram sozinhos, o rebate em até 2 dias. Enquanto isso, a margem desses itens aparece <b>antes dos custos que ainda faltam</b>.`);
  if (pendAmz) partes.push(`${int(pendAmz)} itens da Amazon aguardando liquidação: as taxas entram sozinhas quando a Amazon liquidar a venda (normalmente em poucos dias).`);
  $("m-aviso").innerHTML = partes.length ? "⚠️ " + partes.join("<br>") : "";
  $("m-aviso").classList.toggle("hidden", !pend.length);
  const soma = (k) => L.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const fat = soma("faturamento"), mar = soma("margem");
  const neg = L.filter((r) => Number(r.margem) < 0 && !r.sem_custo);
  $("m-fat").textContent = brl(fat); $("m-itens").textContent = `${int(L.length)} itens`;
  $("m-mar").textContent = brl(mar); $("m-pct").textContent = fat ? pctFmt(mar / fat) + " do faturamento" + (pend.length ? " (parte antes de tarifa e frete)" : "") : "";
  $("m-imp").textContent = brl(soma("impostos_liq")); $("m-difal").textContent = "DIFAL " + brl(soma("difal"));
  $("m-neg").textContent = int(neg.length); $("m-neg").className = neg.length ? "desce" : "";
  $("m-preju").textContent = neg.length ? "prejuízo somado " + brl(neg.reduce((s, r) => s + Number(r.margem), 0)) : "nenhuma no período";
  $("m-sc").textContent = int(L.filter((r) => r.sem_custo).length);
  const max = 1500, V = L.slice(0, max);
  const custoCanal = (r) => (r.tarifa == null && r.frete_vendedor == null && r.cupom == null ? null
    : (Number(r.tarifa) || 0) - (Number(r.rebate) || 0) + (Number(r.frete_vendedor) || 0) + (Number(r.cupom) || 0));
  const detCanal = (r) => `Tarifa ${brl(r.tarifa || 0)} · Rebate ${brl(r.rebate || 0)} · Frete ${brl(r.frete_vendedor || 0)} · Cupom ${brl(r.cupom || 0)}`;
  $("t-margem").innerHTML = `<colgroup><col class="c-data"><col class="c-ped"><col class="c-prod"><col class="c-uf"><col class="c-qtd">
      <col class="c-val"><col class="c-val"><col class="c-val"><col class="c-val"><col class="c-mar"><col class="c-pct"></colgroup>
    <tr><th>Data · Canal</th><th>Pedido</th><th>SKU / Produto</th><th>UF</th><th class="num">Qtd</th><th class="num">Faturam.</th><th class="num">Custo</th>
      <th class="num" title="Impostos líquidos; embaixo, o DIFAL que já está dentro deles">Impostos</th>
      <th class="num" title="Tarifa − rebate + frete do vendedor + cupom">Custos canal</th><th class="num">Margem</th><th class="num">%</th></tr>` +
    (V.length ? V.map((r, i) => { const cc = custoCanal(r), cls = classePct(n2(r.margem_pct)); return `<tr class="lin ${r.sem_custo ? "semcusto" : ""}" data-i="${i}">
      <td><b>${new Date(r.data_pedido + "T12:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" })}</b><small>${esc(r.canal)}${r.logistica && r.logistica !== "—" ? " · " + esc(r.logistica) : ""}</small></td>
      <td class="ped">${esc(r.numero_ecommerce ?? "")}</td>
      <td class="prod" title="${esc(r.sku)} · ${esc(r.descricao)}"><b>${esc(r.sku)}</b><small>${esc(r.descricao ?? "")}</small></td>
      <td>${esc(r.uf)}</td><td class="num">${int(r.qtd)}</td><td class="num">${brl(r.faturamento)}</td>
      <td class="num">${r.sem_custo ? "sem custo" : brl(r.custo)}</td>
      <td class="num">${brl(r.impostos_liq)}<small>DIFAL ${brl(r.difal)}</small></td>
      <td class="num" ${cc == null ? "" : `title="${detCanal(r)}"`}>${cc == null ? '<span class="pend">pendente</span>' : brl(cc)}</td>
      <td class="num ${cls}">${brl(r.margem)}</td><td class="num ${cls}">${r.sem_custo ? "—" : pctFmt(n2(r.margem_pct))}</td></tr>`; }).join("")
      : `<tr><td colspan="11">${/amazon/i.test(CANAL_MARGEM) && !MARGEM.some((r) => /amazon/i.test(r.canal))
        ? "Nenhuma venda da Amazon neste período ainda. O Tiny cria os pedidos da Amazon cerca de 1 dia depois da venda: as vendas de hoje aparecem amanhã. Use “Ontem” ou “7 dias”."
        : "Nenhuma venda no período/filtro."}</td></tr>`);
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
      ${Number(r.cred_canal) ? lin("(+) Crédito de CBS sobre tarifa e frete", "+ " + brl(r.cred_canal)) : ""}
      ${lin("= Margem de contribuição", `<span class="${classePct(n2(r.margem_pct))}">${brl(r.margem)} · ${pctFmt(n2(r.margem_pct))}</span>`, "tot")}
    </table>`;
  $("modal").classList.remove("hidden");
}
$("modal-x").addEventListener("click", () => $("modal").classList.add("hidden"));
$("modal").addEventListener("click", (e) => { if (e.target.id === "modal") $("modal").classList.add("hidden"); });
["mf-busca", "mf-uf", "mf-neg"].forEach((id) => $(id).addEventListener(id === "mf-busca" ? "input" : "change", renderMargem));
$("m-csv").addEventListener("click", () => {
  const sufixo = CANAL_MARGEM ? "_" + CANAL_MARGEM.normalize("NFD").replace(/[^\w]+/g, "-").toLowerCase() : "";
  const cols = ["data_pedido","canal","logistica","numero_ecommerce","sku","descricao","uf","origem","regime","qtd","faturamento","custo","icms_venda","icms_sp","difal","cred_icms","pis","cofins","cbs","ibs","ipi_deb","ipi_cred","impostos_liq","tarifa","rebate","frete_vendedor","cupom","cred_canal","margem","margem_pct","sem_custo"];
  const csv = [cols.join(";")].concat(filtrosMargem().map((r) => cols.map((k) => {
    let x = r[k] ?? ""; if (k !== "numero_ecommerce" && k !== "sku" && x !== "" && !isNaN(x)) x = String(x).replace(".", ",");
    return `"${String(x).replace(/"/g, '""')}"`; }).join(";"))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `margem${sufixo}_${$("de").value}_${$("ate").value}.csv`; a.click();
});

/* ---------- utilitários de número (aceita 1.234,56 · 1234,56 · 1234.56) ---------- */
const parseBR = (s) => {
  s = String(s ?? "").trim().replace(/[R$\s%]/g, ""); if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{3}(\.|$)/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s); return isNaN(n) ? null : n;
};
const N = (v) => Number(v) || 0;
const num2 = (v) => N(v).toFixed(2).replace(".", ",");
const pct1 = (v) => (isFinite(v) ? (v * 100).toFixed(1).replace(".", ",") + "%" : "—");
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mesRot = (d) => MESES[Number(d.slice(5, 7)) - 1] + "/" + d.slice(2, 4);
const fimMes = (m) => { const [y, mm] = m.split("-").map(Number); return iso(new Date(y, mm, 0)); };
const somaMes = (m, n) => { const [y, mm] = m.split("-").map(Number); const d = new Date(y, mm - 1 + n, 1); return iso(d).slice(0, 7); };

/* ---------- DRE ---------- */
let DRE = [], DRE_TOT = null;
const dreAbertos = new Set();

function pontoEq(fix, mc, regime) {
  if (fix <= 0) return 0;
  if (regime === "REAL") return mc > 0 ? fix / mc : Infinity;
  // Presumido: IRPJ 15%×8% + CSLL 9%×12% = 2,28% do faturamento; adicional de IR 10% sobre o que passar de R$ 250 mil/mês
  let F = mc - 0.0228 > 0 ? fix / (mc - 0.0228) : Infinity;
  if (F > 250000) F = mc - 0.0308 > 0 ? (fix - 2000) / (mc - 0.0308) : Infinity;
  return F;
}

function derivar(o) {
  o.rec_liq = o.receita - o.cancelamentos;
  o.impostos = o.icms_sp + o.difal + o.pis + o.cofins + o.cbs + o.ibs + o.ipi_deb + N(o.nota27);
  o.lucro_bruto = o.rec_liq - o.impostos - o.cmv;
  o.canal = o.tarifa_cheia - o.rebate + o.frete + o.cupom;
  o.ads = o.ads_prod + o.ads_seg;
  o.full = o.full_arm + o.full_col + o.full_inc;
  o.outros_canal = o.difal_ret + o.devol + o.tar_av;
  o.mc_final = o.margem - o.ads - o.full - o.outros_canal + N(o.cred_canal);
  o.desp = o.fixas + o.desp_mes;
  o.ll = o.lair - o.ir;
  o.mc_pct = o.rec_liq ? o.mc_final / o.rec_liq : 0;
  return o;
}
function calcMes(x) {
  const o = {};
  for (const k in x) o[k] = ["mes", "regime", "fatura_atualizada"].includes(k) ? x[k] : N(x[k]);
  derivar(o);
  o.pe = pontoEq(o.desp, o.mc_pct, o.regime);
  return o;
}
const CAMPOS_SOMA = ["receita","cancelamentos","icms_sp","difal","pis","cofins","cbs","ibs","ipi_deb","cmv","tarifa_cheia","rebate","frete","cupom","margem","ads_prod","ads_seg","full_arm","full_col","full_inc","difal_ret","devol","tar_av","fixas","desp_mes","ir","lair","itens","pend_canal","sem_custo","ads_ml","ads_amz","ads_shp","ads_tt","nota27","cred_canal","cred_desp","custo_cheio","ir_pres"];
// Ads por canal (vem de fatura_canal): detalhe da linha de Publicidade na visão da empresa toda
const ADS_CANAIS = [["Mercado Livre", "ads_ml"], ["Amazon", "ads_amz"], ["Shopee", "ads_shp"], ["TikTok Shop", "ads_tt"]];
function somar(lista) {
  const t = {}; CAMPOS_SOMA.forEach((k) => (t[k] = lista.reduce((s, o) => s + N(o[k]), 0)));
  return derivar(t);
}

// cat: rec = receitas (verde) · sai = saídas (rosa) · res = resultados (ciano)
const LINHAS_DRE = [
  { rot: "Receita bruta de vendas", k: "receita", cat: "rec" },
  { rot: "(−) Cancelamentos", k: "cancelamentos", neg: 1, cat: "sai" },
  { rot: "= Receita líquida", k: "rec_liq", tipo: "sub", cat: "rec" },
  { rot: "(−) Impostos sobre vendas", k: "impostos", neg: 1, cat: "sai", filhos: [["ICMS SP", "icms_sp"], ["DIFAL (ICMS do estado do cliente)", "difal"], ["PIS", "pis"], ["COFINS", "cofins"], ["CBS", "cbs"], ["IBS", "ibs"], ["Imposto sobre frete e juros pagos pelo comprador (nota 2027)", "nota27", 0, 1], ["IPI", "ipi_deb"]] },
  { rot: "(−) Custo das mercadorias (CMV, líquido de créditos)", k: "cmv", neg: 1, cat: "sai" },
  { rot: "= Lucro bruto", k: "lucro_bruto", tipo: "sub", cat: "res" },
  { rot: "(−) Custos do canal por venda", k: "canal", neg: 1, pend: 1, cat: "sai", filhos: [["Tarifa do marketplace", "tarifa_cheia"], ["(+) Rebate", "rebate", 1], ["Frete do vendedor", "frete"], ["Cupom do vendedor", "cupom"]] },
  { rot: "(−) Publicidade (Ads)", k: "ads", neg: 1, fat: 1, cat: "sai", filhos: [["Product Ads", "ads_prod"], ["Ads de seguidores", "ads_seg"]] },
  { rot: "(−) Full / FBA (armazenagem, coleta, remoção)", k: "full", neg: 1, fat: 1, cat: "sai", filhos: [["Armazenagem", "full_arm"], ["Coleta / remoção", "full_col"], ["Inconformidade", "full_inc"]] },
  { rot: "(−) Outros da fatura do canal", k: "outros_canal", neg: 1, fat: 1, cat: "sai", filhos: [["DIFAL retido pelo ML", "difal_ret"], ["Devoluções e reembolsos", "devol"], ["Tarifas avulsas e ajustes", "tar_av"]] },
  { rot: "(+) Crédito de CBS/IBS sobre tarifas, frete, Ads e Full", k: "cred_canal", cat: "rec", so27: 1 },
  { rot: "= Margem de contribuição", k: "mc_final", tipo: "sub", cat: "res" },
  { rot: "(−) Despesas fixas", k: "fixas", neg: 1, cat: "sai", rateio: 1 },
  { rot: "(−) Despesas do mês", k: "desp_mes", neg: 1, cat: "sai", rateio: 1 },
  { rot: "(+) Crédito de CBS/IBS sobre despesas", k: "cred_desp", cat: "rec", so27: 1, rateio: 1 },
  { rot: "= Lucro antes do IR/CSLL", k: "lair", tipo: "sub", cat: "res" },
  { rot: "(−) IRPJ + CSLL", k: "ir", neg: 1, cat: "sai", rateio: 1 },
  { rot: "= Lucro líquido", k: "ll", tipo: "fim", cat: "res" },
];
let DRE_CANAL = ""; // "" = empresa toda (padrão)
// so27 / 4º item do filho = linha que só aparece quando tem valor (regras de 2027)
const filhosDre = (L, T = DRE_TOT) => (L.k === "ads" && !DRE_CANAL ? ADS_CANAIS : L.filhos)?.filter((f) => !f[3] || N(T?.[f[1]]));
const linhasDre = (T) => LINHAS_DRE.filter((L) => !L.so27 || N(T?.[L.k]));
const CANAIS_COM_FATURA = ["", "Mercado Livre", "Amazon"];

function dreInit() {
  if ($("dre-de").value) return;
  const atual = iso(new Date()).slice(0, 7), seis = somaMes(atual, -5);
  definirPeriodoDre(seis < "2026-09" ? "2026-09" : seis, atual, "int", false);
}
// modo: "atual" (mês atual) · "mes" (um mês escolhido) · "int" (intervalo personalizado)
function definirPeriodoDre(de, ate, modo, recarregar = true) {
  if (de > ate) [de, ate] = [ate, de];
  $("dre-de").value = de; $("dre-ate").value = ate;
  const rot = (m) => mesRot(m + "-01");
  $("dre-periodos").querySelector('[data-dp="atual"]').classList.toggle("ativo", modo === "atual");
  $("dre-btn-mes").classList.toggle("ativo", modo === "mes");
  $("dre-btn-int").classList.toggle("ativo", modo === "int");
  $("dre-rot-mes").textContent = modo === "mes" ? rot(de) : "";
  $("dre-rot-int").textContent = modo === "int" ? (de === ate ? rot(de) : rot(de) + " – " + rot(ate)) : "";
  if (recarregar) carregarDre();
}

/* seletor de meses (um mês ou intervalo) */
const MP = { modo: "mes", ano: 0, ini: null, fim: null, botao: null, alvo: "dre" };
const definirPeriodoAlvo = (de, ate, modo) => ({ df: definirPeriodoDf, vc: definirPeriodoVc }[MP.alvo] || definirPeriodoDre)(de, ate, modo);
function abrirMeses(modo, botao, alvo = "dre") {
  const pop = $("dre-pop");
  if (!pop.classList.contains("hidden") && MP.modo === modo && MP.alvo === alvo) return fecharMeses();
  MP.modo = modo; MP.botao = botao; MP.alvo = alvo;
  MP.ini = modo === "int" ? $(alvo + "-de").value : null; MP.fim = modo === "int" ? $(alvo + "-ate").value : null;
  MP.ano = Number(($(alvo + "-ate").value || iso(new Date())).slice(0, 4));
  popCamada(pop, false);
  botao.parentElement.appendChild(pop); // abre embaixo do botão clicado
  pop.classList.remove("hidden"); popCamada(pop, true);
  renderMeses();
  pop.style.left = "auto"; pop.style.right = "0";
  if (innerWidth > 640 && pop.getBoundingClientRect().left < 12) { pop.style.left = "0"; pop.style.right = "auto"; }
}
function fecharMeses() { $("dre-pop").classList.add("hidden"); popCamada($("dre-pop"), false); }
function renderMeses() {
  const hoje = iso(new Date()).slice(0, 7), anoHoje = Number(hoje.slice(0, 4));
  $("dre-ano").textContent = MP.ano;
  $("dre-ano-prox").style.visibility = MP.ano >= anoHoje ? "hidden" : "visible";
  $("dre-meses").innerHTML = MESES.map((nome, i) => {
    const m = `${MP.ano}-${String(i + 1).padStart(2, "0")}`;
    const cls = [m === hoje && "atual", m === MP.ini && "ini", (m === MP.fim || (m === MP.ini && !MP.fim)) && "fim",
      MP.ini && MP.fim && m > MP.ini && m < MP.fim && "entre"].filter(Boolean).join(" ");
    return `<button type="button" data-m="${m}" class="${cls}" ${m > hoje ? "disabled" : ""}>${nome}</button>`;
  }).join("");
  const longo = (m) => MESES_LONGOS[Number(m.slice(5, 7)) - 1] + " de " + m.slice(0, 4);
  const umMes = MP.modo === "mes";
  $("dre-aplicar").classList.toggle("hidden", umMes);
  $("dre-sel").textContent = umMes ? "Clique no mês"
    : !MP.ini ? "Clique no mês inicial e depois no final"
    : !MP.fim ? `De ${longo(MP.ini)} — agora o mês final (ou Aplicar para só esse mês)`
    : `De ${longo(MP.ini)} até ${longo(MP.fim)}`;
  $("dre-aplicar").disabled = !MP.ini;
  $("dre-meses").querySelectorAll("button[data-m]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const m = b.dataset.m;
    if (umMes) { fecharMeses(); return definirPeriodoAlvo(m, m, "mes"); }
    if (!MP.ini || MP.fim) { MP.ini = m; MP.fim = null; }
    else if (m < MP.ini) { MP.fim = MP.ini; MP.ini = m; }
    else MP.fim = m;
    renderMeses();
  }));
}
$("dre-periodos").querySelector('[data-dp="atual"]').addEventListener("click", () => {
  fecharMeses(); const m = iso(new Date()).slice(0, 7); definirPeriodoDre(m, m, "atual");
});
$("dre-btn-mes").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("mes", $("dre-btn-mes")); });
$("dre-btn-int").addEventListener("click", (e) => { e.stopPropagation(); abrirMeses("int", $("dre-btn-int")); });
$("dre-pop").addEventListener("click", (e) => e.stopPropagation());
$("dre-ano-ant").addEventListener("click", () => { MP.ano--; renderMeses(); });
$("dre-ano-prox").addEventListener("click", () => { MP.ano++; renderMeses(); });
$("dre-cancelar").addEventListener("click", fecharMeses);
$("dre-aplicar").addEventListener("click", () => { if (!MP.ini) return; fecharMeses(); definirPeriodoAlvo(MP.ini, MP.fim || MP.ini, "int"); });
document.addEventListener("click", () => { if (!$("dre-pop").classList.contains("hidden")) fecharMeses(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharMeses(); });

async function carregarDre() {
  dreInit();
  if ($("dre-de").value > $("dre-ate").value) $("dre-ate").value = $("dre-de").value;
  $("t-dre").innerHTML = `<tr><td>Carregando…</td></tr>`;
  const pDe = $("dre-de").value + "-01", pAte = $("dre-ate").value + "-01";
  const [res, can, fatc] = await Promise.all([
    sb.rpc("dre", { p_de: pDe, p_ate: pAte, p_canal: DRE_CANAL || null }),
    sb.rpc("dre_canais", { p_de: pDe, p_ate: pAte }),
    sb.from("fatura_canal").select("mes,canal,product_ads,ads_seguidores").gte("mes", pDe).lte("mes", pAte),
  ]);
  const { data, error } = res;
  renderCanaisDre(can.data || []);
  if (error) {
    if (/JWT|acesso negado/i.test(error.message)) return mostrarLogin("Sua sessão expirou. Entre novamente.");
    return ($("t-dre").innerHTML = `<tr><td>Erro: ${esc(error.message)}</td></tr>`);
  }
  DRE = (data || []).map(calcMes);
  DRE.forEach((o) => {
    o.sem_ads = {};
    ADS_CANAIS.forEach(([c, k]) => {
      const f = (fatc.data || []).find((x) => x.canal === c && x.mes === o.mes);
      o[k] = f ? N(f.product_ads) + N(f.ads_seguidores) : 0;
      o.sem_ads[k] = !fatc.error && !f;
    });
  });
  await carregarReal(pDe, pAte);
  DRE_TOT = somar(DRE);
  renderDre(); simInit(); graficoPe(); renderReal();
}

/* ---------- Lucro Real (regras de 2027) ---------- */
// Refaz os meses pelas regras de 2027: sai PIS/COFINS/IPI, entra CBS/IBS por fora (base sem ICMS) com crédito, IRPJ/CSLL sobre o lucro.
// A mesma conta vale para a DRE oficial nos meses em que o regime já é Lucro Real (premissas padrão).
const REAL_PADRAO = { compra: 1, canal: 1, desp: 0, nota: true };
const REAL = { ver: false, k: { ...REAL_PADRAO }, par: null, base: null, baseEmp: null, emp: null, acr: [], estoque: undefined, erro: "", lista: [], tot: null };
const irReal = (l) => (l > 0 ? 0.24 * l + 0.10 * Math.max(l - 20000, 0) : 0);
const irPresumido = (f) => 0.15 * 0.08 * f + 0.10 * Math.max(0.08 * f - 20000, 0) + 0.09 * 0.12 * f;

function mesSemIr(o, b, acr, P, K) {
  const t = P.cbs + P.ibs, v = 1 + t, r = { ...o };
  const nota = N(b?.base_nota), icms = N(b?.icms), custo = N(b?.custo), ci = N(b?.cred_icms);
  const venda = (nota - icms) / v, aicms = nota ? icms / nota : 0;
  r.pis = r.cofins = r.ipi_deb = 0;
  r.cbs = venda * P.cbs; r.ibs = venda * P.ibs;
  r.nota27 = K.nota ? acr * (aicms + (1 - aicms) * t / v) : 0;
  r.custo_cheio = custo;
  r.cmv = custo - ci - (custo - ci) / v * t * K.compra;
  r.cred_canal = (o.canal + o.ads + o.full + o.tar_av - o.cupom) / v * t * K.canal;
  r.cred_desp = K.desp * N(o.share) / v * t;
  r.margem = o.rec_liq - (r.icms_sp + r.difal + r.cbs + r.ibs + r.nota27) - r.cmv - o.canal;
  derivar(r);
  r.lair = r.mc_final - r.desp + r.cred_desp;
  return r;
}
function refazerReal(lista, K) {
  const acrDe = (mes, canal) => REAL.acr.filter((x) => x.periodo === mes && (!canal || x.canal === canal)).reduce((s, x) => s + N(x.frete) + N(x.juros) - N(x.descp), 0);
  const acha = (B, mes) => (B?.meses || []).find((x) => x.mes === mes);
  return lista.map((o) => {
    const r = mesSemIr(o, acha(REAL.base, o.mes), acrDe(o.mes, DRE_CANAL), REAL.par, K);
    const e0 = DRE_CANAL ? REAL.emp.find((x) => x.mes === o.mes) : o;
    const e = DRE_CANAL ? mesSemIr(e0, acha(REAL.baseEmp, o.mes), acrDe(o.mes, ""), REAL.par, K) : r;
    r.ir = irReal(e.lair) * N(o.share); r.ir_pres = irPresumido(e0.rec_liq) * N(o.share);
    r.regime = "REAL"; derivar(r); r.pe = pontoEq(r.desp - r.cred_desp, r.mc_pct, "REAL");
    return r;
  });
}
async function carregarReal(pDe, pAte) {
  REAL.erro = ""; REAL.par = null;
  if (!REAL.ver && !DRE.some((o) => o.regime === "REAL")) return;
  const nada = Promise.resolve({ data: null });
  const [b, be, em, ac, es] = await Promise.all([
    sb.rpc("dre_real_base", { p_de: pDe, p_ate: pAte, p_canal: DRE_CANAL || null }),
    DRE_CANAL ? sb.rpc("dre_real_base", { p_de: pDe, p_ate: pAte, p_canal: null }) : nada,
    DRE_CANAL ? sb.rpc("dre", { p_de: pDe, p_ate: pAte, p_canal: null }) : nada,
    sb.rpc("acrescimos_comprador", { p_de: pDe, p_ate: fimMes(pAte.slice(0, 7)), p_canal: null, p_agrupar: "mes" }),
    REAL.estoque === undefined ? sb.rpc("estoque_credito_cbs") : nada,
  ]);
  const er = b.error || be.error || em.error || ac.error;
  if (er) { REAL.erro = er.message; return; }
  REAL.base = b.data; REAL.baseEmp = be.data; REAL.emp = (em.data || []).map(calcMes); REAL.acr = ac.data?.serie || [];
  REAL.par = { cbs: N(b.data.param.cbs), ibs: N(b.data.param.ibs) };
  if (es.data) REAL.estoque = es.data;
  const oficiais = refazerReal(DRE, REAL_PADRAO);
  DRE = DRE.map((o, i) => (o.regime === "REAL" ? oficiais[i] : o));
}

function renderReal() {
  $("dre-normal").classList.toggle("hidden", REAL.ver); $("dre-real").classList.toggle("hidden", !REAL.ver);
  document.querySelectorAll("#dre-vista button").forEach((b) => b.classList.toggle("ativo", (b.dataset.v === "real") === REAL.ver));
  if (!REAL.ver) return;
  if (!REAL.par || !DRE.length) { $("r-kpis").innerHTML = ""; $("t-comp").innerHTML = ""; $("t-real").innerHTML = `<tr><td>${REAL.erro ? "Erro: " + esc(REAL.erro) : "Sem dados no período."}</td></tr>`; return; }
  const R = (REAL.lista = refazerReal(DRE, REAL.k)), T = (REAL.tot = somar(R));
  tabelaDre("t-real", R, T, renderReal);
  // comparação: só meses que de fato foram Presumido
  const idx = DRE.map((o, i) => i).filter((i) => DRE[i].regime !== "REAL");
  const A = idx.map((i) => DRE[i]), B = idx.map((i) => R[i]), TA = somar(A), TB = somar(B);
  // imposto sobre a venda já descontados os créditos (compra e canal)
  const impA = (a, b) => a.impostos - (b.custo_cheio - a.cmv), impB = (b) => b.impostos - (b.custo_cheio - b.cmv) - b.cred_canal - b.cred_desp;
  const kpi = (r, v, s, c = "", d = "") => `<div class="card kpi ${d}"><span class="rot">${r}</span><b class="${c}">${v}</b><small>${s}</small></div>`;
  const pc = (v, o) => (o.rec_liq ? pct1(v / o.rec_liq) + " da receita líquida" : "");
  const dif = TB.ll - TA.ll, sinal = (v) => (v > 0 ? "+ " : "") + brl(v);
  $("r-kpis").innerHTML = !A.length ? kpi("Lucro líquido", brl(T.ll), "Lucro Real já em vigor no período", T.ll < 0 ? "desce" : "", "destaque") :
      kpi("Lucro líquido hoje", brl(TA.ll), "Presumido · " + pc(TA.ll, TA), TA.ll < 0 ? "desce" : "")
    + kpi("Lucro líquido no Lucro Real", brl(TB.ll), "regras de 2027 · " + pc(TB.ll, TB), TB.ll < 0 ? "desce" : "", "destaque")
    + kpi("Diferença no período", sinal(dif), `média ${sinal(dif / A.length)}/mês`, dif < 0 ? "desce" : "sobe")
    + kpi("Impostos sobre a venda", brl(impB(TB)), `já com os créditos · hoje ${brl(impA(TA, TB))}`)
    + kpi("IRPJ + CSLL", brl(TB.ir), `sobre o lucro · hoje ${brl(TA.ir)} (sobre o faturamento)`);
  const lin = (rot, f, cls = "", sin = false) => `<tr class="${cls}"><td>${rot}</td>${A.map((a, i) => [a, B[i]]).concat([[TA, TB]]).map(([a, b]) => { const v = f(a, b); return `<td class="num${v < 0 && sin ? " desce" : ""}">${sin === 2 ? sinal(v) : brl(v)}</td>`; }).join("")}</tr>`;
  $("t-comp").innerHTML = !A.length ? `<tr><td>No período escolhido o regime já é Lucro Real.</td></tr>` :
    `<tr><th>Presumido hoje × Lucro Real 2027</th>${A.map((o) => `<th class="num">${mesRot(o.mes)}</th>`).join("")}<th class="num">Total</th></tr>`
    + lin("Receita líquida", (a) => a.rec_liq, "cat-rec")
    + lin("Impostos sobre a venda, já com créditos · hoje", impA, "cat-sai") + lin("Impostos sobre a venda, já com créditos · Real", (a, b) => impB(b), "cat-sai")
    + lin("IRPJ + CSLL · hoje", (a) => a.ir, "cat-sai") + lin("IRPJ + CSLL · Real", (a, b) => b.ir, "cat-sai")
    + lin("Lucro líquido · hoje (Presumido)", (a) => a.ll, "cat-res", 1) + lin("Lucro líquido · Lucro Real 2027", (a, b) => b.ll, "cat-res", 1)
    + lin("Diferença", (a, b) => b.ll - a.ll, "fim cat-res", 2)
    + lin("Se ficasse no Presumido em 2027 (CBS + IR sobre o faturamento)", (a, b) => b.lair - b.ir_pres, "", 1);
  // estoque de 31/12
  const E = REAL.estoque;
  if (E) {
    const c = N(E.nacional) * 0.0925, l = (r, v, k = "") => `<tr class="${k}"><td>${r}</td><td>${v}</td></tr>`;
    $("r-estoque").innerHTML = l("Estoque nacional hoje, a custo", brl(E.nacional)) + l("Crédito estimado (9,25%)", brl(c)) + l("Abatimento da CBS por mês, em 12 parcelas", brl(c / 12), "tot")
      + l("Estoque importado hoje, a custo", brl(E.importado)) + l("Crédito dos importados", "PIS/Cofins pagos na importação")
      + (E.sem_custo ? l("Produtos com estoque e sem custo (fora da conta)", int(E.sem_custo)) : "");
  }
  const av = [`Simulação: os meses abaixo aconteceram no Presumido e foram refeitos com as regras de 2027, mantendo os <b>mesmos preços, custos e vendas</b>. CBS <b>${pcFmtP(REAL.par.cbs)}%</b> + IBS <b>${pcFmtP(REAL.par.ibs)}%</b>; saem PIS, COFINS e IPI.`];
  if (DRE_CANAL) av.push(`Mostrando só <b>${esc(DRE_CANAL)}</b>: despesas e IRPJ/CSLL são da empresa toda, rateados pelo faturamento.`);
  const hoje = iso(new Date()).slice(0, 7);
  if (DRE.some((o) => o.mes.slice(0, 7) === hoje)) av.push(`<b>${mesRot(hoje + "-01")}</b> está parcial: tem as vendas até agora, mas as despesas fixas do mês inteiro.`);
  if (T.pend_canal) av.push(`${int(T.pend_canal)} itens ainda sem tarifa e frete do canal: o lucro aparece <b>acima do real</b>, nos dois regimes.`);
  $("r-aviso").innerHTML = av.join("<br>");
}
document.querySelectorAll("#dre-vista button").forEach((b) => b.addEventListener("click", () => { REAL.ver = b.dataset.v === "real"; carregarDre(); }));
function lerPremissas() {
  const pc = (id) => Math.min(100, Math.max(0, parseBR($(id).value) || 0)) / 100;
  REAL.k = { compra: pc("r-compra"), canal: pc("r-canal"), desp: Math.max(0, parseBR($("r-desp").value) || 0), nota: $("r-nota").value === "sim" };
  renderReal();
}
["r-compra", "r-canal", "r-desp"].forEach((id) => $(id).addEventListener("input", lerPremissas));
$("r-nota").addEventListener("change", lerPremissas);

function renderCanaisDre(lista) {
  if (DRE_CANAL && !lista.some((c) => c.grupo === DRE_CANAL)) lista = lista.concat([{ grupo: DRE_CANAL, fat: 0 }]);
  const total = lista.reduce((s, c) => s + N(c.fat), 0);
  const botao = (valor, nome, fat) => `<button data-canal="${esc(valor)}" class="${DRE_CANAL === valor ? "ativo" : ""}" role="tab" aria-selected="${DRE_CANAL === valor}">
      <b>${esc(nome)}</b><small>${brl(fat)}${valor && total ? " · " + pct1(fat / total) : ""}</small></button>`;
  $("dre-canais").innerHTML = botao("", "Empresa toda", total) + lista.map((c) => botao(c.grupo, c.grupo, N(c.fat))).join("");
  $("dre-canais").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    if (DRE_CANAL === b.dataset.canal) return;
    DRE_CANAL = b.dataset.canal; carregarDre();
  }));
}

function celula(o, k, neg, linha) {
  const v = N(o[k]);
  if (o.mes && o.sem_ads?.[k]) return `<td class="num estim">sem lançamento</td>`;
  if (linha?.pend && o.itens > 0 && o.pend_canal >= o.itens && !v) return `<td class="num estim">pendente</td>`;
  if (linha?.fat && o.mes && !o.fatura_atualizada && CANAIS_COM_FATURA.includes(DRE_CANAL)) return `<td class="num estim">sem fatura</td>`;
  const txt = neg ? (v ? brl(-v) : "—") : brl(v);
  const cls = !neg && v < 0 ? " desce" : "";
  return `<td class="num${cls}">${txt}</td>`;
}

function tabelaDre(id, lista, T, refazer) {
  let h = `<tr><th>Conta</th>${lista.map((o) => `<th class="num" title="Regime ${o.regime === "REAL" ? "Lucro Real" : "Lucro Presumido"}">${mesRot(o.mes)}<br><small>${o.regime === "REAL" ? "Real" : "Presumido"}</small></th>`).join("")}<th class="num">Total</th><th class="num">% rec. líq.</th></tr>`;
  linhasDre(T).forEach((L) => {
    const i = L.k;
    const aberto = dreAbertos.has(i);
    const cls = (L.filhos ? "grupo" + (aberto ? " aberto" : "") : L.tipo || "") + " cat-" + L.cat;
    const rot = L.rateio && DRE_CANAL ? `${L.rot} <span class="rateio" title="Parte do canal, proporcional ao faturamento dele no mês">rateio</span>` : L.rot;
    h += `<tr class="${cls}" data-i="${i}"><td>${rot}</td>${lista.map((o) => celula(o, L.k, L.neg, L)).join("")}${celula(T, L.k, L.neg)}<td class="num pc">${T.rec_liq ? pct1(N(T[L.k]) / T.rec_liq) : "—"}</td></tr>`;
    (filhosDre(L, T) || []).forEach(([rot, k, positivo]) => {
      h += `<tr class="det cat-${L.cat}${aberto ? "" : " hidden"}"><td>${rot}</td>${lista.map((o) => celula(o, k, !positivo, L)).join("")}${celula(T, k, !positivo)}<td class="num pc">${T.rec_liq ? pct1(N(T[k]) / T.rec_liq) : "—"}</td></tr>`;
    });
  });
  $(id).innerHTML = h;
  $(id).querySelectorAll("tr.grupo td:first-child").forEach((td) => td.addEventListener("click", () => {
    const i = td.parentElement.dataset.i; dreAbertos.has(i) ? dreAbertos.delete(i) : dreAbertos.add(i); refazer();
  }));
}

function renderDre() {
  if (!DRE.length) return ($("t-dre").innerHTML = `<tr><td>Sem dados no período.</td></tr>`);
  const T = DRE_TOT;
  tabelaDre("t-dre", DRE, T, renderDre);

  // KPIs
  const n = DRE.length;
  $("d-rec").textContent = brl(T.rec_liq); $("d-rec-s").textContent = `média ${brl(T.rec_liq / n)}/mês · ${int(T.itens)} itens`;
  $("d-mc").textContent = brl(T.mc_final); $("d-mc-s").textContent = pct1(T.mc_pct) + " da receita líquida";
  $("d-fix").textContent = brl(T.desp); $("d-fix-s").textContent = T.desp ? `média ${brl(T.desp / n)}/mês` : "nada lançado ainda";
  $("d-ll").textContent = brl(T.ll); $("d-ll").className = T.ll < 0 ? "desce" : "";
  $("d-ll-s").textContent = T.rec_liq ? pct1(T.ll / T.rec_liq) + " da receita líquida · IR/CSLL " + brl(T.ir) : "";
  const regimeAtual = DRE[n - 1].regime, peMedio = pontoEq(T.desp / n, T.mc_pct, regimeAtual);
  if (!T.desp) { $("d-pe").textContent = "—"; $("d-pe-s").textContent = "lance as despesas fixas para calcular"; }
  else if (!isFinite(peMedio)) { $("d-pe").textContent = "não atinge"; $("d-pe-s").textContent = "margem não cobre as despesas"; }
  else {
    $("d-pe").textContent = brl(peMedio) + "/mês";
    const folga = (T.rec_liq / n) / peMedio - 1;
    $("d-pe-s").textContent = (folga >= 0 ? "faturando " + pct1(folga) + " acima" : "faltam " + pct1(-folga)) + " (média do período)";
  }

  // Avisos
  const av = [];
  if (DRE_CANAL) av.push(`Mostrando só <b>${esc(DRE_CANAL)}</b>. Despesas fixas, despesas do mês e IR/CSLL são da empresa toda e entram aqui <b>rateadas</b> pela parte do canal no faturamento de cada mês. A soma dos canais dá a DRE da empresa.`);
  if (T.pend_canal) av.push(`⚠️ ${int(T.pend_canal)} itens ainda sem tarifa, frete e cupom do canal (canais sem integração, ou vendas da Amazon aguardando liquidação). Nesses itens, margem e lucro aparecem <b>acima do real</b>.`);
  const semFat = CANAIS_COM_FATURA.includes(DRE_CANAL) ? DRE.filter((o) => !o.fatura_atualizada).map((o) => mesRot(o.mes)) : [];
  if (semFat.length) av.push(`Sem fatura do canal em <b>${semFat.join(", ")}</b> (Ads, Full, DIFAL retido) — o do ML se lança em <b>Lançamentos</b>; o da Amazon entra sozinho.`);
  const semTt = !DRE_CANAL || DRE_CANAL === "TikTok Shop" ? DRE.filter((o) => o.sem_ads?.ads_tt).map((o) => mesRot(o.mes)) : [];
  if (semTt.length) av.push(`Ads do <b>TikTok</b> sem lançamento em <b>${semTt.join(", ")}</b>: o lucro está sem esse gasto. Lance em <b>Lançamentos → Ads do TikTok por mês</b>.`);
  if (T.sem_custo) av.push(`${int(T.sem_custo)} itens vendidos sem custo cadastrado entram com custo zero — cadastre em <b>Produto → Cadastro</b>.`);
  if (!T.desp) av.push("Nenhuma despesa fixa lançada: o lucro ainda não desconta aluguel, salários, contador etc.");
  $("dre-aviso").innerHTML = av.join("<br>"); $("dre-aviso").classList.toggle("hidden", !av.length);
}

function graficoPe() {
  graficos.pe?.destroy();
  if (!DRE.length) return;
  const temPe = DRE.some((o) => o.pe > 0 && isFinite(o.pe));
  graficos.pe = new Chart($("g-pe"), {
    data: {
      labels: DRE.map((o) => mesRot(o.mes)),
      datasets: [
        { type: "bar", label: "Receita líquida", data: DRE.map((o) => o.rec_liq), backgroundColor: "rgba(34,227,245,.55)", borderRadius: 4, order: 2 },
        ...(temPe ? [{ type: "line", label: "Ponto de equilíbrio", data: DRE.map((o) => (o.pe > 0 && isFinite(o.pe) ? o.pe : null)), borderColor: "#ff5c8a", backgroundColor: "#ff5c8a", borderWidth: 2, pointRadius: 3, tension: 0.2, order: 1 }] : []),
      ],
    },
    options: {
      maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${brl(c.raw)}` } },
        subtitle: { display: !temPe, text: "Lance as despesas fixas para ver a linha do ponto de equilíbrio", color: "#ffc155" } },
      scales: { x: { grid: { display: false } }, y: { ticks: { callback: (v) => "R$ " + Number(v).toLocaleString("pt-BR") } } },
    },
  });
}

/* simulador */
function simInit() {
  const atual = iso(new Date()).slice(0, 7);
  let base = DRE.filter((o) => o.mes.slice(0, 7) !== atual && o.itens > 0);
  if (!base.length) base = DRE;
  const t = somar(base), n = base.length || 1;
  $("s-fat").value = int(t.rec_liq / n);
  $("s-mc").value = (t.mc_pct * 100).toFixed(1).replace(".", ",");
  $("s-fix").value = int(t.desp / n);
  $("s-reg").value = DRE[DRE.length - 1]?.regime || "PRESUMIDO";
  simCalc();
}
function simCalc() {
  const F = parseBR($("s-fat").value) || 0, mc = (parseBR($("s-mc").value) || 0) / 100, fx = parseBR($("s-fix").value) || 0, reg = $("s-reg").value;
  const mcR = F * mc, lair = mcR - fx;
  const ir = reg === "PRESUMIDO"
    ? 0.15 * 0.08 * F + 0.10 * Math.max(0.08 * F - 20000, 0) + 0.09 * 0.12 * F
    : lair > 0 ? 0.15 * lair + 0.10 * Math.max(lair - 20000, 0) + 0.09 * lair : 0;
  const ll = lair - ir, pe = pontoEq(fx, mc, reg);
  const lin = (r, v, c = "") => `<tr class="${c}"><td>${r}</td><td>${v}</td></tr>`;
  $("s-res").innerHTML =
    lin("Margem de contribuição", brl(mcR)) +
    lin("(−) Despesas fixas", brl(-fx)) +
    lin("= Lucro antes do IR/CSLL", `<span class="${lair < 0 ? "desce" : ""}">${brl(lair)}</span>`) +
    lin(`(−) IRPJ + CSLL (${reg === "REAL" ? "Real: sobre o lucro" : "Presumido: sobre o faturamento"})`, brl(-ir)) +
    lin("= Lucro líquido / mês", `<span class="${ll < 0 ? "desce" : "sobe"}">${brl(ll)}${F ? " · " + pct1(ll / F) : ""}</span>`, "tot") +
    lin("Ponto de equilíbrio", !fx ? "—" : isFinite(pe) ? brl(pe) + "/mês" : "margem não cobre as despesas") +
    `<tr><td colspan="2" class="nota sim-nota">A margem % já inclui os impostos sobre venda do regime dos meses escolhidos. Trocar o regime aqui muda só o IRPJ/CSLL — na mudança para o Real, PIS/COFINS viram CBS/IBS com crédito, e isso aparece nos meses de 2027.</td></tr>`;
}
["s-fat", "s-mc", "s-fix"].forEach((id) => $(id).addEventListener("input", simCalc));
$("s-reg").addEventListener("change", simCalc);
$("dre-csv").addEventListener("click", () => {
  const real = REAL.ver && REAL.tot, lista = real ? REAL.lista : DRE, tot = real ? REAL.tot : DRE_TOT;
  if (!lista.length) return;
  const f = (v) => `"${num2(v)}"`;
  const linhas = [["Conta", ...lista.map((o) => mesRot(o.mes)), "Total"].join(";")];
  linhasDre(tot).forEach((L) => {
    const sinal = L.neg ? -1 : 1;
    linhas.push([`"${L.rot}"`, ...lista.map((o) => f(sinal * N(o[L.k]))), f(sinal * N(tot[L.k]))].join(";"));
    (filhosDre(L, tot) || []).forEach(([rot, k, pos]) => {
      const s = pos ? 1 : -1;
      linhas.push([`"   ${rot}"`, ...lista.map((o) => f(s * N(o[k]))), f(s * N(tot[k]))].join(";"));
    });
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + linhas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `dre_${real ? "lucro_real_" : ""}${$("dre-de").value}_${$("dre-ate").value}.csv`; a.click();
});

/* ---------- lançamentos ---------- */
let FIXAS = [], DESP = [], FATURA = [];
const COLS_FAT = [["product_ads", "Product Ads"], ["ads_seguidores", "Ads seguid."], ["full_armazenagem", "Full armaz."], ["full_coleta", "Full coleta"], ["full_inconformidade", "Full inconf."], ["difal_retido", "DIFAL retido"], ["devolucoes", "Devoluções"], ["tarifas_avulsas", "Tarifas avulsas"]];
function msgLanc(t, ok = false) { $("lanc-msg").innerHTML = t; $("lanc-msg").className = "nota " + (ok ? "ok-flash" : "desce"); }
const fmtMes = (d) => (d ? mesRot(d) : "—");

async function carregarLanc() {
  if (!$("fx-ini").value) {
    const m = iso(new Date()).slice(0, 7);
    $("fx-ini").value = m; $("dm-filtro").value = m; $("dm-data").value = iso(new Date());
  }
  let qd = sb.from("despesas_mes").select("*").order("data", { ascending: false }).order("id", { ascending: false });
  if ($("dm-filtro").value) qd = qd.gte("data", $("dm-filtro").value + "-01").lte("data", fimMes($("dm-filtro").value));
  const [f, d, ft, tt] = await Promise.all([
    sb.from("despesas_fixas").select("*").order("mes_inicio", { ascending: false }).order("id"),
    qd, sb.from("fatura_canal").select("*").eq("canal", "Mercado Livre").order("mes", { ascending: false }),
    sb.from("fatura_canal").select("mes,product_ads").eq("canal", "TikTok Shop").order("mes", { ascending: false }),
  ]);
  const e = f.error || d.error || ft.error || tt.error;
  if (e) return msgLanc("Erro ao carregar: " + esc(e.message));
  FIXAS = f.data; DESP = d.data; FATURA = ft.data;
  renderFixas(); renderDesp(); renderFatura(); renderAdsTt(tt.data);
}

function renderFixas() {
  const hoje = iso(new Date()).slice(0, 7) + "-01";
  const ativa = (x) => x.mes_inicio <= hoje && (!x.mes_fim || x.mes_fim >= hoje);
  $("fx-total").textContent = "Ativas hoje: " + brl(FIXAS.filter(ativa).reduce((s, x) => s + N(x.valor_mensal), 0)) + "/mês";
  $("t-fixas").innerHTML = `<tr><th>Descrição</th><th class="num">Valor / mês</th><th>Início</th><th>Fim</th><th>Situação</th><th class="so-admin"></th></tr>` +
    (FIXAS.length ? FIXAS.map((x) => `<tr><td>${esc(x.descricao)}</td><td class="num">${brl(x.valor_mensal)}</td><td>${fmtMes(x.mes_inicio)}</td><td>${x.mes_fim ? fmtMes(x.mes_fim) : "sem fim"}</td>
      <td>${ativa(x) ? '<span class="selo v">ativa</span>' : x.mes_inicio > hoje ? '<span class="selo a">futura</span>' : '<span class="selo n">encerrada</span>'}</td>
      <td class="so-admin" style="white-space:nowrap">${!x.mes_fim ? `<button class="sec mini" data-enc="${x.id}">Encerrar</button> ` : ""}<button class="sec mini" data-edf="${x.id}">Editar</button> <button class="sec mini perigo" data-delf="${x.id}">Excluir</button></td></tr>`).join("")
      : `<tr><td colspan="6">Nenhuma despesa fixa lançada ainda. Comece pelas maiores: aluguel, salários, contador, sistemas.</td></tr>`);
  $("t-fixas").querySelectorAll("[data-enc]").forEach((b) => b.addEventListener("click", () => encerrarFixa(Number(b.dataset.enc))));
  $("t-fixas").querySelectorAll("[data-edf]").forEach((b) => b.addEventListener("click", () => editarFixa(Number(b.dataset.edf))));
  $("t-fixas").querySelectorAll("[data-delf]").forEach((b) => b.addEventListener("click", () => excluir("despesas_fixas", Number(b.dataset.delf), "esta despesa fixa")));
}

async function encerrarFixa(id) {
  const x = FIXAS.find((f) => f.id === id);
  const m = prompt(`Último mês em que "${x.descricao}" foi paga (formato AAAA-MM, ex.: 2026-12):`, iso(new Date()).slice(0, 7));
  if (!m) return;
  if (!/^\d{4}-\d{2}$/.test(m.trim())) return msgLanc("Mês inválido. Use AAAA-MM, ex.: 2026-12.");
  if (m.trim() + "-01" < x.mes_inicio) return msgLanc("O fim não pode ser antes do início.");
  const { error } = await sb.from("despesas_fixas").update({ mes_fim: m.trim() + "-01" }).eq("id", id);
  if (error) return msgLanc("Erro: " + esc(error.message));
  msgLanc(`✔ "${esc(x.descricao)}" encerrada em ${mesRot(m.trim() + "-01")}.`, true); carregarLanc();
}

async function excluir(tabela, id, nome) {
  if (!confirm(`Excluir ${nome}? Isso não pode ser desfeito.`)) return;
  const { error } = await sb.from(tabela).delete().eq("id", id);
  if (error) return msgLanc("Erro ao excluir: " + esc(error.message));
  if (tabela === "despesas_fixas" && FX_ED === id) modoFx(null);
  if (tabela === "despesas_mes" && DM_ED === id) modoDm(null);
  msgLanc("✔ Excluído.", true); carregarLanc();
}

// Editar lançamento: os dados sobem para o formulário e o botão vira "Salvar alteração".
let FX_ED = null, DM_ED = null;
const valBR = (v) => N(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function modoFx(id) {
  FX_ED = id; $("fx-add").textContent = id ? "Salvar alteração" : "+ Adicionar"; $("fx-cancel").classList.toggle("hidden", !id);
  if (!id) { $("fx-desc").value = ""; $("fx-val").value = ""; $("fx-fim").value = ""; }
}
function modoDm(id) {
  DM_ED = id; $("dm-add").textContent = id ? "Salvar alteração" : "+ Adicionar"; $("dm-cancel").classList.toggle("hidden", !id);
  if (!id) { $("dm-desc").value = ""; $("dm-val").value = ""; }
}
function editarFixa(id) {
  const x = FIXAS.find((f) => f.id === id); if (!x) return;
  $("fx-desc").value = x.descricao; $("fx-val").value = valBR(x.valor_mensal);
  $("fx-ini").value = x.mes_inicio.slice(0, 7); $("fx-fim").value = x.mes_fim ? x.mes_fim.slice(0, 7) : "";
  modoFx(id); $("fx-desc").scrollIntoView({ behavior: "smooth", block: "center" }); $("fx-desc").focus();
  msgLanc(`Editando "${esc(x.descricao)}". Altere os campos e clique em <b>Salvar alteração</b>.`, true);
}
function editarDesp(id) {
  const x = DESP.find((f) => f.id === id); if (!x) return;
  $("dm-data").value = x.data; $("dm-desc").value = x.descricao; $("dm-val").value = valBR(x.valor);
  modoDm(id); $("dm-desc").scrollIntoView({ behavior: "smooth", block: "center" }); $("dm-desc").focus();
  msgLanc(`Editando "${esc(x.descricao)}". Altere os campos e clique em <b>Salvar alteração</b>.`, true);
}
$("fx-cancel").addEventListener("click", () => { modoFx(null); msgLanc(""); });
$("dm-cancel").addEventListener("click", () => { modoDm(null); msgLanc(""); });

$("fx-add").addEventListener("click", async () => {
  const descricao = $("fx-desc").value.trim(), valor = parseBR($("fx-val").value), ini = $("fx-ini").value, fim = $("fx-fim").value;
  if (!descricao) return msgLanc("Informe a descrição da despesa fixa.");
  if (!valor || valor <= 0) return msgLanc("Informe o valor por mês (ex.: 3.500,00).");
  if (!ini) return msgLanc("Informe o mês de início.");
  if (fim && fim < ini) return msgLanc("O mês de fim não pode ser antes do início.");
  const reg = { descricao, valor_mensal: valor, mes_inicio: ini + "-01", mes_fim: fim ? fim + "-01" : null };
  const editando = FX_ED;
  const { error } = editando ? await sb.from("despesas_fixas").update(reg).eq("id", editando) : await sb.from("despesas_fixas").insert(reg);
  if (error) return msgLanc("Erro ao salvar: " + esc(error.message));
  modoFx(null);
  if (editando) { msgLanc(`✔ "${esc(descricao)}" alterada: ${brl(valor)}/mês, de ${mesRot(ini + "-01")} ${fim ? "a " + mesRot(fim + "-01") : "sem fim"}.`, true); return carregarLanc(); }
  msgLanc(`✔ "${esc(descricao)}" lançada: ${brl(valor)}/mês a partir de ${mesRot(ini + "-01")}.`, true); carregarLanc();
});

function renderDesp() {
  $("dm-total").textContent = "Total: " + brl(DESP.reduce((s, x) => s + N(x.valor), 0));
  $("t-desp").innerHTML = `<tr><th>Data</th><th>Descrição</th><th class="num">Valor</th><th class="so-admin"></th></tr>` +
    (DESP.length ? DESP.map((x) => `<tr><td>${new Date(x.data + "T12:00").toLocaleDateString("pt-BR")}</td><td>${esc(x.descricao)}</td><td class="num">${brl(x.valor)}</td>
      <td class="so-admin" style="white-space:nowrap"><button class="sec mini" data-edd="${x.id}">Editar</button> <button class="sec mini perigo" data-deld="${x.id}">Excluir</button></td></tr>`).join("")
      : `<tr><td colspan="4">Nenhuma despesa avulsa neste mês.</td></tr>`);
  $("t-desp").querySelectorAll("[data-edd]").forEach((b) => b.addEventListener("click", () => editarDesp(Number(b.dataset.edd))));
  $("t-desp").querySelectorAll("[data-deld]").forEach((b) => b.addEventListener("click", () => excluir("despesas_mes", Number(b.dataset.deld), "esta despesa")));
}
$("dm-filtro").addEventListener("change", carregarLanc);
$("dm-add").addEventListener("click", async () => {
  const data = $("dm-data").value, descricao = $("dm-desc").value.trim(), valor = parseBR($("dm-val").value);
  if (!data) return msgLanc("Informe a data.");
  if (!descricao) return msgLanc("Informe a descrição.");
  if (!valor || valor <= 0) return msgLanc("Informe o valor (ex.: 850,00).");
  const editando = DM_ED;
  const { error } = editando ? await sb.from("despesas_mes").update({ data, descricao, valor }).eq("id", editando) : await sb.from("despesas_mes").insert({ data, descricao, valor });
  if (error) return msgLanc("Erro ao salvar: " + esc(error.message));
  modoDm(null);
  $("dm-filtro").value = data.slice(0, 7);
  if (editando) { msgLanc(`✔ "${esc(descricao)}" alterada: ${brl(valor)} em ${new Date(data + "T12:00").toLocaleDateString("pt-BR")}.`, true); return carregarLanc(); }
  msgLanc(`✔ "${esc(descricao)}" lançada: ${brl(valor)} em ${new Date(data + "T12:00").toLocaleDateString("pt-BR")}.`, true); carregarLanc();
});

// Ads do TikTok: lançado à mão até a integração (um valor por mês, gravado em fatura_canal)
function renderAdsTt(lista) {
  if (!$("tt-mes").value) $("tt-mes").value = iso(new Date()).slice(0, 7);
  $("t-ads-tt").innerHTML = `<tr><th>Mês</th><th class="num">Gasto com Ads</th><th class="so-admin"></th></tr>` +
    (lista.length ? lista.map((x) => `<tr><td>${mesRot(x.mes)}</td><td class="num">${brl(x.product_ads)}</td>
      <td class="so-admin" style="white-space:nowrap"><button class="sec mini" data-edt="${x.mes}" data-v="${x.product_ads}">Editar</button> <button class="sec mini perigo" data-delt="${x.mes}">Excluir</button></td></tr>`).join("")
      : `<tr><td colspan="3">Nenhum mês lançado ainda.</td></tr>`);
  $("t-ads-tt").querySelectorAll("[data-edt]").forEach((b) => b.addEventListener("click", () => {
    $("tt-mes").value = b.dataset.edt.slice(0, 7); $("tt-val").value = valBR(b.dataset.v); $("tt-val").focus();
  }));
  $("t-ads-tt").querySelectorAll("[data-delt]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm(`Excluir o Ads do TikTok de ${mesRot(b.dataset.delt)}?`)) return;
    const { error } = await sb.from("fatura_canal").delete().eq("canal", "TikTok Shop").eq("mes", b.dataset.delt);
    if (error) return msgLanc("Erro ao excluir: " + esc(error.message));
    msgLanc("✔ Excluído.", true); carregarLanc();
  }));
}
$("tt-add").addEventListener("click", async () => {
  const mes = $("tt-mes").value, v = parseBR($("tt-val").value);
  if (!mes) return msgLanc("Informe o mês do Ads do TikTok.");
  if (v == null || isNaN(v) || v < 0) return msgLanc("Informe o valor gasto com Ads (ex.: 1.250,00; use 0 se não anunciou).");
  const { error } = await sb.from("fatura_canal").upsert({ mes: mes + "-01", canal: "TikTok Shop", product_ads: v, origem: "manual", atualizado_em: new Date().toISOString() }, { onConflict: "mes,canal" });
  if (error) return msgLanc("Erro ao salvar: " + esc(error.message));
  $("tt-val").value = "";
  msgLanc(`✔ Ads do TikTok de ${mesRot(mes + "-01")}: ${brl(v)}. A DRE já usa esse valor.`, true); carregarLanc();
});

function renderFatura() {
  const dis = window.EH_ADMIN ? "" : "disabled";
  $("t-fatura").innerHTML = `<tr><th>Mês</th>${COLS_FAT.map(([, r]) => `<th class="num">${r}</th>`).join("")}<th class="num">Total</th><th>Origem</th><th class="so-admin"></th></tr>` +
    FATURA.map((x, i) => `<tr data-i="${i}" class="${x._novo ? "novo sujo" : ""}"><td class="sku">${mesRot(x.mes)}</td>
      ${COLS_FAT.map(([k]) => `<td><input class="num" data-f="${k}" value="${num2(x[k])}" ${dis}></td>`).join("")}
      <td class="num tot-fat">${brl(COLS_FAT.reduce((s, [k]) => s + N(x[k]), 0))}</td><td>${esc(x.origem)}</td>
      <td class="so-admin"><button class="mini salvar ${x._novo ? "" : "hidden"}">Salvar</button></td></tr>`).join("");
  $("t-fatura").querySelectorAll("tr[data-i]").forEach((tr) => {
    tr.querySelectorAll("input").forEach((el) => el.addEventListener("input", () => {
      tr.classList.add("sujo"); tr.querySelector(".salvar").classList.remove("hidden");
      tr.querySelector(".tot-fat").textContent = brl([...tr.querySelectorAll("input")].reduce((s, e) => s + (parseBR(e.value) || 0), 0));
    }));
    tr.querySelector(".salvar").addEventListener("click", () => salvarFatura(tr));
  });
}
async function salvarFatura(tr) {
  const x = FATURA[Number(tr.dataset.i)], reg = { mes: x.mes, canal: x.canal || "Mercado Livre", origem: "manual", atualizado_em: new Date().toISOString() };
  for (const [k, r] of COLS_FAT) {
    const v = parseBR(tr.querySelector(`[data-f="${k}"]`).value);
    if (v == null && tr.querySelector(`[data-f="${k}"]`).value.trim()) return msgLanc(`Valor inválido em ${r} (${mesRot(x.mes)}).`);
    reg[k] = v || 0;
  }
  const { error } = await sb.from("fatura_canal").upsert(reg, { onConflict: "mes,canal" });
  if (error) return msgLanc("Erro ao salvar a fatura: " + esc(error.message));
  msgLanc(`✔ Fatura de ${mesRot(x.mes)} salva. A DRE já usa os novos valores.`, true); carregarLanc();
}
$("ft-add").addEventListener("click", () => {
  const ultimo = FATURA.length ? FATURA[0].mes.slice(0, 7) : somaMes(iso(new Date()).slice(0, 7), -1);
  const novo = { mes: somaMes(ultimo, 1) + "-01", canal: "Mercado Livre", origem: "manual", _novo: true };
  COLS_FAT.forEach(([k]) => (novo[k] = 0));
  FATURA.unshift(novo); renderFatura();
  $("t-fatura").querySelector('tr[data-i="0"] input').focus();
});

/* ---------- repasses amazon ---------- */
let RP = { ciclos: [], conc: [] };
const SELO_RP = { "Repassado": "v", "Conciliado": "v", "Conciliado (com reembolso)": "v", "Aberto (ainda acumulando)": "n",
  "Em ciclo aberto": "n", "Fechado, aguardando depósito": "a", "Aguardando depósito": "a", "Aguardando liquidação": "a",
  "Reembolsado": "n", "Cancelado": "n", "ATRASADO": "r", "Só na Amazon": "r" };
const seloRP = (s) => `<span class="selo ${SELO_RP[s] || "n"}">${esc(s)}</span>`;
const dtBR = (d) => (d ? new Date(String(d).length === 10 ? d + "T12:00" : d).toLocaleDateString("pt-BR") : "—");

async function carregarRepasses() {
  const meu = ++REQ_ID;
  $("t-conc").innerHTML = `<tr><td>Carregando…</td></tr>`;
  const { data, error } = await sb.rpc("amz_painel", { p_de: $("de").value, p_ate: $("ate").value });
  if (meu !== REQ_ID) return;
  if (error) {
    if (/JWT|acesso negado/i.test(error.message)) return mostrarLogin("Sua sessão expirou. Entre novamente.");
    return ($("t-conc").innerHTML = `<tr><td>Erro: ${esc(error.message)}</td></tr>`);
  }
  RP = { ciclos: data.ciclos || [], conc: data.conciliacao || [] };
  carregarAdsStatus();
  const av = $("rp-aviso");
  if (!data.tem_dados) {
    av.innerHTML = "⚠️ A integração com a Amazon ainda não trouxe os repasses. Enquanto isso, os pedidos do Tiny aparecem como <b>Aguardando liquidação</b>.";
    av.classList.remove("hidden");
  } else {
    av.innerHTML = `Dados da Amazon atualizados em ${new Date(data.atualizado).toLocaleString("pt-BR")}.`;
    av.classList.toggle("hidden", false);
  }
  const sts = [...new Set(RP.conc.map((c) => c.status_conciliacao))].sort();
  const v = $("rp-status").value;
  $("rp-status").innerHTML = `<option value="">Todos os status</option>` + sts.map((s) => `<option ${s === v ? "selected" : ""}>${esc(s)}</option>`).join("");
  renderCiclos(); renderConc();
}

function renderCiclos() {
  const de = $("de").value, ate = $("ate").value;
  const C = RP.ciclos, soma = (f) => C.filter(f).reduce((s, c) => s + N(c.valor), 0), cont = (f) => C.filter(f).length;
  const pagoNoPer = (c) => c.status === "Repassado" && c.data_deposito && c.data_deposito.slice(0, 10) >= de && c.data_deposito.slice(0, 10) <= ate;
  const aguard = (c) => c.status === "Fechado, aguardando depósito" || c.status === "ATRASADO";
  $("rp-pago").textContent = brl(soma(pagoNoPer)); $("rp-pago-s").textContent = `${cont(pagoNoPer)} depósito(s)`;
  $("rp-aguard").textContent = brl(soma(aguard)); $("rp-aguard-s").textContent = `${cont(aguard)} ciclo(s) fechado(s)`;
  const ab = (c) => c.status === "Aberto (ainda acumulando)";
  $("rp-aberto").textContent = brl(soma(ab)); $("rp-aberto-s").textContent = "ainda acumulando";
  $("t-ciclos").innerHTML = `<tr><th>Início</th><th>Fim</th><th>Status</th><th>Depósito</th><th class="num">Valor</th><th class="num">Pedidos</th><th class="num">Lançamentos</th><th>Conta</th></tr>` +
    (C.length ? C.map((c, i) => `<tr class="lin" data-i="${i}"><td>${dtBR(c.inicio)}</td><td>${c.fim ? dtBR(c.fim) : "—"}</td><td>${seloRP(c.status)}</td>
      <td>${dtBR(c.data_deposito)}</td><td class="num ${N(c.valor) < 0 ? "desce" : ""}">${brl(c.valor)}</td><td class="num">${int(c.pedidos)}</td>
      <td class="num">${int(c.eventos)}</td><td>${c.conta_final ? "final " + esc(c.conta_final) : "—"}</td></tr>`).join("")
      : `<tr><td colspan="8">Nenhum ciclo no período.</td></tr>`);
  $("t-ciclos").querySelectorAll("tr.lin").forEach((tr) => tr.addEventListener("click", () => abrirCiclo(C[tr.dataset.i])));
}

function abrirCiclo(c) {
  const tipos = Object.entries(c.por_tipo || {}).sort((a, b) => a[1] - b[1]);
  const peds = RP.conc.filter((x) => x.grupo_id === c.grupo_id);
  $("modal-corpo").innerHTML = `<h2>Ciclo de repasse</h2>
    <p class="nota">${dtBR(c.inicio)} a ${c.fim ? dtBR(c.fim) : "hoje"} · ${seloRP(c.status)} ${c.data_deposito ? "· depositado em " + dtBR(c.data_deposito) : ""}</p>
    <table class="conta">${tipos.map(([t, v]) => `<tr><td>${esc(t)}</td><td class="${v < 0 ? "desce" : ""}">${brl(v)}</td></tr>`).join("")}
      <tr class="tot"><td>= Valor do repasse</td><td>${brl(c.valor)}</td></tr></table>
    <p class="nota" style="margin-top:12px">${int(c.pedidos)} pedidos neste ciclo${peds.length < c.pedidos ? " (a lista abaixo mostra só os do período escolhido)" : ""}.</p>
    <div class="rolagem baixa"><table class="tabela">${peds.slice(0, 300).map((p) => `<tr><td>${esc(p.pedido)}</td><td>${dtBR(p.data_pedido)}</td><td class="num">${brl(p.valor_repassado)}</td></tr>`).join("")}</table></div>`;
  $("modal").classList.remove("hidden");
}

function filtrosConc() {
  const q = $("rp-busca").value.trim().toLowerCase(), s = $("rp-status").value;
  return RP.conc.filter((c) => (!s || c.status_conciliacao === s) && (!q || String(c.pedido).toLowerCase().includes(q)));
}
function renderConc() {
  const T = RP.conc.filter((c) => c.status_conciliacao !== "Cancelado");
  const ok = T.filter((c) => /^Conciliado/.test(c.status_conciliacao)).length;
  $("rp-conc").textContent = T.length ? pct1(ok / T.length) : "—"; $("rp-conc-s").textContent = `${int(ok)} de ${int(T.length)} pedidos`;
  const atr = T.filter((c) => c.status_conciliacao === "ATRASADO" || c.status_conciliacao === "Só na Amazon");
  $("rp-atr").textContent = int(atr.length); $("rp-atr").className = atr.length ? "desce" : "";
  $("rp-atr-s").textContent = atr.length ? brl(atr.reduce((s, c) => s + N(c.valor_pedido), 0)) + " em pedidos" : "nenhum";
  const L = filtrosConc(), max = 1500, V = L.slice(0, max), dis = window.EH_ADMIN ? "" : "disabled";
  $("t-conc").innerHTML = `<tr><th>Data</th><th>Pedido</th><th>Tiny</th><th>UF</th><th class="num">Valor pedido</th><th class="num">Repassado</th><th>Depósito</th><th>Status</th><th class="num">Dias</th><th>Ação sugerida</th><th>Observação</th></tr>` +
    (V.length ? V.map((c, i) => `<tr data-i="${i}"><td>${dtBR(c.data_pedido)}</td><td class="sku">${esc(c.pedido)}</td><td>${esc(c.situacao || "—")}</td><td>${esc(c.uf || "")}</td>
      <td class="num">${c.valor_pedido == null ? "—" : brl(c.valor_pedido)}</td><td class="num">${c.valor_repassado == null ? "—" : brl(c.valor_repassado)}</td>
      <td>${dtBR(c.data_deposito)}</td><td>${seloRP(c.status_conciliacao)}</td><td class="num">${c.dias_em_aberto ?? ""}</td>
      <td class="acao">${esc(c.acao_sugerida || "")}</td>
      <td class="obs"><input data-obs="${i}" value="${esc(c.observacao || "")}" placeholder="${window.EH_ADMIN ? "anotar…" : ""}" ${dis}></td></tr>`).join("")
      : `<tr><td colspan="11">Nenhum pedido no período/filtro.</td></tr>`);
  $("rp-rodape").textContent = L.length > max ? `Mostrando ${max} de ${int(L.length)}. Use os filtros ou exporte o CSV.` : "";
  $("t-conc").querySelectorAll("[data-obs]").forEach((el) => el.addEventListener("change", async () => {
    const c = V[Number(el.dataset.obs)], obs = el.value.trim();
    const { error } = await sb.from("amz_conciliacao_obs").upsert({ pedido: c.pedido, observacao: obs || null, atualizado_em: new Date().toISOString() }, { onConflict: "pedido" });
    if (error) { el.style.borderColor = "var(--rosa)"; el.title = "Erro ao salvar: " + error.message; return; }
    c.observacao = obs; el.style.borderColor = "var(--verde)"; setTimeout(() => (el.style.borderColor = ""), 1500);
  }));
}
["rp-busca", "rp-status"].forEach((id) => $(id).addEventListener(id === "rp-busca" ? "input" : "change", renderConc));
$("rp-csv").addEventListener("click", () => {
  const cols = ["data_pedido", "pedido", "situacao", "uf", "valor_pedido", "liq_venda", "liq_outros", "valor_repassado", "data_liquidacao", "data_deposito", "status_conciliacao", "dias_em_aberto", "acao_sugerida", "observacao"];
  const csv = [cols.join(";")].concat(filtrosConc().map((r) => cols.map((k) => {
    let x = r[k] ?? ""; if (k !== "pedido" && x !== "" && !isNaN(x)) x = String(x).replace(".", ",");
    return `"${String(x).replace(/"/g, '""')}"`; }).join(";"))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `repasses_amazon_${$("de").value}_${$("ate").value}.csv`; a.click();
});

/* ---------- Amazon Ads: conexão ---------- */
async function processarRetornoAds() {
  let ret = null;
  try { ret = JSON.parse(sessionStorage.getItem("ads_retorno") || "null"); sessionStorage.removeItem("ads_retorno"); } catch (e) {}
  if (!ret) return false;
  trocarAba("repasses"); definirPeriodo("30");
  if (!window.EH_ADMIN) { aviso("Só o administrador pode conectar a Amazon Ads."); return true; }
  if (ret.erro || !ret.code) { aviso("A Amazon não autorizou o acesso aos anúncios: " + (ret.erro || "sem código") + ". Tente o botão Conectar de novo."); return true; }
  const { error } = await sb.rpc("amz_ads_receber_codigo", { p_code: ret.code, p_redirect: location.origin + "/" });
  aviso(error ? "Não foi possível registrar a autorização: " + error.message
              : "✔ Autorização da Amazon Ads recebida. Em alguns minutos o sistema conecta e começa a trazer os anúncios dos últimos 90 dias.");
  setTimeout(carregarAdsStatus, 1500);
  return true;
}
async function carregarAdsStatus() {
  const box = $("ads-status");
  if (!window.EH_ADMIN) return box.classList.add("hidden");
  const { data, error } = await sb.rpc("amz_ads_status", { p_redirect: location.origin + "/" });
  if (error || !data) return box.classList.add("hidden");
  const txt = {
    sem_cliente: "<b>Amazon Ads:</b> cadastre o client_id e o client_secret do app de Ads na tabela tokens (servico amazon_ads).",
    nao_autorizado: "<b>Amazon Ads:</b> ainda não conectado. Clique em Conectar, entre com a conta de anúncios e aprove o acesso.",
    processando: "<b>Amazon Ads:</b> autorização recebida, conectando…",
    conectado: `<b>Amazon Ads:</b> conectado ✔ (${esc(data.perfil || "Brasil")})${data.ultimo_dia ? " · anúncios até " + dtBR(data.ultimo_dia) : " · primeira carga em andamento"}`,
  }[data.estado] || "";
  const erro = data.erro ? `<br><span class="desce">${esc(data.erro)}</span>` : "";
  const botao = data.estado === "nao_autorizado" || (data.erro && data.link) ? `<a class="botao" href="${esc(data.link)}">Conectar Amazon Ads</a>` : "";
  box.innerHTML = `<span>${txt}${erro}</span>${botao}`;
  box.classList.toggle("hidden", data.estado === "conectado" && !data.erro && !!data.ultimo_dia);
  if (data.estado === "processando") setTimeout(carregarAdsStatus, 20000);
}

sb.auth.onAuthStateChange((ev) => {
  if (ev === "SIGNED_OUT") mostrarLogin();
  if (ev === "PASSWORD_RECOVERY") setTimeout(mostrarNovaSenha, 0);
});
iniciar();


/* ---------- status do sistema ---------- */
const ST_ROT = { ok: ["ok", "v"], atencao: ["atenção", "a"], erro: ["parada", "r"], desligada: ["desligada", "n"] };
const stHora = (t) => (t ? new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const stHa = (t) => {
  if (!t) return "";
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1 ? "agora" : m < 60 ? `há ${m} min` : m < 48 * 60 ? `há ${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + " min" : ""}` : `há ${Math.floor(m / 1440)} dias`;
};
const stInt = (m) => (m >= 1440 ? `${m / 1440} dia` : m >= 60 ? `${m / 60} h` : `${m} min`);

async function carregarStatus(soPonto) {
  const { data: s, error } = await sb.rpc("status_sistema");
  const ponto = $("st-ponto");
  if (error || !s) {
    if (ponto) ponto.className = "st-ponto atencao";
    if (!soPonto) $("st-geral").textContent = "Erro ao ler o status: " + (error ? error.message : "sem resposta");
    return;
  }
  ponto.className = "st-ponto " + s.geral;
  $("menu-status").title = s.geral === "ok" ? "Tudo funcionando" : `${s.alertas.length} alerta(s) no status do sistema`;
  if (soPonto) return;
  const nErro = s.alertas.filter((x) => x.nivel === "erro").length;
  const titulo = s.geral === "ok" ? "Tudo funcionando" : s.geral === "erro" ? `Problema: ${nErro} item(ns) parado(s)` : `Atenção: ${s.alertas.length} ponto(s) para olhar`;
  $("st-geral").className = "card st-topo " + s.geral;
  $("st-geral").innerHTML = `<span class="st-luz"></span><div><b>${titulo}</b><small>Conferido ${stHora(s.agora)} · atualiza sozinho a cada 5 min</small></div>`;
  $("st-alertas").innerHTML = s.alertas.length
    ? s.alertas.map((x) => `<div class="st-alerta ${x.nivel}">${x.nivel === "erro" ? "⛔" : "⚠️"} ${esc(x.texto)}</div>`).join("")
    : `<p class="nota">Nenhum alerta. Todas as rotinas rodaram no prazo e não há pendências fora do normal.</p>`;
  const ped = s.pedidos.dias || [], hoje = ped[0], ontem = ped[1];
  const pend = (s.margem.pendentes || []).reduce((t, x) => t + x.total, 0);
  const nOk = s.rotinas.filter((r) => r.estado === "ok").length;
  $("st-kpis").innerHTML = `
    <div class="card kpi"><span class="rot">Rotinas no prazo</span><b>${nOk} de ${s.rotinas.length}</b><small>${s.rotinas.length - nOk ? s.rotinas.length - nOk + " com atenção" : "todas ok"}</small></div>
    <div class="card kpi"><span class="rot">Último job do worker</span><b>${stHa(s.fila.ult_fim) || "—"}</b><small>${int(s.fila.pendentes)} na fila · ${int(s.fila.processando)} rodando</small></div>
    <div class="card kpi"><span class="rot">Margem recalculada</span><b>${stHa(s.margem.ult_calculo) || "—"}</b><small>${int(s.margem.sem_custo_30d)} itens sem custo (30 d)</small></div>
    <div class="card kpi"><span class="rot">Pedidos hoje / ontem</span><b>${int(hoje && hoje.n)} / ${int(ontem && ontem.n)}</b><small>normal ~${int(s.pedidos.mediana)}/dia</small></div>
    <div class="card kpi"><span class="rot">Esperando dados do canal</span><b>${int(pend)} itens</b><small>${(s.margem.pendentes || []).map((x) => `${esc(x.canal)} ${int(x.total)}`).join(" · ") || "nenhum"}</small></div>`;
  $("t-status").innerHTML = `<tr><th>Rotina</th><th>Situação</th><th>Último sucesso</th><th>Esperado a cada</th><th class="num">Erros 24 h</th><th>Última execução</th></tr>` +
    s.rotinas.map((r) => {
      const [rot, cls] = ST_ROT[r.estado] || [r.estado, "n"];
      const extra = r.presos ? ` · ${r.presos} job travado` : r.pend_atrasados ? ` · ${r.pend_atrasados} esperando` : "";
      return `<tr><td><b>${esc(r.nome)}</b><small>${esc(r.grupo)}${r.tipo === "banco" ? " · no banco" : ""}</small></td>
        <td><span class="selo ${cls}">${rot}</span>${extra ? `<small>${extra}</small>` : ""}</td>
        <td>${stHora(r.ult_completo)}<small>${stHa(r.ult_completo)}</small></td>
        <td>${stInt(r.intervalo)}</td>
        <td class="num ${r.erros_24h ? "pct-a" : ""}" ${r.ult_erro ? `title="${esc(r.ult_erro)}"` : ""}>${int(r.erros_24h)}</td>
        <td class="st-res">${esc(r.erros_24h && r.ult_erro ? "Erro: " + r.ult_erro : r.ult_resultado || "")}</td></tr>`;
    }).join("");
  const canais = ["Mercado Livre", "Amazon", "Shopee", "TikTok Shop"];
  const med = Number(s.pedidos.mediana) || 0, hojeIso = ped[0] ? ped[0].d : "";
  $("t-st-dias").innerHTML = `<tr><th>Dia</th><th class="num">Pedidos</th><th class="num">Valor</th>${canais.map((c) => `<th class="num">${c === "TikTok Shop" ? "TikTok" : c}</th>`).join("")}<th class="num">Outros</th></tr>` +
    ped.map((d) => {
      const outros = Object.entries(d.canais || {}).filter(([c]) => !canais.includes(c)).reduce((t, [, n]) => t + n, 0);
      const baixo = d.d !== hojeIso && med && d.n < 0.7 * med;
      const dt = new Date(d.d + "T12:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
      return `<tr><td>${dt}${d.d === hojeIso ? " <small>(parcial)</small>" : ""}</td>
        <td class="num ${baixo ? "st-baixo" : ""}" ${baixo ? 'title="Abaixo de 70% do normal"' : ""}>${int(d.n)}</td><td class="num">${brl(d.v)}</td>
        ${canais.map((c) => `<td class="num">${int((d.canais || {})[c])}</td>`).join("")}<td class="num">${int(outros)}</td></tr>`;
    }).join("");
}
$("st-atualizar").addEventListener("click", () => carregarStatus(false));
