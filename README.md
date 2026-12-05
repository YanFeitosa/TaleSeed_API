# TaleSeed · Estúdio de histórias

Uma oficina privada para transformar uma ideia solta em um manuscrito. A interface é servida pela própria API em `/studio`.

1. Converse sobre premissa, conflito, personagens e voz.
2. Peça uma bíblia narrativa e um sumário, edite a proposta e crie um projeto.
3. Gere um capítulo. O motor planeja cenas, escreve, revisa continuidade e prosa e tenta uma reescrita quando necessário.
4. Leia e aprove o rascunho. Só então o capítulo e suas mudanças entram na memória.
5. Importe capítulos teus se quiser misturar escrita própria e IA. Exporte os aprovados em Markdown.

## Piloto no Android

O APK de teste roda sem hospedar a API, com biblioteca local e um exemplo offline. Veja [instalação, teste e compilação no Android](android/README.md).

## Rodar o estúdio web localmente

Requer Python 3.11+. Não precisa de banco externo nem de frontend separado.

```sh
python -m venv .venv
source .venv/bin/activate   # Windows PowerShell: .venv/Scripts/Activate.ps1
pip install -r requirements.txt
cp .env.example .env       # Windows PowerShell: Copy-Item .env.example .env
python main.py
```

Abra **http://127.0.0.1:8000/studio**. A chave do Gemini fica só no `.env`. Sem ela, o estúdio abre e a criação de projetos funciona, mas as rotas de IA retornam um aviso de configuração. Use ficção sintética para testar a faixa grátis. Não cole a chave do Gemini no estúdio ou no GitHub.

Guarde o ID do projeto e o token gerado na tela de recuperação. No piloto local, quem tem o token consegue abrir e aprovar capítulos daquele projeto. Não compartilhe a chave. O programa grava em `.data/stories.sqlite3`; preserve o arquivo e use um backup consistente do SQLite. O histórico da conversa preliminar fica na sessão do navegador, não no banco; a bíblia aprovada e o manuscrito ficam no banco. O estúdio é local e não oferece publicação de manuscritos.

## Continuidade editorial

- **Preserva o cânone aprovado:** identidades e fatos persistem em um registro independente da prosa. O contexto também traz recapitulações recentes e trecho final do último capítulo.
- **Registra mudanças comprovadas:** uma atualização da memória precisa citar uma passagem literal. Fato antigo não é removido para caber no contexto; o servidor recusa ultrapassar o limite de memória.
- **Separa rascunho de livro:** uma revisão que falha não altera o manuscrito. Rascunhos são persistidos separadamente; aprovação e atualização do cânone acontecem na mesma transação.
- **Enfrenta deriva narrativa:** a revisão procura mudanças de nomes, cronologia e conhecimento, além de voz e ritmo. A aprovação humana continua sendo a última palavra. Notas do modelo não são uma garantia de qualidade.
- **Limita o trabalho:** até 24 capítulos no esboço, 2.800 palavras-alvo por capítulo e uma reescrita automática. Uma saída estruturada inválida ganha uma tentativa adicional naquela etapa.

As rotas antigas `/generate-chapter`, `/summarize` e `/creative-suggestions` mantêm o formato de resposta. A geração legada agora usa o capítulo anterior inteiro dentro de um teto de 120 mil caracteres de histórico, em vez do recorte de começo e fim. Não persiste histórico entre chamadas nessa rota. Para um livro, use o estúdio ou `/v2/stories`. A geração legada tem limite explícito de 11 páginas por requisição. A documentação interativa fica em `/docs`.

## Verificação

```sh
pip install -r requirements-dev.txt
python -m pytest -q
node --check studio/studio.js
```

Os testes substituem o Gemini por respostas determinísticas ou por um servidor HTTP simulado. Cobrem conversa, sumário, reescrita, aprovação, persistência, acesso privado, exportação e limites. Não medem originalidade ou qualidade literária de um modelo real. Use o roteiro e os critérios em [Avaliação narrativa](docs/avaliacao.md) antes de fazer um piloto com usuários.

Veja [Arquitetura e hospedagem](docs/arquitetura.md). Não ative o projeto usando SQLite num ambiente efêmero.
