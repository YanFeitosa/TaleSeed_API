# Arquitetura do MVP

## O que existe

A UI estática e o FastAPI são servidos na mesma origem. O motor narrativo não depende da camada HTTP nem de SQLite. A persistência separa projeto privado, rascunho e capítulo aceito; o esboço e o cânone inicial são editáveis antes de criar o projeto. Um único banco transacional guarda texto e memória. Testes simulados rodam sem rede e sem credenciais.

O acesso local usa token por projeto; não é login para produto público. O limite de concorrência no processo e os limites de entrada/saída atenuam excesso acidental, mas não são cobrança, quota por conta, limite financeiro distribuído ou proteção contra abuso em produção.

## Piloto hospedado recomendado

1. Validar localmente com ficção sintética, sem pagar infraestrutura.
2. Adaptar o armazenador para PostgreSQL e testar suporte real a transações, concorrência e backup. Para um piloto fechado, o [Postgres grátis do Supabase](https://supabase.com/pricing) tem limite de armazenamento e pode pausar por inatividade. Não manter o SQLite local em serviços com disco efêmero.
3. Em produção, substituir o acesso por token pelo login e autorização por dono. Tratar rascunho e manuscrito como privados até ação explícita de publicar uma revisão específica.
4. Quando a geração ultrapassar timeouts do host, usar uma fila durável: retornar job ID, registrar etapa e custo, processar fora da requisição HTTP, permitir retomada/idempotência. Guardar o texto já aprovado mesmo se o fornecedor ficar indisponível.
