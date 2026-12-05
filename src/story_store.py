"""Private story storage, approval boundary, and optimistic revisions."""
from contextlib import contextmanager
from hashlib import sha256
import hmac
import json
from pathlib import Path
import secrets
import sqlite3
from uuid import uuid4

from src.continuity_models import Remembered, StorySetup
from src.story_engine import Draft, memory_key


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


class StoryStore:
    def __init__(self, path: str):
        self.path = path
        Path(path).parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.connection() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
            CREATE TABLE IF NOT EXISTS stories(
                id TEXT PRIMARY KEY, digest TEXT NOT NULL, setup TEXT NOT NULL,
                revision INTEGER NOT NULL DEFAULT 0, memory TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS drafts(
                id TEXT PRIMARY KEY, story TEXT NOT NULL REFERENCES stories(id),
                base INTEGER NOT NULL, title TEXT NOT NULL, prose TEXT NOT NULL,
                review TEXT NOT NULL, memory TEXT NOT NULL, tokens INTEGER NOT NULL,
                revised INTEGER NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch())
            );
            CREATE TABLE IF NOT EXISTS chapters(
                story TEXT NOT NULL REFERENCES stories(id), number INTEGER NOT NULL,
                draft TEXT NOT NULL UNIQUE, title TEXT NOT NULL, prose TEXT NOT NULL,
                review TEXT NOT NULL, PRIMARY KEY(story,number)
            );
            CREATE INDEX IF NOT EXISTS drafts_by_story ON drafts(story,created);
            """)

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def create(self, setup: StorySetup):
        sid, token = uuid4().hex, secrets.token_urlsafe(32)
        memory = [Remembered(**x.model_dump(), chapter=0) for x in setup.canon]
        if len({memory_key(x.kind, x.key) for x in memory}) != len(memory):
            raise Conflict("Há chaves repetidas no cânone inicial.")
        with self.connection() as db:
            db.execute("INSERT INTO stories VALUES (?, ?, ?, 0, ?)",
                       (sid, sha256(token.encode()).hexdigest(), setup.model_dump_json(), self.encode_memory(memory)))
        return {"id": sid, "accessToken": token, "revision": 0}

    def authorized(self, db, story, token):
        row = db.execute("SELECT * FROM stories WHERE id=?", (story,)).fetchone()
        if row is None or not token or not hmac.compare_digest(row["digest"], sha256(token.encode()).hexdigest()):
            raise NotFound()
        return row

    def snapshot(self, story, token):
        with self.connection() as db:
            # Get a single consistent revision across both queries.
            db.execute("BEGIN")
            row = self.authorized(db, story, token)
            history = []
            for c in db.execute("SELECT * FROM chapters WHERE story=? ORDER BY number", (story,)):
                review = json.loads(c["review"])
                history.append({"number": c["number"], "title": c["title"], "prose": c["prose"],
                                "summary": review["summary"], "ending": review["ending"]})
            return (StorySetup.model_validate_json(row["setup"]), history,
                    [Remembered.model_validate(x) for x in json.loads(row["memory"])], row["revision"])

    def draft(self, story, token, base, title, draft: Draft):
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self.authorized(db, story, token)
            self.check_revision(row, base)
            draft_id = uuid4().hex
            db.execute("""
                INSERT INTO drafts (id,story,base,title,prose,review,memory,tokens,revised)
                VALUES(?,?,?,?,?,?,?,?,?)
            """, (draft_id, story, base, title, draft.prose, draft.review.model_dump_json(),
                  self.encode_memory(draft.memory), draft.tokens, draft.revised))
            db.execute("""
                DELETE FROM drafts WHERE story=? AND id NOT IN (
                    SELECT id FROM drafts WHERE story=? ORDER BY created DESC, rowid DESC LIMIT 10
                )
            """, (story, story))
        return {"id": draft_id, "baseRevision": base, "title": title, "prose": draft.prose,
                "review": draft.review.model_dump(), "tokensUsed": draft.tokens, "revised": draft.revised}

    def pending(self, story, token):
        with self.connection() as db:
            self.authorized(db, story, token)
            return [{"id": row["id"], "title": row["title"], "prose": row["prose"], "baseRevision": row["base"],
                     "review": json.loads(row["review"]), "tokensUsed": row["tokens"], "revised": bool(row["revised"])}
                    for row in db.execute("SELECT * FROM drafts WHERE story=? ORDER BY created DESC, rowid DESC", (story,))]

    def accept(self, story, token, draft, base):
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self.authorized(db, story, token)
            existing = db.execute("SELECT number FROM chapters WHERE story=? AND draft=?", (story, draft)).fetchone()
            if existing:
                return {"chapter": existing["number"], "revision": row["revision"]}
            self.check_revision(row, base)
            item = db.execute("SELECT * FROM drafts WHERE id=? AND story=?", (draft, story)).fetchone()
            if item is None:
                raise NotFound()
            if item["base"] != base:
                raise Conflict("O rascunho foi criado antes da última aprovação.")
            chapter = base + 1
            db.execute("INSERT INTO chapters VALUES (?, ?, ?, ?, ?, ?)",
                       (story, chapter, draft, item["title"], item["prose"], item["review"]))
            db.execute("UPDATE stories SET revision=?, memory=? WHERE id=?", (chapter, item["memory"], story))
            db.execute("DELETE FROM drafts WHERE story=? AND base<=?", (story, base))
            return {"chapter": chapter, "revision": chapter}

    @staticmethod
    def check_revision(row, expected):
        if row["revision"] != expected:
            raise Conflict("A história mudou. Atualize o projeto antes de continuar.")

    @staticmethod
    def encode_memory(memory):
        return json.dumps([x.model_dump() for x in memory], ensure_ascii=False)
