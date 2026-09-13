import os

from app.llm.base import LLMProvider

_provider: LLMProvider | None = None


def get_llm() -> LLMProvider:
    """Return the configured provider, constructing it on first use.

    Imports are deferred into each branch so an unused provider's SDK never
    has to be installed.
    """
    global _provider
    if _provider is None:
        name = os.getenv("LLM_PROVIDER", "gemini").lower()
        if name == "gemini":
            from app.llm.gemini import GeminiProvider

            _provider = GeminiProvider()
        elif name == "anthropic":
            from app.llm.anthropic import AnthropicProvider

            _provider = AnthropicProvider()
        elif name == "openai":
            from app.llm.openai_provider import OpenAIProvider

            _provider = OpenAIProvider()
        else:
            raise ValueError(
                f"Unknown LLM_PROVIDER: '{name}'. "
                f"Supported: gemini, anthropic, openai"
            )
        print(f"LLM Provider: {_provider.name()}")
    return _provider


def get_llm_name() -> str:
    return get_llm().name()
