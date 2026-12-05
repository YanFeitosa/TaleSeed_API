import json

import httpx
from fastapi.testclient import TestClient

from main import create_app
from src.continuity_models import Plan
from src.services.provider import Completion, Gemini, ProviderError

CANON = {"kind": "identity", "key": "nome da arquivista", "value": "Helena Vale"}
SETUP = {"title": "A memória submersa", "premise": "Uma arquivista encontra um mapa que muda.", "canon": [CANON]}
CLUE = "Embaixo do mata-borrão, Helena leu a inscrição: a chave do poço fica em Salina."
FLAW = "Helena Vaz entrou na sala."
CORRECT = "Helena Vale entrou na sala."
PLAN = {"opening": "Helena encara a porta antiga.", "closing": "Ela volta ao arquivo.",
        "scenes": [{"viewpoint": "Helena", "purpose": "achar a chave", "turn": "a chave tem outro dono"}]}
PAD = " ".join(f"No arquivo, o sino tocou {i} vezes antes que o vigia chegasse à porta." for i in range(12))


def prose(opening=CORRECT):
    return opening + " " + PAD + " " + CLUE + " " + PAD[:100] + " Helena fechou o mapa."


def report(*, key="local da chave", evidence=CLUE, value="A chave do poço fica em Salina.",
           quote="", issues=None, additions=True):
    return {"summary": "Helena descobre que a chave está em Salina.", "ending": "Helena está no arquivo com o mapa fechado.",
            "updates": [{"kind":"fact","key":key,"value":value,"evidence":evidence}] if additions else [],
            "issues": issues if issues is not None else ([{"rule":"identity","note":"Troca do nome Helena Vale.","quote":quote}] if quote else []),
            "voice": 4, "pacing": 4}


class Scripted:
    model, temperature, max_tokens = "scripted-local", 0.7, 9000

    def __init__(self, scripts):
        self.scripts = list(scripts)
        self.calls = []

    async def complete(self, stage, system, data, *, schema=None, limit=None):
        self.calls.append((stage, system, json.loads(data)))
        want, result = self.scripts.pop(0)
        assert want == stage, self.calls
        if isinstance(result, Exception):
            raise result
        return Completion(json.dumps(result, ensure_ascii=False) if isinstance(result, dict) else result, 9)


def api_client(tmp_path, scripts=(), key=None):
    fake = Scripted(scripts)
    return TestClient(create_app(fake, str(tmp_path / "tale.sqlite3"), key)), fake


def create(c, body=SETUP, key=None):
    response = c.post("/v2/stories", json=body, headers={"X-TaleSeed-Editor-Key":key} if key else {})
    assert response.status_code == 201, response.text
    obj = response.json()
    return "/v2/stories/" + obj["id"], {"Authorization": "Bearer " + obj["accessToken"]}


def draft(c, route, token, revision=0):
    return c.post(route+"/drafts", headers=token,
                  json={"title":"No arquivo", "intent":"Helena segue o mapa.", "words":200,"expectedRevision":revision})


def approve(c, route, token, draft_id, rev):
    return c.post(route+"/drafts/"+draft_id+"/accept", headers=token, json={"expectedRevision":rev})


def test_renaming_repaired_and_confirmed_chapter_changes_canon(tmp_path):
    c, fake = api_client(tmp_path, [
        ("plan", PLAN), ("draft", prose(FLAW)), ("review", report(quote=FLAW)),
        ("rewrite", prose()), ("review", report()),
        ("plan", PLAN), ("draft", prose()), ("review", report(additions=False)),
    ])
    with c:
        base, token = create(c)
        d = draft(c, base, token).json()
        assert d["revised"] and FLAW not in d["prose"] and d["tokensUsed"] == 45
        assert c.get(base, headers=token).json()["revision"] == 0
        assert len(c.get(base, headers=token).json()["canon"]) == 1
        assert c.get(base+"/drafts", headers=token).json()[0]["id"] == d["id"]
        assert approve(c, base, token, d["id"], 0).json()["revision"] == 1
        assert approve(c, base, token, d["id"], 0).json()["chapter"] == 1
        second = draft(c, base, token, 1)
        assert second.status_code == 201, second.text
        context = fake.calls[-3][2]
        assert context["chapter_number"] == 2
        assert {x["key"] for x in context["canon"]} == {"nome da arquivista","local da chave"}
        assert context["last_scene"].endswith("Helena fechou o mapa.")
        assert FLAW in fake.calls[3][2]["rejected_draft"]
        assert "Salina" in c.get(base+"/manuscript", headers=token).text


def test_invalid_evidence_blocks_after_bounded_revisions(tmp_path):
    bad = report(evidence="Isto simplesmente não estava no manuscrito.")
    c, _ = api_client(tmp_path,[("plan", PLAN),("draft",prose()),("review",bad),("rewrite",prose()),("review",bad)])
    with c:
        base, token = create(c)
        r = draft(c, base, token)
        assert r.status_code == 422
        assert "citação literal" in r.text
        assert c.get(base+"/drafts",headers=token).json() == []


def test_locked_canon_cannot_be_overwritten(tmp_path):
    bad = report(key=CANON["key"],value="Helena Vaz",evidence=FLAW)
    for item in bad["updates"]:
        item["kind"] = "identity"
    c, _ = api_client(tmp_path,[("plan",PLAN),("draft",prose(FLAW)),("review",bad),
                                ("rewrite",prose(FLAW)),("review",bad)])
    with c:
        base, token = create(c)
        r = draft(c,base,token)
        assert r.status_code == 422 and "cânone fixo" in r.text
        assert c.get(base, headers=token).json()["canon"][0]["value"] == "Helena Vale"


def test_books_do_not_leak_and_pending_approval_survives_restart(tmp_path):
    c, _ = api_client(tmp_path,[("plan",PLAN),("draft",prose()),("review",report())],key="editor")
    with c:
        assert c.post("/v2/stories",json=SETUP).status_code == 401
        base, token = create(c,key="editor")
        _, wrong = create(c,key="editor")
        assert c.get(base,headers=wrong).status_code == c.get(base).status_code == 404
        assert draft(c,base,wrong).status_code == 404
        assert draft(c,base,token,3).status_code == 409
        d = draft(c,base,token).json()
    c, _ = api_client(tmp_path)
    with c:
        assert "no-store" in c.get(base,headers=token).headers["Cache-Control"]
        assert approve(c,base,token,d["id"],0).status_code == 200
        assert c.get(base+"/chapters/1",headers=token).json()["prose"] == prose()
        assert c.get(base+"/chapters/2",headers=token).status_code == 404


def test_idea_outline_then_import_accepting_author_prose(tmp_path):
    setup = dict(SETUP, outline=[{"title":"Um","intent":"Descobre o mapa."},{"title":"Dois","intent":"Vai a Salina."}])
    c, fake = api_client(tmp_path,[("idea",{"reply":"Segue um plano.", "setup":setup}),("review",report())])
    with c:
        outline = c.post("/v2/ideas",json={"messages":[{"role":"user","text":"Uma arquivista e um mapa."}],
                                            "makeOutline":True,"chapters":2}).json()
        base, token = create(c,outline["setup"])
        r = c.post(base+"/imports",headers=token,json={"title":"Texto autoral","prose":prose(),"expectedRevision":0})
        assert r.status_code == 201, r.text
        assert r.json()["prose"] == prose()
        assert [x[0] for x in fake.calls] == ["idea","review"]
        assert approve(c,base,token,r.json()["id"],0).status_code == 200


def test_legacy_keeps_contract_and_passes_middle_intact(tmp_path):
    c, fake = api_client(tmp_path,[("plan",PLAN),("draft",prose()),("review",report())])
    previous = "início "*480 + CLUE + " fim "*480
    body = {"projectId":"1","chapterId":"2","projectTitle":"Livro","chapterTitle":"Arquivo",
            "chapterSummary":"Uma pista","tone":"mistério","writingStyle":"Terceira pessoa",
            "setting":"Salina","lengthInPages":1,"previousChapters":[{"title":"Anterior","summary":"Mapa", "generatedText":previous}]}
    with c:
        r = c.post("/generate-chapter",json=body)
        assert r.status_code == 200, r.text
        assert set(r.json()) == {"text","tokensUsed","metadata"}
        assert fake.calls[1][2]["imported_chapters"][0]["text"] == previous


def test_studio_assets_and_offline_key_error(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with TestClient(create_app(db_path=str(tmp_path/"offline.db"))) as c:
        assert c.get("/health").json()["generationConfigured"] is False
        assert "Converse" in c.get("/studio").text
        assert c.get("/assets/studio/studio.js").status_code == 200
        assert c.post("/v2/ideas",json={"messages":[{"role":"user","text":"A ideia."}]}).status_code == 503
        assert c.post("/v2/ideas",content=b"z"*1048577).status_code == 413


def test_malformed_structured_json_retried_once(tmp_path):
    c, fake = api_client(tmp_path,[("plan","bad JSON"),("plan","{}")])
    with c:
        base, token = create(c)
        assert draft(c,base,token).status_code == 502
        assert len(fake.calls) == 2
        assert not c.get(base+"/drafts",headers=token).json()


def test_provider_contract_and_usage():
    import asyncio
    def handler(request):
        body=json.loads(request.content)
        assert request.headers["x-goog-api-key"] == "fake"
        assert body["systemInstruction"]["parts"][0]["text"] == "policy"
        assert body["generationConfig"]["responseJsonSchema"]["type"] == "object"
        return httpx.Response(200,json={"candidates":[{"finishReason":"STOP","content":{"parts":[
            {"text":"private-thought","thought":True},{"text":json.dumps(PLAN)}]}}],
            "usageMetadata":{"totalTokenCount":300,"promptTokenCount":100,"candidatesTokenCount":150,
                             "thoughtsTokenCount":50,"cachedContentTokenCount":25}})
    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            api=Gemini("fake","gemini-3.8-flash",.7,8192,client=client)
            result=await api.complete("plan","policy",'{}',schema=Plan,limit=3500)
            assert "private-thought" not in result.text
            assert (result.tokens,result.input_tokens,result.output_tokens,result.thinking_tokens,result.cached_tokens)==(300,100,150,50,25)
    asyncio.run(go())


def test_provider_truncation_does_not_approve_chapter(tmp_path):
    c, _ = api_client(tmp_path,[("plan",PLAN),("draft",ProviderError("Limite de saída."))])
    with c:
        base, token = create(c)
        assert draft(c,base,token).status_code == 502
        assert c.get(base+"/drafts",headers=token).json() == []


def test_mid_book_clue_survives_beyond_recent_summaries(tmp_path):
    def knowledge_review():
        r = report()
        r["updates"].append({"kind":"knowledge", "key":"Helena sabe onde está a chave",
                             "value":"Helena sabe que a chave está em Salina; Davi não aprendeu isso.", "evidence":CLUE})
        return r
    scripts = [("plan",PLAN),("draft",prose()),("review",knowledge_review())]
    for _ in range(8):
        scripts += [("plan",PLAN),("draft",prose()),("review",report(additions=False))]
    c, fake = api_client(tmp_path,scripts)
    with c:
        base, token = create(c)
        for i in range(9):
            r=draft(c,base,token,i)
            assert r.status_code == 201, r.text
            assert approve(c,base,token,r.json()["id"],i).status_code == 200
    last = fake.calls[-3][2]
    assert len(last["recent_chapters"]) == 6
    assert not any(ch["number"] == 1 for ch in last["recent_chapters"])
    assert "Davi não aprendeu" in next(x["value"] for x in last["canon"] if x["kind"]=="knowledge")


def test_stale_candidate_cannot_replace_chapter(tmp_path):
    scripts = [("plan",PLAN),("draft",prose()),("review",report())]*2
    c, _ = api_client(tmp_path,scripts)
    with c:
        base, token = create(c)
        first = draft(c,base,token).json()
        second = draft(c,base,token).json()
        assert first["id"] != second["id"]
        assert approve(c,base,token,first["id"],0).status_code == 200
        assert approve(c,base,token,second["id"],0).status_code == 409
        assert len(c.get(base,headers=token).json()["chapters"]) == 1
