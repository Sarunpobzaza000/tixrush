import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// Puts the data back to the start: 100 free seats, no holds, empty queue
export function resetData() {
  const repoRoot = path.resolve(__dirname, "..", "..");
  const resetSql = readFileSync(path.join(repoRoot, "db", "reset.sql"));

  execSync("docker compose exec -T postgres psql -U tixrush -d tixrush", {
    cwd: repoRoot,
    input: resetSql,
    stdio: ["pipe", "ignore", "inherit"],
  });
  execSync("docker compose exec -T redis redis-cli FLUSHALL", {
    cwd: repoRoot,
    stdio: ["ignore", "ignore", "inherit"],
  });
}
