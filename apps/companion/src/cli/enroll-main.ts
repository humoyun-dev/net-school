import { runEnrollCli } from './enroll.ts';

// `node dist/enroll.mjs ...` kirish nuqtasi. Alohida fayl: `enroll.ts` kutubxona (setup ham uni bundle'ga oladi va
// import paytida CLI ishga tushmasligi kerak).
process.exitCode = await runEnrollCli(process.argv.slice(2), process.env, {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
