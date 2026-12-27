"""The answer of the agent. The scorer in evals/ reads the same fields."""

from typing import Literal

from pydantic import BaseModel, Field


class Claim(BaseModel):
    text: str = Field(description="One fact that supports the brief, in your own words.")
    source: str = Field(description="The `link` value of the record that shows it, copied exactly from a tool result.")
    quote: str = Field(description="At least 8 characters copied exactly from that same record.")


class Action(BaseModel):
    type: Literal["add_comment", "update_status", "update_priority", "create_task"]
    value: str = Field(description="The comment, the new status or priority, or the subject of the task.")
    reason: str


class Brief(BaseModel):
    status: Literal["cause_found", "needs_evidence"]
    cause: str | None = Field(
        description="The id of the knowledge article that names the cause, for example KB-004. Null if the evidence is weak."
    )
    explanation: str = Field(description="Two or three sentences on the likely cause, or on why it is not known yet.")
    claims: list[Claim]
    missing: list[str] = Field(description="Each piece of evidence that is needed and not in the case. Empty if the cause is found.")
    reply: str = Field(description="Draft of the reply to the customer. A person reviews it before it is used.")
    actions: list[Action] = Field(description="Updates to propose. A person approves each one.")
