from typing import Any, Dict, List

import httpx

from app.core.config import get_settings


class AIAssistantService:
    """
    AI-ready abstraction prepared for future local Ollama integration.
    Does not fabricate AI responses when AI_ENABLED is False or Ollama is unreachable.
    """

    @staticmethod
    async def get_status() -> Dict[str, Any]:
        settings = get_settings()
        status: Dict[str, Any] = {
            "enabled": settings.AI_ENABLED,
            "provider": "ollama",
            "base_url": settings.OLLAMA_BASE_URL,
            "model": settings.OLLAMA_MODEL,
            "connected": False,
            "available_models": [],
            "capabilities": [
                "document_summarisation",
                "semantic_search",
                "project_summaries",
            ],
            "message": (
                "AI module is in standby mode. Set AI_ENABLED=true and start a local Ollama instance to enable inference."
                if not settings.AI_ENABLED
                else "Checking Ollama connection..."
            ),
        }
        if not settings.AI_ENABLED:
            return status
        if not settings.OLLAMA_BASE_URL:
            status["message"] = "AI_ENABLED=true but OLLAMA_BASE_URL is not configured."
            return status

        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/tags")
                if resp.status_code == 200:
                    models = [m.get("name") for m in resp.json().get("models", []) if m.get("name")]
                    status["connected"] = True
                    status["available_models"] = models
                    status["message"] = f"Connected to Ollama ({len(models)} model(s) available)."
                else:
                    status["message"] = f"Ollama returned HTTP {resp.status_code}."
        except Exception as exc:
            status["message"] = f"Ollama not reachable at {settings.OLLAMA_BASE_URL}: {exc}"
        return status

    @staticmethod
    async def generate_completion(prompt: str, system: str = "") -> str:
        settings = get_settings()
        if not settings.AI_ENABLED:
            raise RuntimeError(
                "AI integration is disabled. Enable AI_ENABLED=true and run Ollama locally to use AI features."
            )
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/generate",
                json={
                    "model": settings.OLLAMA_MODEL,
                    "prompt": prompt,
                    "system": system,
                    "stream": False,
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Ollama inference failed with status {resp.status_code}")
            return resp.json().get("response", "")

    @classmethod
    async def summarize_document(cls, filename: str, text_content: str) -> str:
        snippet = text_content[:8000]
        return await cls.generate_completion(
            prompt=f"Summarize the following file ({filename}) concisely for a developer team:\n\n{snippet}",
            system="You are DevSpace Assistant, a concise software engineering assistant.",
        )

    @classmethod
    async def summarize_project(cls, project_name: str, tasks_summary: List[str], recent_activity: List[str]) -> str:
        prompt = (
            f"Project: {project_name}\n\n"
            f"Tasks:\n" + "\n".join(f"- {t}" for t in tasks_summary[:30]) + "\n\n"
            f"Recent activity:\n" + "\n".join(f"- {a}" for a in recent_activity[:20]) + "\n\n"
            "Provide an executive engineering summary with current status, blockers, and next priorities."
        )
        return await cls.generate_completion(
            prompt=prompt,
            system="You are DevSpace Assistant, a concise engineering project analyst.",
        )
