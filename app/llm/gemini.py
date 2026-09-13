"""Google Gemini provider."""

import os

from dotenv import load_dotenv

import google.generativeai as genai

from app.llm.base import LLMProvider

load_dotenv()


class GeminiProvider(LLMProvider):
    def __init__(self) -> None:
        # Fast and free tier friendly. Override with GEMINI_MODEL in .env.
        self.model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        self.timeout = int(os.getenv("GEMINI_TIMEOUT", "120"))

        # transport="rest" because the bundled grpc CA store cannot verify the
        # Google API chain on this network — grpc retries the failed TLS
        # handshake forever and the request never returns.
        genai.configure(
            api_key=os.getenv("GEMINI_API_KEY"),
            transport="rest",
        )
        self._model = genai.GenerativeModel(self.model_name)

    def generate(self, prompt: str, json_mode: bool = False) -> str:
        try:
            # response_mime_type makes the API itself enforce JSON, which is
            # far more reliable than asking the prompt nicely and parsing the
            # result.
            config = {"response_mime_type": "application/json"} if json_mode else None
            response = self._model.generate_content(
                prompt,
                generation_config=config,
                request_options={"timeout": self.timeout},
            )
            return response.text
        except Exception as e:
            # Raising rather than returning the error as text: returning
            # "Gemini error: ..." made an outage indistinguishable from a real
            # answer — the caller wrapped it in {"status": "reviewed"} and the
            # UI rendered it as a report, complete with headings.
            raise RuntimeError(f"Gemini API failed: {str(e)}")

    def name(self) -> str:
        return f"Gemini ({self.model_name})"
