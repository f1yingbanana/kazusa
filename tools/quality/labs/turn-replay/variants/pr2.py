"""PR 2: one activity choice per run; results open with the time now; the
task-lifecycle stimulus and start_task's text say one thing, from now.
Tool and stimulus texts are taken from this worktree's skills."""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "../../../../.."))
RULE = "turn"
sys.path.insert(0, os.path.dirname(HERE))
import sim  # noqa: E402


def _body(name):
    text = open(os.path.join(REPO, "apps/kazusa/shared/skills", name, "SKILL.md")).read()
    return sim._unwrap(text.split("---", 2)[2].strip().splitlines())


OLD_LIFECYCLE = re.compile(r"Time to decide what to do next:.*?Pick up whatever fits now\.", re.S)


def prompt(text, row):
    return OLD_LIFECYCLE.sub(lambda m: _body("task-lifecycle"), text)


def tools(tools):
    for t in tools:
        fn = t["function"]
        if fn["name"] == "start_task":
            fn["description"] = sim.skill(REPO, "kazusa-tools", "start_task")
            dur = fn["parameters"]["properties"].get("duration")
            if dur is not None:
                dur["description"] = sim.fill(sim.skill(REPO, "kazusa-tools", "start_task.duration"), {"minDuration": 10})
    return tools
