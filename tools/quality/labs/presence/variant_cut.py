"""#141 as cut down after review: no marks and no text refusal; a line to
someone just seen going is told it came too late (`aloud-gone`), anyone else
not there gets main's refusal."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import presence_sim as p  # noqa: E402


def tool_result(name, args, state):
    row = state["row"]
    if name == "speak":
        gone = p.absent(args, row)
        if gone:
            just = {i for i, _, _ in p.LEFT.get(row.get("runId"), [])}
            if gone[0] in just:
                return (f"{gone[0]} has already left, so they can't hear you. Text them with "
                        "`send_message`, or go after them.")
            return (f"{gone[0]} isn't here with you, so they can't hear you. Text them with "
                    "`send_message`, or go where they are.")
    return None
