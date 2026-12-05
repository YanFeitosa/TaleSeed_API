"use strict";
(function(global) {
  const stateKey = "taleseed-android-v1";
  const kinds = ["identity","fact","state","knowledge","thread","event"];
  const immutable = ["identity","fact","event"];
  const normalize = s => s.normalize("NFC").trim().replace(/\s+/gu," ");
  const entryKey = e => e.kind + "\0" + normalize(e.key).toLowerCase();
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const mustText = (s,max) => typeof s === "string" && s.trim() && s.length <= max;
  function schemaValid(data, schema, root=schema) {
    if (schema.$ref) return schemaValid(data, root.$defs[schema.$ref.split("/").at(-1)], root);
    if (schema.anyOf) return schema.anyOf.some(part => schemaValid(data,part,root));
    if (schema.enum && !schema.enum.includes(data)) return false;
    if (schema.type === "null") return data === null;
    if (schema.type === "string") return typeof data === "string" && [...data].length >= (schema.minLength ?? 0) && [...data].length <= (schema.maxLength ?? Infinity);
    if (schema.type === "integer") return Number.isInteger(data) && data >= (schema.minimum ?? -Infinity) && data <= (schema.maximum ?? Infinity);
    if (schema.type === "array") return Array.isArray(data) && data.length >= (schema.minItems ?? 0) &&
      data.length <= (schema.maxItems ?? Infinity) && data.every(x => schemaValid(x,schema.items,root));
    if (schema.type === "object") return data !== null && typeof data === "object" && !Array.isArray(data) &&
      (schema.required || []).every(k => Object.hasOwn(data,k)) &&
      Object.entries(data).every(([k,v]) => schema.properties[k] ? schemaValid(v,schema.properties[k],root) : schema.additionalProperties !== false);
    return !schema.type;
  }
  function merge(memory, review, prose, chapter) {
    const combined = new Map(memory.map(e=>[entryKey(e),e])), seen = new Set(), errors = [];
    for (const e of review.updates) {
      const k = entryKey(e), prev = combined.get(k), proof = normalize(e.evidence);
      if (seen.has(k)) { errors.push("Chave de memória repetida: " + e.key); continue; }
      seen.add(k);
      if (proof.length < 8 || !normalize(prose).includes(proof)) {
        errors.push("Falta citação literal para: " + e.key); continue;
      }
      if (prev && normalize(prev.value).toLowerCase() === normalize(e.value).toLowerCase()) continue;
      if (prev && (prev.chapter === 0 || immutable.includes(prev.kind))) {
        errors.push("Não altere o cânone fixo: " + prev.key); continue;
      }
      combined.set(k,{...e,chapter});
    }
    assert(combined.size <= 180,"Limite de memória atingido. Nenhum fato foi descartado.");
    return {memory:[...combined.values()],errors};
  }
  function world(s) {
    const {canon,outline,...story} = s.setup;
    return {story,outline_map:outline.map(({title,intent},i)=>({number:i+1,title,intent:intent.slice(0,420)})),
      canon:s.canon.map(({evidence,...rest})=>rest),
      recent_chapters:s.chapters.slice(-6).map(({prose,...recap})=>recap),
      last_scene:s.chapters.at(-1)?.prose.slice(-7000) || "",
      voice_sample:s.chapters[0]?.prose.slice(0,1700) || "",chapter_number:s.revision+1};
  }
  function createEngine(storage, complete, contract, id = () => crypto.randomUUID()) {
    const {schemas,prompts} = contract;
    const load = () => JSON.parse(storage.getItem(stateKey) || '{"stories":{}}');
    const save = value => {
      try { storage.setItem(stateKey,JSON.stringify(value)); }
      catch { throw Error("O celular não conseguiu salvar o projeto. Exporta o que já foi aprovado antes de continuar."); }
    };
    const stories = () => Object.values(load().stories).map(s=>({id:s.id,title:s.setup.title,revision:s.revision}));
    async function structured(stage,prompt,data,type,limit,tally) {
      for (let attempt=0;attempt<2;attempt++) {
        const out=await complete(stage, prompt+(attempt ? "\nCorrija o formato. Responda só com JSON completo." : ""), data, schemas[type],limit);
        tally.value += out.tokens;
        try {
          const parsed=JSON.parse(out.text);
          if (schemaValid(parsed,schemas[type])) return parsed;
        } catch { /* format retry */ }
      }
      throw Error("O Gemini não devolveu a estrutura editorial esperada.");
    }
    function create(db,setup) {
      assert(schemaValid(setup,schemas.setup),"Confere os campos da bíblia e do sumário.");
      assert(new Set(setup.canon.map(entryKey)).size===setup.canon.length,"Há chaves repetidas no cânone.");
      const sid=id(), accessToken=id();
      db.stories[sid]={id:sid,accessToken,setup,canon:setup.canon.map(e=>({...e,chapter:0})),drafts:[],chapters:[],revision:0};
      save(db); return {id:sid,accessToken,revision:0};
    }
    function draftRecord(s,base,title,prose,review,memory,tally,revised) {
      const db=load(), current=db.stories[s.id];
      assert(current && current.revision===base,"A história mudou enquanto o rascunho era gerado.");
      const record={id:id(),baseRevision:base,title,prose,review,memory,tokensUsed:tally.value,revised};
      current.drafts=[record,...current.drafts].slice(0,10);
      save(db);
      return record;
    }
    async function generate(s,brief,imported=false) {
      assert(brief.expectedRevision===s.revision,"A história mudou. Atualiza o projeto.");
      assert(mustText(brief.title,140),"Falta o título do capítulo.");
      const tally={value:0}, ctx=world(s);
      const details = imported ? {title:brief.title,purpose:"Incorporar manuscrito do autor sem reescrever"} :
        {title:brief.title,intent:brief.intent,words:brief.words,transition:brief.transition};
      async function reviewCandidate(prose) {
        const review=await structured("review",prompts.review+(imported ? "\nManuscrito do autor: não bloqueie por voz ou ritmo. Valide continuidade e evidência factual." : ""),
          {...ctx,brief:details,candidate:prose},"review",6200,tally);
        const {memory,errors}=merge(s.canon,review,prose,ctx.chapter_number);
        for (const i of review.issues) {
          if (imported && i.rule==="prose") continue;
          errors.push(i.quote && !normalize(prose).includes(normalize(i.quote)) ?
            "A revisão citou um trecho que não está no rascunho." : i.rule + ": " + i.note);
        }
        if (!imported && Math.min(review.voice,review.pacing)<3) errors.push("Voz ou ritmo abaixo do patamar mínimo.");
        return {review,memory,errors};
      }
      if (imported) {
        assert(mustText(brief.prose,40000) && brief.prose.trim().length >= 100,"O manuscrito deve ter entre 100 e 40 mil caracteres.");
        const {review,memory,errors}=await reviewCandidate(brief.prose);
        assert(!errors.length,"A continuidade não passou na revisão.\n"+errors.join("\n"));
        return draftRecord(s,s.revision,brief.title,brief.prose,review,memory,tally,false);
      }
      assert(mustText(brief.intent,3500) && Number.isInteger(brief.words) && brief.words>=150 && brief.words<=2800,
        "Preenche a intenção e escolhe de 150 a 2.800 palavras.");
      const plan=await structured("plan",prompts.plan,{...ctx,brief:details},"plan",3500,tally);
      let data={...ctx,brief:details,plan}, errors=[];
      for (let attempt=0;attempt<2;attempt++) {
        const out=await complete(attempt ? "rewrite" : "draft",prompts.draft,data,null,10500);
        tally.value+=out.tokens;
        const prose=out.text.trim(), n=(prose.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)||[]).length;
        errors=[];
        if (n<Math.round(brief.words*.65) || n>Math.round(brief.words*1.45)) errors.push("Extensão de "+n+" palavras fora da faixa. Mire em "+brief.words+".");
        if (prose.length>40000 || /^(#{1,6}\s|```)/.test(prose)) errors.push("Entregue apenas a prosa, sem cabeçalho.");
        if (!errors.length) {
          const result=await reviewCandidate(prose); errors=result.errors;
          if (!errors.length) return draftRecord(s,s.revision,brief.title,prose,result.review,result.memory,tally,!!attempt);
        }
        data={...data,editorial_feedback:errors,rejected_draft:prose.slice(0,40000)};
      }
      throw Error("O rascunho não passou na revisão. Nada foi incorporado ao livro.\n"+errors.join("\n"));
    }
    function sample() {
      const db=load();
      if (db.sample) { const s=db.stories[db.sample]; return {id:s.id,accessToken:s.accessToken}; }
      const access=create(db,{
        title:"A cidade que se redesenha",premise:"Uma arquivista descobre que o mapa da cidade muda quando ninguém está olhando.",
        language:"pt-BR",tone:"Mistério intimista",voice:"Terceira pessoa limitada a Lia; imagens concretas.",
        canon:[{kind:"identity",key:"Nome da arquivista",value:"Lia Nunes"},{kind:"fact",key:"Porta do arquivo",value:"A porta azul só abre com uma chave de bronze."}],
        outline:[{title:"A rua que não existia",intent:"Lia encontra no mapa uma rua inexistente.",keyPoints:[]},
          {title:"Uma ponte para lugar nenhum",intent:"Lia segue a mudança sem revelar a descoberta ao vigia.",keyPoints:[]}]});
      const s=db.stories[access.id];
      const prose="Lia Nunes ouviu o sino das seis enquanto estendia o mapa sobre a mesa. Encostou o indicador no rio. Na véspera, seus dedos teriam encontrado apenas a linha da margem. Hoje havia uma rua estreita atravessando o papel, da largura de um risco de unha.\n\nLia guardou a chave de bronze no bolso. Lá fora, o vigia já testava as maçanetas, uma de cada vez, seguindo a ordem de sempre. Ela não dobrou o mapa. Se fizesse isso agora, não saberia dizer qual das duas coisas estava mudando: a cidade ou a sua memória.";
      const review={summary:"Lia nota uma rua nova no mapa enquanto o vigia faz a ronda.",ending:"O vigia se aproxima e Lia permanece diante do mapa.",updates:[
        {kind:"state",key:"Posse da chave",value:"A chave de bronze está no bolso de Lia.",evidence:"Lia guardou a chave de bronze no bolso."}],issues:[],voice:4,pacing:4};
      s.drafts=[{id:id(),baseRevision:0,title:s.setup.outline[0].title,prose,review,memory:merge(s.canon,review,prose,1).memory,tokensUsed:0,revised:false}];
      db.sample=s.id; save(db); return access;
    }
    async function api(path,{body,access}={}) {
      if (path==="/ideas") {
        assert(Array.isArray(body.messages) && body.messages.length>=1 && body.messages.length<=24 &&
          body.messages.every(m=>["user","assistant"].includes(m.role) && mustText(m.text,3500)) &&
          Number.isInteger(body.chapters) && body.chapters>=2 && body.chapters<=24,
          "Confere os textos e escolhe entre 2 e 24 capítulos.");
        const answer=await structured("idea",prompts.idea,body,"idea",8500,{value:0});
        if (body.makeOutline) assert(answer.setup && answer.setup.outline.length===body.chapters,
          "O sumário voltou incompleto. Nenhum livro foi criado.");
        else answer.setup=null;
        return answer;
      }
      const db=load();
      if (path==="/stories" && body) return create(db,body);
      const [base,sid,area,param,op]=path.split("/").filter(Boolean).map(decodeURIComponent);
      const s=db.stories[sid];
      assert(base==="stories" && s && access?.accessToken===s.accessToken,"Projeto não encontrado neste celular.");
      if (!area) { const {setup,canon,chapters,revision}=s; return {setup,canon,chapters,revision}; }
      if (area==="chapters") {
        const ch=s.chapters.find(c=>c.number===Number(param)); assert(ch,"Capítulo indisponível."); return ch;
      }
      if (area==="manuscript") return "# "+s.setup.title+"\n\n"+s.chapters.map(c=>"## "+c.number+". "+c.title+"\n\n"+c.prose).join("\n\n")+"\n";
      if (area==="imports" && body) return generate(s,body,true);
      if (area==="drafts" && !body) return s.drafts;
      if (area==="drafts" && !param && body) return generate(s,body);
      if (area==="drafts" && op==="accept" && body) {
        const d=s.drafts.find(x=>x.id===param);
        assert(d && s.revision===d.baseRevision && d.baseRevision===body.expectedRevision,"Rascunho indisponível ou desatualizado.");
        s.revision++; s.canon=d.memory;
        s.chapters.push({number:s.revision,title:d.title,prose:d.prose,summary:d.review.summary,ending:d.review.ending});
        s.drafts=[]; save(db); return {chapter:s.revision,revision:s.revision};
      }
      throw Error("Ação indisponível.");
    }
    return {api,sample,stories,open(sid) {
      const s=load().stories[sid]; return s&&{id:sid,accessToken:s.accessToken};
    }};
  }

  function provider(bridge, getModel) {
    let serial=0;
    const pending = new Map();
    global.taleseedResult=(id,body,error)=>{
      const task=pending.get(id);
      if (!task) return;
      clearTimeout(task.timer); pending.delete(id);
      if (error) task.reject(Error(error)); else task.resolve(body);
    };
    return async (stage,system,data,schema,limit)=>{
      const generationConfig={temperature:["draft","rewrite"].includes(stage)?.75:.2,maxOutputTokens:limit};
      if (schema) Object.assign(generationConfig,{responseMimeType:"application/json",responseJsonSchema:schema});
      const request={systemInstruction:{parts:[{text:system}]},contents:[{role:"user",parts:[{text:JSON.stringify(data)}]}],generationConfig};
      const key=++serial;
      const raw=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(key);reject(Error("O Gemini não respondeu a tempo."));},110000);
        pending.set(key,{resolve,reject,timer});
        if (!bridge.complete(key,getModel(),JSON.stringify(request))) {
          clearTimeout(timer); pending.delete(key); reject(Error("Não consegui iniciar a chamada ao Gemini."));
        }
      });
      const parsed=JSON.parse(raw), item=parsed.candidates?.[0];
      assert(item?.finishReason==="STOP",item?.finishReason==="MAX_TOKENS" ?
        "O Gemini atingiu o limite de saída. Tenta uma etapa mais curta." : "O Gemini não retornou uma resposta completa.");
      const text=(item.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||"").join("").trim();
      assert(text,"O Gemini retornou texto vazio.");
      return {text,tokens:parsed.usageMetadata?.totalTokenCount||0};
    };
  }
  global.TaleSeedEngine={createEngine,provider,merge,world,schemaValid};
})(globalThis);
