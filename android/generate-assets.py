"""Bundle the shared Studio, prompts and Pydantic output contracts into the APK."""
import json
from pathlib import Path
import shutil
import sys

from src.continuity_models import IdeaReply, Plan, Review, StorySetup
from src.services.provider import DEFAULT_MODEL
from src.story_engine import DRAFT_SYSTEM, IDEA_SYSTEM, PLAN_SYSTEM, REVIEW_SYSTEM

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
web = Path("android/app/src/main/web")
for name in ("studio.js", "studio.css"):
    shutil.copyfile(Path("studio") / name, out / name)
shutil.copyfile(web / "mobile-engine.js", out / "mobile-engine.js")
html = Path("studio/index.html").read_text().replace("/assets/studio/", "/")
html = html.replace('<script type="module" src="/studio.js"></script>', '''
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; form-action 'none'; base-uri 'none'; connect-src 'none'; frame-src 'none'">
  <script defer src="/contract.js"></script>
  <script defer src="/mobile-engine.js"></script>
  <script defer src="/studio.js"></script>''')
html = html.replace('<details class="card access"><summary>Acesso', '<details hidden class="card access"><summary>Acesso')
html = html.replace('<details><summary>Chave de recuperação privada','<details hidden><summary>Chave de recuperação privada')
html = html.replace('<section id="ideas" class="card">', (web / "mobile-controls.html").read_text() + '    <section id="ideas" class="card">')
html = html.replace('Estúdio privado</span>', 'Android · Teste</span>')
html = html.replace('Baixar manuscrito</button>', 'Salvar manuscrito</button>')
html = html.replace('value="900" required', 'value="600" required')
(out / "index.html").write_text(html)
with (out / "studio.css").open("a") as css:
    css.write("""\n[hidden]{display:none!important} #mobile-library:empty{display:none}
#mobile-library{margin-top:12px} html{-webkit-text-size-adjust:100%}
@media(max-width:420px){.actions button{max-width:100%;overflow-wrap:anywhere} #mobile-library button{text-align:left;width:100%}}\n""")
contract = dict(model=DEFAULT_MODEL, prompts=dict(idea=IDEA_SYSTEM,plan=PLAN_SYSTEM,draft=DRAFT_SYSTEM,review=REVIEW_SYSTEM),
                schemas={k:cls.model_json_schema() for k,cls in
                         dict(idea=IdeaReply,setup=StorySetup,plan=Plan,review=Review).items()})
(out / "contract.js").write_text("globalThis.TaleContract="+json.dumps(contract, ensure_ascii=False, separators=(",",":"))+";\n")
