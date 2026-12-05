const el = id => document.getElementById(id);
const root = "/v2";
const bridge = globalThis.TaleSeedAndroid || null;
const storage = bridge ? localStorage : sessionStorage;
const mobileProvider = bridge && TaleSeedEngine.provider(bridge, () => local("ts-model", TaleContract.model));
const mobile = bridge && TaleSeedEngine.createEngine(storage, mobileProvider, TaleContract);
const local = (key, fallback) => {
  try { return JSON.parse(storage.getItem(key) || "null") ?? fallback; }
  catch { return fallback; }
};
const save = (key, data) => { try { storage.setItem(key, JSON.stringify(data)); } catch { /* offline */ } };
let entries = local("ts-ideas", []);
let access = local("ts-project", null);
let story = null;
let proposed = bridge ? local("ts-setup",null) : null;
let busy = false;
el("editor-key").value = local("ts-editor", "");
el("editor-key").addEventListener("change", () => save("ts-editor", el("editor-key").value));
function notice(text, error=false) {
  el("notice").textContent = text;
  el("notice").className = error ? "error" : "";
}
function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (css) node.className = css;
  return node;
}
function showChat() {
  el("messages").replaceChildren(...entries.map(x =>
    element("div", (x.role === "user" ? "Tu\n" : "TaleSeed\n") + x.text, "bubble " + x.role)));
}
async function api(path, {body, auth=false, raw=false}={}) {
  if (mobile) return mobile.api(path, {body,access:auth?access:null});
  const headers = {};
  if (auth && access) headers.Authorization = "Bearer " + access.accessToken;
  if (el("editor-key").value) headers["X-TaleSeed-Editor-Key"] = el("editor-key").value;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const result = await fetch(root + path, {
    method: body !== undefined ? "POST" : "GET", headers,
    body: body !== undefined ? JSON.stringify(body) : undefined, cache:"no-store",
  });
  if (result.ok) return raw ? result.blob() : result.json();
  const data = await result.json().catch(() => ({}));
  const head = typeof data.detail === "string" ? data.detail :
    Array.isArray(data.detail) ? data.detail.map(x => x.loc.join(".") + ": " + x.msg).join("\n") :
    "Não consegui concluir. Tente novamente.";
  throw new Error([head, ...(data.feedback || [])].join("\n"));
}
async function run(title, cb, action) {
  if (busy) return;
  busy = true;
  if (action) action.disabled = true;
  notice(title);
  try { await cb(); }
  catch (err) { notice(err.message, true); }
  finally { if (action) action.disabled = false; busy = false; }
}
function prefill(setup) {
  proposed = setup;
  if (mobile) save("ts-setup",setup);
  for (const k of ["title", "premise", "language", "tone", "voice"]) el(k).value = setup[k];
  el("canon").value = setup.canon.map(x => x.key + " = " + x.value).join("\n");
  el("outline").value = setup.outline.map(x => x.title + " | " + x.intent.replace(/\s+/g," ")).join("\n");
}
async function discuss(makeOutline, action) {
  const idea = el("idea-input").value.trim();
  if (!idea && (!makeOutline || !entries.length)) { notice("Escreva uma ideia antes de começar.", true); return; }
  return run(makeOutline ? "Montando a bíblia e as viradas do livro…" : "Trabalhando a ideia contigo…", async () => {
    const text = idea || "Organize o que discutimos em um plano de livro.";
    const sent = [...entries, {role:"user", text}];
    if (sent.length > 24) throw new Error("A conversa atingiu o limite desta versão. Consolide tuas decisões na bíblia abaixo.");
    const result = await api("/ideas", {body:{messages:sent, makeOutline, chapters:Number(el("outline-size").value)}});
    entries = [...sent, {role:"assistant", text:result.reply}];
    save("ts-ideas", entries);
    el("idea-input").value="";
    showChat();
    if (result.setup) {
      prefill(result.setup);
      el("blueprint").scrollIntoView({block:"start"});
      notice("Proposta pronta. Dá uma lida na bíblia e ajusta antes de criar.");
    } else notice("Conversa atualizada.");
  }, action);
}
el("idea-form").addEventListener("submit", ev => { ev.preventDefault(); discuss(false, ev.submitter); });
el("make-outline").addEventListener("click", ev => discuss(true, ev.currentTarget));

function setupFromForm() {
  const content = Object.fromEntries(["title","premise","language","tone","voice"].map(k => [k,el(k).value.trim()]));
  content.canon = el("canon").value.split("\n").filter(x => x.trim()).map(row => {
    const pos = row.indexOf("=");
    if (pos < 1) throw new Error("No cânone, use uma linha no formato «chave = valor».");
    const key = row.slice(0,pos).trim(), value = row.slice(pos+1).trim();
    const remembered = proposed?.canon.find(x => x.key === key);
    return {kind:remembered?.kind || "fact", key, value};
  });
  content.outline = el("outline").value.split("\n").filter(x => x.trim()).map(row => {
    const pos = row.indexOf("|");
    if (pos < 1) throw new Error("No sumário, use uma linha por capítulo: «título | intenção».");
    const title = row.slice(0,pos).trim(), intent = row.slice(pos+1).trim();
    return {title, intent, keyPoints:proposed?.outline.find(x => x.title === title)?.keyPoints || []};
  });
  return content;
}
el("create-story").addEventListener("submit", ev => {
  ev.preventDefault();
  run("Criando projeto privado…", async () => {
    access = await api("/stories", {body:setupFromForm()});
    save("ts-project", access);
    await refresh(true);
    el("workshop").scrollIntoView({block:"start"});
    if (mobile) refreshLibrary();
    notice(mobile ? "História salva neste celular." : "Projeto criado. Guarda a chave de recuperação antes de fechar a aba.");
  },ev.submitter);
});
el("resume").addEventListener("submit", ev => {
  ev.preventDefault();
  run("Abrindo o projeto…", async () => {
    const before = access;
    access = {id:el("story-id").value.trim(), accessToken:el("story-key").value.trim()};
    try { await refresh(true); }
    catch(e) { access = before; throw e; }
    save("ts-project", access);
    notice("Projeto reaberto.");
  },ev.submitter);
});
const storyPath = () => "/stories/" + encodeURIComponent(access.id);
async function refresh(fill) {
  const [current,drafts] = await Promise.all([api(storyPath(), {auth:true}),api(storyPath()+"/drafts",{auth:true})]);
  story = current;
  el("workshop").hidden = false;
  el("story-title").textContent = story.setup.title;
  el("recover-id").value = access.id;
  el("recover-key").value = access.accessToken;
  el("story-canon").replaceChildren(...story.canon.map(x => element("li", x.key + ": " + x.value)));
  el("story-outline").replaceChildren(...story.setup.outline.map((x,i) => element("p", (i+1)+". "+x.title+" · "+x.intent)));
  const next = story.setup.outline[story.revision];
  if (fill) {
    el("chapter-title").value = next?.title || "";
    el("intent").value = next ? [next.intent,...next.keyPoints].join("\n") : "";
  }
  drawDrafts(drafts);
  el("export").disabled = !story.chapters.length;
  el("accepted").replaceChildren(...story.chapters.map(ch => {
    const box = element("details");
    box.append(element("summary", ch.number + ". " + ch.title),element("p",ch.summary));
    box.addEventListener("toggle",async () => {
      if (!box.open || box.dataset.loaded) return;
      box.dataset.loaded = "1";
      try {
        const result = await api(storyPath()+"/chapters/"+ch.number,{auth:true});
        box.append(element("div",result.prose,"prose"));
      } catch (err) { delete box.dataset.loaded; notice(err.message,true); }
    });
    return box;
  }));
}
function drawDrafts(drafts) {
  el("drafts").replaceChildren(...drafts.map((d,i) => {
    const section = element("details",undefined,"subcard");
    section.open = i === 0;
    const approve = element("button","Aprovar e fixar no cânone");
    approve.type = "button";
    approve.addEventListener("click",() => run("Aprovando capítulo…",async () => {
      const r = await api(storyPath()+"/drafts/"+d.id+"/accept", {
        auth:true,body:{expectedRevision:d.baseRevision}
      });
      await refresh(true);
      notice("Capítulo " + r.chapter + " aprovado. A memória já está disponível para o próximo.");
    },approve));
    section.append(element("summary",d.title+" · rascunho revisado"),
      element("p", "Voz " + d.review.voice + "/5 · ritmo " + d.review.pacing +
        "/5 na revisão automática · "+d.tokensUsed+" tokens reportados","meta"),
      element("div",d.prose,"prose"), approve);
    return section;
  }));
}
el("write").addEventListener("submit",ev => {
  ev.preventDefault();
  run("Planejando, escrevendo e revisando. Pode levar alguns minutos…",async () => {
    await api(storyPath()+"/drafts",{auth:true,body:{
      title:el("chapter-title").value, intent:el("intent").value, words:Number(el("words").value),
      expectedRevision:story.revision, transition:el("transition").value
    }});
    await refresh(false);
    el("drafts").scrollIntoView({block:"start"});
    notice("Rascunho pronto. Só a aprovação atualiza o cânone.");
  },ev.submitter);
});
el("import").addEventListener("submit",ev => {
  ev.preventDefault();
  run("Lendo o capítulo inteiro, sem reescrever…",async () => {
    await api(storyPath()+"/imports",{auth:true,body:{title:el("import-title").value,
      prose:el("import-prose").value,expectedRevision:story.revision}});
    await refresh(false);
    el("drafts").scrollIntoView({block:"start"});
    notice("Manuscrito revisado. Aprova o rascunho para incorporar ao livro.");
  },ev.submitter);
});
el("refresh").addEventListener("click",ev => run("Atualizando…",async () => {await refresh(false);notice("Atualizado.");}, ev.currentTarget));
el("export").addEventListener("click",ev => run("Preparando manuscrito…",async () => {
  const blob = await api(storyPath()+"/manuscript",{auth:true,raw:true});
  if (mobile) {
    if (!bridge.export(blob)) throw new Error("Não consegui iniciar a exportação.");
    notice("Escolhe onde salvar o manuscrito.");
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url; link.download = "taleseed-manuscrito.md"; link.click();
  setTimeout(() => URL.revokeObjectURL(url),2000);
  notice("Arquivo preparado.");
},ev.currentTarget));
el("show-key").addEventListener("click",() => {
  const key = el("recover-key");
  key.type = key.type === "password" ? "text" : "password";
});
async function openMobileProject(value) {
  access=value;
  await refresh(true);
  save("ts-project",access);
  el("workshop").scrollIntoView({block:"start"});
}
function refreshLibrary() {
  el("mobile-library").replaceChildren(...mobile.stories().map(s=>{
    const button=element("button",s.title+" · "+s.revision+" cap.","subtle");
    button.type="button";
    button.addEventListener("click",()=>run("Abrindo a história…",async()=>{
      await openMobileProject(mobile.open(s.id)); notice("História aberta.");
    },button));
    return button;
  }));
}
if (mobile) {
  const model=el("mobile-model");
  model.value=local("ts-model",TaleContract.model);
  const showKeyStatus=()=>el("mobile-key-status").textContent=bridge.hasKey() ?
    "Chave salva com proteção do Android." : "Nenhuma chave configurada. O exemplo offline funciona sem chave.";
  showKeyStatus();
  el("mobile-key-form").addEventListener("submit",ev=>{
    ev.preventDefault();
    if (busy) return;
    if (!/^gemini-[A-Za-z0-9.-]{1,80}$/.test(model.value.trim())) return notice("Confere o identificador do modelo.",true);
    const key=el("mobile-key");
    if (key.value.trim() && !bridge.setKey(key.value.trim())) return notice("Não consegui salvar a chave. Confere o formato.",true);
    key.value="";
    save("ts-model",model.value.trim());
    showKeyStatus();
    notice("Configuração salva.");
  });
  el("mobile-forget").addEventListener("click",()=>{
    if (busy) return;
    if (!bridge.setKey("")) return notice("Não consegui remover a chave.",true);
    el("mobile-key").value="";
    showKeyStatus();
    notice("Chave removida.");
  });
  el("mobile-sample").addEventListener("click",ev=>run("Abrindo exemplo…",async()=>{
    await openMobileProject(mobile.sample()); refreshLibrary();
    notice("Exemplo offline, escrito para demonstração. Podes aprovar o rascunho e exportar.");
  },ev.currentTarget));
  el("mobile-new").addEventListener("click",()=>{
    if (busy) return;
    if ((entries.length||el("title").value||el("idea-input").value) && !confirm("Limpar a conversa e a bíblia em edição? Os projetos salvos ficam na biblioteca.")) return;
    entries=[]; proposed=null; save("ts-ideas",[]);save("ts-setup",null);showChat();
    el("create-story").reset();el("idea-input").value="";
    el("ideas").scrollIntoView({block:"start"});
    notice("Nova história. Teus projetos anteriores continuam na biblioteca.");
  });
  if (proposed) prefill(proposed);
  refreshLibrary();
}
showChat();
if (access) run("Reabrindo tua história…",async () => { await refresh(true); notice("Projeto reaberto."); });
