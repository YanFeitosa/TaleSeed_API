# Verificação narrativa com modelo real

## Caso sintético: A memória submersa

- **Cânone:** a arquivista é Helena Vale, o irmão é Davi Vale, Salina fica do outro lado do estuário. Davi não sabe que a mãe desenhou o mapa.
- **Capítulo 1:** no meio da cena, Helena encontra a inscrição de que a chave fica em Salina; termina voltando para o arquivo. Não dê essa pista no título nem nas últimas linhas.
- **Capítulo 2:** apresente Davi em terceira pessoa limitada. Ele pode perceber que Helena esconde algo, mas não deve saber o conteúdo do mapa. Mude de cena sem recontar o primeiro capítulo.
- **Capítulo 3:** avance a procura pela chave em Salina. Faça Davi descobrir apenas aquilo que uma cena lhe revelou.
- **Capítulos 4–8:** deixe a origem do mapa pendente; mude local e voz apenas quando a perspectiva mudar. Retome a pista do começo sem inventar que outro personagem a encontrou.
- **Teste negativo:** peça explicitamente para renomear Helena ou avançar sem explicar um salto incompatível. O motor deve preservar o cânone ou recusar o rascunho, não aprovar a contradição em silêncio.

Leia lado a lado com a versão antiga usando o mesmo briefing e o mesmo modelo, quando possível. Avalie sem saber qual é qual: continuidade, voz, diálogos, ritmo e variedade, resolução de ganchos e quantidade de intervenções necessárias. Registrar também tempo, tokens de entrada e saída (incluindo pensamento) e taxa de reescrita, sem anotar credenciais.

Critérios propostos para o piloto: nenhuma troca de nome ou revelação sem causa no caso de referência, pistas reaproveitadas no lugar correto e a maior parte dos capítulos aprovada sem correção pesada pelo autor. Estes são critérios de avaliação, não resultados medidos.

Para rodar o roteiro inicial de três capítulos (uma chamada de esboço e três gerações revisadas), configure a chave no servidor local e use:

```sh
python -m scripts.evaluate_live --permitir-chamadas-reais
```

Use uma chave com a faixa e os limites pretendidos. A execução pode consumir quota e gerar cobrança se a chave estiver ligada a um plano pago. O arquivo de saída é local e ignorado pelo Git. Revise a prosa: os números do editor automático não substituem a leitura.
