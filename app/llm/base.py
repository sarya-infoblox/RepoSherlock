"""Provider-agnostic interface for text generation.

Everything above this line in the stack (ai_service, routers, prompts) is
written against LLMProvider, so swapping vendors is a config change rather
than a code change.
"""

from abc import ABC, abstractmethod


class LLMProvider(ABC):
    @abstractmethod
    def generate(self, prompt: str, json_mode: bool = False) -> str:
        """Send prompt, get text back. Raises RuntimeError on failure.

        json_mode asks the provider to enforce JSON output at the API level
        rather than trusting the prompt to produce it.
        """

    @abstractmethod
    def name(self) -> str:
        """Provider display name for logging and UI."""
