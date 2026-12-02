// Child process used by the cross-process concurrency test: appends one entry under the lock.
import { ConfigStore } from "../../src/workspace/configuration.ts"

const [dir, name] = process.argv.slice(2)
if (!dir || !name) process.exit(2)
const store = new ConfigStore(dir, { lockTimeoutMs: 20_000 })
for (let i = 0; i < 3; i++) {
  await store.update((snapshot) => {
    const existing = snapshot.config.repositories.filter((entry) => entry.name !== name)
    return { ...snapshot.config, repositories: [...existing, { name, path: `../${name}` }] }
  })
}
process.exit(0)
