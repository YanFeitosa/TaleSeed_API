const {test}=require("node:test");
const assert=require("node:assert/strict");
require("../../../build/assets/contract.js");
require("../main/web/mobile-engine.js");
const {createEngine,provider}=global.TaleSeedEngine;
const storage=()=>{const data=new Map();return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};};
const model=async ()=>{throw Error("A chamada offline não deve usar o Gemini.");};
const request=(e,path,body,access)=>e.api(path,{body,access});
test("amostra offline: biblioteca, aprovação, persistência e Markdown",async()=>{
  const disk=storage(), e=createEngine(disk,model,TaleContract);
  const a=e.sample(), p="/stories/"+a.id;
  assert.equal(e.stories().length,1);
  assert.equal(e.sample().id,a.id);
  await assert.rejects(e.api(p,{access:{accessToken:"invalid"}}),/não encontrado/);
  const [d]=await request(e,p+"/drafts",undefined,a);
  assert.equal((await request(e,p,undefined,a)).revision,0);
  await request(e,p+"/drafts/"+d.id+"/accept",{expectedRevision:0},a);
  await assert.rejects(request(e,p+"/drafts/"+d.id+"/accept",{expectedRevision:0},a),/desatualizado/);
  const next=createEngine(disk,model,TaleContract);
  const restored=await request(next,p,undefined,a);
  assert.equal(restored.revision,1);
  assert.match(restored.canon.find(x=>x.key==="Posse da chave").value,/bolso de Lia/);
  assert.match(await request(next,p+"/manuscript",undefined,a),/Lia Nunes/);
});
test("geração por etapas: revisa, refaz conflito de identidade, preserva nomes e citações",async()=>{
  const stages=[];
  const prose="Lia guardou as cartas na gaveta. "+("Ela esperou pela voz atrás da porta e ouviu o vento no corredor. ".repeat(12));
  const scripted=async(stage,prompt,data)=>{
    stages.push(stage);
    const result=text=>({text:typeof text==="object"?JSON.stringify(text):text,tokens:20});
    if (stage==="idea") return result({reply:"Vamos focar no segredo que Lia esconde.",setup:null});
    assert.ok(data.canon.some(x=>x.value==="Lia Nunes"));
    assert.ok(data.canon.some(x=>x.key==="Posse da chave"));
    if (stage==="plan") return result({opening:"Lia abre as cartas.",closing:"Lia esconde as cartas.",scenes:[{viewpoint:"Lia",purpose:"Investigar",turn:"Interrupção"}]});
    if (stage==="draft") return result(prose.replace(/^Lia/,"Lila"));
    if (stage==="rewrite") { assert.match(data.editorial_feedback[0],/Lila/); return result(prose); }
    const conflict=data.candidate.startsWith("Lila");
    return result({summary:"Lia esconde as cartas.",ending:"Alguma coisa no corredor.",issues:conflict?[{rule:"identity",note:"Use Lia, não Lila.",quote:"Lila guardou as cartas na gaveta."}]:[],
      updates:conflict?[]:[{kind:"state",key:"Local das cartas",value:"Na gaveta de Lia.",evidence:"Lia guardou as cartas na gaveta."}],voice:4,pacing:4});
  };
  const e=createEngine(storage(),scripted,TaleContract), a=e.sample(), p="/stories/"+a.id;
  assert.match((await request(e,"/ideas",{messages:[{role:"user",text:"E se Lia encontrar cartas?"}],makeOutline:false,chapters:2})).reply,/Lia/);
  const [first]=await request(e,p+"/drafts",undefined,a);
  await request(e,p+"/drafts/"+first.id+"/accept",{expectedRevision:0},a);
  const newDraft=await request(e,p+"/drafts",{expectedRevision:1,title:"As cartas",intent:"Lia abre as cartas.",words:150,transition:"direct"},a);
  assert.deepEqual(stages,["idea","plan","draft","review","rewrite","review"]);
  assert.ok(newDraft.revised);
  assert.ok(!(await request(e,p,undefined,a)).canon.some(x=>x.key==="Local das cartas"));
  await request(e,p+"/drafts/"+newDraft.id+"/accept",{expectedRevision:1},a);
  assert.ok((await request(e,p,undefined,a)).canon.some(x=>x.key==="Local das cartas"));
});
test("adaptador rejeita truncamento e não entrega cadeia de raciocínio",async()=>{
  let finish="MAX_TOKENS";
  const fn=provider({complete(id,model,json) {
    assert.equal(model,"gemini-3.8-flash");
    assert.equal(JSON.parse(json).generationConfig.responseMimeType,"application/json");
    queueMicrotask(()=>taleseedResult(id,JSON.stringify({
      candidates:[{finishReason:finish,content:{parts:[{thought:true,text:"ignorar"},{text:"visível"}]}}],
      usageMetadata:{totalTokenCount:13}
    }),"")); return true;
  }},()=>"gemini-3.8-flash");
  await assert.rejects(fn("plan","system",{},TaleContract.schemas.plan,3500),/limite de saída/);
  finish="STOP";
  assert.deepEqual(await fn("plan","system",{},TaleContract.schemas.plan,3500),{text:"visível",tokens:13});
});
