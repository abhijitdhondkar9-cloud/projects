"""
Report generation service — adapted from FastAPI services/report_generator.py.
Uses Django ORM instead of SQLAlchemy async session.
"""

from __future__ import annotations
import json
import logging
import uuid
from typing import Any

from channels.db import database_sync_to_async
from services.llm_client import generate_content_json

logger = logging.getLogger(__name__)


async def generate_report(session_id: str, turns, candidate_profile: dict[str, Any] | None, language: str, model_type: str = "llm") -> Any:
    """Generate a comprehensive interview report and persist it via Django ORM."""
    from apps.reports.models import Report

    if not turns:
        report = await _create_report(
            session_id=session_id,
            overall_summary="The interview session was ended early before any questions were answered.",
            strengths=["None (Ended early)"],
            improvements=["No answers provided to assess."],
            suggestions=["Answer the interview questions to receive a detailed assessment."],
            overall_score=0.0,
        )
        return report

    is_marathi = language.startswith("mr")
    lang_instruction = (
        "Write the entire report in Marathi (Devanagari script)." if is_marathi
        else "Write the entire report in English."
    )

    turn_summaries: list[dict[str, Any]] = []
    for t in turns:
        summary: dict[str, Any] = {
            "question_index": t.question_index,
            "question": t.question_text,
            "question_type": t.question_type,
            "answer": t.transcript or "(no answer)",
            "scores": {
                "clarity": t.clarity_score,
                "relevance": t.relevance_score,
                "completeness": t.completeness_score,
            },
        }
        if t.follow_up_used:
            summary["follow_up"] = {
                "question": t.follow_up_text,
                "answer": t.follow_up_transcript or "(no answer)",
                "scores": {
                    "clarity": t.follow_up_clarity,
                    "relevance": t.follow_up_relevance,
                    "completeness": t.follow_up_completeness,
                },
            }
        turn_summaries.append(summary)

    profile_section = ""
    if candidate_profile:
        profile_section = f"\nCandidate Profile:\n{json.dumps(candidate_profile, indent=2, ensure_ascii=False)}\n"

    prompt = f"""You are an expert technical interview evaluator. Based on the following interview data, generate a comprehensive interview report.

{profile_section}

Interview Turns:
{json.dumps(turn_summaries, indent=2, ensure_ascii=False)}

{lang_instruction}

Return your report as JSON with exactly these keys:
{{
  "overall_summary": "<2-3 paragraph summary of the candidate's performance>",
  "improvements": ["area for improvement 1", "area 2", ...],
  "suggestions": ["actionable suggestion 1", "suggestion 2", "suggestion 3"],
  "overall_score": <float 1-10 representing overall performance>
}}

Provide 3-5 areas for improvement, and exactly 2-3 actionable suggestions for learning more. DO NOT include strengths."""

    schema = {
        "type": "OBJECT",
        "properties": {
            "overall_summary": {"type": "STRING", "description": "2-3 paragraph summary"},
            "improvements": {"type": "ARRAY", "items": {"type": "STRING"}, "description": "3-5 areas for improvement"},
            "suggestions": {"type": "ARRAY", "items": {"type": "STRING"}, "description": "2-3 actionable suggestions"},
            "overall_score": {"type": "NUMBER", "description": "float 1-10"}
        },
        "required": ["overall_summary", "improvements", "suggestions", "overall_score"]
    }

    try:
        report_data: dict[str, Any] = await generate_content_json(prompt, response_schema=schema, model_type=model_type)
    except Exception:
        logger.exception("Failed to generate report with LLM")
        all_scores: list[float] = []
        for t in turns:
            for s in (t.clarity_score, t.relevance_score, t.completeness_score):
                if s is not None:
                    all_scores.append(s)
        avg = sum(all_scores) / len(all_scores) if all_scores else 5.0
        report_data = {
            "overall_summary": "Report generation encountered an error. Scores are based on raw averages.",
            "strengths": ["Completed the interview session."],
            "improvements": ["Report could not be fully generated."],
            "suggestions": ["Retry the session for a detailed assessment."],
            "overall_score": round(avg, 2),
        }

    report = await _create_report(
        session_id=session_id,
        overall_summary=report_data.get("overall_summary", ""),
        strengths=[],
        improvements=report_data.get("improvements", []),
        suggestions=report_data.get("suggestions", []),
        overall_score=float(report_data.get("overall_score", 5.0)),
    )
    logger.info("Report generated for session %s (score=%.1f)", session_id, report.overall_score)
    return report


@database_sync_to_async
def _create_report(session_id, overall_summary, strengths, improvements, suggestions, overall_score):
    """Create and save a Report via Django ORM (sync operation wrapped for async)."""
    from apps.reports.models import Report
    return Report.objects.create(
        id=str(uuid.uuid4()),
        session_id=session_id,
        overall_summary=overall_summary,
        strengths=strengths,
        improvements=improvements,
        suggestions=suggestions,
        overall_score=overall_score,
    )
