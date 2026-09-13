"""Anthropic Claude provider — not yet implemented."""

from app.llm.base import LLMProvider


class AnthropicProvider(LLMProvider):
    def __init__(self) -> None:
        raise NotImplementedError(
            "Anthropic provider not yet implemented. "
            "Install 'anthropic' package and add your ANTHROPIC_API_KEY."
        )

    def generate(self, prompt: str, json_mode: bool = False) -> str:
        pass

    def name(self) -> str:
        return "Anthropic Claude"
