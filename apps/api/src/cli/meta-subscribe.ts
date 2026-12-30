import { subscribeApp } from "../integrations/meta/subscribe";

// node dist/cli/meta-subscribe.js [whatsapp|page|instagram]
void subscribeApp(process.argv[2]).then(
  (rows) => {
    for (const { object, ok, error } of rows) process.stdout.write(`${ok ? "ok    " : "failed"} ${object}${error ? `: ${error}` : ""}\n`);
    process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
  },
  (e: Error) => {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 1;
  },
);
