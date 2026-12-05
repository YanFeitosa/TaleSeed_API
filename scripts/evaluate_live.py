"""Explicit opt-in: run a synthetic 3-chapter benchmark against configured Gemini."""
import argparse
import asyncio
import json
import os
from pathlib import Path

from dotenv import load_dotenv

from src.continuity_models import CanonEntry, ChapterBrief, IdeaMessage, IdeaRequest, Remembered, StorySetup
from src.services.provider import DEFAULT_MODEL, Gemini
from src.story_engine import StoryEngine


async def evaluate(destination):
    load_dotenv()
    if not os.getenv("GEMINI_API_KEY"):
        raise SystemExit("Configure GEMINI_API_KEY no .env. Nenhuma chamada foi feita.")
    model = Gemini(os.environ["GEMINI_API_KEY"], os.getenv("GEMINI_MODEL", DEFAULT_MODEL), .7, 16384)
    engine = StoryEngine(model)
    canon = [
        CanonEntry(kind="identity",key="nome da arquivista",value="Helena Vale"),
        CanonEntry(kind="identity",key="nome do irmão",value="Davi Vale"),
        CanonEntry(kind="fact",key="geografia de Salina",value="Salina fica do outro lado do estuário."),
    ]
    setup = StorySetup(title="A memória submersa",
                       premise="O mapa de uma cidade costeira muda enquanto todos dormem.",
                       canon=canon, tone="mistério íntimo",
                       voice="Terceira pessoa limitada, sensorial sem excesso e falas econômicas.")
    memory = [Remembered(**x.model_dump(), chapter=0) for x in canon]
    specifications = [
        ("A inscrição", "Helena descobre no meio da cena que a chave do poço está em Salina. "
         "Não conte a Davi. No fim, ela fecha o mapa.", "organic"),
        ("O arquivo fechado", "Ponto de vista de Davi. Ele não sabe onde está a chave, nem o que Helena leu. "
         "Ele estranha a ausência dela. Mude para a manhã seguinte.", "scene_break"),
        ("A travessia", "Helena retoma a descoberta sobre Salina e decide cruzar o estuário. "
         "Ela revela a Davi apenas o destino, não a origem do mapa.", "organic"),
    ]
    history, metrics = [], []
    try:
        await engine.discuss(IdeaRequest(messages=[IdeaMessage(role="user", text=setup.premise)], makeOutline=True, chapters=3))
        for idx, (title, intent, transition) in enumerate(specifications):
            draft = await engine.generate(setup, history, memory, ChapterBrief(
                title=title, intent=intent, expectedRevision=idx, words=380, transition=transition,
            ))
            history.append({"number":idx+1,"title":title,"prose":draft.prose,
                            "summary":draft.review.summary,"ending":draft.review.ending})
            memory = draft.memory
            metrics.append({"chapter":idx+1,"tokens":draft.tokens,"auto_rewrite":draft.revised,
                            "voice":draft.review.voice,"pacing":draft.review.pacing})
    finally:
        await model.close()
    destination.write_text(json.dumps({"model":model.model, "chapters":history,"metrics":metrics},
                                      ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"Relatório gravado em {destination}. Leia a prosa seguindo docs/avaliacao.md.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--permitir-chamadas-reais", action="store_true")
    parser.add_argument("--out", type=Path, default=Path("avaliacao-local.json"))
    args = parser.parse_args()
    if not args.permitir_chamadas_reais:
        parser.error("Sem --permitir-chamadas-reais, nenhuma chamada é feita.")
    asyncio.run(evaluate(args.out))


if __name__ == "__main__":
    main()
