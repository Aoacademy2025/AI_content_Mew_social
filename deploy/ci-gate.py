"""Has GitHub really tested what this deploy would ship? Exit 0: yes. Exit 1: no, and it says why.

usage: python3 deploy/ci-gate.py <commit> <its git tree> [--api URL]

A check that was skipped proves nothing. Since #828 the checks are skipped on `main` when a pull request is
merged, because they ran on the pull request. So:
  1. Every check that has run on the commit itself, and none only skipped: its latest results decide.
  2. Otherwise the results of the merged pull request count, but only when its last commit holds exactly the
     same files. If `main` had moved on, nobody has tested the two together, and a run on `main` is needed.
Whatever cannot be read is a no. The repo is public, so no token is needed.
"""
import argparse
import json
import sys
import urllib.request

REPO = "Aoacademy2025/AI_content_Mew_social"
RUN_ON_MAIN = (
    "Start the checks on main and deploy when they are green:\n"
    f"  gh workflow run ci.yml -R {REPO} --ref main\n"
    "  (or on GitHub: Actions > CI > Run workflow > main)"
)
OVERRIDE = "Override only for a real emergency: DEPLOY_SKIP_CI_CHECK=1."


class Refused(Exception):
    pass


def get(api, path):
    request = urllib.request.Request(f"{api}/repos/{REPO}/{path}", headers={
        "Accept": "application/vnd.github+json", "User-Agent": "deploy-ci-gate",
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def checks(api, commit):
    """-> (verdict, names): pending, failed, unproven or green."""
    runs, page = [], 1
    while True:
        answer = get(api, f"commits/{commit}/check-runs?per_page=100&page={page}")
        runs += answer["check_runs"]
        if not answer["check_runs"] or len(runs) >= answer["total_count"]:
            break
        page += 1
    pending = sorted({run["name"] for run in runs if run["status"] != "completed"})
    if pending:
        return "pending", pending
    latest, skipped = {}, set()
    for run in runs:
        name = run["name"]
        if run["conclusion"] == "skipped":
            skipped.add(name)
        elif name not in latest or (run["started_at"], run["id"]) > (latest[name]["started_at"], latest[name]["id"]):
            latest[name] = run
    failed = sorted(f"{name}={run['conclusion']}" for name, run in latest.items()
                    if run["conclusion"] not in ("success", "neutral"))
    if failed:
        return "failed", failed
    unproven = sorted(skipped - set(latest))
    if unproven or not latest:
        return "unproven", unproven
    return "green", sorted(latest)


def judge(api, commit, tree):
    def settled(verdict, names, where):
        if verdict == "pending":
            raise Refused(f"CI is still running on {where} ({', '.join(names)}). Wait for it to finish, then re-run.")
        if verdict == "failed":
            raise Refused(f"CI is RED on {where} ({', '.join(names)}).\nFix it before deploying. {OVERRIDE}")
        return verdict == "green"

    verdict, names = checks(api, commit)
    if settled(verdict, names, commit):
        return f"all {len(names)} GitHub checks passed on this commit."

    merged = [pull for pull in get(api, f"commits/{commit}/pulls")
              if pull["merged_at"] and pull["merge_commit_sha"] == commit and pull["base"]["ref"] == "main"]
    if len(merged) != 1:
        raise Refused(f"the checks did not run on {commit}, and it is not the merge of one pull request.\n{RUN_ON_MAIN}")
    number, head = merged[0]["number"], merged[0]["head"]["sha"]
    where = f"pull request #{number} ({head[:8]})"
    verdict, names = checks(api, head)
    if not settled(verdict, names, where):
        raise Refused(f"the checks ran neither on {commit} nor on {where}.\n{RUN_ON_MAIN}")
    if get(api, f"git/commits/{head}")["tree"]["sha"] != tree:
        raise Refused(f"{where} is green, but main had moved on: the files that would ship were never tested together.\n{RUN_ON_MAIN}")
    return f"all {len(names)} GitHub checks passed on {where}, which holds exactly these files."


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("commit")
    parser.add_argument("tree")
    parser.add_argument("--api", default="https://api.github.com")
    given = parser.parse_args()
    try:
        print("OK: " + judge(given.api, given.commit, given.tree))
        return 0
    except Refused as refusal:
        print(f"ERROR: {refusal}")
    except Exception as error:  # No net, a rate limit, an answer of another shape: never a yes.
        print(f"ERROR: could not read the CI status from GitHub ({type(error).__name__}: {error}).")
        print(f"Re-run when GitHub is reachable. {OVERRIDE}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
