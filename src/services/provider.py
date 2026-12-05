"""Minimal Gemini adapter with separate system instructions and verified stop reasons."""

from dataclasses import dataclass
import logging
import re
from typing import Protocol

import httpx
from pydantic import BaseModel


DEFAULT_MODEL = "gemini-3.8-flash"
logger = logging.getLogger("uvicorn.error.taleseed.usage")


class ProviderError(Exception):
    """Sanitized error safe to return to a caller."""


@dataclass(frozen=True)
class Completion:
    text: str
    tokens: int
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    cached_tokens: int = 0


class Provider(Protocol):
    model: str
    temperature: float
    max_tokens: int

    async def complete(
        self, stage: str, system: str, data: str, *,
        schema: type[BaseModel] | None = None, limit: int | None = None,
    ) -> Completion: ...


class Gemini:
    def __init__(self, key: str, model: str, temperature: float, max_tokens: int,
                 *, client: httpx.AsyncClient | None = None):
        model = model.removeprefix("models/")
        if not re.fullmatch(r"gemini-[a-zA-Z0-9.\-]+", model):
            raise ValueError("Configure um identificador Gemini válido em GEMINI_MODEL.")
        if not 0 <= temperature <= 2 or not 1024 <= max_tokens <= 32768:
            raise ValueError("TEMPERATURE ou MAX_OUTPUT_TOKENS fora do intervalo.")
        self.key, self.model = key, model
        self.temperature, self.max_tokens = temperature, max_tokens
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(75, connect=5))

    async def close(self):
        await self.client.aclose()

    async def complete(self, stage, system, data, *, schema=None, limit=None):
        config = {
            "temperature": self.temperature if stage in {"draft", "rewrite", "creative"} else 0.2,
            "maxOutputTokens": min(limit or self.max_tokens, self.max_tokens),
        }
        if schema:
            config.update(responseMimeType="application/json", responseJsonSchema=schema.model_json_schema())
        try:
            response = await self.client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent",
                headers={"x-goog-api-key": self.key},
                json={
                    "systemInstruction": {"parts": [{"text": system}]},
                    "contents": [{"role": "user", "parts": [{"text": data}]}],
                    "generationConfig": config,
                },
            )
            if response.status_code in (401, 403):
                raise ProviderError("O Gemini não autorizou a chave configurada.")
            if response.status_code == 404:
                raise ProviderError("O modelo Gemini configurado não está disponível para esta chave.")
            if response.status_code == 429:
                raise ProviderError("O Gemini atingiu o limite de uso. Tente novamente mais tarde.")
            if response.status_code >= 400:
                raise ProviderError("O Gemini não concluiu a geração. Tente novamente.")
            obj = response.json()
            usage = obj.get("usageMetadata") or {}
            counts = [int(usage.get(field) or 0) for field in (
                "totalTokenCount", "promptTokenCount", "candidatesTokenCount",
                "thoughtsTokenCount", "cachedContentTokenCount",
            )]
            logger.info("stage=%s model=%s total=%d input=%d output=%d thinking=%d cached=%d",
                        stage, self.model, *counts)
            item = obj.get("candidates", [{}])[0]
            reason = item.get("finishReason")
            if reason == "MAX_TOKENS":
                raise ProviderError("O modelo atingiu o limite de saída; nenhum capítulo foi aceito.")
            if reason != "STOP":
                raise ProviderError("O modelo não retornou uma resposta completa.")
            parts = item.get("content", {}).get("parts", [])
            output = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
            if not output:
                raise ProviderError("O modelo retornou texto vazio.")
            return Completion(output, *counts)
        except (httpx.HTTPError, ValueError, IndexError, TypeError, AttributeError) as exc:
            raise ProviderError("Resposta do Gemini indisponível ou inválida.") from exc
