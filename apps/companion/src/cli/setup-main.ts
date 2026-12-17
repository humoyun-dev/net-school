import { runSetupCli } from './setup.ts';

// `node dist/setup.mjs ...` kirish nuqtasi (enroll-main.ts kabi: kutubxona fayllarida yon ta'sir yo'q).
process.exitCode = await runSetupCli(process.argv.slice(2), process.env, {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
