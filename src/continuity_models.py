from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=140)]
Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=420)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3500)]
Kind = Literal["identity", "fact", "state", "knowledge", "thread", "event"]
Revision = Annotated[int, Field(ge=0)]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CanonEntry(Closed):
    kind: Kind
    key: Short
    value: Line


class OutlineChapter(Closed):
    title: Short
    intent: Text
    keyPoints: list[Line] = Field(default_factory=list, max_length=12)


class StorySetup(Closed):
    title: Short
    premise: Text
    language: Short = "pt-BR"
    tone: Short = "literário"
    voice: Line = "Terceira pessoa limitada; prosa clara e imagens concretas."
    canon: list[CanonEntry] = Field(default_factory=list, max_length=80)
    outline: list[OutlineChapter] = Field(default_factory=list, max_length=24)


class ChapterBrief(Closed):
    title: Short
    intent: Text
    keyPoints: list[Line] = Field(default_factory=list, max_length=12)
    words: int = Field(default=900, ge=150, le=2800)
    expectedRevision: Revision
    transition: Literal["organic", "direct", "scene_break"] = "organic"


class ImportBrief(Closed):
    title: Short
    prose: Annotated[str, StringConstraints(strip_whitespace=True, min_length=100, max_length=40000)]
    expectedRevision: Revision


class AcceptDraft(Closed):
    expectedRevision: Revision


class Scene(Closed):
    viewpoint: Short
    purpose: Line
    turn: Line


class Plan(Closed):
    opening: Line
    closing: Line
    scenes: list[Scene] = Field(min_length=1, max_length=6)


class Issue(Closed):
    rule: Literal["canon", "identity", "knowledge", "timeline", "transition", "brief", "prose"]
    note: Line
    # An omission has no draft quote, and uses an empty string.
    quote: Annotated[str, StringConstraints(max_length=420)]


class MemoryChange(CanonEntry):
    evidence: Line


class Review(Closed):
    summary: Line
    ending: Line
    updates: list[MemoryChange] = Field(max_length=24)
    issues: list[Issue] = Field(max_length=12)
    voice: int = Field(ge=1, le=5)
    pacing: int = Field(ge=1, le=5)
    # Canon and perspective checks are represented by explicit issues, not a score.


class Remembered(CanonEntry):
    chapter: int = Field(ge=0)
    evidence: str = ""


class IdeaMessage(Closed):
    role: Literal["user", "assistant"]
    text: Text


class IdeaRequest(Closed):
    messages: list[IdeaMessage] = Field(min_length=1, max_length=24)
    makeOutline: bool = False
    chapters: int = Field(default=8, ge=2, le=24)


class IdeaReply(Closed):
    reply: Text
    setup: StorySetup | None
