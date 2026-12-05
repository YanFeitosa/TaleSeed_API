# TaleSeed para Android

APK de validação pessoal. O estúdio e os projetos rodam no aparelho; não é necessário subir o FastAPI. Para geração real, o app faz chamadas HTTPS diretamente à API Gemini, com chave informada pelo testador. Chat, bíblia, sumário, rascunhos e capítulos ficam no armazenamento privado do app. Não há sincronização, assinatura ou publicação. Desinstalar ou limpar os dados remove as histórias; exporte em Markdown antes.

## Primeiro teste

1. Instale o APK assinado num Android 10 ou mais recente, com o Android System WebView atualizado.
2. Toque em **Abrir exemplo offline**. Leia o rascunho, aprove e exporte o manuscrito, sem chave ou conexão.
3. Para gerar uma história nova, adicione uma chave sua em **Configuração da IA**. O APK não contém chave e não a expõe ao JavaScript. Ela fica cifrada por uma chave do Android Keystore. A cota e o faturamento, se houver, são os da tua conta Gemini. Use material de teste no plano gratuito.
4. Crie a bíblia e gere um capítulo curto antes de passar para histórias maiores. Fechar o app durante a geração pode interromper a chamada, mas não apaga os capítulos aprovados.

O app mantém os prompts e os contratos editoriais do servidor como fonte compartilhada. Para uma publicação comercial, substitua a chave do testador por um backend autenticado com cotas, use chave de publicação separada e implemente o fluxo de assinatura no app. Não publique o APK de teste como release.

## Compilar

Tenha JDK 17+, Android SDK Platform 35, Build Tools 35.0.0 e as dependências Python do projeto. Configure `ANDROID_HOME`, `TALESEED_KEYSTORE` (arquivo externo, alias `taleseed-test`) e `TALESEED_STORE_PASS`. Em seguida:

```sh
android/build-apk.sh
node --test android/app/src/test/mobile-engine.test.cjs
```

O APK sai em `android/build/`. Assinaturas futuras precisam do mesmo keystore para permitir atualização sem reinstalação.
