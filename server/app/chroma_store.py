"""
Chroma-backed store adapter matching LangGraph store interface (put/get/search).
Used for LTM to support preferences, emails, notes, etc. with semantic search.
Bundled mode uses Chroma's ONNX MiniLM (same 384-dim vectors as all-MiniLM-L6-v2; no PyTorch).
"""
import sqlite3
from contextlib import closing
import logging
import math
from hashlib import blake2b
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence, Tuple

from app.config import settings

logger = logging.getLogger(__name__)
Documents = list[str]
Embeddings = list[list[float]]


class _StoreResult:
    """Minimal result type compatible with LangGraph store items (value + metadata)."""

    __slots__ = ("value", "metadata")

    def __init__(self, value: dict, metadata: Optional[dict] = None):
        self.value = value
        self.metadata = metadata or {}


class _DeterministicFallbackEmbeddingFunction:
    """Dependency-free embedding fallback to prevent startup crashes."""

    def __call__(self, input: Documents) -> Embeddings:
        if not input:
            return []
        return [self._embed_text(text) for text in input]

    @staticmethod
    def _embed_text(text: str, dim: int = 384) -> list[float]:
        if not text:
            return [0.0] * dim
        vec = [0.0] * dim
        for token in text.lower().split():
            digest = blake2b(token.encode("utf-8", "ignore"), digest_size=16).digest()
            idx = int.from_bytes(digest[:4], "little") % dim
            vec[idx] += 1.0
        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [v / norm for v in vec]
        return vec


def _get_embedding_function():
    """Return the configured embedding function (bundled ONNX or Ollama)."""
    source = (settings.EMBEDDING_SOURCE or "bundled").strip().lower()
    if source == "ollama":
        from langchain_ollama import OllamaEmbeddings

        class _OllamaChromaEmbeddingFunction:
            def __init__(self):
                self._embed = OllamaEmbeddings(
                    model="nomic-embed-text",
                    base_url=settings.OLLAMA_API_URL,
                )

            def __call__(self, input: Documents) -> Embeddings:
                if not input:
                    return []
                return self._embed.embed_documents(list(input))

        return _OllamaChromaEmbeddingFunction()
    # Default: bundled Chroma ONNX MiniLM (no sentence-transformers / torch)
    try:
        from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2
    except Exception as exc:
        logger.warning(
            "ONNX embedding unavailable (%s). Falling back to deterministic local embeddings.",
            exc,
        )
        return _DeterministicFallbackEmbeddingFunction()

    model_root = (settings.EMBEDDING_MODEL_PATH or "").strip()
    if model_root:
        root = Path(model_root)
        if not (root / "onnx" / "model.onnx").is_file():
            logger.warning(
                "EMBEDDING_MODEL_PATH %s is not a Chroma ONNX bundle; checking default cache",
                root,
            )
        else:
            logger.info("Using bundled ONNX embeddings from %s", root)

            class _LocalONNXMiniLM(ONNXMiniLM_L6_V2):
                DOWNLOAD_PATH = root

            return _LocalONNXMiniLM()

    # 2. Check bundled app models directory
    bundled_app_root = Path(__file__).resolve().parent.parent / "models" / "all-MiniLM-L6-v2"
    if (bundled_app_root / "onnx" / "model.onnx").is_file():
        logger.info("Using bundled ONNX embeddings from app bundle: %s", bundled_app_root)

        class _BundledONNXMiniLM(ONNXMiniLM_L6_V2):
            DOWNLOAD_PATH = bundled_app_root

        return _BundledONNXMiniLM()

    # 3. Check default user cache
    default_cache = Path.home() / ".cache" / "chroma" / "onnx_models" / "all-MiniLM-L6-v2"
    if (default_cache / "onnx" / "model.onnx").is_file():
        logger.info("Using bundled ONNX embeddings from default cache")
        return ONNXMiniLM_L6_V2()

    # 4. Auto-ensure bundled model on disk
    try:
        from app.embedding_download import ensure_bundled_model_ready
        resolved = ensure_bundled_model_ready()
        if resolved and (Path(resolved) / "onnx" / "model.onnx").is_file():
            logger.info("Auto-ensured bundled ONNX embeddings at: %s", resolved)

            class _AutoBundledONNXMiniLM(ONNXMiniLM_L6_V2):
                DOWNLOAD_PATH = Path(resolved)

            return _AutoBundledONNXMiniLM()
    except Exception as auto_err:
        logger.warning("Could not auto-ensure bundled ONNX model: %s", auto_err)

    logger.info("Bundled ONNX model files not found on disk yet. Using deterministic fallback embeddings.")
    return _DeterministicFallbackEmbeddingFunction()


def _namespace_to_collection_name(namespace: Sequence[str]) -> str:
    """Convert (users, user_id) -> ltm_users_<user_id> for Chroma collection name."""
    return "ltm_" + "_".join(str(n) for n in namespace)


class ChromaStore:
    """
    Store adapter that uses Chroma for put/get/search.
    Implements the same interface as LangGraph's BaseStore used by LTM tools.
    """

    def __init__(self, persist_path: str):
        self._embed_fn = _get_embedding_function()
        self._client = None
        self._collection_cache: dict[str, Any] = {}
        self._fallback_path = Path(persist_path) / "local.sqlite"
        try:
            import chromadb  # Local import so missing ONNX does not crash module import.

            self._client = chromadb.PersistentClient(path=persist_path)
            logger.info("Chroma persistent client initialized at %s", persist_path)
        except Exception as exc:
            logger.warning(
                "Chroma unavailable (%s). Using local SQLite fallback memory store.",
                exc,
            )

    def _local(self):
        self._fallback_path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self._fallback_path)
        db.execute("CREATE TABLE IF NOT EXISTS facts(ns TEXT,id TEXT,content TEXT,category TEXT,PRIMARY KEY(ns,id))")
        return db

    def entries(self, namespace):
        coll = self._collection(namespace)
        if self._client is None:
            return list(coll.values())
        rows = coll.get(include=["documents", "metadatas"])
        return [{"key": key, "content": doc, "category": (meta or {}).get("category") or "general"}
                for key, doc, meta in zip(rows["ids"], rows["documents"], rows["metadatas"])]

    def _collection(self, namespace: Sequence[str]):
        name = _namespace_to_collection_name(namespace)
        if self._client is None:
            with closing(self._local()) as db:
                return {k: {"content": c, "category": cat, "key": k} for k, c, cat in
                        db.execute("SELECT id, content, category FROM facts WHERE ns=?", (name,))}
        if name not in self._collection_cache:
            # Use metadata (legacy) instead of configuration to avoid Chroma type mismatch
            # when loading existing collections (CollectionConfigurationInterface vs Internal)
            self._collection_cache[name] = self._client.get_or_create_collection(
                name=name,
                embedding_function=self._embed_fn,
                metadata={"hnsw:space": "cosine"},
            )
        return self._collection_cache[name]

    def put(self, namespace: Tuple[str, ...], key: str, value: dict) -> None:
        """Store an item. value must contain 'content' and 'category'."""
        coll = self._collection(namespace)
        content = value.get("content", "")
        category = value.get("category", "")
        if self._client is None:
            with closing(self._local()) as db, db:
                db.execute("INSERT OR REPLACE INTO facts VALUES(?,?,?,?)",
                           (_namespace_to_collection_name(namespace), key, content, category))
            return
        # Chroma upserts by id; same id replaces previous
        coll.upsert(
            ids=[key],
            documents=[content],
            metadatas=[{"category": category, "key": key}],
        )

    def get(self, namespace: Tuple[str, ...], key: str) -> Optional[_StoreResult]:
        """Retrieve an item by key."""
        coll = self._collection(namespace)
        if self._client is None:
            item = coll.get(key)
            if not item:
                return None
            return _StoreResult(
                value={
                    "content": item.get("content", ""),
                    "category": item.get("category", ""),
                },
                metadata={},
            )
        try:
            out = coll.get(ids=[key], include=["documents", "metadatas"])
        except Exception:
            return None
        if not out["ids"]:
            return None
        doc = (out["documents"] or [None])[0]
        meta = (out["metadatas"] or [{}])[0]
        return _StoreResult(
            value={"content": doc or "", "category": meta.get("category", "")},
            metadata={},
        )

    def delete(self, namespace: Tuple[str, ...], key: str) -> bool:
        """Delete an item by key."""
        coll = self._collection(namespace)
        if self._client is None:
            with closing(self._local()) as db, db:
                return bool(db.execute("DELETE FROM facts WHERE ns=? AND id=?",
                                       (_namespace_to_collection_name(namespace), key)).rowcount)
        try:
            coll.delete(ids=[key])
            return True
        except Exception as e:
            logger.warning("Chroma delete failed for key %s: %s", key, e)
            return False


    def search(
        self,
        namespace: Tuple[str, ...],
        query: str,
        limit: int = 5,
        **kwargs: Any,
    ) -> Iterator[_StoreResult]:
        """Semantic search over stored items. Yields results with .value and .metadata['score']."""
        coll = self._collection(namespace)
        if self._client is None:
            if not coll:
                return
            qv = self._embed_fn([query])[0] if query else [0.0] * 384
            scored: list[tuple[float, dict[str, str]]] = []
            for item in coll.values():
                dv = self._embed_fn([item.get("content", "")])[0]
                dot = sum(a * b for a, b in zip(qv, dv))
                qn = math.sqrt(sum(a * a for a in qv))
                dn = math.sqrt(sum(b * b for b in dv))
                sim = (dot / (qn * dn)) if qn > 0 and dn > 0 else 0.0
                scored.append((sim, item))
            scored.sort(key=lambda x: x[0], reverse=True)
            for score, item in scored[:limit]:
                yield _StoreResult(
                    value={
                        "content": item.get("content", ""),
                        "category": item.get("category", ""),
                    },
                    metadata={"key": item["key"], "score": max(0.0, min(1.0, float(score)))},
                )
            return
        try:
            out = coll.query(
                query_texts=[query],
                n_results=limit,
                include=["documents", "metadatas", "distances"],
            )
        except Exception as e:
            logger.warning("Chroma search failed: %s", e)
            return
        ids_list = out.get("ids")
        docs_list = out.get("documents")
        metas_list = out.get("metadatas")
        dists_list = out.get("distances")
        if not ids_list or not ids_list[0]:
            return
        for i, doc_id in enumerate(ids_list[0]):
            doc = (docs_list[0][i] if docs_list and docs_list[0] and i < len(docs_list[0]) else "") or ""
            meta = (metas_list[0][i] if metas_list and metas_list[0] and i < len(metas_list[0]) else {}) or {}
            dist = (dists_list[0][i] if dists_list and dists_list[0] and i < len(dists_list[0]) else 0) or 0
            score = max(0.0, min(1.0, 1.0 - (float(dist) / 2.0)))
            yield _StoreResult(
                value={"content": doc, "category": meta.get("category", "")},
                metadata={**meta, "score": score, "key": doc_id or meta.get("key", "")},
            )
