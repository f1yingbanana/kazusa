"""Main as v6 ran it: texts go anywhere, and speaking to someone not in With
you is refused toward texting them."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import presence_sim as p  # noqa: E402


def tool_result(name, args, state):
    row = state["row"]
    if name == "speak":
        gone = p.absent(args, row)
        if gone:
            return (f"{gone[0]} isn't here with you, so they can't hear you. Text them with "
                    "`send_message`, or go where they are.")
    return None
