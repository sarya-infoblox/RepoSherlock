"""OpenAI provider — not yet implemented."""

from app.llm.base import LLMProvider


class OpenAIProvider(LLMProvider):
    def __init__(self) -> None:
        raise NotImplementedError(
            "OpenAI provider not yet implemented. "
            "Install 'openai' package and add your OPENAI_API_KEY."
        )

    def generate(self, prompt: str, json_mode: bool = False) -> str:
        pass

    def name(self) -> str:
        return "OpenAI"
