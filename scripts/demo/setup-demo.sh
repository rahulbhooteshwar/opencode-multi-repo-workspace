#!/usr/bin/env bash
# Creates the demo repositories used by record-demo.py under /projects (needs write access to /).
set -euo pipefail
PLUGIN_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
rm -rf /projects && mkdir -p /projects && cd /projects
G=(git -c user.email=dev@example.com -c user.name=Dev)
mk() {
  local name=$1; shift
  mkdir -p "$name" && (cd "$name" && git init -q -b main
    for f in "$@"; do mkdir -p "$(dirname "$f")"; echo "// $f" > "$f"; done
    "${G[@]}" add -A && "${G[@]}" commit -qm "Initial commit")
}
mk frontend src/components/ProfileForm.tsx src/api/client.ts package.json
printf '# Frontend guidelines\n- React 19 + TypeScript, functional components only\n- Forms use react-hook-form; validate with the shared zod schemas\n- Run `npm test` before committing\n' > frontend/AGENTS.md
(cd frontend && git add -A && "${G[@]}" commit -qm "Add agent guidelines" && git checkout -qb feature/profile)
mk backend cmd/server/main.go internal/users/handler.go internal/users/store.go go.mod
(cd backend && git checkout -qb develop && echo "// TODO: displayName" >> internal/users/handler.go \
  && echo "// wip" >> internal/users/store.go && echo "x" > internal/users/handler_test.go && echo "DB_PASSWORD=demo" > .env)
mk shared-library src/user.ts src/index.ts package.json
mkdir -p my-workspace/.opencode
cat > my-workspace/.opencode/opencode.jsonc <<JSON
{ "plugins": ["$PLUGIN_ROOT"], "permissions": [{ "action": "external_directory", "resource": "*", "effect": "ask" }] }
JSON
(cd my-workspace && git init -q -b main && echo "# workspace" > README.md && "${G[@]}" add -A && "${G[@]}" commit -qm init)
echo "Demo repositories ready in /projects"
