"""Run entirely inside the Sprite. Do not export connector metadata or credentials."""
import json
import subprocess
import sys
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify(repo):
    discovery = json.loads(subprocess.check_output(["sprite-env", "connectors", "find", "github"]))
    connector = discovery["connector"]
    if discovery["match"] != "connected" or connector["upstream_host"] != "api.github.com":
        raise ValueError("GitHub connector unavailable")
    base = connector["gateway_base_url"].rstrip("/")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def read(path):
        with opener.open(base + path, timeout=10) as response:
            return json.load(response)

    user = read("/user")
    path = "/repos/" + repo
    project = read(path)
    branch = read(path + "/branches/main")
    runs = read(path + "/actions/runs?per_page=1")
    return dict(user=user["id"], repo=project["id"], private=project["private"],
                sha=branch["commit"]["sha"], actions=isinstance(runs["workflow_runs"], list))


try:
    print(json.dumps(verify(sys.argv[1])))
except Exception:
    sys.exit("GitHub read failed. Check connector policy and private repository access.")
