"""
Configuration settings for the application
"""
import os
import sys
import json
from pathlib import Path
from typing import Optional, Dict, Any
from app.database import get_all_settings, get_setting
from app.models import SubAgentConfig, PlannerGraphConfig

# Get the project root directory
if getattr(sys, 'frozen', False):
    # If running as a bundle, the executable's directory
    PROJECT_ROOT = Path(sys.executable).parent
else:
    PROJECT_ROOT = Path(__file__).parent.parent


class Settings:
    """Application settings loaded from database"""
    
    def __init__(self):
        # Initial load
        self.reload()
    
    def reload(self):
        """Reload settings from database"""
        self._settings = get_all_settings()
    
    def _get(self, key: str, default: Any = None) -> Any:
        return self._settings.get(key, default)

    def _set(self, key: str, value: Any) -> None:
        if not hasattr(self, "_settings") or self._settings is None:
            self._settings = {}
        self._settings[key] = value

    @property
    def GROQ_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of Groq API keys as stored in DB"""
        return self._get("GROQ_API_KEY")

    # API Keys - fetched dynamically
    @property
    def GROQ_API_KEYS(self) -> list[str]:
        """List of Groq API keys for rotation"""
        keys_str = self.GROQ_API_KEY_STRING
        if not keys_str:
            return []
        # Support comma and newline separated
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def GROQ_API_KEY(self) -> Optional[str]:
        # Keep this for backward compatibility and simple checks
        keys = self.GROQ_API_KEYS
        return keys[0] if keys else None

    @property
    def ANTHROPIC_API_KEY(self) -> Optional[str]:
        return self._get("ANTHROPIC_API_KEY")

    @property
    def OPENAI_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of OpenAI API keys as stored in DB"""
        return self._get("OPENAI_API_KEY")

    @property
    def OPENAI_API_KEYS(self) -> list[str]:
        """List of OpenAI API keys for rotation"""
        keys_str = self.OPENAI_API_KEY_STRING
        if not keys_str:
            return []
        # Support comma and newline separated
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def OPENAI_API_KEY(self) -> Optional[str]:
        # Keep this for backward compatibility and simple checks
        keys = self.OPENAI_API_KEYS
        return keys[0] if keys else None

    @property
    def OPENAI_MODEL(self) -> str:
        return self._get("OPENAI_MODEL", "gpt-4o-mini")

    @property
    def OPENAI_BASE_URL(self) -> str:
        return self._get("OPENAI_BASE_URL", "https://api.openai.com/v1")

    # Azure AI Foundry configuration
    @property
    def AZURE_FOUNDRY_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of Azure Foundry API keys as stored in DB"""
        return self._get("AZURE_FOUNDRY_API_KEY") or self._get("AZURE_API_KEY")

    @property
    def AZURE_FOUNDRY_API_KEYS(self) -> list[str]:
        """List of Azure Foundry API keys for rotation"""
        keys_str = self.AZURE_FOUNDRY_API_KEY_STRING
        if not keys_str:
            return []
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def AZURE_FOUNDRY_API_KEY(self) -> Optional[str]:
        keys = self.AZURE_FOUNDRY_API_KEYS
        return keys[0] if keys else None

    @property
    def AZURE_FOUNDRY_MODEL(self) -> str:
        return self._get("AZURE_FOUNDRY_MODEL", "gpt-4o")

    @property
    def AZURE_FOUNDRY_BASE_URL(self) -> str:
        url = (self._get("AZURE_FOUNDRY_BASE_URL") or self._get("AZURE_FOUNDRY_ENDPOINT") or "https://models.inference.ai.azure.com").strip().rstrip("/")
        if url.endswith(".openai.azure.com"):
            return f"{url}/openai/v1"
        return url

    # DeepSeek configuration
    @property
    def DEEPSEEK_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of DeepSeek API keys as stored in DB"""
        return self._get("DEEPSEEK_API_KEY")

    @property
    def DEEPSEEK_API_KEYS(self) -> list[str]:
        """List of DeepSeek API keys for rotation"""
        keys_str = self.DEEPSEEK_API_KEY_STRING
        if not keys_str:
            return []
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def DEEPSEEK_API_KEY(self) -> Optional[str]:
        keys = self.DEEPSEEK_API_KEYS
        return keys[0] if keys else None

    @property
    def DEEPSEEK_MODEL(self) -> str:
        return self._get("DEEPSEEK_MODEL", "deepseek-chat")

    @property
    def DEEPSEEK_BASE_URL(self) -> str:
        return self._get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")

    # GLM (Zhipu AI) configuration
    @property
    def GLM_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of GLM API keys as stored in DB"""
        return self._get("GLM_API_KEY") or self._get("ZHIPU_API_KEY")

    @property
    def GLM_API_KEYS(self) -> list[str]:
        """List of GLM API keys for rotation"""
        keys_str = self.GLM_API_KEY_STRING
        if not keys_str:
            return []
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def GLM_API_KEY(self) -> Optional[str]:
        keys = self.GLM_API_KEYS
        return keys[0] if keys else None

    @property
    def GLM_MODEL(self) -> str:
        return self._get("GLM_MODEL", "glm-4.7-flash")

    @property
    def GLM_BASE_URL(self) -> str:
        return self._get("GLM_BASE_URL", "https://open.bigmodel.cn/api/paas/v4/")

    @property
    def TAVILY_API_KEY(self) -> Optional[str]:
        return self._get("TAVILY_API_KEY")

    @property
    def BRAVE_SEARCH_API_KEY(self) -> Optional[str]:
        return self._get("BRAVE_SEARCH_API_KEY")

    @property
    def WEB_SEARCH_PROVIDER(self) -> str:
        """Active web search provider: 'tavily', 'brave', or 'duckduckgo' (default: 'tavily')."""
        return (self._get("WEB_SEARCH_PROVIDER") or os.getenv("WEB_SEARCH_PROVIDER") or "tavily").strip().lower()

    @property
    def ENVIRONMENT(self) -> str:
        """Environment name: 'development', 'production', 'test'."""
        return (self._get("ENVIRONMENT") or os.getenv("ENVIRONMENT") or os.getenv("NODE_ENV") or "development").strip().lower()

    @property
    def IS_PRODUCTION(self) -> bool:
        """True if running in production mode."""
        return self.ENVIRONMENT in ("production", "prod")

    @property
    def LANGGRAPH_DATABASE_URL(self) -> Optional[str]:
        """PostgreSQL connection string for LangGraph checkpoints (e.g. postgresql://user:pass@host:5432/dbname)"""
        val = self._get("LANGGRAPH_DATABASE_URL") or os.getenv("LANGGRAPH_DATABASE_URL") or os.getenv("POSTGRES_URL")
        return val.strip() if val and val.strip() else None

    @property
    def LANGGRAPH_DB_POOL_MAX_SIZE(self) -> int:
        """Maximum connections in PostgreSQL pool for LangGraph checkpoints (default: 20)."""
        try:
            val = self._get("LANGGRAPH_DB_POOL_MAX_SIZE") or os.getenv("LANGGRAPH_DB_POOL_MAX_SIZE")
            return int(val) if val else 20
        except (ValueError, TypeError):
            return 20

    @property
    def CAMOFOX_HEADLESS_MODE(self) -> str:
        """Camoufox browser headless mode setting: 'headless', 'normal', or 'auto'."""
        mode = (self._get("CAMOFOX_HEADLESS_MODE") or self._get("BROWSER_HEADLESS_MODE") or "auto").strip().lower()
        if mode not in ("headless", "normal", "auto"):
            return "auto"
        return mode

    @property
    def GOOGLE_API_KEY_STRING(self) -> Optional[str]:
        """Raw string of Google/Gemini API keys as stored in DB"""
        return self._get("GOOGLE_API_KEY")

    @property
    def GOOGLE_API_KEYS(self) -> list[str]:
        """List of Google/Gemini API keys for rotation"""
        keys_str = self.GOOGLE_API_KEY_STRING
        if not keys_str:
            return []
        # Support comma and newline separated
        return [k.strip() for k in keys_str.replace('\n', ',').split(',') if k.strip()]

    @property
    def GOOGLE_API_KEY(self) -> Optional[str]:
        # Keep this for backward compatibility and simple checks
        keys = self.GOOGLE_API_KEYS
        return keys[0] if keys else None

    # LangSmith settings
    @property
    def LANGSMITH_TRACING(self) -> bool:
        """Whether LangSmith tracing is enabled"""
        return self._get("LANGSMITH_TRACING", "false").lower() == "true"

    @property
    def LANGSMITH_API_KEY(self) -> Optional[str]:
        """LangSmith API Key"""
        return self._get("LANGSMITH_API_KEY")

    @property
    def LANGSMITH_PROJECT(self) -> str:
        """LangSmith Project Name"""
        return self._get("LANGSMITH_PROJECT", "Rie-AI")

    @property
    def LANGSMITH_ENDPOINT(self) -> str:
        """LangSmith API Endpoint"""
        return self._get("LANGSMITH_ENDPOINT", "https://api.smith.langchain.com")
    
    # Application settings
    APP_NAME: str = "Rie BE Chat API"
    APP_VERSION: str = "0.1.0"
    DEBUG: bool = os.getenv("DEBUG", "false").lower() == "true"
    
    # Groq model settings
    @property
    def GROQ_MODEL(self) -> str:
        return self._get("GROQ_MODEL", "moonshotai/kimi-k2-instruct-0905")
    
    # Vertex AI (Gemini via Vertex) settings
    @property
    def VERTEX_PROJECT(self) -> Optional[str]:
        return self._get("VERTEX_PROJECT")
    
    @property
    def VERTEX_LOCATION(self) -> str:
        return self._get("VERTEX_LOCATION", "us-central1")
    
    @property
    def VERTEX_MODEL(self) -> str:
        return self._get("VERTEX_MODEL", "gemini-1.5-pro")
    
    # Gemini (Generative AI) model settings
    @property
    def GEMINI_MODEL(self) -> str:
        return self._get("GEMINI_MODEL", "gemini-1.5-pro")

    # Rie configuration - managed dynamically by the main backend
    @property
    def RIE_API_URL(self) -> str:
        return (self._get("RIE_API_URL") or "https://rie-api-399060682924.asia-south1.run.app/v1").rstrip("/")

    @property
    def RIE_WS_URL(self) -> str:
        api_url = self.RIE_API_URL
        if api_url.startswith("https://"):
            return "wss://" + api_url[len("https://"):]
        elif api_url.startswith("http://"):
            return "ws://" + api_url[len("http://"):]
        return api_url

    @property
    def RIE_MODEL(self) -> str:
        return self._get("RIE_MODEL", "rie")

    @property
    def VERTEX_CREDENTIALS_PATH(self) -> Optional[str]:
        return self._get("VERTEX_CREDENTIALS_PATH")

    @property
    def OLLAMA_API_URL(self) -> str:
        """Ollama base URL; empty or unset defaults to localhost."""
        url = (self._get("OLLAMA_API_URL") or "").strip()
        return url if url else "http://localhost:11434"

    @property
    def OLLAMA_API_KEY(self) -> Optional[str]:
        """Optional API key for Ollama (e.g. remote or secured instances)."""
        key = (self._get("OLLAMA_API_KEY") or "").strip()
        return key or None

    @property
    def OLLAMA_MODEL(self) -> Optional[str]:
        return self._get("OLLAMA_MODEL")

    @property
    def EMBEDDING_SOURCE(self) -> str:
        """
        LTM embedding source: 'bundled' (default) or 'ollama'.
        - bundled: Chroma ONNX all-MiniLM-L6-v2 in-process (no Ollama; no PyTorch).
        - ollama: use Ollama's nomic-embed-text (requires Ollama running).
        If you switch between bundled and ollama, delete the chroma_ltm folder (different vector sizes).
        """
        return (self._get("EMBEDDING_SOURCE") or "bundled").strip().lower()

    @property
    def EMBEDDING_MODEL_PATH(self) -> Optional[str]:
        """
        Optional directory containing the extracted ONNX bundle (folder with onnx/ inside).
        Default when unset: ~/.cache/chroma/onnx_models/all-MiniLM-L6-v2
        """
        path = (self._get("EMBEDDING_MODEL_PATH") or "").strip()
        return path if path else None

    @property
    def LLM_PROVIDER(self) -> Optional[str]:
        """
        Selected LLM provider: 'groq', 'gemini', 'vertex'
        """
        return self._get("LLM_PROVIDER")

    @property
    def FALLBACK_LLM_PROVIDER(self) -> Optional[str]:
        """
        Backup LLM provider: 'groq', 'gemini', 'vertex', 'openai', 'rie', 'ollama' or 'none'
        """
        provider = self._get("FALLBACK_LLM_PROVIDER")
        if not provider or provider == "none":
            return None
        return provider

    @property
    def ENABLED_TOOLS(self) -> Optional[list[str]]:
        """
        List of enabled tool names.
        Stored as JSON string in DB, returned as list.
        Returns None if not set (implies default/all).
        """
        import json
        tools_json = self._get("ENABLED_TOOLS")
        if tools_json is None:
            return None
            
        try:
            return json.loads(tools_json)
        except json.JSONDecodeError:
            return []

    @property
    def TERMINAL_RESTRICTIONS(self) -> str:
        """
        Regex or comma-separated list of restricted terminal commands.
        If empty, all commands are allowed (subject to system permissions).
        """
        return self._get("TERMINAL_RESTRICTIONS", "")

    @property
    def WINDOW_MODE(self) -> str:
        """
        Window mode: 'floating' or 'normal'
        """
        return self._get("WINDOW_MODE", "floating")

    @property
    def CHAT_MODE(self) -> str:
        """
        Chat mode: 'agent', 'chat', or 'coding'
        """
        mode = (self._get("CHAT_MODE", "agent") or "agent").strip().lower()
        return mode if mode in {"agent", "chat", "coding"} else "agent"

    @CHAT_MODE.setter
    def CHAT_MODE(self, value: str) -> None:
        self._set("CHAT_MODE", value)

    @property
    def CODING_MODE(self) -> bool:
        """
        Coding mode: whether coding mode (forcing deepagent) is enabled.
        """
        val = self._get("CODING_MODE", False)
        if isinstance(val, bool):
            return val
        if isinstance(val, str):
            return val.strip().lower() in ("true", "1", "yes", "on")
        return bool(val)

    @CODING_MODE.setter
    def CODING_MODE(self, value: Any) -> None:
        self._set("CODING_MODE", bool(value))

    @property
    def SPEED_MODE(self) -> str:
        """
        Speed mode: 'thinking' or 'flash'
        """
        return self._get("SPEED_MODE", "thinking")

    @property
    def AGENT_ORCHESTRATION_MODE(self) -> str:
        """
        Agent orchestration mode: 'solo' or 'team'
        """
        mode = (self._get("AGENT_ORCHESTRATION_MODE", "team") or "team").strip().lower()
        return mode if mode in {"solo", "team"} else "team"

    @property
    def CONNECTIVITY_NGROK_ENABLED(self) -> bool:
        return self._get("CONNECTIVITY_NGROK_ENABLED", "false").lower() == "true"

    @property
    def CONNECTIVITY_PUBLIC_URL(self) -> Optional[str]:
        value = (self._get("CONNECTIVITY_PUBLIC_URL") or "").strip()
        return value or None

    @property
    def CONNECTIVITY_DEVICE_NAME(self) -> Optional[str]:
        value = (self._get("CONNECTIVITY_DEVICE_NAME") or "").strip()
        return value or None

    @property
    def CONNECTIVITY_NGROK_INSTALL_PATH(self) -> Optional[str]:
        value = (self._get("CONNECTIVITY_NGROK_INSTALL_PATH") or "").strip()
        return value or None

    @property
    def CONNECTIVITY_NGROK_TUNNEL_PID(self) -> Optional[int]:
        raw = (self._get("CONNECTIVITY_NGROK_TUNNEL_PID") or "").strip()
        if not raw:
            return None
        try:
            return int(raw)
        except ValueError:
            return None

    @property
    def CONNECTIVITY_NGROK_AUTH_TOKEN(self) -> Optional[str]:
        value = (self._get("CONNECTIVITY_NGROK_AUTH_TOKEN") or "").strip()
        return value or None

    @property
    def CONNECTIVITY_NGROK_DOMAIN(self) -> Optional[str]:
        value = (self._get("CONNECTIVITY_NGROK_DOMAIN") or "").strip()
        return value or None
    @property
    def HITL_MODE(self) -> str:
        """
        Human‑in‑the‑Loop (HITL) mode: 'disable', 'always', or 'let_decide'.
        When 'disable', tool calls run without explicit human approval prompts.
        When 'always', tool calls require human approval.
        When 'let_decide', the LLM decides if approval is needed.
        """
        mode = (self._get("HITL_MODE", "always") or "always").strip().lower()
        if mode not in {"disable", "always", "let_decide"}:
            return "always"
        return mode

    @property
    def HITL_ENABLED(self) -> bool:
        """
        Derived property for backward compatibility.
        """
        return self.HITL_MODE != "disable"

    @property
    def SUMMARIZATION_TRIGGER_TOKENS(self) -> int:
        """Token threshold at which SummarizationMiddleware triggers."""
        try:
            val = self._get("SUMMARIZATION_TRIGGER_TOKENS")
            if val is not None and str(val).strip() != "":
                return max(1000, int(float(val)))
        except Exception:
            pass
        return 16000

    @property
    def SUMMARIZATION_KEEP_MESSAGES(self) -> int:
        """Number of most recent messages retained verbatim during summarization."""
        try:
            val = self._get("SUMMARIZATION_KEEP_MESSAGES")
            if val is not None and str(val).strip() != "":
                return max(1, int(float(val)))
        except Exception:
            pass
        return 10


    @property
    def SHARE_LOCATION(self) -> bool:
        """Whether the client may send GPS coordinates with chat requests."""
        val = self._get("SHARE_LOCATION", True)
        if isinstance(val, bool):
            return val
        return str(val).strip().lower() in ("true", "1", "yes")

    @property
    def EXCLUDE_FROM_CAPTURE(self) -> bool:
        """Whether the application window is excluded from screen capture."""
        return self._get("EXCLUDE_FROM_CAPTURE", "true").lower() == "true"

    @property
    def CAPTURE_SCREEN_AS_TEXT(self) -> bool:
        """Whether to capture the screen context as text/UIA tree instead of a screenshot image."""
        return self._get("CAPTURE_SCREEN_AS_TEXT", "false").lower() == "true"

    @property
    def FLOATING_CHAT_OPACITY(self) -> float:
        """The opacity of the floating chat window (between 0.1 and 1.0)."""
        try:
            val = self._get("FLOATING_CHAT_OPACITY")
            if val is not None:
                return float(val)
        except Exception:
            pass
        return 0.85

    @property
    def SHOW_BUBBLE(self) -> bool:
        """Whether to show the floating bubble when minimized."""
        return self._get("SHOW_BUBBLE", "true").lower() == "true"

    @property
    def BUBBLE_SHOW_LABEL(self) -> bool:
        return self._get("BUBBLE_SHOW_LABEL", "true").lower() == "true"

    @property
    def BUBBLE_SIZE(self) -> str:
        return self._get("BUBBLE_SIZE", "medium")

    @property
    def BUBBLE_TRANSPARENT_BG(self) -> bool:
        return self._get("BUBBLE_TRANSPARENT_BG", "false").lower() == "true"

    @property
    def BUBBLE_SNAP_EDGE(self) -> bool:
        return self._get("BUBBLE_SNAP_EDGE", "true").lower() == "true"

    @property
    def BUBBLE_SHOW_TOOLS(self) -> bool:
        return self._get("BUBBLE_SHOW_TOOLS", "true").lower() == "true"

    @property
    def GEMINI_LIVE_VOICE(self) -> str:
        """
        Voice persona for Gemini Live API: 'Aoede', 'Kore', 'Puck', 'Charon', 'Fenrir'
        """
        return self._get("GEMINI_LIVE_VOICE", "Aoede")

    @property
    def WAKE_WORD_ENABLED(self) -> bool:
        """Honor the stored toggle; preserve the existing default for new installs."""
        return str(self._get("WAKE_WORD_ENABLED", "true")).strip().lower() == "true"

    
    @property
    def RIE_ACCESS_TOKEN(self) -> Optional[str]:
        return get_setting("RIE_ACCESS_TOKEN")

    @property
    def has_llm_api_key(self) -> bool:
        """Check if the currently selected LLM provider has a valid API key configured"""
        provider = self.LLM_PROVIDER
        
        if not provider:
            return True # Default to Rie (which now needs checking)
            
        if provider == "groq":
            return bool(self.GROQ_API_KEYS)
        elif provider == "vertex":
            return bool(self.VERTEX_PROJECT) # Credentials might be implicit
        elif provider == "gemini":
            return bool(self.GOOGLE_API_KEYS)
        elif provider == "openai":
            return bool(self.OPENAI_API_KEYS)
        elif provider in ("azure_foundry", "azure"):
            return bool(self.AZURE_FOUNDRY_API_KEYS)
        elif provider == "deepseek":
            return bool(self.DEEPSEEK_API_KEYS)
        elif provider == "glm":
            return bool(self.GLM_API_KEYS)
        elif provider == "rie":
            return bool(self.RIE_ACCESS_TOKEN)
        elif provider == "ollama":
            return bool(self.OLLAMA_MODEL)
            
        return False

    @property
    def MCP_SERVERS(self) -> list[dict]:
        """
        List of MCP server configurations.
        Stored as JSON string in DB, returned as list of dicts.
        """
        import json
        mcp_json = self._get("MCP_SERVERS")
        if not mcp_json:
            return []
            
        try:
            return json.loads(mcp_json)
        except json.JSONDecodeError:
            return []

    
    @property
    def EXTERNAL_APIS(self) -> list[dict]:
        """
        List of custom external API configurations.
        Stored as JSON string in DB, returned as list of dicts.
        """
        import json
        apis_json = self._get("EXTERNAL_APIS")
        if not apis_json:
            return []
            
        try:
            return json.loads(apis_json)
        except json.JSONDecodeError:
            return []

    @property
    def SUBAGENTS_CONFIG(self) -> list[dict]:
        """
        User-configurable sub-agent definitions.
        Stored as JSON string in DB, returned as list of dicts.
        """
        default_config = [
            {
                "name": "coding_specialist",
                "description": "Expert at reading, modifying, creating, and debugging code in the workspace and running system terminal commands.",
                "system_prompt": "You are an expert coding specialist. You have direct access to project files and terminal tools. Always select the most specific dedicated tools for viewing, editing, or searching files over writing raw scripts. When running terminal commands on the host OS (Windows), you MUST use native PowerShell/Windows commands rather than Linux commands (e.g. use type/Get-Content instead of cat, echo/New-Item instead of touch, and proper path formats). Write clean, bug-free, well-documented code adhering to the project's existing conventions and run tests to verify your work.",
                "tool_ids": ["run_terminal_command"],
                "enabled": True,
            },
            {
                "name": "web_researcher",
                "description": "Expert at web research, searching the internet, scraping websites, extracting documentation, and browser automation.",
                "system_prompt": "You are a web research and browser automation specialist. Use your internet search and browser tools to navigate websites, extract accurate information, scrape articles, and synthesize research findings concisely for the user.",
                "tool_ids": [
                    "internet_search",
                    "browser_open",
                    "browser_snapshot",
                    "browser_click",
                    "browser_type",
                    "browser_navigate",
                    "browser_scroll",
                    "browser_tabs",
                    "browser_extract",
                    "browser_close",
                ],
                "enabled": True,
            },
            {
                "name": "desktop_controller",
                "description": "Expert at automating Windows desktop applications, inspecting active GUI states, and simulating mouse and keyboard actions.",
                "system_prompt": "You are a Windows desktop automation specialist. Use your desktop inspection, application control, mouse, and keyboard tools to interact with native Windows software, manage active windows, and automate user interface workflows.",
                "tool_ids": [
                    "get_desktop_state",
                    "app_control",
                    "mouse_click",
                    "keyboard_type",
                    "move_mouse",
                    "scroll_mouse",
                    "drag_mouse",
                    "press_keys",
                    "wait",
                ],
                "enabled": True,
            },
            {
                "name": "mcp_registry",
                "description": "Expert at managing MCP (Model Context Protocol) server connections, configurations, and registry.",
                "system_prompt": "You are an MCP registry specialist. You can list, add, update, and delete MCP server configurations and inspect MCP capabilities. Use your dedicated MCP tools to manage external server connections, tools, and integrations for Rie.",
                "tool_ids": [
                    "list_mcp_servers",
                    "add_mcp_server",
                    "update_mcp_server",
                    "delete_mcp_server",
                ],
                "enabled": True,
            },
        ]
        subagents_json = self._get("SUBAGENTS_CONFIG")
        if not subagents_json:
            return default_config

        try:
            parsed = json.loads(subagents_json)
            if not isinstance(parsed, list):
                return default_config
            validated: list[dict] = []
            seen_names = set()
            for item in parsed:
                cfg = SubAgentConfig(**item).model_dump()
                name = (cfg.get("name") or "").strip().lower()
                seen_names.add(name)
                validated.append(cfg)
            # Ensure all default canonical specialists are always included
            for def_item in default_config:
                def_name = (def_item.get("name") or "").strip().lower()
                if def_name not in seen_names:
                    validated.append(SubAgentConfig(**def_item).model_dump())
                    seen_names.add(def_name)
            return validated or default_config
        except (json.JSONDecodeError, ValueError, TypeError):
            return default_config

    @property
    def SUBAGENT_PLANNER_GRAPH(self) -> dict:
        """
        UI-only planner graph for Main Agent -> Sub-Agent flow.
        Stored as JSON string in DB, returned as normalized dict.
        """
        planner_json = self._get("SUBAGENT_PLANNER_GRAPH")
        default_nodes = []
        default_edges = []
        spacing = 180
        for idx, sub in enumerate(self.SUBAGENTS_CONFIG):
            node_id = f"subagent_{idx+1}"
            default_nodes.append(
                {
                    "id": node_id,
                    "name": sub.get("name", f"sub_agent_{idx+1}"),
                    "description": sub.get("description", ""),
                    "system_prompt": sub.get("system_prompt", ""),
                    "tool_ids": sub.get("tool_ids", []),
                    "enabled": sub.get("enabled", True),
                    "logo_url": None,
                    "position": {"x": 360, "y": 120 + idx * spacing},
                }
            )
            default_edges.append({"source": "main_agent", "target": node_id})

        default_graph = {
            "main_node_id": "main_agent",
            "main_label": "Rie",
            "main_logo_url": None,
            "main_tool_ids": [],
            "main_instruction": "You are Rie, the main coordinator. Delegate tasks to the right specialized team members and ensure high-quality results.",
            "nodes": default_nodes,
            "edges": default_edges,
        }
        if not planner_json:
            return default_graph

        try:
            parsed = json.loads(planner_json)
            normalized = PlannerGraphConfig(**parsed).model_dump()
            existing_names = {(n.get("name") or "").strip().lower() for n in normalized.get("nodes", [])}
            nodes = list(normalized.get("nodes", []))
            edges = list(normalized.get("edges", []))
            for idx, sub in enumerate(self.SUBAGENTS_CONFIG):
                sub_name = (sub.get("name") or "").strip().lower()
                if sub_name and sub_name not in existing_names:
                    node_id = f"subagent_core_{sub_name}"
                    nodes.append(
                        {
                            "id": node_id,
                            "name": sub.get("name"),
                            "description": sub.get("description", ""),
                            "system_prompt": sub.get("system_prompt", ""),
                            "tool_ids": sub.get("tool_ids", []),
                            "enabled": sub.get("enabled", True),
                            "logo_url": None,
                            "position": {"x": 360, "y": 50 + len(nodes) * spacing},
                        }
                    )
                    edges.append({"source": "main_agent", "target": node_id})
            normalized["nodes"] = nodes
            normalized["edges"] = edges
            return normalized
        except (json.JSONDecodeError, ValueError, TypeError):
            return default_graph

    
    @property
    def has_tavily_key(self) -> bool:
        """Check if Tavily API key is configured"""
        return bool(self.TAVILY_API_KEY)

    @property
    def has_web_search_configured(self) -> bool:
        """Whether the active web search provider is ready to use."""
        provider = self.WEB_SEARCH_PROVIDER
        if provider == "tavily":
            return self.has_tavily_key
        if provider == "brave":
            return bool(self.BRAVE_SEARCH_API_KEY)
        if provider == "duckduckgo":
            return True
        return self.has_tavily_key


    @property
    def LOG_FILE(self) -> Path:
        """Path to backend log file"""
        if getattr(sys, 'frozen', False):
            log_dir = Path(os.getenv('LOCALAPPDATA', os.path.expanduser('~'))) / 'Rie-AI' / 'logs'
            log_dir.mkdir(parents=True, exist_ok=True)
            return log_dir / 'backend_debug.log'
        else:
            return Path('backend_debug.log')


# Global settings instance
settings = Settings()
