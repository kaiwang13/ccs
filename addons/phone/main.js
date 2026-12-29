'use strict';
// @ts-check
/**
 * The phone add-on: `ccs phone [NAME]`, ccs for a terminal on a phone, such as Termius. ccs runs it as
 * `node main.js phone …` (src/addon/host.js).
 */
const [verb, ...args] = process.argv.slice(2);
if (verb !== 'phone') {
  process.stderr.write(`phone: ${verb || 'nothing'} is not phone\n`);
  process.exitCode = 2;
} else {
  require('./lib/app.js').run(args).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`phone: ${e && e.stack ? e.stack : e}\n`);
    process.exitCode = 1;
  });
}
